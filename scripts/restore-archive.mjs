// 断网用法：node scripts/restore-archive.mjs 全新目录 123-摘要.manifest.json ...
// 请按同一条 video_archive_state.manifests 选择分片。归档清单与 .ndjson.gz 放在同一目录。
// 每批还原到新目录，不连接生产数据库。保留清单中的内容摘要供比对。
import {createHash} from 'node:crypto';
import {readFileSync,mkdirSync,writeFileSync,statSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
const [output,...paths]=process.argv.slice(2);
assert(output&&paths.length,'指定全新目录和分片清单');
const hash=b=>createHash('sha256').update(b).digest('hex');
const names=new Set();
const items=[];
for(const file of paths) {
  assert(statSync(file).size<=2048);
  const d=JSON.parse(readFileSync(file,'utf8'));
  assert(d.version===1 && ['webhook_events','video_samples'].includes(d.kind));
  assert(/^[a-f0-9]{64}$/.test(d.sha256)&&Number.isSafeInteger(d.track)&&d.track>=0);
  const name=d.track+'-'+d.sha256;
  assert(!names.has(name)&&basename(file)===name+'.manifest.json');
  names.add(name);
  const zipped=join(dirname(file),name+'.ndjson.gz');
  assert(d.packed_bytes<=2097152&&statSync(zipped).size===d.packed_bytes);
  const packed=readFileSync(zipped);
  assert.equal(hash(packed),d.packed_sha256);
  const body=gunzipSync(packed,{maxOutputLength:1048576});
  assert.equal(body.length,d.bytes);
  assert.equal(hash(body),d.sha256);
  assert(body.at(-1)===10);
  const rows=new TextDecoder('utf8',{fatal:true}).decode(body).slice(0,-1).split('\n').map(s=>JSON.parse(s));
  assert(rows.length>0&&rows.length<=500&&rows.length===d.rows);
  const times=rows.map(r=>d.kind==='video_samples'?r.at:r.received_at);
  assert(Math.min(...times)===d.first_at&&Math.max(...times)===d.last_at);
  assert(times.every(t=>Number.isSafeInteger(t)&&new Date(t*1000).toISOString().slice(0,7)===d.month));
  if(d.kind==='video_samples')assert(d.track>0&&rows.every(r=>r.track_id===d.track));
  else assert.equal(d.track,0);
  items.push({zipped,name,d});
}
mkdirSync(output,{mode:0o700});
for(const {zipped,name,d} of items) {
  const packed=readFileSync(zipped);
  assert.equal(hash(packed),d.packed_sha256);
  const body=gunzipSync(packed,{maxOutputLength:1048576});
  assert.equal(hash(body),d.sha256);
  writeFileSync(join(output,name+'.ndjson'),body,{mode:0o600,flag:'wx'});
}
console.log('已核对并还原',items.length,'片，',items.reduce((s,r)=>s+r.d.rows,0),'行。');
