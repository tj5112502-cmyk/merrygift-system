import {requireTZ,tzAccount,tzArgs} from './tz';
import {publishSlots,validSlot} from './commercial';
import {sha256Hex} from '../lib/crypto';
import { now, type Env, type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { approverRoles, canActAs, canOperate } from './rules';
import { getCollab, KolError, type Collab } from './service';

export interface ChangeForm {
  kind:'quote'|'cancel'|'delivery';
  quote_minor?:number|null;
  gross_minor?:number|null;
  repair_total?:number; // 仅限已验收的原合同，传入操作者看到的节点合计
  delivery_date?:string|null;
  slots?:string[];
  reason:string;
}
type Node = [id:number,status:string,amount:number,bp:number|null,proof:string|null,paidAt:number|null];
interface Plan {
  repair?:boolean;
  before:string; paid:number; gross:number|null; balance:number|null;
  changes:{id:number;old:number;amount:number}[];
}

const pendingTZ='改价或改期需要 TZ 本人先确认本版变更';
const clash = '变更依据已变化，请刷新核对或退回重提';
const locked = '先处理审批、核对已批未付节点和凭证，再申请改价或解约';
const mismatch = '无法分摊剩余款，请先核对退款、抵扣或付款计划';
const ledger = `(SELECT json_group_array(json_array(id,status,amount_minor,percent_bp,proof_key,paid_at))
  FROM (SELECT * FROM kol_payments WHERE collab_id=c.id ORDER BY seq,id))`;
// 付款、税前/含税金额、交付日、负责人和阶段均参与提交与投票时的比较。比较由写事务执行。
const fingerprint = `json_array(c.shop_id,c.stage,c.bd_user_id,c.quote_minor,c.gross_minor,c.delivery_date,c.is_koc,json(${ledger}))`;
async function snapshot(env:Env,c:Collab) {
  const before=await env.DB.prepare(`SELECT ${fingerprint} AS basis FROM kol_collabs c WHERE c.id=?`).bind(c.id).first<string>('basis');
  if (!before) throw new KolError(clash);
  const [shop,stage,owner,quote,gross,day,koc,nodes]=JSON.parse(before);
  if (shop!==c.shop_id || stage!==c.stage || owner!==c.bd_user_id || quote!==c.quote_minor ||
      gross!==(c.gross_minor??null) || day!==c.delivery_date || koc!==c.is_koc) throw new KolError(clash);
  return {before,nodes:nodes as Node[]};
}

function propose(c:Collab,f:ChangeForm,before:string,nodes:Node[]):Plan {
  const paid=nodes.reduce((s,[,status,amt])=>s+(status==='paid'?amt:0),0);
  const plan:Plan={before,paid,gross:null,balance:null,changes:[]};
  if (c.stage==='accepted' || f.repair_total!=null) {
    const total=nodes.reduce((s,[,,amount])=>s+amount,0);
    if (c.stage!=='accepted' || f.kind!=='quote' || !Number.isSafeInteger(total) || total!==f.repair_total ||
        total===c.gross_minor || f.quote_minor!==c.quote_minor || f.gross_minor!==c.gross_minor ||
        !f.reason.trim() || nodes.some(([,s,amount])=>s==='paid' && (!Number.isSafeInteger(amount) || amount<=0)))
      throw new KolError(clash);
    plan.repair=true;
  }
  if (f.kind==='delivery') {
    const day=f.delivery_date??'';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) ||
        new Date(day).toISOString().slice(0,10)!==day) throw new KolError('请填写新的交付日期');
    return plan;
  }
  if (nodes.some(([,s,,,proof,paidAt])=>s!=='paid' && (s!=='waiting' || proof || paidAt))) throw new KolError(locked);
  if (f.kind==='cancel') return plan;
  const quote=f.quote_minor, gross=f.gross_minor;
  if (!quote || quote<=0 || !Number.isSafeInteger(quote)) throw new KolError('请填写新的税前报价');
  if (!gross || gross<quote || !Number.isSafeInteger(gross)) throw new KolError('请填写不低于税前报价的新含税总额');
  if (c.is_koc || c.stage==='negotiating') throw new KolError('签约前直接在合同要点里改报价');
  const rest=gross-paid;
  const waiting=nodes.filter(([,s])=>s==='waiting');
  if (!Number.isSafeInteger(paid) || paid<0 || rest<0 || (rest>0)!==!!waiting.length) throw new KolError(mismatch);
  plan.gross=gross;
  plan.balance=rest;
  // 固定已付款。余款只按待付项内部的权重分配，累计四舍五入，最后一项收齐尾差。
  const weights=waiting.map(([,,,bp])=>{
    if (!bp || !Number.isSafeInteger(bp) || bp<0) throw new KolError(mismatch);
    return BigInt(bp);
  });
  const total=weights.reduce((s,v)=>s+v,0n);
  let sum=0n, assigned=0;
  for (const [i,[id,,old]] of waiting.entries()) {
    sum+=weights[i];
    const until=Number((BigInt(rest)*sum+total/2n)/total);
    if (until<=assigned) throw new KolError(mismatch);
    plan.changes.push({id,old,amount:until-assigned});
    assigned=until;
  }
  return plan;
}

