// 未结历史只作为基准资料。明确确认的行与系统实际数据逐项比较，严禁生成“已付”或授权。
import { now,jakartaDay,type Env,type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { sha256Hex } from '../lib/crypto';
import { KolError } from './service';

const denied='请核对项目和店铺权限';
const invalid='请按模板填写待核记录并重新预览';
const stale='核对范围或记录已变化，请刷新';
const gap='仍有差异或原件缺失，请先核实';
export const intakeRole=(u:SessionUser)=>['admin','supervisor'].includes(u.role);
const amount=(v:string)=>v==='?'?null:/^\d{1,12}(?:\.\d{1,2})?$/.test(v)?Math.round(Number(v)*100):NaN;
const day=(s:string)=>/^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
type Basis={document:string;handle:string;format:string;as_of:string;gross:number|null;paid:number|null;
  unpaid:number|null;remaining:number;purpose:string|null;expiry:string|null};
type Item=Basis&{id:number;shop_id:number;project_id:number;verified_at:number|null;void_at:number|null;collab_id:number|null};
type Check={id:number;shop_id:number;bd_user_id:number|null;stage:string;gross:number|null;paid:number;unpaid:number;
  slots:number;remaining:number;grants:string;contract_key:string|null;invoice_key:string|null;proofs:string;
  proof_gaps:number;hold:number;locked:number;available:number;updated_at:number};
type Totals={jobs:number;pending:number;unknown:number;gross:number;paid:number;unpaid:number;remaining:number;rights:number};

async function projectScope(env:Env,u:SessionUser,shop:number,project:number) {
  if(!intakeRole(u)||!Number.isSafeInteger(shop)||!Number.isSafeInteger(project)||!inShopScope(u.shop_scope,shop))
    throw new KolError(denied);
  const hit=await env.DB.prepare(`SELECT s.name shop,p.name project FROM shops s JOIN kol_projects p
    ON p.id=? AND (p.shop_id IS NULL OR p.shop_id=s.id) WHERE s.id=? AND s.status='active'`)
    .bind(project,shop).first<{shop:string;project:string}>();
  if(!hit) throw new KolError(denied);
  return hit;
}

export async function previewIntake(env:Env,u:SessionUser,shop:number,project:number,source:string) {
  if(u.role!=='admin') throw new KolError(denied);
  const names=await projectScope(env,u,shop,project);
  const lines=source.replace(/\r/g,'').trim().split('\n');
  if(!source.trim()||lines.length>25||source.length>16000) throw new KolError(invalid);
  const rows=lines.map((line,i)=>{
    const cols=line.split('\t').map(v=>v.trim());
    const [document,account,format,as_of,g,p,d,count,permit,until]=cols;
    const handle=(account||'').replace(/^@/,'').toLowerCase();
    const gross=amount(g),paid=amount(p),unpaid=amount(d);
    const purpose=permit==='-'?null:permit,expiry=until==='-'?null:until;
    const unknown=gross===null && paid===null && unpaid===null;
    const valid=cols.length===10 && /^[\w./-]{1,80}$/.test(document) && /^[\w.]{2,40}$/.test(handle)
      && ['koc','video','live'].includes(format) && day(as_of) && as_of<=jakartaDay(now())!
      && (format!=='koc'||gross===0) && (unknown || ([gross,paid,unpaid].every(Number.isSafeInteger) && paid! + unpaid! === gross))
      && /^\d{1,3}$/.test(count) && ((purpose===null && expiry===null) ||
        (purpose && ['post','ads','edit'].includes(purpose) && expiry && day(expiry) && expiry>=as_of));
    return {document,handle,format,as_of,gross,paid,unpaid,remaining:Number(count),purpose,expiry,row:i+1,state:valid?'ready':'invalid'};
  });
  const stored=(await env.DB.prepare(`SELECT document FROM kol_intake WHERE shop_id=? AND void_at IS NULL
    AND document IN (SELECT value FROM json_each(?))`).bind(shop,JSON.stringify(rows.map(r=>r.document))).all<{document:string}>()).results;
  for(const r of rows) if(r.state==='ready' && (stored.some(x=>x.document===r.document) ||
      rows.filter(x=>x.document===r.document).length>1)) r.state='duplicate';
  const stamp=await sha256Hex(JSON.stringify([u.id,shop,project,names,source.replace(/\r/g,''),rows]));
  return {names,rows,stamp};
}

function log(env:Env,u:SessionUser,shop:number,op:string,target:number,data:object) {
  return env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json) VALUES(?,'user',?,?,?,?,?)`)
    .bind(now(),String(u.id),'kol.intake.'+op,String(target),shop,JSON.stringify(data));
}
async function write(env:Env,stmt:D1PreparedStatement[]){
  try {await env.DB.batch(stmt);} catch {throw new KolError(stale);}
}

export async function saveIntake(env:Env,u:SessionUser,shop:number,project:number,source:string,stamp:string,selected:number[]) {
  const state=await previewIntake(env,u,shop,project,source);
  if(state.stamp!==stamp || !selected.length || selected.some(i=>!Number.isSafeInteger(i)||state.rows[i-1]?.state!=='ready')) throw new KolError(stale);
  const rows=state.rows.filter(r=>selected.includes(r.row));
  const statements=rows.map(r=>env.DB.prepare(`INSERT INTO kol_intake(shop_id,project_id,document,handle,format,as_of,gross,paid,unpaid,remaining,
    purpose,expiry,created_by,created_at) VALUES(?,(SELECT p.id FROM kol_projects p JOIN shops s ON s.id=?
      WHERE p.id=? AND (p.shop_id=s.id OR p.shop_id IS NULL) AND s.status='active'),?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(shop,shop,project,r.document,r.handle,r.format,r.as_of,r.gross,r.paid,r.unpaid,r.remaining,r.purpose,r.expiry,u.id,now()));
  await write(env,[...statements,log(env,u,shop,'import',project,{rows:rows.map(r=>r.row),stamp})]);
}

