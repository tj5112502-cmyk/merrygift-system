import {now,type Env,type SessionUser} from '../env';
import {inShopScope} from '../lib/db';
import {sha256Hex} from '../lib/crypto';
import {canActAs} from './rules';
import {KolError,normHandle} from './service';

export type Lead={
  shop_id:number;handle:string;creator_id:number|null;owner_id:number|null;followup_id:number|null;
  revision:string|null;state:string;due:number|null;next_at:number|null;next_step:string|null;
  fresh:number;signal:string|null;reply_key:string|null;sample_key:string|null;unread_key:string|null;
};
export const canFollow=(u:SessionUser)=>u.role==='bd'||canActAs(u,'supervisor');
const denied='没有权限';
const invalid='请核对本次摘要、金额、合作及回访安排';
const stale='跟进已变化，请刷新后核对新进展';

function handleOf(input:string) {
  const handle=normHandle(input);
  if(!/^[a-z0-9._]{2,40}$/.test(handle)) throw new KolError(invalid);
  return handle;
}

export async function leadFor(env:Env,u:SessionUser,shop:number,input:string):Promise<Lead> {
  const key=handleOf(input);
  if(!canFollow(u)||!inShopScope(u.shop_scope,shop)) throw new KolError(denied);
  const named=await env.DB.prepare("SELECT 1 FROM sqlite_schema WHERE type='view' AND name='kol_creator_names'").first();
  // 改名前的入口沿用当前归属，旧名不能重新成为所有人可见的线索。
  const handle=named?(await env.DB.prepare(`SELECT c.handle FROM creators c JOIN kol_creator_names n ON n.creator_id=c.id
    WHERE n.handle=?`).bind(key).first<string>('handle')??key):key;
  const r=await env.DB.prepare(`SELECT s.id shop_id,? handle,c.id creator_id,COALESCE(q.owner_id,c.owner_user_id) owner_id,
    q.followup_id,q.revision,COALESCE(q.state,'open') state,q.due,q.next_at,q.next_step,COALESCE(q.fresh,0) fresh,
    q.signal,q.reply_key,q.sample_key,q.unread_key FROM shops s
    LEFT JOIN creators c ON c.handle=? LEFT JOIN kol_follow_queue q ON q.shop_id=s.id AND q.handle=?
    WHERE s.id=? AND s.status='active'`).bind(handle,handle,handle,shop).first<Lead>();
  if(!r || (u.role==='bd' && r.owner_id!=null && r.owner_id!==u.id)) throw new KolError(denied);
  return r;
}

export const leadVersion=(r:Lead)=>sha256Hex(JSON.stringify([r.shop_id,r.creator_id,r.handle,r.owner_id,r.revision,r.signal]));
export async function followList(env:Env,u:SessionUser,shop:number,filter:string,q:string,page:number) {
  if(!canFollow(u)||!inShopScope(u.shop_scope,shop)) throw new KolError(denied);
  const where:Record<string,string>={
    all:'1',active:"l.state NOT IN ('done','stop')",open:"l.state='open'",waiting:"l.state IN ('creator','team')",
    overdue:"l.due<unixepoch() AND l.state NOT IN ('done','stop')",free:'l.owner_id IS NULL',revisit:"l.state='revisit'",
  };
  const pick=Object.hasOwn(where,filter)?where[filter]:where.active;
  const pattern='%'+q.replace(/^@/,'').slice(0,60)+'%';
  return (await env.DB.prepare(`SELECT l.*,u.display_name owner,s.name shop,t.summary,t.product,t.project_id,t.collab_id,
    COUNT(*) OVER() total FROM kol_follow_queue l JOIN shops s ON s.id=l.shop_id AND s.status='active'
    LEFT JOIN users u ON u.id=l.owner_id
    LEFT JOIN kol_touchpoints t ON t.id=(SELECT MAX(x.id) FROM kol_touchpoints x WHERE x.followup_id=l.followup_id AND x.kind<>'transfer')
    WHERE l.shop_id=? AND (? OR l.owner_id IS NULL OR l.owner_id=?) AND (${pick})
      AND (l.handle LIKE ? OR t.product LIKE ? OR u.display_name LIKE ? OR EXISTS(SELECT 1 FROM kol_projects p WHERE p.id=t.project_id AND p.name LIKE ?))
    ORDER BY l.due IS NULL,l.due,l.handle LIMIT 40 OFFSET ?`)
    .bind(shop,Number(u.role!=='bd'),u.id,pattern,pattern,pattern,pattern,Math.max(0,page-1)*40)
    .all<Lead & {owner:string|null;shop:string;total:number;summary:string|null;product:string|null}>()).results;
}

function numberOf(v:string,limit=Number.MAX_SAFE_INTEGER) {
  if(!v) return null;
  if(!/^\d+$/.test(v)||!Number.isSafeInteger(+v)||+v>limit) throw new KolError(invalid);
  return +v;
}
function when(value:string) {
  if(!value) return null;
  const date=Date.parse(value+':00+07:00')/1000;
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)||!(date>now()) ||
    new Date((date+25200)*1000).toISOString().slice(0,16)!==value) throw new KolError(invalid);
  return date;
}

