// 冷归档独立于 35 天的整库备份。每月清单由只增不改的分片回执组成，不覆盖并发批次。
import type { Env } from '../env';
import { now } from '../env';
import { sha256Hex } from '../lib/crypto';

export type Kind = 'webhook_events'|'video_samples';
export type Archive = {
  version: 1; kind: Kind; month: string; track: number; first_at:number; last_at:number;
  rows:number; bytes:number; sha256:string; packed_bytes:number; packed_sha256:string;
};
export const PART_MAX = 1024*1024;
const hex=/^[a-f0-9]{64}$/;
const utf8 = new TextEncoder();
const size = (s:string) => utf8.encode(s).length;
const digest = async (b:Uint8Array) => sha256Hex(b.slice().buffer);
export const monthAt = (at:number) => new Date(at*1000).toISOString().slice(0,7);
function key(d:Archive) {
  if (d.version!==1 || !['webhook_events','video_samples'].includes(d.kind)
    || !hex.test(d.sha256) || !hex.test(d.packed_sha256) || d.bytes<1 || d.bytes>PART_MAX
    || d.packed_bytes<1 || d.packed_bytes>PART_MAX*2 || d.rows<1 || d.rows>500
    || !Number.isSafeInteger(d.track) || (d.kind==='webhook_events'?d.track!==0:d.track<=0)
    || d.first_at>d.last_at || d.month!==monthAt(d.first_at) || d.month!==monthAt(d.last_at)) throw Error('archive header');
  return `archive/${d.kind}/${d.month}/${d.track}-${d.sha256}`;
}
export function partRows<T>(source:T[], getTime:(r:T)=>number) {
  const rows:T[]=[];
  let n=0;
  for(const row of source) {
    if(rows.length===500 || monthAt(getTime(row))!==monthAt(getTime(source[0]))) break;
    n+=size(JSON.stringify(row))+1;
    if(n>PART_MAX) break;
    rows.push(row);
  }
  if(!rows.length) throw Error('empty or oversized part');
  return rows;
}

async function unpack(data:Uint8Array, expected:number) {
  const stream=new Response(data).body!.pipeThrough(new DecompressionStream('gzip'));
  const out=new Uint8Array(expected);
  const reader=stream.getReader();
  let n=0;
  for (;;) {
    const {done,value}=await reader.read();
    if(done) break;
    if(n+value.byteLength>expected) {await reader.cancel();throw Error('archive overflow')}
    out.set(value,n);
    n+=value.byteLength;
  }
  if(n!==expected) throw Error('archive size');
  return out;
}

async function immutable(bucket:R2Bucket, path:string, data:Uint8Array) {
  await bucket.put(path,data,{sha256:await digest(data),onlyIf:{etagDoesNotMatch:'*'}});
}

async function verifyData<T>(bucket:R2Bucket,d:Archive) {
  const obj=await bucket.get(key(d)+'.ndjson.gz');
  if(!obj || obj.size!==d.packed_bytes) throw Error('archive not found');
  const data=new Uint8Array(await obj.arrayBuffer());
  if(await digest(data)!==d.packed_sha256) throw Error('archive gzip');
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(await unpack(data,d.bytes));
  if(await sha256Hex(text)!==d.sha256 || !text.endsWith('\n')) throw Error('archive content');
  const rows=text.slice(0,-1).split('\n').map(line=>JSON.parse(line) as T);
  if(rows.length!==d.rows) throw Error('archive count');
  return rows;
}


export function manifestKey(d:Archive) { return key(d)+'.manifest.json'; }

async function verifyManifest(bucket:R2Bucket,d:Archive) {
  const f=await bucket.get(manifestKey(d));
  if(!f || f.size>2048 || await f.text()!==JSON.stringify(d)) throw Error('archive manifest');
}
export async function readPart<T>(bucket:R2Bucket,d:Archive) {
  await verifyManifest(bucket,d);
  return verifyData<T>(bucket,d);
}

export async function savePart<T>(env: Env, kind: Kind, track:number, rows:T[], getTime:(r:T)=>number) {
  if(!rows.length || rows.length>500) throw Error('archive count');
  const text=rows.map(r=>JSON.stringify(r)+'\n').join('');
  const length=size(text);
  if(length>PART_MAX) throw Error('archive size');
  const packed=await new Response(new Response(text).body!.pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  const times=rows.map(getTime);
  const d:Archive={version:1,kind,month:monthAt(times[0]),track,first_at:Math.min(...times),last_at:Math.max(...times),
    rows:rows.length,bytes:length,sha256:await sha256Hex(text),packed_bytes:packed.byteLength,packed_sha256:await sha256Hex(packed)};
  await immutable(env.RAW,key(d)+'.ndjson.gz',new Uint8Array(packed));
  await verifyData<T>(env.RAW,d);
  await immutable(env.RAW,manifestKey(d),utf8.encode(JSON.stringify(d)));
  await verifyManifest(env.RAW,d);
  await env.DB.prepare(`INSERT INTO archive_parts(kind,digest,month,track,first_at,last_at,records,manifest,verified_at)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(kind,digest) DO NOTHING`)
    .bind(kind,d.sha256,d.month,track,d.first_at,d.last_at,d.rows,JSON.stringify(d),now()).run();
  const check=await env.DB.prepare('SELECT manifest FROM archive_parts WHERE kind=? AND digest=?')
    .bind(kind,d.sha256).first<string>('manifest');
  if(check!==JSON.stringify(d)) throw Error('archive catalog');
  return d;
}