export async function intakeLedger(env:Env,u:SessionUser,shop:number,project:number,page:number,all=false) {
  const names=await projectScope(env,u,shop,project);
  const [totals,rows]=await Promise.all([
    env.DB.prepare('SELECT * FROM kol_intake_totals WHERE shop_id=? AND project_id=?').bind(shop,project).first<Totals>(),
    env.DB.prepare(`SELECT i.*,COUNT(*) OVER() size FROM kol_intake i WHERE i.shop_id=? AND i.project_id=?
      ${all?'':'AND i.verified_at IS NULL AND i.void_at IS NULL'}
      ORDER BY i.void_at IS NOT NULL,i.verified_at IS NOT NULL,i.id LIMIT 40 OFFSET ?`)
      .bind(shop,project,40*Math.max(0,page-1)).all<Item&{size:number}>(),
  ]);
  return {names,totals,rows:rows.results};
}

async function current(env:Env,u:SessionUser,id:number) {
  if(!Number.isSafeInteger(id)||!intakeRole(u)) throw new KolError(denied);
  const item=await env.DB.prepare('SELECT * FROM kol_intake WHERE id=?').bind(id).first<Item>();
  if(!item || !inShopScope(u.shop_scope,item.shop_id)) throw new KolError(denied);
  await projectScope(env,u,item.shop_id,item.project_id);
  return item;
}

// 核对的是旧表日期范围内、该合作与用途下的实际素材。确认后仍须按当前授权逐次检查使用。
type Grant={id:number;version:string;start:string;end:string;accounts:string;key:string|null};
function matchingGrants(alias:'i'|'kol_intake') {
  return `(SELECT json_group_array(json_object('id',a.asset_id,'version',a.grant_version,'accounts',a.accounts,
    'start',a.start_day,'end',a.end_day,'key',k.r2_key) ORDER BY a.asset_id)
    FROM kol_usage_rights a JOIN kol_assets k ON k.id=a.asset_id WHERE a.source='kol' AND a.shop_id=c.shop_id
    AND a.collab_id=c.id AND a.purpose=${alias}.purpose AND a.start_day<=${alias}.as_of AND a.end_day>=${alias}.expiry)`;
}

