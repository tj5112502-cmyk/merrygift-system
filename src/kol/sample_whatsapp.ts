import {now,type Env,type SessionUser} from '../env';
import {encryptString,decryptString} from '../lib/crypto';
import {normWa} from './contact';
import {KolError} from './service';
import {progressKey,progressFor,sampleAccess,type Sample} from './koc_samples';

export type WhatsAppInput={state:unknown;phone?:unknown};
export type WhatsAppState='reached'|'unreached';
export type WhatsAppRecord={state:WhatsAppState|null;revision:string|null;updated_at:number|null};
const invalid='请逐人标记 WhatsApp，已联系到需填写有效号码';
const denied='联系记录已变化或没有权限，请重新核对';

export function checkWhatsApp(choice?:WhatsAppInput) {
  if(!choice||typeof (choice.phone??'')!=='string') throw new KolError(invalid);
  const raw=String(choice.phone??'').trim();
  if(choice.state==='unreached'&&!raw) return {state:choice.state,phone:null};
  if(choice.state==='reached'&&raw.length<=48&&/^\+?[\d ()-]+$/.test(raw)&&/[1-9]/.test(raw)) {
    const phone=normWa(raw);
    if(phone && /^[1-9]\d{8,14}$/.test(phone)) return {state:choice.state,phone};
  }
  throw new KolError(invalid);
}

// 和当前页的店铺绑定，即使账号同时管理多店，也不能把不同店铺的申请拼成一批。
export function sameBatchShop(fields:Record<string,unknown>) {
  const shop=fields.shop,ids=Array.isArray(fields.ids)?fields.ids:[fields.ids];
  return typeof shop==='string' && /^[1-9]\d*$/.test(shop) && Number.isSafeInteger(Number(shop))
    && ids.length>0 && ids.length<=50 && ids.every(pair=>typeof pair==='string' && pair.startsWith(shop+':'));
}

// 先整批校验再开始调用平台。键带店铺和申请 ID，避免未勾选行、排序或同号跨店串号。
export function checkApprovalBatch(fields:Record<string,unknown>) {
  const ids=Array.isArray(fields.ids)?fields.ids:[fields.ids];
  if(!sameBatchShop(fields))throw new KolError(invalid);
  const seen=new Set<string>();
  return ids.map(pair=>{
    if(typeof pair!=='string'||!/^[1-9]\d*:[\w-]{1,64}(?::[\w-]{1,100})?$/.test(pair)) throw new KolError(invalid);
    const [store,id,token='']=pair.split(':'),shop=Number(store),key=store+':'+id;
    if(!Number.isSafeInteger(shop)||seen.has(key)) throw new KolError(invalid);
    seen.add(key);
    const contact={state:fields['wa:'+key],phone:fields['phone:'+key]};
    checkWhatsApp(contact);
    return {shop,id,token,contact};
  });
}

const actor='SELECT id FROM users WHERE id=? AND active=1 AND COALESCE(role_ext,role)=? AND shop_scope=?';
const identity=(u:SessionUser)=>[u.id,u.role,u.shop_scope];
const encode=async(env:Env,choice?:WhatsAppInput)=>{
  const {state,phone}=checkWhatsApp(choice);
  return {state,encrypted:phone?await encryptString(env.MASTER_KEY,phone):null};
};

// 在领取事务中先保存，平台超时也保留本次标记。主管核实仍待审并解锁时清除暂存。
// 审计和 UI 都不接触密文。号码不覆盖全局通讯录或其他店的旧号码。
export async function claimWhatsApp(env:Env,u:SessionUser,shop:number,id:string,choice?:WhatsAppInput) {
  const {state,encrypted}=await encode(env,choice);
  return env.DB.prepare(`INSERT INTO kol_sample_whatsapp(shop_id,sample_id,state,phone_enc,updated_at,updated_by,revision)
    VALUES(?,?,?,?,?,(${actor}),?)`).bind(shop,id,state,encrypted,now(),...identity(u),crypto.randomUUID());
}

// 只把明确同意或实际已寄出的记录纳入补录。不能从已有号码推断这次联系结果。
export const waEligible=`s.status NOT IN ('PENDING','REJECT_CANCELLED') AND
  (s.status IN ('AWAITING_SHIPMENT','SHIPPED','CONTENT_PENDING','COMPLETED','OPS_COMPLETED')
  OR s.dispatched_at IS NOT NULL OR s.shipped_seen_at IS NOT NULL
  OR (s.review_intent='approve' AND s.reviewed_at IS NOT NULL))`;