function audit(env:Env,u:SessionUser,c:Collab,action:string,info:object) {
  return env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
    VALUES(?,'user',?,?,?,?,?)`).bind(now(),String(u.id),action,String(c.id),c.shop_id,JSON.stringify(info));
}

async function commit(env:Env,stmts:D1PreparedStatement[]) {
  try { return await env.DB.batch(stmts); }
  catch { throw new KolError(clash); }
}

// 已发布的视频保留原排期，待发布的可以逐条改。提交和最后审批都在写事务重查。
const unposted=(value:string)=>`NOT EXISTS(SELECT 1 FROM kol_deliverables d WHERE d.collab_id=c.id AND d.status<>'pending'
  AND json_extract(c.publish_plan,'$['||(d.seq-1)||']') IS NOT json_extract(${value},'$['||(d.seq-1)||']'))`;
export const changeStamp=(basis:string)=>sha256Hex(basis);
export async function checkChange(env:Env,u:SessionUser,c:Collab,id:number,stamp:string,choice:string,reason:string){
  if(u.role==='bd'&&u.id!==c.bd_user_id)throw new KolError('没有权限');
  await requireTZ(env,u,c.shop_id);
  const approve=choice==='approve',note=reason.trim();
  if(!['approve','return'].includes(choice)||note.length>500)throw new KolError(clash);
  if(!approve&&!note)throw new KolError('退回必须填写意见');
  const basis=await env.DB.prepare('SELECT basis FROM kol_change_tz WHERE collab_id=? AND id=? AND tz_wait=1').bind(c.id,id).first<string>('basis');
  if(!basis||await changeStamp(basis)!==stamp)throw new KolError(clash);
  const t=now();
  await commit(env,[
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text,tz_record)
      VALUES((SELECT c.id FROM kol_collabs c JOIN kol_changes ch ON ch.collab_id=c.id JOIN kol_change_tz g ON g.id=ch.id
        WHERE c.id=? AND c.shop_id=? AND c.bd_user_id IS ? AND ch.id=? AND g.tz_wait=1 AND g.basis=? AND ${tzAccount}
          AND (?=0 OR (g.tz_by IS NULL AND json_extract(ch.plan_json,'$.before')=${fingerprint} AND
            (ch.new_publish_plan IS NULL OR ${unposted('ch.new_publish_plan')})))),?,?,'tz_change',?,?)`)
      .bind(c.id,c.shop_id,c.bd_user_id,id,basis,...tzArgs(u,c.shop_id),+approve,t,u.id,`TZ · #${id} · ${choice} · ${note}`,JSON.stringify({id,choice,basis})),
    env.DB.prepare(`UPDATE kol_changes SET tz_by=?,tz_at=?,tz_note=?,tz_basis=?,status=?,decided_at=? WHERE id=? AND collab_id=?`)
      .bind(u.id,t,note||null,basis,approve?'pending':'rejected',approve?null:t,id,c.id),
    ...(!approve?[env.DB.prepare(`UPDATE kol_approvals SET status='void' WHERE collab_id=? AND ref_id=? AND step='change' AND status='pending'`)
      .bind(c.id,id)]:[]),
    audit(env,u,c,'kol.tz.change',{id,choice,stamp}),
  ]);
}

