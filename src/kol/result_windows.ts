// 保留当时系统实际可见的累计结果。按首发时点分代，首发修正不覆盖上一代。
import { now,type Env,type SessionUser } from '../env';
import { inShopScope,getSetting,setSetting } from '../lib/db';
import { alert } from '../ops/alerts';
import * as income from './roi';
import { KolError } from './service';

type Deal={id:number;shop_id:number;bd_user_id:number|null;published_at:number;updated_at:number;currency:string;handle:string;kind:string};
type Roi=income.Roi&{lastViewAt:number|null;cancelled:number;refund:number;content:number;missing:string[];
  adjustment:number;estimatedCommission:number;commissionMissing:number};
export type Results={roi:Roi;settlement:number|null;matched:number;expected:number;goods:number|null;feesAt:number|null;
  accepted:number;slots:number;ontime:number|null};
type Reader=(env:Env,rows:Deal[])=>Promise<Map<number,Results>>;
type Item={collab_id:number;origin:number;window_days:number;due_at:number;snapshot_id:number|null};
export type Review={id:number;at:number;user_id:number|null;author:string|null;kind:string;review_day:number;
  review_origin:number;review_prior:number|null;review_payload:string};
const active="c.stage IN ('content','published','accepted','closed')";
export const reviewer=(u:SessionUser)=>['admin','supervisor','bd'].includes(u.role);
const denied='复盘记录不存在或无权访问';
const stale='复盘已变化或已完成，请刷新';
export const choices=['renew','observe','pause'] as const;

export async function reviewDeal(env:Env,u:SessionUser,id:number) {
  if (!reviewer(u)||!Number.isSafeInteger(id)) throw new KolError(denied);
  const c=await env.DB.prepare(`SELECT c.*,r.handle FROM kol_collabs c JOIN creators r ON r.id=c.creator_id WHERE c.id=?`)
    .bind(id).first<Deal>();
  if (!c || !inShopScope(u.shop_scope,c.shop_id) || (u.role==='bd' && c.bd_user_id!==u.id)) throw new KolError(denied);
  return c;
}

type Reconciliation={id:number;settlement:number|null;matched:number;expected:number;goods:number|null;feesAt:number|null};
const reconcile=`WITH credit AS (
    SELECT o.* FROM kol_order_credit o WHERE o.collab_id IN (SELECT value FROM json_each(?))
  ), tx AS (
    SELECT o.shop_id,o.order_id,SUM(f.settlement_minor) amount,MAX(f.synced_at) at,
      MIN(CASE WHEN st.tx_synced=1 AND f.settlement_minor IS NOT NULL AND COALESCE(f.currency,st.currency)='IDR' THEN 1 ELSE 0 END) ok
    FROM credit o JOIN fin_transactions f ON f.shop_id=o.shop_id AND f.order_id=o.order_id
    LEFT JOIN fin_statements st ON st.shop_id=f.shop_id AND st.statement_id=f.statement_id GROUP BY o.shop_id,o.order_id
  ), goods AS (
    SELECT o.shop_id,o.order_id,SUM(k.cost_minor) amount,
      MIN(CASE WHEN k.cost_minor IS NOT NULL AND k.currency='IDR' THEN 1 ELSE 0 END) ok
    FROM credit o JOIN order_items i ON i.shop_id=o.shop_id AND i.order_id=o.order_id
    LEFT JOIN sku_costs k ON k.shop_id=i.shop_id AND k.sku_id=i.sku_id GROUP BY o.shop_id,o.order_id
  ) SELECT o.collab_id id,COUNT(*) expected,SUM(IFNULL(t.ok,0)) matched,MAX(t.at) feesAt,
    CASE WHEN MIN(IFNULL(t.ok,0))=1 THEN SUM(t.amount) END settlement,
    CASE WHEN MIN(IFNULL(g.ok,0))=1 THEN SUM(g.amount) END goods
  FROM credit o LEFT JOIN tx t ON t.shop_id=o.shop_id AND t.order_id=o.order_id
    LEFT JOIN goods g ON g.shop_id=o.shop_id AND g.order_id=o.order_id
  GROUP BY o.collab_id`;

