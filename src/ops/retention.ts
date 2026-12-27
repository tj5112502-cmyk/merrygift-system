import { systemName } from '../lib/system_name';
import {retainVideos} from './video_archive';
// 只有这里定义的常量可以插入 SQL。各规则的查询、删除、告警互相隔离。
import { now, type Env } from '../env';
import { getSetting, setSetting } from '../lib/db';
import {storageLimits,defaultLimits} from './storage_limits';
import { sendLark } from './alerts';
import { retainAI, retainHooks, retainRadar } from './retention_data';

export const DAY = 86400;
const BATCH = 500;
type Rule = {
  table: string; name?:string; time: string; days: number; unit?: number; eligible?: string;
  observe?: boolean; limit?: number;
};
export type Totals = { removed: number; archived: number; batches: number; pending: number | null; oldest: number | null };
export type Result = Totals & { rule: string; status: 'ok'|'error'|'observe'; ms: number; error?: string };
type Raw = { id: number; r2_key: string; fetched_at: number; sha256: string; shop_id: number|null; endpoint: string; source: string };

// 第一优先级是清过期凭据。保留最后一条成功状态、尚未解决的故障与正在写入的日志。
const rules: Rule[] = [
  { table: 'sessions', time: 'expires_at', days: 0 },
  { table: 'oauth_states', time: 'expires_at', days: 0 },
  { table: 'tts_usage', time: 'minute', days: 7, unit: 60, limit: 60 },
  { table: 'sync_runs', time: 'started_at', days: 90, eligible:
    `finished_at IS NOT NULL AND status IN ('ok','error','partial') AND EXISTS
     (SELECT 1 FROM sync_runs n WHERE n.shop_id IS sync_runs.shop_id AND n.resource=sync_runs.resource
       AND n.status='ok' AND n.id>sync_runs.id)` },
  { table: 'api_cache', time: 'at', days: 1, observe: true, eligible: "(key GLOB 'biz:*' OR key GLOB 'form:*')" },
  { table: 'video_monitor_runs', time: 'started_at', days: 90, observe: true, eligible:
    `finished_at IS NOT NULL AND status IN ('ok','skipped','error') AND EXISTS
     (SELECT 1 FROM video_monitor_runs n WHERE n.source IS video_monitor_runs.source AND n.status='ok'
       AND n.content_sha IS NOT NULL AND n.id>video_monitor_runs.id)` },
  { table: 'raw_objects', time: 'fetched_at', days: 180 },
  // searchPage 只复用 10 分钟，但 reuseMarketImages 还要回看整整 7 天。
  // 限定本店 + hashText 的完整键形状。api_cache 还有其他用途，不能按表统一清。
  { table: 'api_cache', name: 'market_pages', time: 'at', days: 7, observe: true, eligible:
    `key GLOB 'mkt:[1-9]*' AND length(key) BETWEEN 30 AND 45
     AND substr(key,-24) NOT GLOB '*[^0-9a-f]*'
     AND EXISTS (SELECT 1 FROM shops s WHERE s.id=CAST(substr(api_cache.key,5,length(api_cache.key)-29) AS INTEGER)
       AND api_cache.key='mkt:'||s.id||':'||substr(api_cache.key,-24)) AND json_valid(body)` },
];

// 只有 keepRaw 生成的确定路径才允许删除，不能让索引里的任意字符串变成 R2 删除指令。
function isApiObject(r: Raw) {
  if (r.source!=='api' || !/^[a-f0-9]{64}$/.test(r.sha256) || !Number.isSafeInteger(r.fetched_at)) return false;
  const day = new Date(r.fetched_at*1000).toISOString().slice(0,10);
  const path = r.endpoint.replace(/[^a-z0-9]+/gi,'_');
  return r.r2_key===`raw/api/${r.shop_id??'na'}/${day}/${path}/${r.fetched_at}-${r.sha256.slice(0,12)}.json`;
}

async function rawBatch(env: Env, cutoff: number) {
  const { results } = await env.DB.prepare(`SELECT id,r2_key,sha256,fetched_at,shop_id,source,endpoint
    FROM raw_objects WHERE fetched_at < ? ORDER BY fetched_at,id LIMIT ${BATCH}`).bind(cutoff).all<Raw>();
  if (!results.length) return 0;
  if (!results.every(isApiObject)) throw new Error('invalid_raw_key');
  // R2 删除可重试。数据库失败时索引仍在，下轮仍可收尾。绝不再次按日期挑另一批。
  await env.RAW.delete([...new Set(results.map(r=>r.r2_key))]);
  const ids = results.map(r=>[r.id,r.r2_key,r.sha256,r.fetched_at]);
  const { meta } = await env.DB.prepare(`DELETE FROM raw_objects WHERE (id,r2_key,sha256,fetched_at) IN
    (SELECT value->>0,value->>1,value->>2,value->>3 FROM json_each(?))`).bind(JSON.stringify(ids)).run();
  return meta.changes;
}

// 首月从首次实际运行开始算。开始时间只写一次，重复执行、重新部署不会缩短观察期。
export async function observing(env: Env, name: string, at: number) {
  const key = 'retention_since.'+name;
  await env.DB.prepare("INSERT INTO settings(key,value,encrypted,updated_at) VALUES(?,?,0,?) ON CONFLICT(key) DO NOTHING")
    .bind(key,String(at),at).run();
  const first = Number(await getSetting(env,key));
  if (!Number.isSafeInteger(first) || first<=0) throw new Error('invalid_start');
  return at-first<31*DAY;
}

