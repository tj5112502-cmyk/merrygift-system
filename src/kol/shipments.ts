import {assignmentGuard,eligibleBd} from './sample_bd';
import { jakartaDay, now, type Env, type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { canOperate } from './rules';
import { KolError, normHandle, upsertCreator, type Collab } from './service';

export interface ShipLine { sku:string|null; spec:string; qty:number; unit:number|null }
export interface Parcel { lines?:string; freight?:string; sent?:string; parent?:string }
interface Manual extends Parcel {
  shop_id:number; handle:string; product:string; courier:string; tracking:string;
  collab_id?:number|null; note?:string; plan?:number; standalone?:boolean;
}
const old='包裹或计划已变化，请核对店铺、达人、运单和审批状态';
const invalid='请核对 SKU、规格、正整数数量和单件成本';
const wrongDate='请核对实际寄出和签收日期';
const allowed="c.stage IN ('negotiating','contract_review','contracted','invited','content','published')";
export const shipped=['SHIPPED','CONTENT_PENDING','COMPLETED','OPS_COMPLETED'];

function minor(v:string) {
  if (!v.trim()) return null;
  const n=Number(v)*100;
  if (!/^\d{1,10}$/.test(v.trim()) || !Number.isSafeInteger(n)) throw new KolError(invalid);
  return n;
}
export function linesFrom(text:string) {
  const lines:ShipLine[]=[];
  for (const raw of text.trim().split(/\r?\n/).filter(l=>l.trim())) {
    const parts=raw.split('|').map(v=>v.trim());
    const [sku,spec,q,price='']=parts;
    if (parts.length<3 || parts.length>4 || (!sku&&!spec) || sku.length>100 || spec.length>200 ||
      !/^[1-9]\d{0,3}$/.test(q) || lines.length>=30) throw new KolError(invalid);
    lines.push({sku:sku||null,spec,qty:Number(q),unit:minor(price)});
  }
  return lines;
}

export function dayStamp(day:string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10)!==day)
    throw new KolError(wrongDate);
  return Date.parse(day+'T00:00:00+07:00')/1000;
}

async function price(env:Env,shop:number,lines:ShipLine[]) {
  const skus=lines.filter(l=>l.sku && l.unit===null).map(l=>l.sku);
  if (!skus.length) return lines;
  const rows=await env.DB.prepare(`SELECT sku_id,cost_minor FROM sku_costs WHERE shop_id=? AND currency='IDR'
    AND sku_id IN (SELECT value FROM json_each(?))`).bind(shop,JSON.stringify(skus)).all<{sku_id:string;cost_minor:number}>();
  const costs=new Map(rows.results.map(s=>[s.sku_id,s.cost_minor]));
  return lines.map(l=>({...l,unit:l.unit??costs.get(l.sku??'')??null}));
}