export async function compareIntake(env:Env,u:SessionUser,id:number,selected?:number) {
  const item=await current(env,u,id);
  const rights=item.purpose && await env.DB.prepare("SELECT 1 FROM sqlite_schema WHERE name='kol_usage_rights'").first();
  const sql=`SELECT c.id,c.shop_id,c.bd_user_id,c.stage,c.updated_at,c.contract_key,c.invoice_key,
      CASE WHEN c.is_koc=1 THEN 0 ELSE c.gross_minor END gross,
      COALESCE(SUM(CASE WHEN p.status='paid' THEN p.amount_minor END),0) paid,
      COALESCE(SUM(CASE WHEN p.status<>'paid' THEN p.amount_minor END),0) unpaid,
      COUNT(p.id) plans,COUNT(CASE WHEN p.status='paid' AND p.proof_key IS NULL THEN 1 END) proof_gaps,
      json_group_array(p.proof_key ORDER BY p.id) FILTER (WHERE p.proof_key IS NOT NULL AND p.status='paid') proofs,
      COUNT(CASE WHEN p.status='proof_submitted' THEN 1 END) hold,
      (SELECT COUNT(*) FROM kol_deliverables d WHERE d.collab_id=c.id) slots,
      (SELECT COUNT(*) FROM kol_deliverables d WHERE d.collab_id=c.id AND d.status<>'accepted') remaining,
      (SELECT COUNT(*) FROM kol_changes ch WHERE ch.collab_id=c.id AND ch.status='pending') locked,
      ${rights?matchingGrants('i'):"'[]'"} grants,
      NOT EXISTS(SELECT 1 FROM kol_intake other WHERE other.collab_id=c.id AND other.void_at IS NULL AND other.id<>i.id) available
    FROM kol_intake i JOIN creators r ON r.handle=i.handle JOIN kol_collabs c ON c.creator_id=r.id AND c.shop_id=i.shop_id
      AND c.project_id=i.project_id AND c.is_koc=(i.format='koc') AND c.kind=CASE WHEN i.format='live' THEN 'live' ELSE 'video' END
    LEFT JOIN kol_payments p ON p.collab_id=c.id WHERE i.id=? AND c.currency='IDR' AND c.stage NOT IN ('rejected','cancelled')
    GROUP BY c.id ORDER BY c.id`;
  const rows=(await env.DB.prepare(sql).bind(id).all<Check>()).results;
  const comparisons=await Promise.all(rows.map(async c=>{
    const gaps:string[]=[];
    if(!c.available) gaps.push('used');
    if(!c.bd_user_id) gaps.push('owner');
    if(c.gross==null || item.gross==null || item.gross!==c.gross || c.paid!==item.paid || c.unpaid!==item.unpaid) gaps.push('amount');
    if(c.hold||c.locked||['draft','list_review','negotiating','contract_review'].includes(c.stage)) gaps.push('hold');
    if(!c.slots||c.remaining!==item.remaining) gaps.push('delivery');
    const grants:Grant[]=JSON.parse(c.grants);
    if(item.purpose && (!grants.length || grants.some(a=>!a.key))) gaps.push('rights');
    if((item.format!=='koc' && !c.contract_key) || c.proof_gaps) gaps.push('files');
    const files=[c.contract_key,c.invoice_key,...JSON.parse(c.proofs),...grants.map(a=>a.key)].filter(Boolean) as string[];
    if(selected===c.id && !gaps.length) {
      // 仅在确认指定合作时核对 R2，标签或文件名不能代表原件存在。
      for (const name of new Set(files)) if(!(await env.RAW.head(name))?.size){gaps.push('files');break;}
    }
    const stamp=await sha256Hex(JSON.stringify([id,u.id,item,c]));
    return {c,gaps,stamp,grants:grants.map(a=>({id:a.id,version:a.version,start:a.start,end:a.end,accounts:a.accounts}))};
  }));
  return {item,comparisons};
}

