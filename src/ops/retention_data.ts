import type { Env } from '../env';
import { jakartaDay } from '../env';
import { stripBuyerPii } from '../lib/tts';
import { manifestKey, partRows, readPart, savePart, type Archive } from './archive';
import type {Totals} from './retention';

const DAY=86400;
type Hook = {
  notification_id:string; shop_tts_id:string|null; shop_id:number|null; type:number;
  payload:string; received_at:number; processed_at:number; status:string; error:string|null;
};

// 只归档明确已完成的推送，忽略、失败和待处理的记录仍可在本地回放。
// 若旧消息含敏感字段，保留 D1 原记录待核查，不复制到长期保存的对象里。
function safe(e:Hook) {
  if(e.status!=='processed'||e.error||![1,6,7,11,12,27,67].includes(e.type)) return false;
  try {
    const obj=JSON.parse(e.payload);
    const text=JSON.stringify(obj);
    return !!obj && typeof obj==='object' && text===JSON.stringify(stripBuyerPii(obj))
      && !/"(?:phone|address|email|buyer_id|mobile|contact|recipient_address|buyer_name|access_token|refresh_token)"\s*:/i.test(text);
  } catch {return false}
}

const due = "status='processed' AND processed_at IS NOT NULL AND archive_digest IS NULL AND received_at<?";
const hookKeys=['notification_id','shop_tts_id','shop_id','type','payload','received_at','processed_at','status','error'] as const;
function bindParts(env:Env, rows:Hook[], d:Archive, compact:boolean) {
  // 同一条语句按原主键和全部字段对拍。仅当正文仍一致才可打标或压缩，不按时间重新选批。
  const match=hookKeys.map(k=>`e.${k} IS json_extract(j.value,'$.${k}')`).join(' AND ');
  return env.DB.prepare(`UPDATE webhook_events SET ${compact?"payload='{}'":'archive_digest=?2'}
    WHERE notification_id IN (SELECT e.notification_id FROM json_each(?1) j
    CROSS JOIN webhook_events e ON e.notification_id=json_extract(j.value,'$.notification_id')
    WHERE ${match} AND e.archive_digest ${compact?'=?2':'IS NULL'})`).bind(JSON.stringify(rows),d.sha256);
}