export async function saveFollowup(env:Env,u:SessionUser,shop:number,input:string,form:Record<string,unknown>) {
  const r=await leadFor(env,u,shop,input);
  if(form.version!==await leadVersion(r)) throw new KolError(stale);
  const val=(k:string)=>String(form[k]??'').trim();
  const kind=val('kind'),channel=val('channel'),state=val('state');
  const summary=val('summary'),step=val('step'),reason=val('reason'),proof=val('proof'),product=val('product');
  const next=when(val('next'));
  if(!['note','reply','first','counter','final','lost'].includes(kind) ||
    !['tiktok','whatsapp','email','other'].includes(channel)||!['open','creator','team','done','stop'].includes(state)||
    !summary||summary.length>500||step.length>180||proof.length>180||reason.length>250||product.length>140 ||
    (['creator','team','open'].includes(state)&&(!next||!step)) || (next!=null&&!step) ||
    (state==='stop' && (next!=null||!reason)) || (kind==='lost'&&!reason) ||
    (proof && val('consent')!=='1')) throw new KolError(invalid);
  const pricing=['first','counter','final'].includes(kind);
  const amount=numberOf(val('amount'),9e12),tax=numberOf(val('tax'),9e12);
  const videos=numberOf(val('videos'),500),minutes=numberOf(val('minutes'),100000);
  const basis=val('basis')||'unknown',raw=val('raw')||'unknown',ad=val('ad')||'unknown';
  if(pricing ? (amount===null || (!videos&&!minutes) || (basis==='inclusive'&&tax!=null&&tax>amount)
    || !['inclusive','extra','unknown'].includes(basis) || ![raw,ad].every(v=>['yes','no','unknown'].includes(v)))
    : [amount,tax,videos,minutes].some(n=>n!=null)) throw new KolError(invalid);
  const collab=numberOf(val('collab')),project=numberOf(val('project'));
  if(collab!==null && !await env.DB.prepare(`SELECT 1 FROM kol_collabs WHERE id=? AND shop_id=? AND creator_id=?
      AND (? OR bd_user_id=?) AND (? IS NULL OR project_id=?)`)
      .bind(collab,shop,r.creator_id,Number(u.role!=='bd'),u.id,project,project).first()) throw new KolError(denied);
  if(project!==null && !await env.DB.prepare('SELECT 1 FROM kol_projects WHERE id=? AND (shop_id=? OR shop_id IS NULL)')
    .bind(project,shop).first()) throw new KolError(denied);
  const owner=r.owner_id??(u.role==='bd'?u.id:null);
  const t=now(),token=crypto.randomUUID();
  try {
    await env.DB.batch([
      // 首次由人保存才把未入库达人登记为线索。与认领和进展一起提交，不绕过名单审核。
      env.DB.prepare(`INSERT INTO creators(handle,source,owner_user_id,created_at,updated_at)
        SELECT ?,?,?,?,? WHERE ? IS NULL`).bind(r.handle,r.signal?'inbound':'bd',owner,t,t,r.creator_id),
      // 仅领用已查看的版本；期间有新回复时旧游标会使任务自动重新出现。
      env.DB.prepare(`INSERT INTO kol_followups(shop_id,creator_id,handle,owner_id,state,next_step,next_at,seen,revision,created_at,updated_at)
        SELECT ?,(SELECT id FROM creators WHERE handle=?),?,?,?,?,?,?,?,?,? WHERE (? IS NULL OR (SELECT id FROM creators WHERE handle=?) IS ?)
          AND (? OR NOT EXISTS(SELECT 1 FROM creators WHERE id=? AND owner_user_id IS NOT NULL AND owner_user_id<>?))
          AND (? IS NULL OR EXISTS(SELECT 1 FROM kol_collabs WHERE id=? AND shop_id=? AND creator_id=? AND (? OR bd_user_id=?)))
        ON CONFLICT DO UPDATE SET handle=excluded.handle,creator_id=excluded.creator_id,owner_id=excluded.owner_id,
          state=excluded.state,next_step=excluded.next_step,next_at=excluded.next_at,seen=excluded.seen,
          revision=excluded.revision,updated_at=excluded.updated_at
        WHERE kol_followups.id IS ? AND kol_followups.revision IS ?
          AND (kol_followups.creator_id IS NULL OR kol_followups.creator_id=excluded.creator_id)`)
        .bind(shop,r.handle,r.handle,owner,state,step||null,next,r.signal,token,t,t,r.creator_id,r.handle,r.creator_id,
          Number(u.role!=='bd'),r.creator_id,u.id,collab,collab,shop,r.creator_id,Number(u.role!=='bd'),u.id,r.followup_id,r.revision),
      env.DB.prepare(`INSERT INTO kol_touchpoints(followup_id,user_id,at,kind,summary,channel,collab_id,project_id,product,proof_ref,
        round_no,amount_minor,tax_basis,tax_minor,videos,live_minutes,raw_rights,ad_rights,reason,state,next_step,next_at,revision)
        VALUES((SELECT id FROM kol_followups WHERE revision=?),?,?,?,?,?,?,?,?,?,
          CASE WHEN ? THEN 1+(SELECT COUNT(*) FROM kol_touchpoints WHERE followup_id=? AND collab_id IS ? AND round_no IS NOT NULL) END,
          ?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(token,u.id,t,kind,summary,channel,collab,project,product||null,proof||null,Number(pricing),r.followup_id,collab,
          amount===null?null:amount*100,pricing?basis:null,tax===null?null:tax*100,videos,minutes,pricing?raw:null,pricing?ad:null,
          reason||null,state,step||null,next,token),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
        SELECT ?,'user',?,'kol.follow.save',CAST(id AS TEXT),shop_id,? FROM kol_followups WHERE revision=?`)
        .bind(t,String(u.id),JSON.stringify({kind,state,owner,collab,next}),token),
    ]);
  } catch { throw new KolError(stale); }
}

