// 头像只用于辨认，不能据此合并、认领或发送消息。后台只查官方接口和图床。
import { now, type Env } from '../env';
import { loadShopCtx, ttsCall, ttsCooling, TtsError } from '../lib/tts';

const day=86400;
export const avatarLife=30*day;
export const avatarKey=(shop:number,key:string)=>`avatar-cache/${shop}/${key}`;
export const avatarHandle=(raw:unknown)=>typeof raw==='string' && /^@?[a-z0-9._]{1,64}$/i.test(raw)
  ? raw.replace(/^@/,'').toLowerCase() : '';

export function avatarUrl(value:unknown,at=now()) {
  if(typeof value!=='string'||value.length>2048||/[\s\\<>"'\x00-\x1f]/.test(value)
    || !/^https:\/\/(?:[a-z0-9-]+\.)+(?:tiktokcdn(?:-us|-eu)?|byteimg|ibyteimg)\.com\//i.test(value)) return;
  try {
    const u=new URL(value);
    const exp=u.searchParams.get('x-expires')??u.searchParams.get('expires');
    const expires=exp==null?at+6*3600:Number(exp);
    if(!Number.isSafeInteger(expires)||expires<=at+60||u.username||u.password||u.hash) return;
    return {url:u.href,expires:Math.min(expires,at+7*day)};
  } catch { return; }
}

type Profile={username?:unknown;creator_open_id?:unknown;avatar?:{url?:unknown}|string;avatar_url?:unknown};
function photo(x:Profile|null|undefined,at:number) {
  const handle=avatarHandle(x?.username), id=x?.creator_open_id;
  if(!handle||(id!=null&&(typeof id!=='string'||!id.trim()||id.length>256))) return;
  const link=avatarUrl(typeof x?.avatar==='string'?x.avatar:x?.avatar?.url??x?.avatar_url,at);
  return link && {handle,id:id??null,...link};
}

// 只接受平台响应，不从表单或手工导入读取图片地址。每一页至多一次，故障不影响原有同步。
export async function rememberAvatars(env:Env,shop:number,users:Profile[],source:'market'|'sample'|'profile') {
  try {
    const at=now();
    const items=users.map(x=>photo(x,at)).filter(x=>x?.id);
    if(!items.length) return;
    await env.DB.prepare(`WITH incoming AS (
        SELECT value->>'handle' handle,value->>'id' oid,value->>'url' url,value->>'expires' expires FROM json_each(?1)
      ), people AS (
        SELECT handle,oid,url,MAX(expires) expires FROM incoming GROUP BY handle HAVING COUNT(DISTINCT COALESCE(oid,''))=1
      )
      INSERT INTO kol_avatar_cache(shop_id,handle,open_id,url,observed_at,expires_at,priority)
      SELECT ?2,p.handle,p.oid,p.url,?3,p.expires,?4 FROM people p
      WHERE ?4<8 OR EXISTS(SELECT 1 FROM kol_avatar_cache a WHERE a.shop_id=?2 AND a.handle=p.handle)
      ON CONFLICT(shop_id,handle) DO UPDATE SET
        open_id=COALESCE(kol_avatar_cache.open_id,excluded.open_id),url=excluded.url,expires_at=excluded.expires_at,
        observed_at=excluded.observed_at,next_at=0
      WHERE (kol_avatar_cache.open_id IS NULL OR kol_avatar_cache.open_id=excluded.open_id)
        AND kol_avatar_cache.lease_until<=?3 AND kol_avatar_cache.observed_at<=?3
        AND (kol_avatar_cache.url IS NULL OR kol_avatar_cache.expires_at<excluded.expires_at)
        AND (kol_avatar_cache.stored_at=0 OR kol_avatar_cache.stored_at<?3-86400)`)
      .bind(JSON.stringify(items),shop,at,source==='market'?8:source==='sample'?3:2).run();
  } catch { console.warn('[avatars] unavailable'); }
}

const maxBytes=512*1024;
async function download(url:string,request:typeof fetch) {
  const response=await request(url,{redirect:'manual',signal:AbortSignal.timeout(5000)});
  const type=response.headers.get('Content-Type')?.split(';')[0]?.toLowerCase().trim();
  if(response.status!==200||!type||!['image/jpeg','image/webp','image/png'].includes(type)
    ||Number(response.headers.get('Content-Length'))>maxBytes||!response.body) {
    await response.body?.cancel();
    return;
  }
  const reader=response.body.getReader();
  const bytes=new Uint8Array(maxBytes);
  let size=0;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done) break;
      if(size+value.length>maxBytes){await reader.cancel();return;}
      bytes.set(value,size);
      size+=value.length;
    }
  } finally {reader.releaseLock();}
  if(size<16) return;
  const head=String.fromCharCode(...bytes.subarray(0,12));
  if(type==='image/jpeg'? !head.startsWith('\xff\xd8\xff'):
    type==='image/png'? !head.startsWith('\x89PNG\r\n\x1a\n'): !(head.startsWith('RIFF')&&head.endsWith('WEBP'))) return;
  return {type,bytes:bytes.slice(0,size)};
}

