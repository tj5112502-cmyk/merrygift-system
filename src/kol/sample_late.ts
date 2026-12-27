// 寄样逾期分两类（机主 2026-12-27 定）：过了出片期限才发 = 逾期发布；过了期限仍没有内容 = 逾期未发布。
// 期限 = 真实签收 + 14 天，平台已判定未履约的直接算逾期。店铺没审核而过期的申请没有寄出，不算。
// 以下片段都以 kol_samples 的别名 s 为准，只拼静态 SQL。
import type {Env} from '../env';

export const POST_DAYS=14;
const received=`(SELECT r.received_at FROM kol_care_receipts r WHERE r.shop_id=s.shop_id AND r.sample_id=s.id)`;
// 登记过的出片凭据，或同店同账号、签收后发布且挂了同一商品的视频
const proof=`(SELECT MIN(unixepoch(ev.actual_on||'T23:59:59+07:00')) FROM kol_sample_records ev WHERE ev.shop_id=s.shop_id AND ev.sample_id=s.id
  AND ev.kind='video' AND NOT EXISTS(SELECT 1 FROM kol_sample_records undo WHERE undo.target_id=ev.id))`;
const video=`(SELECT MIN(v.post_time) FROM creator_videos v WHERE v.shop_id=s.shop_id AND v.kind='kol'
  AND v.username=lower(ltrim(s.creator_username,'@')) AND v.post_time>=COALESCE(${received},s.first_seen_at)
  AND EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(v.products_json) THEN v.products_json ELSE '[]' END) j
    WHERE CASE WHEN j.type='object' THEN CAST(j.value->>'id' AS TEXT)=s.product_id ELSE 0 END))`;
const first=`COALESCE(MIN(${proof},${video}),${proof},${video})`;

// 三组互斥，状态条件放最前，让其余记录不必查视频
export const overdueGroups=(cutoff:number)=>[
  {sql:"s.status='UNFULFILL_CANCELLED'",args:[] as number[],judged:true},
  {sql:`s.status='CONTENT_PENDING' AND COALESCE(${received},s.status_changed_at)<?`,args:[cutoff],judged:false},
  {sql:"s.source='manual' AND s.status='SHIPPED' AND s.status_changed_at<?",args:[cutoff],judged:false},
];
export const lateFilters=(kind:'late'|'missing',cutoff:number)=>overdueGroups(cutoff).map(g=>({
  sql:g.sql+(kind==='missing'?` AND ${first} IS NULL`
    // 平台没判逾期的，期限内已经发了就不算逾期发布
    :` AND ${first} IS NOT NULL${g.judged?'':` AND ${first}>COALESCE(${received},s.status_changed_at)+${POST_DAYS*86400}`}`),
  args:g.args,
}));

export type LateInfo={due:number|null;posted:number|null};
export async function lateInfo(env:Env,rows:{shop_id:number;id:string}[]){
  const r=await env.DB.prepare(`SELECT s.shop_id,s.id,${received}+${POST_DAYS*86400} due,${first} posted
    FROM json_each(?) j CROSS JOIN kol_samples s ON s.shop_id=j.value->>0 AND s.id=j.value->>1`)
    .bind(JSON.stringify(rows.map(x=>[x.shop_id,x.id]))).all<LateInfo&{shop_id:number;id:string}>();
  return new Map(r.results.map(x=>[x.shop_id+':'+x.id,x as LateInfo]));
}
