// 本地数据按所选店铺和依赖范围失效。平台周报有独立额度和更新周期，沿用原键和 TTL。
import type {Env} from '../env';
import {now} from '../env';

const sources:Record<string,string[]>={
  profit3:['orders','finance','costs','partners','ads'],
  lowstock:['orders','products','costs'],
  ptrend:['orders','products','content'],
  'wr7:db':['orders','partners','content'],
  fee:['orders','finance'],creator2:['orders'],reorder:['orders'],island3:['orders'],
  sample:['orders','costs'],funnel8:['orders','products'],gmv:['orders']
};

function versionKeys(key:string){
  const parts=key.split(':');
  const report=key.startsWith('wr7:db:')?'wr7:db':parts[0];
  const ids=parts[report==='wr7:db'?2:1]?.split('.').map(Number);
  if(!Object.hasOwn(sources,report)||!ids?.every(i=>Number.isSafeInteger(i)&&i>0))return [];
  return [...new Set(ids)].sort((a,b)=>a-b).flatMap(id=>sources[report].map(name=>'data_ver:'+id+':'+name));
}

type Hit={key:string|null;at:number|null;body:string|null};
async function lookup(env:Env,report:string):Promise<Hit|null> {
  const base='biz:'+report;
  if(report.startsWith('wr3:')){
    const hit=await env.DB.prepare('SELECT key,body,at FROM api_cache WHERE key=?').bind(base).first<Hit>();
    return hit??{key:base,at:null,body:null};
  }
  const parts=versionKeys(report);
  if(!parts.length)return null;
  const keys=JSON.stringify(parts);
  // 版本和命中内容同一读快照，写入发生在计算中时，旧结果只可能写入已失效的旧键。
  const read=env.DB.prepare(`WITH v AS (
    SELECT CASE WHEN COUNT(stamp)=?2 THEN ?3||group_concat(stamp,'.') END AS token
    FROM (SELECT r.stamp FROM json_each(?1) j CROSS JOIN report_versions r
      ON r.key=j.value ORDER BY j.key))
    SELECT v.token AS key,a.at,a.body FROM v LEFT JOIN api_cache a ON a.key=v.token`)
    .bind(keys,parts.length,base+':v:');
  const hit=await read.first<Hit>();
  if(hit?.key)return hit;
  // 首次访问或首次读到数据变动才签发新版本。整批数据写入最多令每个活跃版本失效一次。
  const issue=env.DB.prepare(`INSERT INTO report_versions(key,stamp)
    SELECT value,lower(hex(randomblob(12))) FROM json_each(?) WHERE 1
    ON CONFLICT(key) DO UPDATE SET stamp=excluded.stamp WHERE report_versions.stamp IS NULL`).bind(keys);
  const result=await env.DB.batch<Hit>([issue,read]);
  return result[1].results[0]??null;
}

export async function cached<T>(env:Env,key:string,fn:()=>Promise<T>,ttl=600):Promise<T>{
  const hit=key.startsWith('wr3:')?await lookup(env,key):await lookup(env,key).catch(()=>null);
  const at=now();
  if(hit?.body&&hit.at!=null&&at>=hit.at&&at-hit.at<ttl){
    try{return JSON.parse(hit.body) as T}catch{ /* 损坏的缓存无效 */ }
  }
  const value=await fn();
  if(hit?.key) {
    await env.DB.prepare('INSERT OR REPLACE INTO api_cache (key,body,at) VALUES(?,?,?)')
      .bind(hit.key,JSON.stringify(value),at).run().catch(()=>console.warn('[report] cache write skipped'));
  }
  return value;
}
