import {requireTZ,tzAccount,tzArgs} from './tz';
import { jakartaDay,now,type Env,type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { canActAs,canOperate } from './rules';
import { KolError,type Collab } from './service';

interface State {
  id:number;shop_id:number;bd_user_id:number|null;koc_mode:'choose'|'sample'|'self'|'waived'|null;koc_days:number|null;
  koc_receipt:number|null;koc_next:string|null;koc_disposition:string|null;koc_revision:string|null;
  plan_id:number|null;plan_status:string|null;sample_id:string|null;blocker:'choose'|'return'|'plan'|'wait'|null;
  comment:string|null;stage:string;handle:string;bd:string|null;due?:string|null;received?:number|null;
}
const stale='寄样状态已变化，请刷新后再操作';
const rule='请核对寄样约定、签收日期、出片期限和跟进原因';
const manager='豁免或停止复投需主管确认';
const current=`SELECT g.*,c.stage,r.handle,b.display_name bd,
  (SELECT a.comment FROM kol_approvals a WHERE a.step='sample' AND a.collab_id=g.id AND a.ref_id=g.plan_id AND a.status='rejected' ORDER BY a.id DESC LIMIT 1) comment
  FROM kol_koc_gate g JOIN kol_collabs c ON c.id=g.id JOIN creators r ON r.id=c.creator_id LEFT JOIN users b ON b.id=g.bd_user_id`;

async function dates(env:Env,rows:State[]) {
  const selected=rows.filter(r=>r.koc_mode==='sample' || r.plan_status==='received');
  if (!selected.length) return rows;
  // 读取已确认的真实签收日，不拿平台状态变化或录入时间代替。兼容没有收件字段的旧版。
  const records=(await env.DB.prepare(`SELECT s.* FROM kol_samples s JOIN kol_collabs c ON c.id=s.collab_id AND c.shop_id=s.shop_id
    WHERE s.collab_id IN (SELECT value FROM json_each(?)) AND s.status IN ('CONTENT_PENDING','COMPLETED','OPS_COMPLETED')`)
    .bind(JSON.stringify(selected.map(x=>x.id))).all<{id:string;collab_id:number;received_at?:number|null;incident?:string|null;parent_sample?:string|null}>()).results;
  const received=new Map<number,number>(),byId=new Map(selected.map(x=>[x.id,x]));
  for (const s of records) {
    const r=byId.get(s.collab_id);
    if (!r || !s.received_at || s.incident || (r.sample_id && r.sample_id!==s.id && r.sample_id!==s.parent_sample)) continue;
    received.set(r.id,Math.max(received.get(r.id)??0,s.received_at));
  }
  for (const r of selected) {
    r.received=received.get(r.id)??r.koc_receipt;
    r.due=r.received && r.koc_days?jakartaDay(r.received+r.koc_days*86400):null;
  }
  return rows;
}

export async function kocState(env:Env,id:number) {
  const r=await env.DB.prepare(current+' WHERE g.id=?').bind(id).first<State>();
  if (!r) throw new KolError(stale);
  return (await dates(env,[r]))[0];
}

export async function checkKocSample(env:Env,id:number) {
  const r=await env.DB.prepare('SELECT blocker FROM kol_koc_gate WHERE id=?').bind(id).first<State>();
  if (r?.blocker) throw new KolError(r.blocker==='return'?'寄样计划已退回，请补提或由主管豁免':'请先确认是否自备样品，约定寄样的要先签收');
}
export const stamp=(r:State)=>[r.koc_revision??'old',r.plan_id??0,r.plan_status??'none'].join('.');

function validDay(day:string) {
  return /^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day;
}

export async function setKocTerms(env:Env,u:SessionUser,c:Collab,f:{
  action:string;reason:string;stamp:string;days?:number;date?:string
}) {
  if (!c.is_koc || !inShopScope(u.shop_scope,c.shop_id) || !canOperate(u,c.bd_user_id)) throw new KolError('没有权限');
  const r=await kocState(env,c.id);
  if (r.stage!=='content' || r.shop_id!==c.shop_id || r.bd_user_id!==c.bd_user_id || f.stamp!==stamp(r)) throw new KolError(stale);
  const t=now(),today=jakartaDay(t)!,day=f.date??'',reason=f.reason.trim().slice(0,500);
  if (!reason) throw new KolError(rule);
  let mode=r.koc_mode,days=r.koc_days,receipt=r.koc_receipt,next=r.koc_next,outcome=r.koc_disposition;
  switch (f.action) {
    case 'self':
      if (r.plan_id || r.koc_receipt || r.koc_mode==='sample' || r.koc_mode==='waived') throw new KolError(stale);
      mode='self'; days=null; break;
    case 'sample':
      if (!Number.isInteger(f.days) || (f.days??0)<1 || (f.days??0)>365 || (r.received && r.koc_days && !canActAs(u,'supervisor')))
        throw new KolError(rule);
      mode='sample'; days=f.days!; break;
    case 'receipt':
      if (mode!=='sample' || r.received || !validDay(day) || day>today ||
        (r.plan_status && r.plan_status!=='received')) throw new KolError(rule);
      if (!r.plan_id && !await env.DB.prepare(`SELECT 1 FROM kol_samples WHERE collab_id=? AND shop_id=?
        AND status IN ('CONTENT_PENDING','COMPLETED','OPS_COMPLETED')`).bind(c.id,c.shop_id).first()) throw new KolError(stale);
      receipt=Date.parse(day+'T00:00:00+07:00')/1000; break;
    case 'chase':
      if (!validDay(day) || day<today) throw new KolError(rule);
      outcome='chase'; next=day; break;
    case 'waive':
    case 'stop':
      if (!canActAs(u,'supervisor')) throw new KolError(manager);
      if (f.action==='waive') {
        if (r.blocker==='wait') throw new KolError(stale);
        await requireTZ(env,u,c.shop_id);
        mode='waived'; outcome='waive';
      } else outcome='stop';
      next=null; break;
    default:throw new KolError(rule);
  }
  const token=crypto.randomUUID();
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
        VALUES((SELECT g.id FROM kol_koc_gate g JOIN kol_collabs c ON c.id=g.id WHERE g.id=? AND g.shop_id=?
          AND g.bd_user_id IS ? AND c.stage='content' AND g.koc_revision IS ? AND g.plan_id IS ? AND g.plan_status IS ?
          ${f.action==='waive'?'AND '+tzAccount:''}),
          ?,?,?,?)`).bind(r.id,r.shop_id,r.bd_user_id,r.koc_revision,r.plan_id,r.plan_status,...(f.action==='waive'?tzArgs(u,c.shop_id):[]),t,u.id,
            'koc_'+f.action,`KOC · ${f.action} · ${day||days||'—'} · ${reason}`),
      env.DB.prepare(`UPDATE kol_collabs SET koc_mode=?,koc_days=?,koc_receipt=?,koc_next=?,koc_disposition=?,koc_revision=?,updated_at=? WHERE id=?`)
        .bind(mode,days,receipt,next,outcome,token,t,c.id),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,before_json,after_json)
        VALUES(?,'user',?,?,?,?,?,?)`).bind(t,String(u.id),'kol.koc.'+f.action,String(c.id),c.shop_id,
          JSON.stringify({mode:r.koc_mode,days:r.koc_days,receipt:r.koc_receipt,next:r.koc_next,outcome:r.koc_disposition}),
          JSON.stringify({mode,days,receipt,next,outcome,reason})),
    ]);
  } catch { throw new KolError(stale); }
}

export async function kocDue(env:Env,u?:SessionUser) {
  const today=jakartaDay(now())!;
  if (u && !['admin','supervisor','bd'].includes(u.role)) return [];
  const w=["c.stage='content'","IFNULL(g.koc_disposition,'') NOT IN ('waive','stop')","(g.koc_next IS NULL OR g.koc_next<=?)"];
  const args:(string|number)[]=[today];
  if (u && u.shop_scope!=='*') {w.push('g.shop_id IN (SELECT value FROM json_each(?))');args.push(JSON.stringify(u.shop_scope.split(',').map(Number)));}
  if (u?.role==='bd') {w.push('g.bd_user_id=?');args.push(u.id);}
  const rows=(await env.DB.prepare(current+' WHERE '+w.join(' AND ')).bind(...args).all<State>()).results;
  return (await dates(env,rows)).filter(x=>x.blocker==='return'||x.blocker==='choose'||x.blocker==='plan'||
    x.koc_next || (x.due && x.due<=today) || (!x.received && x.plan_status==='received' && x.koc_mode==='sample'));
}