async function clean(env: Env, rule: Rule, at: number, t: Totals, until: number) {
  const {time,table,unit=1,days,eligible='1',limit=20} = rule;
  const cutoff = Math.floor((at-days*DAY)/unit);
  const cond = `${time} < ? AND (${eligible})`;
  const observe = !!rule.observe && await observing(env,rule.name??table,at);
  if (!observe) {
    const sql = `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${cond} ORDER BY ${time},rowid LIMIT ${BATCH})`;
    for (let i=0; i<limit && Date.now()<until; i++) {
      const removed = table==='raw_objects' ? await rawBatch(env,cutoff)
        : (await env.DB.prepare(sql).bind(cutoff).run()).meta.changes;
      if (removed) t.batches++;
      t.removed+=removed;
      if (removed<BATCH) break;
    }
  }
  const left = await env.DB.prepare(`SELECT COUNT(*) n,MIN(${time}) first_at FROM ${table} WHERE ${cond}`)
    .bind(cutoff).first<{n:number;first_at:number|null}>();
  if (!left) throw new Error('stats');
  t.pending=left.n;
  t.oldest=left.first_at===null ? null : left.first_at*unit;
  return observe;
}


// 短租约防同一时刻重复发送。只有 Lark 接受后才将抑制期延长至一小时。
export async function notifyOnce(env: Env, event: string, message: string, interval=3600) {
  const at = now(), key='retention_notice.'+event, token=String(at+90);
  try {
    const lock = await env.DB.prepare(`INSERT INTO settings(key,value,encrypted,updated_at) VALUES(?,?,0,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at
      WHERE CAST(settings.value AS INTEGER)<=excluded.updated_at`).bind(key,token,at).run();
    if (!lock.meta.changes) return 'suppressed';
    const ok=await sendLark(env,message,AbortSignal.timeout(5000)).catch(()=>false);
    await env.DB.prepare("UPDATE settings SET value=? WHERE key=? AND value=?")
      .bind(String(ok?at+interval:0),key,token).run();
    if (ok) return 'accepted';
  } catch { /* 不记录消息、Webhook 地址或数据库原始错误 */ }
  console.error('[storage:notice-failed]',event);
  return 'failed';
}

type Task = { name:string; days:number; run:(t:Totals,until:number)=>Promise<boolean> };
export async function runRule(env:Env, at:number, task:Task, lag=defaultLimits.lag) {
  const start=Date.now();
  const r:Result={rule:task.name,removed:0,archived:0,batches:0,pending:null,oldest:null,status:'ok',ms:0};
  let phase='start';
  try {
    const claim = await env.DB.prepare(`INSERT OR IGNORE INTO retention_runs(scheduled_at,rule,started_at,status)
      VALUES(?,?,?,'running')`).bind(at,task.name,now()).run();
    if (!claim.meta.changes) return null;
    phase='batch';
    if (await task.run(r,start+20000)) r.status='observe';
  } catch {
    r.status='error';
    r.error=phase;
  }
  r.ms=Date.now()-start;
  try {
    await env.DB.prepare(`UPDATE retention_runs SET finished_at=?,duration_ms=?,status=?,batches=?,removed=?,
      archived=?,pending=?,oldest=?,error_code=? WHERE scheduled_at=? AND rule=? AND status='running'`)
      .bind(now(),r.ms,r.status,r.batches,r.removed,r.archived,r.pending,r.oldest,r.error??null,at,task.name).run();
  } catch {
    r.status='error';
    r.error='stats';
  }
  if (r.status==='error'||(r.status==='ok' && r.oldest!==null && r.oldest<at-(task.days+lag)*DAY)) {
    const reason=r.status==='error'?'执行失败，请检查运行记录':'积压超过 '+lag+' 天';
    await notifyOnce(env,task.name,`【${systemName.zh}】保留规则 ${task.name} ${reason}。本轮已清 ${r.removed} 条，待处理 ${r.pending??'待核对'} 条。`);
  }
  return r;
}

const extra=[
    ['webhook_events',30,retainHooks],['ai_calls',180,retainAI],['creator_radar',90,retainRadar],['video_samples',30,retainVideos],
  ] as const;
export function retentionDays():Record<string,number> {
  return Object.fromEntries([...rules.map(r=>[r.name??r.table,r.days]),...extra.map(([name,days])=>[name,days])]);
}

export async function retention(env: Env, at=now()) {
  const results:Result[]=[];
  const {lag}=await storageLimits(env).catch(()=>defaultLimits);
  for (const r of rules) {
    const result=await runRule(env,at,{name:r.name??r.table,days:r.days,run:(totals,until)=>clean(env,r,at,totals,until)}, lag);
    if(result) results.push(result);
  }
  for (const [name,days,execute] of extra) {
    const result=await runRule(env,at,{name,days,run:async (totals,until)=>{
      const observe=await observing(env,name,at);
      await execute(env,at,observe,totals,until);
      return observe;
    }}, lag);
    if(result) results.push(result);
  }
  if (results.length) {
    await setSetting(env,'retention_last',JSON.stringify({at,results})).catch(async()=>{
      await notifyOnce(env,'record',`【${systemName.zh}】清理汇总记录失败，请查看独立执行记录。`);
    });
    console.log('[retention]',at,results.map(r=>[r.rule,r.status,r.removed,r.pending]));
  }
  return results;
}