function trail(env:Env,u:SessionUser,shop:number,id:string,action:string,before:unknown,after:unknown) {
  return env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,before_json,after_json)
    VALUES(?,'user',?,?,?,?,?,?)`).bind(now(),String(u.id),'kol.sample.'+action,id,shop,JSON.stringify(before),JSON.stringify(after));
}
async function commit(env:Env,stmts:D1PreparedStatement[]) {
  try { await env.DB.batch(stmts); } catch { throw new KolError(old); }
}

export async function recordManualSample(env:Env,u:SessionUser,f:Manual) {
  const shop=f.shop_id, handle=normHandle(f.handle), tracking=f.tracking.normalize('NFKC').trim();
  if (!inShopScope(u.shop_scope,shop) || !canOperate(u,u.id)) throw new KolError('没有权限');
  if (!tracking || tracking.length>120) throw new KolError('请填写快递单号');
  const sent=f.sent?dayStamp(f.sent):now(), t=now(), freight=minor(f.freight??'');
  if (sent>t || sent<=0) throw new KolError(wrongDate);
  if (!f.product.trim()) throw new KolError(invalid);
  let lines=linesFrom(f.lines??'');
  const key=tracking.replace(/\s+/g,'').toUpperCase();
  const parent=f.parent?.trim()||null;
  const id=`M-${crypto.randomUUID()}`;
  let creator:number|null, owner:number|null=null;
  const prepare:D1PreparedStatement[]=[];
  if (f.standalone) {
    // 独立包裹只登记已寄事实。新账号与快递单在同一事务，输错单号或并发冲突不会留下空档案。
    if (f.plan || f.collab_id || parent || !/^@?[a-z0-9._]{2,40}$/i.test(f.handle.trim()) ||
      !f.sent || !f.courier.trim() || !lines.length) throw new KolError(invalid);
    creator=null;
    prepare.push(
      env.DB.prepare(`INSERT INTO creators(handle,source,owner_user_id,created_at,updated_at)
        SELECT ?,'bd',?,?,? WHERE NOT EXISTS(SELECT 1 FROM creators WHERE handle=?)`)
        .bind(handle,u.role==='bd'?u.id:null,t,t,handle),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id)
        SELECT ?,'user',?,'kol.creator.create',?,? WHERE changes()=1`).bind(t,String(u.id),handle,shop));
  } else if (f.collab_id) {
    const c=await env.DB.prepare(`SELECT c.creator_id,c.bd_user_id FROM kol_collabs c JOIN creators r ON r.id=c.creator_id
      WHERE c.id=? AND c.shop_id=? AND r.handle=? AND ${allowed}`).bind(f.collab_id,shop,handle)
      .first<{creator_id:number;bd_user_id:number|null}>();
    if (!c || !canOperate(u,c.bd_user_id)) throw new KolError(old);
    creator=c.creator_id;
    owner=c.bd_user_id;
    if (f.plan) {
      const plan=await env.DB.prepare("SELECT planned_lines FROM kol_sample_plans WHERE id=? AND collab_id=? AND status='approved'")
        .bind(f.plan,f.collab_id).first<{planned_lines:string|null}>();
      if (!plan) throw new KolError(old);
      if (plan.planned_lines) {
        const approved:ShipLine[]=JSON.parse(plan.planned_lines);
        if (!lines.length) lines=approved;
        const specs=(ls:ShipLine[])=>JSON.stringify(ls.map(x=>[x.sku,x.spec,x.qty]));
        if (specs(lines)!==specs(approved)) throw new KolError(invalid);
      }
    }
  } else {
    if (f.plan || parent) throw new KolError(old);
    const existing=await env.DB.prepare('SELECT owner_user_id FROM creators WHERE handle=?').bind(handle).first<{owner_user_id:number|null}>();
    if (existing && !canOperate(u,existing.owner_user_id)) throw new KolError('没有权限');
    creator=(await upsertCreator(env,u,{handle,source:'bd'})).id;
  }
  if (!lines.length) lines=[{sku:null,spec:f.product.trim().slice(0,200),qty:1,unit:null}];
  const items=await price(env,shop,lines);
  const independent=f.standalone?` AND EXISTS(SELECT 1 FROM creators r
      WHERE r.handle=? AND (?=1 OR r.owner_user_id=?)
      AND NOT EXISTS(SELECT 1 FROM kol_creator_names n WHERE n.handle=r.handle AND n.creator_id<>r.id)
      AND NOT EXISTS(SELECT 1 FROM kol_creator_accounts a WHERE a.shop_id=? AND
        ((a.handle=r.handle AND a.creator_id<>r.id) OR (a.creator_id=r.id AND a.handle<>r.handle)))
      AND NOT EXISTS(SELECT 1 FROM kol_collabs c WHERE c.creator_id=r.id AND c.shop_id=? AND c.is_koc=1
        AND c.stage NOT IN ('accepted','closed','cancelled','rejected')))
    AND EXISTS(SELECT 1 FROM shops WHERE id=? AND status='active')
    AND NOT EXISTS(SELECT 1 FROM kol_samples WHERE shop_id=? AND source='tiktok'
      AND UPPER(REPLACE(tracking_number,' ',''))=?)`:'';
  const stmts=[
    ...prepare,
    env.DB.prepare(`INSERT INTO kol_samples(shop_id,id,source,status,creator_username,creator_id,collab_id,product_title,courier,
      tracking_number,note,reviewed_by,reviewed_at,first_seen_at,status_changed_at,updated_at,shipment_lines,freight_minor,
      dispatched_at,shipped_seen_at,parent_sample,package_key,sample_revision,sku_id,sku_name)
      VALUES((SELECT ? WHERE
        (? IS NULL OR EXISTS(SELECT 1 FROM kol_collabs c WHERE c.id=? AND c.shop_id=? AND c.creator_id=? AND c.bd_user_id IS ? AND ${allowed}))
        AND (? IS NOT NULL OR ?=1 OR EXISTS(SELECT 1 FROM creators r WHERE r.id=? AND r.handle=? AND r.owner_user_id=?))
        AND (? IS NULL OR EXISTS(SELECT 1 FROM kol_sample_plans WHERE id=? AND collab_id=? AND status='approved'))
        AND (? IS NULL OR EXISTS(SELECT 1 FROM kol_samples WHERE shop_id=? AND id=? AND collab_id=? AND incident IN ('damaged','returned','lost')))
        AND NOT EXISTS(SELECT 1 FROM kol_samples WHERE shop_id=? AND source='manual' AND package_key IS NULL
            AND UPPER(REPLACE(tracking_number,' ',''))=?)${independent}),?,'manual','SHIPPED',?,
        ${f.standalone?'(SELECT id FROM creators WHERE handle=?)':'?'},?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(shop,f.collab_id??null,f.collab_id??null,shop,creator,owner,
        f.collab_id??null,+(u.role!=='bd'||!!f.standalone),creator,handle,u.id,f.plan??null,f.plan??null,f.collab_id??null,
        parent,shop,parent,f.collab_id??null,shop,key,...(f.standalone?[handle,+(u.role!=='bd'),u.id,shop,shop,shop,shop,key]:[]),
        id,handle,f.standalone?handle:creator,f.collab_id??null,f.product.trim(),f.courier.trim()||null,tracking,
        f.note?.trim()||null,u.id,t,t,t,t,JSON.stringify(items),freight,sent,t,parent,key,crypto.randomUUID(),
        items.length===1?items[0].sku:null,items.length===1?items[0].spec:null),
    trail(env,u,shop,id,'manual',null,{items,freight,sent,parent,plan:f.plan??null}),
  ];
  if (f.plan) stmts.push(env.DB.prepare("UPDATE kol_sample_plans SET status='shipped',sample_id=?,updated_at=? WHERE id=?").bind(id,t,f.plan));
  if (f.collab_id) stmts.push(env.DB.prepare("INSERT INTO kol_events(collab_id,at,user_id,kind,text) VALUES(?,?,?,'sample',?)")
    .bind(f.collab_id,t,u.id,`${parent?'补寄 '+parent:'出库'} · ${f.product} · ${tracking}`));
  await commit(env,stmts);
  return id;
}

export async function shipSamplePlan(env:Env,u:SessionUser,c:Collab,id:number,courier:string,tracking:string,parcel:Parcel={}) {
  const p=await env.DB.prepare(`SELECT p.items,p.note,r.handle FROM kol_sample_plans p JOIN kol_collabs c ON p.collab_id=c.id
    JOIN creators r ON r.id=c.creator_id WHERE p.id=? AND c.id=? AND p.status='approved'`)
    .bind(id,c.id).first<{items:string;note:string|null;handle:string}>();
  if (!p) throw new KolError('寄样计划审批通过后才能登记快递');
  return recordManualSample(env,u,{...parcel,shop_id:c.shop_id,handle:p.handle,product:p.items,plan:id,courier,tracking,collab_id:c.id,note:p.note??undefined});
}

type Shipment={id:string;source:string;status:string;collected:number|null;collab_id:number|null;owner:number|null;reviewed_by:number|null;
  dispatched_at:number|null;shipped_seen_at:number|null;received_at:number|null;shipment_lines:string|null;freight_minor:number|null;
  incident:string|null;cost_decision:string|null;sample_revision:string|null;sku_id:string|null};
async function load(env:Env,u:SessionUser,shop:number,id:string) {
  const s=await env.DB.prepare(`SELECT s.*,o.collection_time collected,
    CASE WHEN s.collab_id IS NOT NULL THEN c.bd_user_id ELSE COALESCE(r.owner_user_id,s.assigned_bd_id,s.reviewed_by) END owner
    FROM kol_samples s LEFT JOIN creators r ON r.id=COALESCE(s.creator_id,(SELECT id FROM creators WHERE handle=s.creator_username))
    LEFT JOIN orders o ON o.shop_id=s.shop_id AND o.order_id=s.order_id LEFT JOIN kol_collabs c ON c.id=s.collab_id AND c.shop_id=s.shop_id
    WHERE s.shop_id=? AND s.id=? AND (s.collab_id IS NULL OR c.id IS NOT NULL)`).bind(shop,id).first<Shipment>();
  if (!s || !inShopScope(u.shop_scope,shop) || !canOperate(u,s.owner)) throw new KolError('没有权限');
  return s;
}

export async function setManualStatus(env:Env,u:SessionUser,shop:number,id:string,status:'CONTENT_PENDING'|'COMPLETED',
  receipt:{day?:string;note?:string;revision?:string|null}={}) {
  const s=await load(env,u,shop,id);
  if (s.source!=='manual') throw new KolError('只有主动寄样可以手动改状态');
  if (receipt.revision!==undefined && receipt.revision!==s.sample_revision) throw new KolError(old);
  const signing=status==='CONTENT_PENDING', t=now(), at=receipt.day?dayStamp(receipt.day):t;
  if ((signing?s.status!=='SHIPPED':s.status!=='CONTENT_PENDING') || s.incident) throw new KolError(old);
  if (signing && (at>t || at<=0 || (s.dispatched_at && jakartaDay(at)! < jakartaDay(s.dispatched_at)!))) throw new KolError(wrongDate);
  const note=receipt.note?.trim().slice(0,300)||null;
  const stmts=[
    env.DB.prepare(`UPDATE kol_samples AS s SET status=?,status_changed_at=?,updated_at=?,sample_revision=?,
      received_at=CASE WHEN ? THEN ? ELSE received_at END,receipt_note=CASE WHEN ? THEN ? ELSE receipt_note END
      WHERE shop_id=? AND id=? AND status=? AND sample_revision IS ? AND incident IS NULL
      AND collab_id IS ? AND CASE WHEN collab_id IS NOT NULL THEN
          (SELECT bd_user_id FROM kol_collabs c WHERE c.id=s.collab_id AND c.shop_id=s.shop_id)
        ELSE COALESCE((SELECT owner_user_id FROM creators r WHERE r.id=COALESCE(s.creator_id,
          (SELECT id FROM creators WHERE handle=s.creator_username))),assigned_bd_id,reviewed_by) END IS ?
      ${u.role==='bd'?`AND (s.assigned_bd_id IS NULL OR (${eligibleBd('?')} AND ${assignmentGuard()}))`:''}`)
      .bind(status,t,t,crypto.randomUUID(),+signing,at,+signing,note,shop,id,s.status,s.sample_revision,s.collab_id,s.owner,...(u.role==='bd'?[u.id,u.id,u.id]:[])),
    changed(env,u,shop,id,'status',s.status,{status,at,note}),
  ];
  if (s.collab_id && signing) stmts.push(
    env.DB.prepare(`UPDATE kol_sample_plans SET status='received',updated_at=? WHERE collab_id=? AND sample_id=? AND status='shipped'`)
      .bind(t,s.collab_id,id),
    env.DB.prepare("INSERT INTO kol_events(collab_id,at,user_id,kind,text) VALUES(?,?,?,'sample',?)")
      .bind(s.collab_id,t,u.id,`签收 ${id} · ${jakartaDay(at)}`));
  await commit(env,stmts);
}

function changed(env:Env,u:SessionUser,shop:number,id:string,action:string,before:unknown,after:unknown) {
  // changes() 在同一 D1.batch 的下一条语句读取。条件更新未命中时，审计行的 NOT NULL 约束使整批回滚。
  return env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,before_json,after_json)
    VALUES(CASE WHEN changes()=1 THEN ? END,'user',?,?,?,?,?,?)`)
    .bind(now(),String(u.id),'kol.sample.'+action,id,shop,JSON.stringify(before),JSON.stringify(after));
}