export async function openChange(env:Env,u:SessionUser,c:Collab,f:ChangeForm) {
  if (!inShopScope(u.shop_scope,c.shop_id) || !canOperate(u,c.bd_user_id)) throw new KolError('没有权限');
  if (!['contracted','invited','content','published','negotiating','accepted'].includes(c.stage) ||
    !['quote','delivery','cancel'].includes(f.kind) || (c.stage==='negotiating' && f.kind!=='cancel')) throw new KolError(clash);
  if (await env.DB.prepare("SELECT 1 FROM kol_changes WHERE collab_id=? AND status='pending'").bind(c.id).first())
    throw new KolError('已有一个变更在审批中，处理完再提');
  const {before,nodes}=await snapshot(env,c);
  const slots=publishSlots(c.publish_plan);
  let next:string|null=null;
  if(f.kind==='delivery'&&slots.length){
    if(f.slots?.length!==slots.length||!f.slots.every(validSlot)||f.slots.every((x,i)=>x===slots[i]))throw new KolError(clash);
    next=JSON.stringify(f.slots);
    f={...f,delivery_date:f.slots.slice().sort().at(-1)!.slice(0,10)};
  }
  const plan=propose(c,f,before,nodes);
  const quote=f.kind==='quote'?f.quote_minor!:null;
  const day=f.kind==='delivery'?f.delivery_date!:null;
  const old=quote?String(c.quote_minor??''):day?c.delivery_date:null;
  // 保留原金额所需角色。涨价跨档时再加新金额所需角色，不能借小合同绕过高档审批。
  const roles=new Set(approverRoles('change',c.quote_minor));
  if (quote && quote>(c.quote_minor??0)) for (const role of approverRoles('change',quote)) roles.add(role);
  const key=crypto.randomUUID(), t=now();
  const [created]=await commit(env,[
    env.DB.prepare(`INSERT INTO kol_changes(collab_id,kind,new_quote_minor,new_delivery_date,old_value,reason,created_by,created_at,
      new_gross_minor,plan_json,request_key,new_publish_plan)
      VALUES((SELECT c.id FROM kol_collabs c WHERE c.id=? AND ${fingerprint}=? AND c.publish_plan IS ? AND (? IS NULL OR ${unposted('?')}) AND NOT EXISTS
       (SELECT 1 FROM kol_changes WHERE collab_id=c.id AND status='pending')),?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(c.id,before,c.publish_plan??null,next,next,f.kind,quote,day,old,f.reason.trim(),u.id,t,plan.gross,JSON.stringify(plan),key,next),
    ...[...roles].map(role=>env.DB.prepare(`INSERT INTO kol_approvals(collab_id,step,ref_id,role,created_at)
      SELECT collab_id,'change',id,?,? FROM kol_changes WHERE request_key=?`).bind(role,t,key)),
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text) VALUES(?,?,?,'change',?)`)
      .bind(c.id,t,u.id,`申请${plan.repair?'核正待付计划':quote?'改报价':day?'改交付日':'取消合作'} · ${f.reason.trim()}`),
    audit(env,u,c,'kol.change.submit',{key,quote,gross:plan.gross,paid:plan.paid,balance:plan.balance,day,kind:f.kind,repair:plan.repair}),
  ]);
  return created.meta.last_row_id;
}

