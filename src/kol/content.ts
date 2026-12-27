import {external,currentActor,asActor,confirmedProducts,channelTime,noteText,requireBrief,requireFeedback,requireExchange,
  type Exchange,type Feedback,type Handoff} from './content_exchange';
import {assertExecution,workReady} from './contract_evidence';
// 全局版号沿用旧链接/AI 初审；每条交付单独算修改轮次。每次提交和每次决定分别一次原子批写。
import { now, jakartaDay, type Env, type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { approverRoles, canActAs, canOperate } from './rules';
import { KolError, type Collab, type VersionKind } from './service';

const stale='这条交付或稿件已变化，请刷新核对';
type Version={id:number;version:number;round_no:number|null;kind:VersionKind;status:string;delivery_seq:number|null;brief_ref:number|null;exchange:string|null;feedback:string|null};
type Form=Handoff&{body?:string|null;link?:string|null;file_key?:string|null;delivery_seq?:number|null;previous_id?:number};
async function batch(env:Env,sql:D1PreparedStatement[]) {
  try { return await env.DB.batch(sql); }
  catch(e) {
    if (/NOT NULL constraint failed: kol_(?:versions|events)\.collab_id|UNIQUE constraint failed: kol_versions/i.test(String(e))) throw new KolError(stale);
    throw e;
  }
}

export async function submitVersion(env:Env,u:SessionUser,c:Collab,kind:VersionKind,f:Form) {
  if (!inShopScope(u.shop_scope,c.shop_id) || !canOperate(u,c.bd_user_id)) throw new KolError('没有权限');
  if (!['content','invited'].includes(c.stage) || c.is_koc) throw new KolError('发出邀约后才能提交 brief、脚本和初稿');
  await assertExecution(env,c);
  if (!f.body?.trim() && !f.link && !f.file_key) throw new KolError('请填写内容、链接或上传文件');
  if (f.link && !/^https?:\/\/[^/\s]/i.test(f.link)) throw new KolError('链接要以 http 开头');
  const db=env.DB,strict=external(c);
  const [slots,all,unpaid]=await db.batch([
    db.prepare("SELECT seq FROM kol_deliverables WHERE collab_id=? AND status='pending' ORDER BY seq").bind(c.id),
    db.prepare('SELECT id,kind,version,round_no,status,delivery_seq,brief_ref,exchange,feedback FROM kol_versions WHERE collab_id=? ORDER BY version DESC,id DESC').bind(c.id),
    db.prepare("SELECT id FROM kol_payments WHERE collab_id=? AND trigger='signing' AND status<>'paid' AND NOT EXISTS(SELECT 1 FROM kol_video_final_gate g WHERE g.id=kol_payments.id) LIMIT 1").bind(c.id),
  ]);
  const pending=slots.results as {seq:number}[], versions=all.results as Version[];
  const seq=kind==='brief'?null:f.delivery_seq || (pending.length===1?pending[0].seq:null);
  const previous=versions.find(v=>v.delivery_seq===seq && v.kind===kind);
  const next=(versions.find(v=>v.kind===kind)?.version??0)+1;
  const round=kind==='brief'?null:(previous?.round_no??0)+1;
  const limit=kind==='script'?c.script_rounds:kind==='draft'?c.draft_rounds:null;
  const brief=versions.find(v=>v.kind==='brief');
  const currentBrief=brief?.id??null;
  let revised:number|null=null,exchange:Exchange|null=null;
  if(strict){
    if(f.previous_id!==(previous?.id??0))throw new KolError(stale);
    const products=confirmedProducts(c.products);
    if(!products.length)throw new KolError(requireBrief);
    if(kind==='brief'){
      if(!pending.length||versions.some(v=>v.status==='submitted'))throw new KolError(stale);
      exchange={...channelTime(f,c.contract_signed_at??0),products};
    }else{
      if(!brief?.exchange||brief.status!=='approved'||Number(f.brief_id)!==brief.id)throw new KolError(requireBrief);
      const handoff=JSON.parse(brief.exchange) as Exchange;
      if(JSON.stringify(handoff.products)!==JSON.stringify(products))throw new KolError(requireBrief);
      let after=handoff.at,resolution:string|undefined;
      if(previous?.status==='rejected'){
        if(!previous.feedback)throw new KolError(requireFeedback);
        after=Math.max(after,(JSON.parse(previous.feedback) as Feedback).at);
        resolution=noteText(f.resolution);
        revised=previous.id;
      }
      exchange={...channelTime(f,after),resolution};
    }
  }
  let parent:number|null=null;
  if (kind!=='brief') {
    if (unpaid.results.length) throw new KolError('合同的头款还没登记已付，暂不开放脚本和初稿');
    if (!pending.some(d=>d.seq===seq) || (!strict&&limit===0)) throw new KolError(stale);
    if (versions.some(v=>v.status==='submitted' && (v.delivery_seq===seq || v.delivery_seq===null))) throw new KolError('上一版还在审批中');
    if (kind==='draft' && (strict||c.script_rounds!==0)) {
      // 旧单只在唯一历史脚本时沿用，不把未指明交付的多份脚本自动分摊。
      const old=versions.filter(v=>v.kind==='script' && v.delivery_seq===null);
      const script=versions.find(v=>v.kind==='script' && v.delivery_seq===seq) ?? (old.length===1?old[0]:null);
      if(strict&&(!script?.exchange||script.brief_ref!==currentBrief||Number(f.script_id)!==script.id||
        script.delivery_seq!==seq||exchange!.at<(JSON.parse(script.exchange) as Exchange).at))throw new KolError('脚本通过后才能提交初稿');
      if (script?.status==='approved') parent=script.id;
      else if (c.kind==='video' || script) throw new KolError('脚本通过后才能提交初稿');
    }
  }
  if (f.previous_id!=null && f.previous_id!==(previous?.id??0)) throw new KolError(stale);
  const t=now(),status=kind==='brief'?'approved':'submitted';
  const proof=strict?` AND c.products IS ? AND ${currentActor}
    AND (SELECT MAX(b.id) FROM kol_versions b WHERE b.collab_id=c.id AND b.kind='brief') IS ?
    ${kind==='brief'?`AND NOT EXISTS(SELECT 1 FROM kol_versions n WHERE n.collab_id=c.id AND n.status='submitted')
      AND EXISTS(SELECT 1 FROM kol_deliverables d WHERE d.collab_id=c.id AND d.status='pending')`:''}`:'';
  const sql=[
    db.prepare(`INSERT INTO kol_versions(collab_id,kind,version,body,file_key,link,status,submitted_by,created_at,delivery_seq,round_no,parent_script,brief_ref,revised_from,exchange)
      VALUES ((SELECT id FROM kol_collabs c WHERE id=? AND c.shop_id=? AND c.bd_user_id IS ? AND c.stage IN ('invited','content')
        AND ${workReady.replaceAll('kol_collabs.','c.')} AND c.is_koc=0 AND c.quote_minor IS ? AND c.script_rounds IS ? AND c.draft_rounds IS ?
        AND c.content_flow IS ? ${proof}
        AND COALESCE((SELECT MAX(version) FROM kol_versions WHERE collab_id=c.id AND kind=?),0)=?
        AND (?='brief' OR (EXISTS(SELECT 1 FROM kol_deliverables WHERE collab_id=c.id AND seq=? AND status='pending')
          AND NOT EXISTS(SELECT 1 FROM kol_payments WHERE collab_id=c.id AND trigger='signing' AND status<>'paid' AND NOT EXISTS(SELECT 1 FROM kol_video_final_gate g WHERE g.id=kol_payments.id))
          AND NOT EXISTS(SELECT 1 FROM kol_versions WHERE collab_id=c.id AND status='submitted' AND (delivery_seq=? OR delivery_seq IS NULL))
          AND (? IS NULL OR (SELECT id FROM kol_versions WHERE collab_id=c.id AND kind='script'
            AND (delivery_seq=? OR delivery_seq IS NULL) ORDER BY delivery_seq IS NOT NULL DESC,id DESC LIMIT 1)=?)))),
        ?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(c.id,c.shop_id,c.bd_user_id,c.quote_minor,c.script_rounds,c.draft_rounds,c.content_flow??null,
        ...(strict?[c.products,...asActor(u),currentBrief]:[]),kind,next-1,kind,seq,seq,parent,seq,parent,
        kind,next,f.body?.trim()||null,f.file_key??null,f.link??null,status,u.id,t,seq,round,parent,strict&&seq?currentBrief:null,revised,
        exchange?JSON.stringify(exchange):null),
    db.prepare("UPDATE kol_collabs SET stage='content',updated_at=? WHERE id=?").bind(t,c.id),
    db.prepare("INSERT INTO kol_events(collab_id,at,user_id,kind,text) VALUES(?,?,?,'version',?)")
      .bind(c.id,t,u.id,`${seq?'#'+seq+' · ':''}${kind} v${next}${round?' · '+round:''}`),
  ];
  if (kind!=='brief') for (const role of approverRoles(kind,c.quote_minor)) {
    sql.push(db.prepare(`INSERT INTO kol_approvals(collab_id,step,ref_id,role,created_at)
      SELECT collab_id,kind,id,?,? FROM kol_versions WHERE collab_id=? AND kind=? AND version=? AND delivery_seq=?`)
      .bind(role,t,c.id,kind,next,seq));
  }
  if (round && limit!=null && round>limit+1) sql.push(db.prepare(
    "INSERT INTO kol_events(collab_id,at,kind,text) VALUES(?,?,'warn',?)").bind(c.id,t,`#${seq} · ${kind} v${next} · ${round-1} > ${limit}`));
  const results=await batch(env,sql);
  c.stage='content';
  return {id:Number(results[0].meta.last_row_id),version:next,round};
}

export async function reviewContent(env:Env,u:SessionUser,id:number,ok:boolean,raw:string,dueDate?:string) {
  const db=env.DB;
  const a=await db.prepare(`SELECT a.collab_id,a.ref_id,a.role,a.step,c.shop_id,c.delivery_date,v.delivery_seq,v.version,v.exchange,v.submitted_by
    FROM kol_approvals a JOIN kol_collabs c ON c.id=a.collab_id JOIN kol_versions v ON v.id=a.ref_id AND v.collab_id=c.id AND v.kind=a.step
    WHERE a.step IN ('script','draft') AND a.status='pending' AND a.id=?`).bind(id).first<{
      collab_id:number;ref_id:number;role:string;step:string;shop_id:number;delivery_date:string|null;delivery_seq:number|null;version:number;exchange:string|null;submitted_by:number|null}>();
  if (!a || !inShopScope(u.shop_scope,a.shop_id) || !canActAs(u,a.role) || (a.exchange&&a.submitted_by===u.id)) throw new KolError('没有这一步的审批权限');
  const t=now(),comment=raw.trim(),due=ok?null:dueDate?.trim()||(a.exchange?null:a.delivery_date);
  if ((!ok || u.role==='admin') && !comment) throw new KolError('请写明修改意见或代审依据');
  if (!ok && (!due || !/^\d{4}-\d\d-\d\d$/.test(due) || due<jakartaDay(t)! || jakartaDay(Date.parse(due+'T00:00:00+07:00')/1000)!==due)) {
    throw new KolError('退稿请注明下次提交日期');
  }
  const sql=[
    db.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
      VALUES((SELECT c.id FROM kol_collabs c JOIN kol_approvals a ON a.collab_id=c.id
        JOIN kol_versions v ON v.id=a.ref_id AND v.kind=a.step AND v.collab_id=c.id
        WHERE a.id=? AND a.status='pending' AND a.role=? AND v.id=? AND v.status='submitted' AND c.shop_id=?
        ${a.exchange?`AND v.submitted_by<>? AND ${currentActor}
          AND v.brief_ref=(SELECT MAX(b.id) FROM kol_versions b WHERE b.collab_id=c.id AND b.kind='brief')`:''}
        AND (v.delivery_seq IS NULL OR (c.stage='content' AND EXISTS(SELECT 1 FROM kol_deliverables d
          WHERE d.collab_id=c.id AND d.seq=v.delivery_seq AND d.status='pending')))
        AND NOT EXISTS(SELECT 1 FROM kol_approvals x WHERE x.step=a.step AND x.ref_id=v.id AND x.decided_by=?)),
        ?,?,'approval',?)`).bind(id,a.role,a.ref_id,a.shop_id,...(a.exchange?[u.id,...asActor(u)]:[]),u.id,t,u.id,
          `${a.delivery_seq?'#'+a.delivery_seq+' · ':''}${a.step} v${a.version} · ${ok?'✓':'↩'} ${comment} ${due||''}`),
    db.prepare('UPDATE kol_approvals SET status=?,comment=?,decided_by=?,decided_at=? WHERE id=?')
      .bind(ok?'approved':'rejected',comment||null,u.id,t,id),
    db.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json) VALUES(?,'user',?,?,?,?,?)`)
      .bind(t,String(u.id),'kol.approve.'+a.step,String(a.collab_id),a.shop_id,JSON.stringify({version:a.ref_id,delivery:a.delivery_seq,ok,due})),
  ];
  if (!ok) sql.push(db.prepare("UPDATE kol_approvals SET status='void' WHERE step=? AND ref_id=? AND status='pending'").bind(a.step,a.ref_id));
  sql.push(db.prepare(`UPDATE kol_versions SET status=?,revision_due=? WHERE id=?
    AND (?=0 OR NOT EXISTS(SELECT 1 FROM kol_approvals WHERE step=? AND ref_id=? AND status<>'approved'))`)
    .bind(ok?'approved':'rejected',due,a.ref_id,Number(ok),a.step,a.ref_id));
  // 沿用原合同约定，首次批准脚本或初稿可触发相应节点，不能复活被退回的付款申请。
  if (ok) sql.push(
    db.prepare(`UPDATE kol_payments SET status='pending_approval',updated_at=?,content_version=?
      WHERE collab_id=? AND trigger=? AND status='waiting' AND content_version IS NULL
      AND EXISTS(SELECT 1 FROM kol_versions v JOIN kol_collabs c ON c.id=v.collab_id
        WHERE v.id=? AND v.status='approved' AND c.is_koc=0 AND c.stage IN ('content','published'))
      AND NOT EXISTS(SELECT 1 FROM kol_approvals x WHERE x.step='payment' AND x.ref_id=kol_payments.id)`)
      .bind(t,a.ref_id,a.collab_id,a.step==='script'?'script_approved':'draft_approved',a.ref_id),
    db.prepare(`INSERT INTO kol_approvals(collab_id,step,ref_id,role,created_at)
      SELECT collab_id,'payment',id,'supervisor',? FROM kol_payments WHERE content_version=? AND status='pending_approval'`)
      .bind(t,a.ref_id),
    db.prepare(`INSERT INTO kol_events(collab_id,at,kind,text) SELECT collab_id,?,'payment',label
      FROM kol_payments WHERE content_version=? AND status='pending_approval'`).bind(t,a.ref_id)
  );
  await batch(env,sql);
}