export const resultFacts:Reader=async (env,rows)=>{
  const all=new Map<number,Results>();
  // 旧 ROI 按达人猜测归属，不能用它生成长期快照。
  const batch=(income as unknown as {roiBatch?:(e:Env,cs:Deal[])=>Promise<Map<number,Roi>>}).roiBatch;
  if (!rows.length || !batch || !await env.DB.prepare("SELECT 1 FROM sqlite_schema WHERE name='kol_order_credit'").first()) return all;
  const ids=JSON.stringify(rows.map(c=>c.id));
  const [matched,finance,delivery]=await Promise.all([
    batch(env,rows),
    env.DB.prepare(reconcile).bind(ids).all<Reconciliation>(),
    env.DB.prepare(`SELECT c.id,COUNT(d.id) slots,SUM(d.status='accepted') accepted,
      CASE WHEN c.delivery_date IS NOT NULL AND MIN(d.status<>'accepted' OR d.accepted_at IS NOT NULL)=1
        THEN SUM(d.status='accepted' AND date(d.accepted_at,'unixepoch','+7 hours')<=c.delivery_date) END ontime
      FROM kol_collabs c JOIN kol_deliverables d ON d.collab_id=c.id WHERE c.id IN (SELECT value FROM json_each(?)) GROUP BY c.id`)
      .bind(ids).all<{id:number;slots:number;accepted:number;ontime:number|null}>()
  ]);
  const fin=new Map(finance.results.map(r=>[r.id,r])),slots=new Map(delivery.results.map(r=>[r.id,r]));
  for(const c of rows){
    const roi=matched.get(c.id),f=fin.get(c.id),d=slots.get(c.id);
    if(!roi || c.currency!=='IDR') continue;
    all.set(c.id,{roi,settlement:f?.settlement??null,matched:f?.matched??0,expected:f?.expected??0,
      goods:f?.goods??null,feesAt:f?.feesAt??null,slots:d?.slots??0,accepted:d?.accepted??0,ontime:d?.ontime??null});
  }
  return all;
};

export async function captureResults(env:Env,at=now(),read:Reader=resultFacts) {
  const due=(await env.DB.prepare(`SELECT d.* FROM kol_review_schedule d JOIN kol_collabs c ON c.id=d.collab_id
    WHERE d.due_at<=? AND d.snapshot_id IS NULL AND c.currency='IDR' ORDER BY d.due_at,d.collab_id LIMIT 60`).bind(at).all<Item>()).results;
  const cursor=Number(await getSetting(env,'kol_review_cursor')||0);
  // 每小时轮查 100 笔，含已结案合作。只在已完成退款或取消金额变化时另记差额。
  const seen=(await env.DB.prepare(`SELECT c.id,e.id prior,e.review_origin origin,e.review_payload payload
    FROM kol_collabs c JOIN kol_events e ON e.id=(SELECT x.id FROM kol_events x
      WHERE x.collab_id=c.id AND x.review_origin=c.published_at AND x.kind IN ('review_delta','review_snapshot')
      ORDER BY (x.kind='review_delta') DESC,CASE WHEN x.kind='review_delta' THEN -x.id ELSE x.id END LIMIT 1)
    WHERE c.id>? AND ${active} AND c.currency='IDR' ORDER BY c.id LIMIT 100`)
    .bind(Number.isSafeInteger(cursor)?cursor:0).all<{id:number;prior:number;origin:number;payload:string}>()).results;
  const ids=[...new Set([...due.map(x=>x.collab_id),...seen.map(x=>x.id)])];
  if(!ids.length) {
    if(cursor) await setSetting(env,'kol_review_cursor','0');
    return {snapshots:0,deltas:0};
  }
  const deals=(await env.DB.prepare(`SELECT c.*,r.handle FROM kol_collabs c JOIN creators r ON r.id=c.creator_id
      WHERE c.id IN (SELECT value FROM json_each(?)) AND ${active}`).bind(JSON.stringify(ids)).all<Deal>()).results;
  const byId=new Map(deals.map(c=>[c.id,c]));
  const facts=await read(env,deals);
  const statements:D1PreparedStatement[]=[];
  function record(c:Deal,kind:string,day:number|null,prior:number|null,value:object) {
    statements.push(env.DB.prepare(`INSERT INTO kol_events(collab_id,at,kind,text,review_origin,review_day,review_prior,review_payload)
      SELECT c.id,?,?,?,c.published_at,?,?,? FROM kol_collabs c WHERE c.id=? AND c.published_at=?
        AND c.updated_at=? AND ${active} ON CONFLICT DO NOTHING`)
      .bind(at,kind,day?'D'+day:'Δ',day,prior,JSON.stringify(value),c.id,c.published_at,c.updated_at));
  }
  for(const w of due) {
    const c=byId.get(w.collab_id),value=facts.get(w.collab_id);
    if(c && c.published_at===w.origin && value) record(c,'review_snapshot',w.window_days,null,
      {...value,dueAt:w.due_at,owner:c.bd_user_id,version:1});
  }
  const cut=statements.length;
  for(const earlier of seen) {
    const c=byId.get(earlier.id),newer=facts.get(earlier.id);
    if(!newer || !c || earlier.origin!==c.published_at) continue;
    const previous=JSON.parse(earlier.payload).roi as Roi;
    const refund=newer.roi.refund-previous.refund,cancelled=newer.roi.cancelled-previous.cancelled;
    if(refund || cancelled) record(c,'review_delta',null,earlier.prior,{roi:{refund:newer.roi.refund,cancelled:newer.roi.cancelled},refund,cancelled});
  }
  const results=statements.length?await env.DB.batch(statements):[];
  const changes=(r:D1Result[])=>r.reduce((n,x)=>n+x.meta.changes,0);
  if(seen.length===100||cursor) await setSetting(env,'kol_review_cursor',String(seen.length===100?seen.at(-1)!.id:0));
  return {snapshots:changes(results.slice(0,cut)),deltas:changes(results.slice(cut))};
}