export async function decideChange(env:Env,u:SessionUser,a:{id:number;status:string;role:string;collab_id:number;ref_id:number},ok:boolean,note:string) {
  const c=await getCollab(env,a.collab_id);
  if (!inShopScope(u.shop_scope,c.shop_id) || !canActAs(u,a.role)) throw new KolError('没有权限');
  if (a.status!=='pending') throw new KolError('这条审批已处理或不存在');
  if ((!ok || u.role==='admin') && !note.trim()) throw new KolError('退回或代审请填写原因');
  const ch=await env.DB.prepare(`SELECT ch.*,g.tz_wait FROM kol_changes ch LEFT JOIN kol_change_tz g ON g.id=ch.id
    WHERE ch.id=? AND ch.collab_id=? AND ch.status='pending'`)
    .bind(a.ref_id,c.id).first<{id:number;tz_wait:number|null;new_publish_plan:string|null;plan_json:string|null;kind:string;created_by:number;reason:string;new_quote_minor:number|null;new_delivery_date:string|null;new_gross_minor:number|null}>();
  if (!ch || (ok && !ch.plan_json)) throw new KolError(clash);
  if(ok&&ch.tz_wait)throw new KolError(pendingTZ);
  const plan:Plan|null=ch.plan_json?JSON.parse(ch.plan_json):null;
  if (ok && (c.stage==='accepted' || plan?.repair)) {
    if (!plan?.repair || ch.created_by===u.id || ch.kind!=='quote') throw new KolError(clash);
    const {before,nodes}=await snapshot(env,c);
    const fresh=propose(c,{kind:'quote',quote_minor:ch.new_quote_minor,gross_minor:ch.new_gross_minor,
      repair_total:nodes.reduce((sum,[,,amount])=>sum+amount,0),reason:ch.reason},before,nodes);
    if (JSON.stringify(fresh)!==ch.plan_json) throw new KolError(clash);
  }
  const t=now(), passed="EXISTS (SELECT 1 FROM kol_changes WHERE id=? AND status='approved')";
  const stmts=[
    // 一次批处理内校验票、写意见、收齐各角色后才生效。过期或无版本的申请仍能退回。
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
      VALUES((SELECT c.id FROM kol_collabs c JOIN kol_changes ch ON ch.collab_id=c.id JOIN kol_approvals a
        ON a.ref_id=ch.id AND a.step='change' AND a.collab_id=c.id WHERE c.id=? AND c.shop_id=? AND ch.id=?
        AND ch.status='pending' AND a.id=? AND a.status='pending' AND a.role=?
        AND (?=0 OR (${fingerprint}=? AND ch.plan_json=? AND (ch.new_publish_plan IS NULL OR ${unposted('ch.new_publish_plan')})
          AND NOT EXISTS(SELECT 1 FROM kol_change_tz g WHERE g.id=ch.id AND g.tz_wait=1)
          AND (c.stage<>'accepted' OR (ch.created_by<>? AND ch.new_quote_minor=c.quote_minor AND ch.new_gross_minor=c.gross_minor))
          AND NOT EXISTS (SELECT 1 FROM kol_approvals b
          WHERE b.collab_id=ch.collab_id AND b.step='change' AND b.ref_id=ch.id AND b.status='approved' AND b.decided_by=?)))),
        ?,?,'approval',?)`)
      .bind(c.id,c.shop_id,ch.id,a.id,a.role,+ok,plan?.before??null,ch.plan_json,u.id,u.id,t,u.id,
        `变更 #${ch.id} ${ok?'通过':'退回'} ${note.trim()}`),
    env.DB.prepare("UPDATE kol_approvals SET status=?,decided_by=?,decided_at=?,comment=? WHERE id=?")
      .bind(ok?'approved':'rejected',u.id,t,note.trim()||null,a.id),
    env.DB.prepare(`UPDATE kol_changes SET status=?,decided_at=? WHERE id=? AND (?=0 OR NOT EXISTS
      (SELECT 1 FROM kol_approvals WHERE collab_id=kol_changes.collab_id AND step='change' AND ref_id=? AND status!='approved'))`)
      .bind(ok?'approved':'rejected',t,ch.id,+ok,ch.id),
    audit(env,u,c,'kol.approve.change',{id:ch.id,vote:a.id,ok,kind:ch.kind}),
  ];
  if (!ok) stmts.push(env.DB.prepare("UPDATE kol_approvals SET status='void' WHERE collab_id=? AND step='change' AND ref_id=? AND status='pending'")
    .bind(c.id,ch.id));
  else if (ch.kind==='quote') {
    if (!plan?.repair) stmts.push(env.DB.prepare(`UPDATE kol_collabs SET quote_minor=?,gross_minor=?,updated_at=? WHERE id=? AND ${passed}`)
      .bind(ch.new_quote_minor,ch.new_gross_minor,t,c.id,ch.id));
    stmts.push(env.DB.prepare(`UPDATE kol_payments AS p SET amount_minor=json_extract(x.value,'$.amount'),updated_at=?
      FROM json_each(?) x WHERE p.id=json_extract(x.value,'$.id') AND p.collab_id=? AND p.status='waiting' AND ${passed}`)
      .bind(t,JSON.stringify(plan!.changes),c.id,ch.id));
    if (plan?.repair) {
      // 已验收且从未触发的尾款重新进入正常审批。退回过的节点仍需补件重提。
      const due=`p.collab_id=? AND p.status=? AND p.trigger='published' AND ${passed}
        AND NOT EXISTS(SELECT 1 FROM kol_video_final_gate g WHERE g.id=p.id AND g.reason IS NOT NULL)
        AND EXISTS(SELECT 1 FROM kol_collabs c WHERE c.id=p.collab_id AND c.accepted_at IS NOT NULL)
        AND NOT EXISTS(SELECT 1 FROM kol_approvals a WHERE a.step='payment' AND a.ref_id=p.id AND a.collab_id=p.collab_id)`;
      stmts.push(env.DB.prepare(`UPDATE kol_payments AS p SET status='pending_approval' WHERE ${due}`).bind(c.id,'waiting',ch.id),
        env.DB.prepare(`INSERT INTO kol_approvals(collab_id,step,ref_id,role,created_at)
          SELECT p.collab_id,'payment',p.id,'supervisor',? FROM kol_payments p
          WHERE ${due}`).bind(t,c.id,'pending_approval',ch.id));
    }
  } else if (ch.kind==='delivery') {
    stmts.push(env.DB.prepare(`UPDATE kol_collabs SET delivery_date=?,publish_plan=COALESCE(?,publish_plan),updated_at=? WHERE id=? AND ${passed}`)
      .bind(ch.new_delivery_date,ch.new_publish_plan,t,c.id,ch.id));
  } else {
    stmts.push(env.DB.prepare(`UPDATE kol_collabs SET stage='cancelled',updated_at=? WHERE id=? AND ${passed}`).bind(t,c.id,ch.id),
      env.DB.prepare(`UPDATE kol_approvals SET status='void' WHERE collab_id=? AND status='pending' AND ${passed}`).bind(c.id,ch.id));
  }
  await commit(env,stmts);
  return (await getCollab(env,c.id)).stage;
}