async function expireHooks(env:Env, at:number) {
  const parts=await env.DB.prepare(`SELECT digest,manifest FROM archive_parts WHERE kind='webhook_events' AND compacted_at IS NOT NULL
    AND last_at<?1 AND verified_at<?1 AND NOT EXISTS(SELECT 1 FROM webhook_events w WHERE w.archive_digest=digest AND w.payload<>'{}')
    ORDER BY last_at LIMIT 40`).bind(at-365*DAY).all<{digest:string;manifest:string}>();
  if(!parts.results.length) return;
  const paths=parts.results.flatMap(row=>{
    const d=JSON.parse(row.manifest) as Archive;
    if(d.kind!=='webhook_events'||d.sha256!==row.digest||d.last_at>=at-365*DAY) throw Error('invalid expiry');
    const path=manifestKey(d);
    return [path,path.replace(/\.manifest\.json$/,'.ndjson.gz')];
  });
  await env.RAW.delete(paths);
  await env.DB.prepare(`DELETE FROM archive_parts WHERE kind='webhook_events' AND compacted_at IS NOT NULL
    AND digest IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(parts.results.map(row=>row.digest))).run();
}


export async function retainHooks(env:Env,at:number,observe:boolean,t:Totals,until:number) {
  const cutoff=at-30*DAY;
  let cursor=[0,0];
  for(let i=0;i<20 && Date.now()<until;i++) {
    const {results}=await env.DB.prepare(`SELECT rowid AS rid,${hookKeys.join(',')} FROM webhook_events WHERE ${due}
      AND (received_at,rowid)>(?,?) AND length(CAST(payload AS BLOB))<=32768
      ORDER BY received_at,rowid LIMIT 500`).bind(cutoff,...cursor).all<Hook&{rid:number}>();
    if(!results.length) break;
    const permitted=results.filter(safe);
    if(!permitted.length) {
      const end=results.at(-1)!;
      cursor=[end.received_at,end.rid];
      continue;
    }
    const rows=partRows(permitted.map(({rid,...hook})=>hook),h=>h.received_at);
    const last=permitted[rows.length-1];
    cursor=[last.received_at,last.rid];
    const d=await savePart(env,'webhook_events',0,rows,h=>h.received_at);
    const written=await bindParts(env,rows,d,false).run();
    t.archived+=written.meta.changes;
    t.batches++;
  }
  if(!observe) {
    const pending=await env.DB.prepare(`SELECT digest,manifest FROM archive_parts WHERE kind='webhook_events'
      AND compacted_at IS NULL ORDER BY verified_at LIMIT 30`).all<{digest:string;manifest:string}>();
    for(const part of pending.results) {
      if(Date.now()>=until) break;
      const d=JSON.parse(part.manifest) as Archive;
      if(d.kind!=='webhook_events'||d.sha256!==part.digest||d.last_at>=cutoff) throw Error('wrong part');
      const rows=await readPart<Hook>(env.RAW,d);
      if(!rows.every(safe)) throw Error('unexpected event');
      const [written]=await env.DB.batch([
        bindParts(env,rows,d,true),
        env.DB.prepare("UPDATE archive_parts SET compacted_at=? WHERE kind='webhook_events' AND digest=? AND compacted_at IS NULL")
          .bind(at,part.digest)
      ]);
      t.removed+=written.meta.changes;
    }
    await expireHooks(env,at);
  }
  const rest=await env.DB.prepare(`SELECT COUNT(*) n, MIN(received_at) oldest FROM webhook_events WHERE ${due}`)
    .bind(cutoff).first<{n:number;oldest:number|null}>();
  t.pending=rest!.n;
  t.oldest=rest!.oldest;
}

export async function retainAI(env:Env,at:number,observe:boolean,t:Totals,until:number) {
  const cutoff=at-180*DAY;
  const ids='SELECT id FROM ai_calls WHERE at<? ORDER BY at,id LIMIT 500';
  for(let i=0;!observe && i<20 && Date.now()<until;i++) {
    // 同一事务、同一排序和截止点。第一句只写汇总，因而第二句取到严格相同的明细。
    const [,removed]=await env.DB.batch([
      env.DB.prepare(`INSERT INTO ai_months
        SELECT strftime('%Y-%m',at,'unixepoch','+7 hours'),task,provider,model,status,
          COUNT(*),SUM(IFNULL(input_tokens,0)),SUM(IFNULL(output_tokens,0))
        FROM ai_calls WHERE id IN (${ids}) GROUP BY 1,2,3,4,5
        ON CONFLICT(month,task,provider,model,status) DO UPDATE SET calls=calls+excluded.calls,
          input_tokens=input_tokens+excluded.input_tokens,output_tokens=output_tokens+excluded.output_tokens`).bind(cutoff),
      env.DB.prepare(`DELETE FROM ai_calls WHERE id IN (${ids})`).bind(cutoff)
    ]);
    if(removed.meta.changes) t.batches++;
    t.removed+=removed.meta.changes;
    t.archived+=removed.meta.changes;
    if(removed.meta.changes<500) break;
  }
  const r=await env.DB.prepare('SELECT COUNT(*) n,MIN(at) oldest FROM ai_calls WHERE at<?').bind(cutoff).first<{n:number;oldest:number|null}>();
  t.pending=r!.n;
  t.oldest=r!.oldest;
}

export async function retainRadar(env:Env,at:number,observe:boolean,t:Totals,until:number) {
  // 每周同一类目最后一份完整榜单，含非连续快照。周一到周日，跨年也不分成两周。
  const cutoff=jakartaDay(at-90*DAY);
  const filter=`day<?1 AND EXISTS (SELECT 1 FROM creator_radar next
    WHERE next.watch=creator_radar.watch AND next.day>creator_radar.day AND next.day<?1
      AND next.day<=date(creator_radar.day,'weekday 0'))`;
  for(let i=0;!observe && i<20 && Date.now()<until;i++) {
    const {meta}=await env.DB.prepare(`DELETE FROM creator_radar WHERE rowid IN
      (SELECT rowid FROM creator_radar WHERE ${filter} ORDER BY day LIMIT 500)`).bind(cutoff).run();
    if(meta.changes) t.batches++;
    t.removed+=meta.changes;
    if(meta.changes<500) break;
  }
  const r=await env.DB.prepare(`SELECT COUNT(*) n,unixepoch(MIN(day)||'T00:00:00+07:00') oldest
    FROM creator_radar WHERE ${filter}`).bind(cutoff).first<{n:number;oldest:number|null}>();
  t.pending=r!.n;
  t.oldest=r!.oldest;
}