export async function confirmIntake(env:Env,u:SessionUser,id:number,deal:number,stamp:string) {
  const {item,comparisons}=await compareIntake(env,u,id,deal);
  const pick=comparisons.find(x=>x.c.id===deal);
  if(item.verified_at || item.void_at || !pick || pick.stamp!==stamp) throw new KolError(stale);
  if(pick.gaps.length) throw new KolError(gap);
  const c=pick.c;
  const record={deal,owner:c.bd_user_id,gross:c.gross,paid:c.paid,unpaid:c.unpaid,remaining:c.remaining,grants:pick.grants,stamp};
  const rightsCheck=item.purpose?`AND ${matchingGrants('kol_intake')}=?`:'';
  await write(env,[
    env.DB.prepare(`UPDATE kol_intake SET verified_at=?,verified_by=?,comparison=?,
      collab_id=(SELECT c.id FROM kol_collabs c JOIN creators r ON r.id=c.creator_id
        WHERE c.id=? AND c.updated_at=? AND c.bd_user_id=? ${rightsCheck} AND c.project_id=kol_intake.project_id
        AND c.currency='IDR' AND c.is_koc=(kol_intake.format='koc')
        AND c.kind=CASE WHEN kol_intake.format='live' THEN 'live' ELSE 'video' END
        AND r.handle=kol_intake.handle AND c.shop_id=kol_intake.shop_id AND c.stage=? AND c.contract_key IS ? AND c.invoice_key IS ?
        AND (CASE WHEN c.is_koc=1 THEN 0 ELSE c.gross_minor END)=? AND NOT EXISTS(SELECT 1 FROM kol_changes ch WHERE ch.collab_id=c.id AND ch.status='pending')
        AND (SELECT COUNT(*) FROM kol_deliverables WHERE collab_id=c.id AND status<>'accepted')=?
        AND (SELECT COUNT(*) FROM kol_deliverables WHERE collab_id=c.id)=?
        AND NOT EXISTS(SELECT 1 FROM kol_payments WHERE collab_id=c.id AND (status='proof_submitted' OR (status='paid' AND proof_key IS NULL)))
        AND (SELECT COALESCE(SUM(amount_minor),0) FROM kol_payments WHERE collab_id=c.id AND status='paid')=?
        AND (SELECT COALESCE(SUM(amount_minor),0) FROM kol_payments WHERE collab_id=c.id AND status<>'paid')=?
        AND (SELECT json_group_array(proof_key ORDER BY id) FROM kol_payments WHERE collab_id=c.id AND status='paid' AND proof_key IS NOT NULL)=?)
      WHERE id=?`).bind(now(),u.id,JSON.stringify(record),deal,c.updated_at,c.bd_user_id,...(item.purpose?[c.grants]:[]),c.stage,c.contract_key,c.invoice_key,c.gross,
        c.remaining,c.slots,c.paid,c.unpaid,c.proofs,id),
    log(env,u,item.shop_id,'verify',id,record),
  ]);
}

export async function voidIntake(env:Env,u:SessionUser,id:number,reason:string) {
  const item=await current(env,u,id);
  if(u.role!=='admin' || !reason.trim() || reason.length>300 || item.void_at) throw new KolError(stale);
  await write(env,[
    env.DB.prepare('UPDATE kol_intake SET void_at=?,void_by=?,void_reason=? WHERE id=?').bind(now(),u.id,reason.trim(),id),
    log(env,u,item.shop_id,'void',id,{reason:reason.trim()}),
  ]);
}