export async function leadContext(env:Env,u:SessionUser,r:Lead,offset=0) {
  const latest=await leadFor(env,u,r.shop_id,r.handle);
  if(r.owner_id!==latest.owner_id || r.creator_id!==latest.creator_id || r.followup_id!==latest.followup_id) throw new KolError(stale);
  const {shop_id:s,creator_id:id,handle:h,followup_id:f}=latest;
  const features=await env.DB.prepare("SELECT name FROM sqlite_schema WHERE name IN ('kol_outreach_history','kol_creator_accounts')").all<{name:string}>();
  const verified=features.results.some(x=>x.name==='kol_outreach_history');
  const accounts=features.results.some(x=>x.name==='kol_creator_accounts');
  const match=accounts?`UNION ALL SELECT creator_id FROM kol_creator_accounts a
    WHERE a.shop_id=s.shop_id AND a.open_id=s.creator_open_id`:'';
  const history=verified?`SELECT batch_id,kind,origin_kind,origin_tpl,version_key,products,status,sent_at,amended
    FROM kol_outreach_history WHERE shop_id=? AND handle=? AND status<>'pending' ORDER BY batch_id DESC LIMIT 50`:
    `SELECT b.id batch_id,b.kind,i.status,i.sent_at,json_extract(CASE WHEN json_valid(b.params_json) THEN b.params_json END,'$.products') products
    FROM outreach_items i JOIN outreach_batches b ON b.id=i.batch_id WHERE b.shop_id=? AND i.handle=? AND i.status<>'pending'
    ORDER BY b.id DESC LIMIT 50`;
  return (await env.DB.batch([
    env.DB.prepare(`SELECT t.*,u.display_name who,p.name project FROM kol_touchpoints t JOIN users u ON u.id=t.user_id
      LEFT JOIN kol_projects p ON p.id=t.project_id WHERE t.followup_id=? ORDER BY t.id DESC LIMIT 41 OFFSET ?`).bind(f,offset),
    env.DB.prepare(`SELECT id,stage,kind,project_id FROM kol_collabs WHERE creator_id=? AND shop_id=? AND (? OR bd_user_id=?) ORDER BY id DESC LIMIT 100`)
      .bind(id,s,Number(u.role!=='bd'),u.id),
    env.DB.prepare('SELECT id,name FROM kol_projects WHERE shop_id IS NULL OR shop_id=? ORDER BY id DESC LIMIT 150').bind(s),
    env.DB.prepare(`SELECT id FROM kol_conversations WHERE shop_id=? AND (creator_id=? OR (creator_id IS NULL AND username=?))
      ORDER BY synced_at DESC LIMIT 5`).bind(s,id,h),
    env.DB.prepare(`SELECT s.id,s.status,s.product_title,s.product_id,s.sku_id,s.first_seen_at FROM kol_samples s WHERE s.shop_id=?1
      AND (s.creator_id=?2 OR (s.creator_id IS NULL AND s.creator_username=?3))
      AND (?4 OR (s.collab_id IS NULL AND (s.source<>'manual' OR COALESCE(
          (SELECT owner_user_id FROM creators WHERE id=?2),s.reviewed_by)=?5)
        AND NOT EXISTS(SELECT 1 FROM creators r WHERE r.owner_user_id<>?5 AND r.id IN (
          SELECT ?2 UNION ALL SELECT id FROM creators WHERE open_id=s.creator_open_id ${match})))
        OR EXISTS(SELECT 1 FROM kol_collabs k WHERE k.id=s.collab_id AND k.shop_id=s.shop_id
          AND k.creator_id=?2 AND k.bd_user_id=?5))
      ORDER BY s.first_seen_at DESC,s.id LIMIT 10`).bind(s,id,h,Number(u.role!=='bd'),u.id),
    env.DB.prepare(history).bind(s,h),
  ])).map(x=>x.results as any[]);
}