export async function scheduledReviews(env:Env) {
  try {
    await captureResults(env);
    const missed=await env.DB.prepare(`SELECT 1 FROM kol_review_schedule WHERE snapshot_id IS NULL AND due_at<unixepoch()-86400 LIMIT 1`).first();
    if(missed) await alert(env,'kol-review-backlog','达人复盘超出一天未采集，请核对订单归属版本、币种和待采集列表。');
  } catch {
    await alert(env,'kol-review-error','达人复盘采集异常，将在下一轮按原到期日补采。');
    throw new Error('KOL review capture failed');
  }
}

export async function history(env:Env,u:SessionUser,id:number) {
  const deal=await reviewDeal(env,u,id);
  const [rows,facts]=await Promise.all([
    env.DB.prepare(`SELECT e.*,u.display_name author FROM kol_events e LEFT JOIN users u ON u.id=e.user_id
      WHERE e.collab_id=? AND e.review_origin IS NOT NULL ORDER BY e.id DESC`).bind(id).all<Review>(),
    resultFacts(env,[deal]),
  ]);
  return {deal,events:rows.results,current:facts.get(id)};
}

export async function reviewResult(env:Env,u:SessionUser,id:number,snapshot:number,choice:string,note:string) {
  const c=await reviewDeal(env,u,id);
  if(!choices.some(x=>x===choice)||!note.trim()||note.length>500||!Number.isSafeInteger(snapshot))
    throw new KolError('请选择复投结论并填写依据');
  const at=now();
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text,review_origin,review_day,review_prior,review_payload)
        VALUES((SELECT d.collab_id FROM kol_review_due d WHERE d.snapshot_id=? AND d.collab_id=? AND d.shop_id=? AND d.bd_user_id IS ?),
        ?,?,'review_note',?,(SELECT review_origin FROM kol_events WHERE id=?),(SELECT review_day FROM kol_events WHERE id=?),?,?)`)
        .bind(snapshot,id,c.shop_id,c.bd_user_id,at,u.id,choice,snapshot,snapshot,snapshot,JSON.stringify({choice,note:note.trim()})),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json) VALUES(?,'user',?,'kol.review.decide',?,?,?)`)
        .bind(at,String(u.id),String(id),c.shop_id,JSON.stringify({snapshot,choice})),
    ]);
  } catch { throw new KolError(stale); }
}
