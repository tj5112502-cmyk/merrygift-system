// 平台的店铺日数据与本地销售单是两种口径。只取平台总计作对照，不覆盖订单或触发重算。
import { jakartaDay, now, toMinor, type Env } from '../env';
import { loadShopCtx, ttsCall, ttsCooling } from '../lib/tts';
import { activeShops } from './sync';

export const historyDays = 45;
export type PlatformDay = { day:string; n:number; gmv:number; currency:string };

// 固定 45 个槽。读时还要核实日期，晚到的旧任务不能覆盖下一轮。
export const snapshotKey = (shop:number, day:string) =>
  'shop-check:' + shop + ':' + (Date.parse(day) / 86400000 % historyDays);

function valid(row:PlatformDay, day:string) {
  return row?.day===day && Number.isSafeInteger(row.n) && row.n>=0 && Number.isSafeInteger(row.gmv)
    && row.gmv>=0 && typeof row.currency==='string' && /^[A-Z]{3}$/.test(row.currency);
}

export function readPlatformDay(body:string|null, day:string) {
  if(!body)return null;
  try {
    const row:PlatformDay=JSON.parse(body);
    return valid(row,day)?row:null;
  } catch {return null}
}

// 相同的 202509 口径见 analytics.ts。缺数或尚未发布都不能当成零。
export function parsePlatformDay(data:any, day:string):PlatformDay|null {
  const intervals=data?.performance?.intervals;
  if(!Array.isArray(intervals)||intervals.length!==1||data.latest_available_date && data.latest_available_date<day)return null;
  const interval=intervals[0], sales=interval?.sales, value=sales?.gmv?.overall;
  if(interval?.start_date && interval.start_date!==day)return null;
  const numeric=(x:unknown)=>typeof x==='string'||typeof x==='number';
  if(!numeric(sales?.orders_count)||!/^\d+$/.test(String(sales.orders_count))||
     !numeric(value?.amount)||!/^\d+(\.\d+)?$/.test(String(value.amount)))return null;
  const result={day,n:Number(sales.orders_count),gmv:toMinor(value.amount)!,currency:value.currency};
  return valid(result,day)?result:null;
}

// 10:43 取昨天，17:43 只补没取到的店。限流让路，一店失败不影响另一店。
export async function capturePlatformDays(env:Env, at:number) {
  const day=jakartaDay(at-86400)!;
  for(const {id} of await activeShops(env)) {
    try {
      const key=snapshotKey(id,day);
      const old=await env.DB.prepare('SELECT body, at FROM api_cache WHERE key=?').bind(key).first<{body:string;at:number}>();
      if(old && (old.at>=at || readPlatformDay(old.body,day)))continue;
      if(await ttsCooling(env))return;
      const ctx=await loadShopCtx(env,id);
      const data=await ttsCall(env,ctx,'/analytics/202509/shop/performance',{
        query:{start_date_ge:day,end_date_lt:jakartaDay(at)!,currency:'LOCAL',granularity:'ALL'},retries:0,
      });
      const result=parsePlatformDay(data,day);
      if(!result) {console.warn('[shop-check] unavailable',id,day);continue}
      await env.DB.prepare(`INSERT INTO api_cache(key,body,at) VALUES(?,?,?)
        ON CONFLICT(key) DO UPDATE SET body=excluded.body,at=excluded.at WHERE excluded.at>api_cache.at`)
        .bind(key,JSON.stringify(result),now()).run();
    } catch {console.warn('[shop-check] failed',id,day)}
  }
}
