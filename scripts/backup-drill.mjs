// 仅在机主控制的离线机器上使用。输入 R2 导出目录，绝不连接线上库或读取主密钥。
import {createHash} from 'node:crypto';
import {createReadStream,createWriteStream,chmodSync,existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,realpathSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {basename,dirname,join,resolve,sep} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';

let stage='输入参数';
const repo=dirname(dirname(fileURLToPath(import.meta.url)));
const require=createRequire(import.meta.url);
const {backupTables,collectFiles,attachmentPrefixes}=require('../src/ops/backup.ts');
const {manifestKey,readPart}=require('../src/ops/archive.ts');
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const count=n=>Number.isSafeInteger(n)&&n>=0;
const privateFile={flag:'wx',mode:0o600};
const marker='verified.json';
const inventory='files.ndjson';
const dbKey='restored.sqlite';
const utf8=new TextDecoder('utf-8',{fatal:true});

function check(condition) {
  if(!condition)throw Error('invalid backup');
}

// 仅接受目录内的普通文件；原始对象名、业务值、SQL 异常都不写到日志。
function keyParts(key) {
  check(typeof key==='string'&&!/[\\:\x00-\x1f\x7f]/.test(key));
  const parts=key.split('/');
  check(parts.every(name=>name&&name!=='.'&&name!=='..'));
  return parts;
}

function safe(root,key) {
  let path=root;
  for(const name of keyParts(key)) {
    path=join(path,name);
    check(!lstatSync(path).isSymbolicLink());
  }
  check(lstatSync(path).isFile());
  return path;
}

async function fileDigest(path) {
  const h=createHash('sha256');
  for await(const block of createReadStream(path))h.update(block);
  return h.digest('hex');
}

function openDatabase(target) {
  const file=target?join(target,dbKey):':memory:';
  if(target)writeFileSync(file,'',privateFile);
  const db=new DatabaseSync(file);
  const dir=join(repo,'migrations');
  try {
    for(const f of readdirSync(dir).filter(x=>x.endsWith('.sql')).sort())db.exec(readFileSync(join(dir,f),'utf8'));
    // 只清空新库迁移时生成的默认设置。旧会话、运行回执和汇总读资格不能继承。
    db.exec('PRAGMA foreign_keys=ON; BEGIN; DELETE FROM ai_routes; DELETE FROM settings;');
    return db;
  }catch(e){db.close();throw e}
}

function validateManifest(m,day,names) {
  check(m.version===1&&m.day===day&&count(m.started)&&count(m.finished)&&m.finished>=m.started);
  check(new Date(m.started*1000).toISOString().slice(0,10)===day);
  check(Array.isArray(m.tables)&&m.tables.length===names.length&&count(m.attachments));
  if(m.attachmentDigest!==undefined)check(m.attachments?digest(m.attachmentDigest):m.attachmentDigest==='');
  let prefix,parts=0,rows=0;
  const root='backup/'+day+'/';
  for(const [i,t] of m.tables.entries()){
    check(t.table===names[i]&&Array.isArray(t.parts)&&count(t.rows));
    let n=0;
    for(const [j,p] of t.parts.entries()){
      prefix??=p.key.slice(0,p.key.lastIndexOf('/')+1);
      check(prefix.startsWith(root)&&/^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/)?$/.test(prefix.slice(root.length)));
      check(p.key===prefix+t.table+'.'+String(j).padStart(3,'0')+'.ndjson');
      check(digest(p.sha256)&&count(p.rows)&&p.rows>0&&count(p.bytes)&&p.bytes>0);
      n+=p.rows;
      parts++;
    }
    check(n===t.rows);
    rows+=n;
  }
  return {tables:names.length,parts,rows,attachments:m.attachments};
}