export async function receiveSamplePlan(env:Env,u:SessionUser,c:Collab,planId:number,receipt:{day?:string;note?:string}={}) {
  const id=await env.DB.prepare("SELECT sample_id FROM kol_sample_plans WHERE collab_id=? AND id=? AND status='shipped'")
    .bind(c.id,planId).first<string>('sample_id');
  if (!id) throw new KolError('只有已寄出的样品能确认签收');
  await setManualStatus(env,u,c.shop_id,id,'CONTENT_PENDING',receipt);
}

export async function adjustShipment(env:Env,u:SessionUser,c:Collab,id:string,f:{
  action:string;reason:string;revision:string;lines?:string;freight?:string;
}) {
  const s=await load(env,u,c.shop_id,id);
  if (s.collab_id!==c.id || !f.reason.trim() || f.revision!==(s.sample_revision??'legacy')) throw new KolError(old);
  const before={incident:s.incident,decision:s.cost_decision,lines:s.shipment_lines,freight:s.freight_minor};
  const after={...before,reason:f.reason.trim().slice(0,500)};
  if (['returned','damaged','lost'].includes(f.action)) {
    if (!s.shipped_seen_at && !shipped.includes(s.status)) throw new KolError(old);
    after.incident=f.action;
  } else {
    if (!['admin','supervisor'].includes(u.role)) throw new KolError('没有权限');
    if (!s.shipped_seen_at && !shipped.includes(s.status) && !(s.collected && /CANCEL/.test(s.status) && !/REJECT|NOT_SHIP/.test(s.status))) throw new KolError(old);
    if (f.action==='waived') after.decision='waived';
    else if (f.action==='incurred') {
      const lines=linesFrom(f.lines??'');
      if (!lines.length || lines.some(l=>l.unit===null) ||
        (s.source==='tiktok' && (lines.length!==1 || (s.sku_id && lines[0].sku!==s.sku_id)))) throw new KolError(invalid);
      after.lines=JSON.stringify(lines);
      after.freight=minor(f.freight??'')??before.freight;
      after.decision='incurred';
    } else throw new KolError(old);
  }
  const t=now();
  await commit(env,[
    env.DB.prepare(`UPDATE kol_samples SET incident=?,cost_decision=?,shipment_lines=?,freight_minor=?,sample_revision=?,updated_at=?
      WHERE shop_id=? AND id=? AND collab_id=? AND status=? AND sample_revision IS ?
      AND EXISTS(SELECT 1 FROM kol_collabs c WHERE c.id=kol_samples.collab_id AND c.bd_user_id IS ?)`)
      .bind(after.incident,after.decision,after.lines,after.freight,crypto.randomUUID(),t,c.shop_id,id,c.id,s.status,s.sample_revision,s.owner),
    changed(env,u,c.shop_id,id,'adjust',before,after),
    env.DB.prepare("INSERT INTO kol_events(collab_id,at,user_id,kind,text) VALUES(?,?,?,'sample',?)")
      .bind(c.id,t,u.id,`${id} · ${f.action} · ${after.reason}`),
  ]);
}