// 没有发生打款且没有凭证时，主管核实后撤销放行。旧审批留存，用新的退回记录接入补件重提流程。
export async function reopenUnpaid(env:Env,u:SessionUser,c:Collab,id:number,amount:number,verified:boolean,reason:string) {
  if (!inShopScope(u.shop_scope,c.shop_id) || !canActAs(u,'supervisor')) throw new KolError('没有权限');
  if (!verified || !reason.trim()) throw new KolError('请核实尚未打款并填写撤销原因');
  const t=now();
  await commit(env,[
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
      VALUES((SELECT c.id FROM kol_collabs c JOIN kol_payments p ON p.collab_id=c.id WHERE p.id=? AND c.id=? AND c.shop_id=?
       AND c.stage IN ('contracted','invited','content','published','accepted') AND p.status='approved' AND p.amount_minor=?
       AND p.proof_key IS NULL AND p.paid_at IS NULL AND NOT EXISTS (SELECT 1 FROM kol_changes WHERE collab_id=c.id AND status='pending')),
       ?,?,'payment',?)`).bind(id,c.id,c.shop_id,amount,t,u.id,`撤销未付节点 #${id}：${reason.trim()}`),
    env.DB.prepare("UPDATE kol_payments SET status='waiting',updated_at=? WHERE id=?").bind(t,id),
    env.DB.prepare(`INSERT INTO kol_approvals(collab_id,step,ref_id,role,status,created_at,decided_at,decided_by,comment)
      VALUES(?,'payment',?,'supervisor','rejected',?,?,?,?)`).bind(c.id,id,t,t,u.id,reason.trim()),
    audit(env,u,c,'kol.payment.reopen',{id,amount}),
  ]);
}