async function restore(source,day,expected,out,planOnly=false) {
  check(/^\d{4}-\d\d-\d\d$/.test(day)&&digest(expected));
  const key='backup/'+day+'/manifest.json';
  stage='清单及可信摘要';
  const raw=readFileSync(safe(source,key));
  check(hash(raw)===expected);
  const m=JSON.parse(utf8.decode(raw));
  stage='隔离目录';
  const path=resolve(out);
  const target=join(realpathSync(dirname(path)),basename(path));
  check(!existsSync(target)&&![repo,source].some(parent=>target===parent||target.startsWith(parent+sep)));
  mkdirSync(target,{mode:0o700});
  const index=[];
  function record(key,bytes,sha256){index.push(JSON.stringify({key,bytes,sha256}))}
  function dest(key){
    const path=join(target,'objects',key);
    mkdirSync(dirname(path),{mode:0o700,recursive:true});
    return path;
  }
  function copyBytes(key,data) {
    writeFileSync(dest(key),data,privateFile);
    record('objects/'+key,data.length,hash(data));
  }
  stage='空库迁移';
  const db=openDatabase(planOnly?null:target);
  let totals;
  const files=new Map(),required=new Set(),signed=new Map();
  try {
    const names=await backupTables({prepare:sql=>({all:()=>({results:db.prepare(sql).all()})})});
    stage='表清单与分片顺序';
    totals=validateManifest(m,day,names);
    stage=planOnly?'生成原件清单':'分片校验与逐行恢复';
    for(const t of m.tables){
      // 表名来自固定的备份策略，字段名只从本地迁移生成的结构获取。
      const columns=db.prepare('PRAGMA table_info('+t.table+')').all().map(c=>c.name);
      check(columns.length&&columns.every(c=>/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(c)));
      const insert=db.prepare('INSERT INTO '+t.table+' ('+columns.map(c=>'"'+c+'"').join(',')+') VALUES ('+columns.map(()=>'?').join(',')+')');
      for(const p of t.parts) {
        const file=safe(source,p.key);
        check(lstatSync(file).size===p.bytes);
        const data=readFileSync(file);
        check(hash(data)===p.sha256);
        const lines=utf8.decode(data).split('\n');
        check(lines.length===p.rows);
        for(const line of lines) {
          const row=JSON.parse(line);
          check(Object.keys(row).length===columns.length&&columns.every(c=>Object.hasOwn(row,c)));
          collectFiles(files,t.table,row);
          if(t.table==='kol_reviews'&&(row.signed_key!=null||row.signed_digest!=null)){
            check(files.has(row.signed_key)&&digest(row.signed_digest));
            check(!signed.has(row.signed_key)||signed.get(row.signed_key)===row.signed_digest);
            signed.set(row.signed_key,row.signed_digest);
          }
          if(!planOnly)insert.run(...columns.map(c=>row[c]));
          else if(t.table==='archive_parts'){
            const d=JSON.parse(row.manifest);
            check(d.kind===row.kind&&d.sha256===row.digest);
            const name=manifestKey(d);
            required.add(name);
            required.add(name.replace(/\.manifest\.json$/,'.ndjson.gz'));
          }
        }
        if(!planOnly)copyBytes(p.key,data);
      }
    }
    check(files.size===m.attachments);
    for(const key of files.keys()){
      check(attachmentPrefixes.some(prefix=>key.startsWith(prefix)));
      keyParts(key);
    }
    if(planOnly){
      // 只从已按独立摘要核验的分片取原件引用，不展开整个存储桶，不将文件名写到终端。
      for(const key of files.keys())required.add(key);
      writeFileSync(join(target,'required.txt'),[...required].join('\n'),privateFile);
      return required.size;
    }
    stage='行数、外键与数据库完整性';
    for(const t of m.tables)check(db.prepare('SELECT COUNT(*) n FROM '+t.table).get().n===t.rows);
    check(!db.prepare('PRAGMA foreign_key_check').get());
    check(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok');
    db.exec('COMMIT');
    // 冷归档单独存储。验证压缩文件与解压内容，不能只复制索引。
    stage='冷归档';
    const archives=new Set();
    const bucket={async get(key){
      const file=safe(source,key);
      check(lstatSync(file).size<=2097152);
      const data=readFileSync(file);
      if(!archives.has(key)){copyBytes(key,data);archives.add(key)}
      return {size:data.length,text:()=>utf8.decode(data),arrayBuffer:()=>data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength)};
    }};
    for(const item of db.prepare('SELECT * FROM archive_parts').iterate()){
      const d=JSON.parse(item.manifest);
      check(d.kind===item.kind&&d.sha256===item.digest&&d.track===item.track&&d.month===item.month);
      check(d.rows===item.records&&d.first_at===item.first_at&&d.last_at===item.last_at);
      const rows=await readPart(bucket,d);
      const times=rows.map(row=>d.kind==='video_samples'?row.at:row.received_at);
      check(times.every(Number.isSafeInteger)&&Math.min(...times)===d.first_at&&Math.max(...times)===d.last_at);
      if(d.kind==='video_samples')check(rows.every(row=>row.track_id===d.track));
    }
    const lookup=db.prepare('SELECT manifest FROM archive_parts WHERE kind=? AND digest=?');
    for(const state of db.prepare('SELECT track_id,records,manifests FROM video_archive_state WHERE manifests IS NOT NULL').iterate()){
      const parts=JSON.parse(state.manifests);
      check(Array.isArray(parts)&&parts.length>0);
      let n=0,last=-1;
      for(const d of parts){
        check(d.kind==='video_samples'&&d.track===state.track_id&&d.first_at>last&&archives.has(manifestKey(d)));
        check(lookup.get(d.kind,d.sha256)?.manifest===JSON.stringify(d));
        last=d.last_at;
        n+=d.rows;
      }
      check(n===state.records);
    }
    totals.archiveFiles=archives.size;
  } finally {db.close()}
  const dbPath=join(target,dbKey);
  chmodSync(dbPath,0o600);
  record(dbKey,lstatSync(dbPath).size,await fileDigest(dbPath));
  // 大视频流式复制。原始 R2 的 etag 可能来自分片上传，不能冒充附件内容摘要。
  stage='附件引用与复制';
  for(const [key,info] of files) {
    const file=safe(source,key),size=lstatSync(file).size;
    check(size>0&&(info.bytes===null||info.bytes===size));
    const stream=createReadStream(file),h=createHash('sha256');
    stream.on('data',data=>h.update(data));
    await pipeline(stream,createWriteStream(dest(key),{flags:'wx',mode:0o600}));
    const sha256=h.digest('hex');
    if(signed.has(key))check(signed.get(key)===sha256);
    if(info.sha256)check(info.sha256===sha256);
    record('objects/'+key,size,sha256);
  }
  stage='索引与复读';
  copyBytes(key,raw);
  const list=index.join('\n');
  writeFileSync(join(target,inventory),list,privateFile);
  const receipt=JSON.stringify({version:1,day,manifest:expected,...totals,inventory:hash(list)});
  await verifyFiles(target,receipt);
  // 唯一完成标志最后创建。失败的半成品绝不允许覆盖重用。
  writeFileSync(join(target,marker),receipt,privateFile);
  return {receipt:hash(receipt),...totals};
}