type Job={shop_id:number;handle:string;open_id:string|null;image_key:string;url:string|null;
  expires_at:number;observed_at:number;stored_at:number;legacy:string|null};
async function lookup(env:Env,row:Job):Promise<Profile|null> {
  const ctx=await loadShopCtx(env,row.shop_id);
  const path='/affiliate_seller/202608/marketplace_creators/';
  if(row.open_id) {
    if(!/^[\w.-]{2,256}$/.test(row.open_id)||/^\.+$/.test(row.open_id)) return null;
    const d=await ttsCall<{creator?:Profile}>(env,ctx,path+encodeURIComponent(row.open_id),{retries:0});
    if(!d.creator||(d.creator.creator_open_id!=null&&d.creator.creator_open_id!==row.open_id)) return null;
    return {...d.creator,creator_open_id:row.open_id};
  }
  // 不能用全局旧 open_id 跨店取详情。只读搜索必须唯一精确命中。
  const d=await ttsCall<{creators?:Profile[]}>(env,ctx,path+'search',{
    method:'POST',query:{page_size:20},body:{keyword:row.handle},retries:0});
  const hits=(d.creators??[]).filter(x=>avatarHandle(x?.username)===row.handle);
  return hits.length===1?hits[0]:null;
}

type Store={id:number;scanned:number|null};
type Cached={handle:string;oid:string;link:string;at:number};
const scanPrefix='avatar:mkt-check:';
// 复用本店达人广场已有的官方响应，只为已有候选补图。每天最多一次，不在页面解析搜索结果。
// 不触碰会话或主档。只接受同名唯一身份、有效的签名地址，不能用旧结果替换新图。
async function reuseMarketImages(env:Env,stores:Store[],at:number) {
  const due=stores.filter(s=>!s.scanned||s.scanned<=at-day);
  if(!due.length)return;
  const batches=await env.DB.batch<Cached>(due.map(s=>{
    const prefix=`mkt:${s.id}:`;
    return env.DB.prepare(`WITH pages AS MATERIALIZED (
        SELECT body,at FROM api_cache WHERE key GLOB ?1 AND length(key)=?2+24
          AND substr(key,?2+1) NOT GLOB '*[^0-9a-f]*'
          AND at BETWEEN ?3 AND ?4 AND length(body)<=65536 AND json_valid(body)
        ORDER BY at DESC,key LIMIT 256
      ), photos AS (
        SELECT lower(CASE WHEN substr(u.value->>'username',1,1)='@' THEN substr(u.value->>'username',2)
            ELSE u.value->>'username' END) h,u.value->>'creator_open_id' oid,
          u.value->>'$.avatar.url' link,p.at
        FROM pages p CROSS JOIN json_each(p.body,'$.creators') u
        WHERE u.type='object' AND u.key<20 AND json_type(u.value,'$.username')='text'
          AND json_type(u.value,'$.creator_open_id')='text'
      ), hits AS MATERIALIZED (
        SELECT h,oid,link,MAX(at) at FROM photos GROUP BY h HAVING COUNT(DISTINCT oid)=1
      )
      SELECT a.handle,m.oid,m.link,m.at FROM hits m
      CROSS JOIN kol_avatar_cache a ON a.shop_id=?5 AND a.handle=m.h
      LEFT JOIN creators c ON c.handle=a.handle
      LEFT JOIN kol_creator_accounts v ON v.shop_id=a.shop_id AND v.handle=a.handle
      WHERE a.stored_at=0 AND a.url IS NULL AND a.observed_at<m.at AND a.lease_until<=?4
        AND (v.open_id IS NULL OR (v.creator_id=c.id AND v.open_id=m.oid))
        AND m.oid=COALESCE(a.open_id,v.open_id,c.open_id,m.oid) AND length(m.link) BETWEEN 1 AND 2048
      ORDER BY a.priority,m.at DESC,a.handle LIMIT 150`)
      .bind(prefix+'*',prefix.length,at-7*day,at,s.id);
  }));
  const writes:D1PreparedStatement[]=[];
  for(const [i,s] of due.entries()) {
    const items=batches[i].results.flatMap(r=>{
      const pic=photo({username:r.handle,creator_open_id:r.oid,avatar:r.link},at);
      if(!pic?.id||!/[?&](?:x-expires|expires)=\d+(?:&|$)/.test(pic.url)) return [];
      return [{...pic,at:r.at}];
    });
    if(items.length) writes.push(env.DB.prepare(`WITH hits AS (
        SELECT value->>'handle' h,value->>'id' oid,value->>'url' link,
          value->>'expires' expiry,value->>'at' seen FROM json_each(?1)
      )
      UPDATE kol_avatar_cache AS a SET open_id=m.oid,url=m.link,observed_at=m.seen,expires_at=m.expiry,next_at=0
      FROM hits m WHERE a.shop_id=?2 AND a.handle=m.h AND a.stored_at=0 AND a.url IS NULL
        AND a.observed_at<m.seen AND a.lease_until<=?3 AND (a.open_id IS NULL OR a.open_id=m.oid)`)
      .bind(JSON.stringify(items),s.id,at));
    writes.push(env.DB.prepare(`INSERT INTO api_cache(key,body,at) VALUES(?,'{}',?)
      ON CONFLICT(key) DO UPDATE SET at=MAX(at,excluded.at)`).bind(scanPrefix+s.id,at));
  }
  await env.DB.batch(writes);
}