export const waJoin='LEFT JOIN kol_sample_whatsapp w ON w.shop_id=s.shop_id AND w.sample_id=s.id';
export const waStates=['missing','reached','unreached'] as const;
export type ContactFilter=typeof waStates[number];

// 叠加 sampleAccess。同名只用于限制，不用来开放号码。无明确归属的历史公海记录在首次登记后归登记人。
export function waScope(u:SessionUser,assigned=true) {
  if(u.role!=='bd') return {sql:waEligible,args:[]};
  return {sql:`${waEligible} AND NOT EXISTS(
      SELECT 1 FROM kol_sample_progress_cache p WHERE ${progressKey} AND ${progressFor(assigned)}<>?)
    AND IFNULL(COALESCE(
      (SELECT k.bd_user_id FROM kol_collabs k WHERE k.id=s.collab_id AND k.shop_id=s.shop_id),
      (SELECT c.owner_user_id FROM creators c WHERE c.id=COALESCE(s.creator_id,
        (SELECT a.creator_id FROM kol_creator_accounts a WHERE a.shop_id=s.shop_id AND a.open_id=s.creator_open_id))),
      ${assigned?'s.assigned_bd_id,':''}w.updated_by,s.reviewed_by)=?,1)`,args:[u.id,u.id]};
}

async function access(env:Env,u:SessionUser,s:Sample) {
  const {conditions,args}=await sampleAccess(env,u,s.shop_id);
  const scope=waScope(u);
  const query=`FROM kol_samples s ${waJoin} WHERE s.shop_id=? AND s.id=? AND ${conditions.join(' AND ')}
    AND ${scope.sql} AND EXISTS(${actor})`;
  return {query,params:[s.shop_id,s.id,...args,...scope.args,...identity(u)]};
}

export async function whatsAppStatus(env:Env,u:SessionUser,s:Sample) {
  const {query,params}=await access(env,u,s);
  return env.DB.prepare(`SELECT w.state,w.revision,w.updated_at ${query}`).bind(...params).first<WhatsAppRecord>();
}

function audit(env:Env,u:SessionUser,s:Sample) {
  return env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id)
    VALUES(CASE WHEN changes()=1 THEN unixepoch() END,'user',?,'kol.sample.whatsapp.edit',?,?)`)
    .bind(String(u.id),s.id,s.shop_id);
}

export async function saveWhatsApp(env:Env,u:SessionUser,s:Sample,revision:string,choice:WhatsAppInput) {
  const {state,encrypted}=await encode(env,choice);
  const {query,params}=await access(env,u,s);
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO kol_sample_whatsapp(shop_id,sample_id,state,phone_enc,updated_by,updated_at,revision)
        SELECT s.shop_id,s.id,?,?,?,unixepoch(),? ${query} AND COALESCE(w.revision,'')=?
          AND s.creator_username IS ? AND s.creator_id IS ? AND s.creator_open_id IS ? AND s.collab_id IS ?
        ON CONFLICT(shop_id,sample_id) DO UPDATE SET state=excluded.state,phone_enc=excluded.phone_enc,
          updated_by=excluded.updated_by,updated_at=excluded.updated_at,revision=excluded.revision`)
        .bind(state,encrypted,u.id,crypto.randomUUID(),...params,revision,s.creator_username,s.creator_id,s.creator_open_id,s.collab_id),
      audit(env,u,s),
    ]);
  } catch {throw new KolError(denied);}
}

export async function revealWhatsApp(env:Env,u:SessionUser,s:Sample,revision:string) {
  const {query,params}=await access(env,u,s);
  const guard=`${query} AND w.state='reached' AND w.revision=?`;
  const [,result]=await env.DB.batch<{phone_enc:string}>([
    env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id)
      SELECT unixepoch(),'user',?,'kol.sample.whatsapp.view',s.id,s.shop_id ${guard}`).bind(String(u.id),...params,revision),
    env.DB.prepare(`SELECT w.phone_enc ${guard}`).bind(...params,revision),
  ]);
  const enc=result.results[0]?.phone_enc;
  if(typeof enc!=='string') throw new KolError(denied);
  const phone=await decryptString(env.MASTER_KEY,enc);
  if(!/^[1-9]\d{8,14}$/.test(phone)) throw new KolError(denied);
  return phone;
}