async function verifyFiles(target,receipt){
  const meta=JSON.parse(receipt);
  check(meta.version===1&&digest(meta.manifest)&&digest(meta.inventory));
  const list=readFileSync(safe(target,inventory));
  check(hash(list)===meta.inventory);
  const lines=utf8.decode(list).split('\n');
  check(lines.length===meta.parts+meta.attachments+meta.archiveFiles+2);
  for(const line of lines){
    const entry=JSON.parse(line);
    const path=safe(target,entry.key);
    check(lstatSync(path).size===entry.bytes&&await fileDigest(path)===entry.sha256);
  }
}

async function main() {
  const [mode,root,a,b,c,...rest]=process.argv.slice(2);
  process.umask(0o077);
  if(mode==='plan'&&root&&a&&b&&c&&!rest.length){
    const n=await restore(realpathSync(root),a,b,c,true);
    console.log('已生成仅供只读导出的原件清单，共',n,'个对象。尚未制作副本。');
  }else if(mode==='copy'&&root&&a&&b&&c&&!rest.length){
    const report=await restore(realpathSync(root),a,b,c);
    console.log('隔离恢复及副本复读通过。附件按引用、已知大小和复制时内容核验，未核实原 R2 ETag。');
    console.log(JSON.stringify(report));
  }else if(mode==='verify'&&root&&digest(a)&&!b&&!c&&!rest.length){
    stage='回执与副本复读';
    const target=realpathSync(root),receipt=readFileSync(safe(target,marker));
    check(hash(receipt)===a);
    await verifyFiles(target,receipt);
    console.log('离线副本与独立保存的回执一致。');
  }else throw Error('参数错误');
}
main().catch(()=>{
  console.error('演练失败（'+stage+'）。请核对操作手册，勿使用未完成的副本。');
  process.exitCode=1;
});