// 各店内部仍按优先级取。先取哪家按十分钟时段轮换，单店不足再用其他店铺补足。
async function avatarJobs(env:Env,start:number,market:boolean) {
  const stores=(await env.DB.prepare(`SELECT s.id,c.at scanned FROM shops s
    LEFT JOIN api_cache c ON c.key=?||s.id WHERE s.status='active' ORDER BY s.id`)
    .bind(scanPrefix).all<Store>()).results;
  if(!stores.length) return [];
  await reuseMarketImages(env,stores,start).catch(()=>console.warn('[avatars] cache skipped'));
  const groups=market?[true,false]:[true];
  const sets=await env.DB.batch<Job>(groups.flatMap(ready=>stores.map(s=>env.DB.prepare(`
    SELECT a.*, CASE WHEN ac.open_id IS NULL THEN c.open_id END legacy
    FROM kol_avatar_cache a JOIN shops s ON s.id=a.shop_id AND s.status='active'
    LEFT JOIN creators c ON c.handle=a.handle
    LEFT JOIN kol_creator_accounts ac ON ac.shop_id=a.shop_id AND ac.handle=a.handle
    WHERE a.shop_id=? AND a.next_at<=? AND a.lease_until<=?
      AND ${ready?'a.url IS NOT NULL AND a.expires_at>?':'(a.url IS NULL OR a.expires_at<=?)'}
      AND (ac.open_id IS NULL OR (a.open_id=ac.open_id AND ac.creator_id=c.id))
    ORDER BY a.priority,a.next_at,a.stored_at,a.handle LIMIT ${ready?20:5}`)
    .bind(s.id,start,start,start+60))));
  return groups.flatMap((ready,g)=>{
    const queues=sets.slice(g*stores.length,(g+1)*stores.length);
    const first=Math.floor(start/600)%stores.length;
    const jobs:Job[]=[],max=ready?20:5;
    for(let round=0;round<max && jobs.length<max;round++) {
      for(let j=0;j<stores.length && jobs.length<max;j++){
        const job=queues[(first+j)%stores.length].results[round];
        if(job) jobs.push(job);
      }
    }
    return jobs;
  });
}


// 独立领取、短租约、写完图才记成功。失败不删除上一张图，也不重试平台读请求。
export async function refreshAvatars(env:Env, replenish=false, read:typeof lookup|null=lookup, request:typeof fetch=fetch) {
  const start=now();
  if(replenish) {
    await env.DB.prepare(`INSERT INTO kol_avatar_cache(shop_id,handle,open_id,priority)
      SELECT shop_id,handle,open_id,priority FROM kol_avatar_candidates WHERE 1
      ON CONFLICT(shop_id,handle) DO UPDATE SET priority=excluded.priority,
        open_id=COALESCE(kol_avatar_cache.open_id,excluded.open_id)
      WHERE lease_until<=unixepoch() AND (priority<>excluded.priority OR
        (kol_avatar_cache.open_id IS NULL AND excluded.open_id IS NOT NULL))`).run();
    await env.DB.prepare(`UPDATE kol_avatar_cache SET url=NULL,expires_at=0
      WHERE url IS NOT NULL AND expires_at<=? AND lease_until<=?`).bind(start,start).run();
  }
  // 不占用业务队列。已取到平台地址只读图床，其余每轮最多 5 个，同步中途遇冷却即停。
  const jobs=await avatarJobs(env,start,!!read);
  let calls=0,stored=0;
  for(const row of jobs){
    const at=now();
    if(at-start>=50) return {calls,stored};
    const direct=row.expires_at>at+60?avatarUrl(row.url,at):null;
    if(!direct && (!read||calls>=5||await ttsCooling(env,'mkt'))) return {calls,stored};
    const lease=at+180;
    const lock=await env.DB.prepare(`UPDATE kol_avatar_cache SET lease_until=? WHERE image_key=?
       AND observed_at=? AND stored_at=? AND lease_until<=? AND next_at<=?`)
      .bind(lease,row.image_key,row.observed_at,row.stored_at,at,at).run();
    if(!lock.meta.changes) continue;
    let ok=false,limited=false;
    try {
      let link=direct?.url;
      let oid=row.open_id;
      if(!link && read){
        if(calls) await new Promise(r=>setTimeout(r,2000));
        if(calls && await ttsCooling(env,'mkt')) {limited=true;return {calls,stored};}
        calls++;
        const hit=photo(await read(env,row),at);
        if(!hit || hit.handle!==row.handle || !hit.id || (row.open_id && hit.id!==row.open_id)
          || (!row.open_id && row.legacy && hit.id!==row.legacy)) continue;
        link=hit.url;
        oid=hit.id;
      }
      if(!link)continue;
      const img=await download(link,request);
      if(!img || now()>=lease-15) continue;
      const saved=await env.RAW.put(avatarKey(row.shop_id,row.image_key),img.bytes,{httpMetadata:{contentType:img.type}});
      if(!saved) continue;
      const done=await env.DB.prepare(`UPDATE kol_avatar_cache SET stored_at=?,open_id=?,next_at=?,url=NULL,
        expires_at=0,lease_until=0 WHERE image_key=? AND lease_until=?`)
        .bind(at,oid,at+14*day,row.image_key,lease).run();
      ok=!!done.meta.changes;
      if(ok) stored++;
    } catch(e) {
      limited=e instanceof TtsError && e.isRateLimited;
    } finally {
      if(!ok) await env.DB.prepare(`UPDATE kol_avatar_cache SET lease_until=0,next_at=?,url=NULL,expires_at=0
        WHERE image_key=? AND lease_until=?`).bind(at+(limited?900:direct?3600:day),row.image_key,lease).run();
    }
    if(limited) break;
  }
  return {calls,stored};
}
