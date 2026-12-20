// 已结束超过 30 天的曲线。按视频逐月归档，在同一 D1 事务里核对版本、压缩或恢复。
// 保留原始采集时间，小时代表点带统计权重，额外的精确边界点权重为零。
import type { Env } from '../env';
import { now } from '../env';
import { partRows, readPart, savePart, type Archive } from './archive';
import type { Totals } from './retention';

const DAY=86400;
const fields=['track_id','at','views','likes','comments','shares','saves','observed','status','slot_unix','origin'] as const;
const base=fields.join(',');
type Point={
  track_id:number;at:number;views:number|null;likes:number|null;comments:number|null;shares:number|null;
  saves:number|null;observed:string|null;status:string|null;slot_unix:number|null;origin:string|null;
};
type Weighted=Point & {bucket_n:number|null;bucket_failed:number|null};
type State={track_id:number;video_id:string;version:string;stage:string;records:number;kept:number;manifests:string};
type Target={id:number;video_id:string;cycle_start:number;last_sample_at:number|null;ended_at:number;track_until:number};
const valid=(p:Point)=>p.views!=null && (p.status==null||p.status==='ok');
const reverse=(rows:Point[],pick:(p:Point)=>boolean)=>[...rows].reverse().find(pick);

export function hourly(rows:Point[],start:number,last:number|null) {
  const anchors=new Set<number>();
  const keep=(r:Point|undefined)=>{if(r)anchors.add(r.at)};
  const days=new Set<number>();
  const hours=new Map<number,{rep:Point;n:number;failed:number}>();
  for(const p of rows) {
    const hour=Math.floor(p.at/3600);
    const d=Math.floor((p.at+25200)/DAY);
    const h=hours.get(hour)??{rep:p,n:0,failed:0};
    if(valid(p)){
      if(!days.has(d))keep(p); // 自定义日期的首个有效点与首日增量
      days.add(d);
    }else h.failed++;
    if(valid(p)||!valid(h.rep))h.rep=p;
    h.n++; hours.set(hour,h);
  }
  keep(rows[0]);keep(rows.at(-1));
  keep(reverse(rows,r=>r.views!=null));
  keep(reverse(rows,r=>r.origin==='monitor'));
  keep(reverse(rows,r=>r.origin!=='public'&&r.status==='ok'&&r.views!=null&&r.likes!=null&&r.comments!=null&&r.shares!=null));
  keep(reverse(rows,r=>r.at<=(last??0)-3600));
  for(const d of [1,3,7,14])keep(reverse(rows,r=>valid(r)&&r.at<=start+d*DAY));
  const out:Weighted[]=[];
  for(const p of rows) {
    const h=hours.get(Math.floor(p.at/3600))!;
    if(h.rep===p)out.push({...p,bucket_n:h.n,bucket_failed:h.failed});
    else if(anchors.has(p.at))out.push({...p,bucket_n:0,bucket_failed:0});
  }
  return out;
}


async function recover(env:Env,state:State) {
  const parts:Archive[]=JSON.parse(state.manifests);
  const rows:Point[]=[];
  if(!parts.length||parts.length>64)throw Error('video parts');
  for(const d of parts) {
    if(d.kind!=='video_samples'||d.track!==state.track_id)throw Error('video identity');
    const block=await readPart<Point>(env.RAW,d);
    if(block[0]?.at!==d.first_at||block.at(-1)?.at!==d.last_at)throw Error('video time');
    for(const p of block){
      if(p.track_id!==state.track_id||!Number.isSafeInteger(p.at)||p.at<=(rows.at(-1)?.at??-1)
         ||fields.some(k=>p[k]===undefined))throw Error('video point');
      rows.push(p);
    }
  }
  if(rows.length!==state.records)throw Error('video rows');
  return rows;
}

// 精确曲线只按已鉴权的单个追踪编号读取。缺失、散列不符时不能将稀疏点冒充原件。
export async function fullCurve(env:Env,id:number):Promise<Point[]> {
  const [state,hot,marker]=await env.DB.batch<State|Point>([
    env.DB.prepare("SELECT * FROM video_archive_state WHERE track_id=? AND stage='cold'").bind(id),
    env.DB.prepare(`SELECT ${base} FROM video_samples WHERE track_id=? AND bucket_n IS NULL ORDER BY at`).bind(id),
    env.DB.prepare('SELECT 1 FROM video_samples WHERE track_id=? AND bucket_n IS NOT NULL LIMIT 1').bind(id),
  ]);
  if(state.results.length!==marker.results.length || (state.results.length&&hot.results.length))throw Error('video state');
  if(state.results.length)return recover(env,state.results[0] as State);
  return hot.results as Point[];
}


// 移动标记只在 batch 事务内可见。每一条写入都带本轮随机版本条件，失去资格则全批不写。
async function replacePoints(env:Env,claim:D1PreparedStatement,id:number,version:string,old:number,rows:Weighted[],cold:boolean) {
  const active="track_id=? AND version=? AND stage='moving'";
  const guard=`EXISTS(SELECT 1 FROM video_archive_state WHERE ${active})`;
  const db=env.DB,stmt=[claim];
  for(let i=0;i<old;i+=500)stmt.push(db.prepare(`DELETE FROM video_samples WHERE rowid IN
    (SELECT rowid FROM video_samples WHERE track_id=? AND ${guard} LIMIT 500)`).bind(id,id,version));
  const cols=[...fields,'bucket_n','bucket_failed'] as const;
  const sql=`INSERT INTO video_samples(${cols.join(',')})
    SELECT ${cols.map((_,j)=>'value->>'+j).join(',')} FROM json_each(?) WHERE ${guard}`;
  for(let i=0;i<rows.length;i+=160) {
    const block=rows.slice(i,i+160).map(r=>cols.map(k=>r[k]));
    stmt.push(db.prepare(sql).bind(JSON.stringify(block),id,version));
  }
  // 行数不符触发 CHECK，回滚整个批次。
  stmt.push(db.prepare(`UPDATE video_archive_state SET stage=CASE WHEN
    (SELECT COUNT(*) FROM video_samples WHERE track_id=?)=? THEN ? ELSE 'invalid' END WHERE ${active}`)
    .bind(id,rows.length,cold?'cold':'moving',id,version));
  if(!cold)stmt.push(db.prepare(`DELETE FROM video_archive_state WHERE ${active}`).bind(id,version));
  const result=await db.batch(stmt);
  return Boolean(result[0].meta.changes);
}

async function restore(env:Env,s:State,rows:Point[]) {
  const claim=env.DB.prepare(`UPDATE video_archive_state SET stage='moving'
    WHERE track_id=? AND version=? AND stage='cold' AND kept=(SELECT COUNT(*) FROM video_samples WHERE track_id=?)
      AND EXISTS(SELECT 1 FROM video_tracks WHERE id=? AND video_id=?)`)
    .bind(s.track_id,s.version,s.track_id,s.track_id,s.video_id);
  const raw=rows.map(p=>({...p,bucket_n:null,bucket_failed:null}));
  if(!await replacePoints(env,claim,s.track_id,s.version,s.kept,raw,false))throw Error('video changed');
}

// 插件迟到的单点，或 CSV 尾部真实出现的新时间，必须先恢复原件才能参与重算。
// 整份历史 CSV 再次上传只比对相关时间，不会因为重复或冲突把历史视频全部写回热库。
export async function beforeSamples(env:Env,requested:Map<number,Set<number>>,existing?:(p:Point)=>void) {
  if(!requested.size)return;
  const ids=[...requested.keys()];
  for(let i=0;i<ids.length;i+=100){
    const states=await env.DB.prepare(`SELECT * FROM video_archive_state WHERE stage='cold'
      AND track_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids.slice(i,i+100))).all<State>();
    for(const s of states.results){
      const rows=await recover(env,s),at=requested.get(s.track_id)!;
      let n=0;
      for(const p of rows)if(at.has(p.at)){n++;existing?.(p)}
      if(n<at.size)await restore(env,s,rows);
    }
  }
}

// 只处理已关停、原周期也已结束的确定视频。按轨迹索引查最后一笔，不按 15 分钟点扫全库。
const due=`t.ended_at IS NOT NULL AND t.ended_at<?1 AND t.track_until<?1 AND t.video_id IS NOT NULL
  AND t.cycle_start IS NOT NULL AND t.kind IS NOT NULL AND COALESCE(t.last_sample_at,0)<?1
  AND (SELECT MAX(at) FROM video_samples WHERE track_id=t.id)<?1`;
const maxRows=6000;
async function pack(env:Env,t:Target,at:number,cutoff:number,observe:boolean,totals:Totals) {
  const db=env.DB;
  const version=crypto.randomUUID();
  const lock=await db.prepare(`INSERT INTO video_archive_state(track_id,video_id,version,stage,attempted)
    SELECT t.id,t.video_id,?2,'reading',?3 FROM video_tracks t WHERE t.id=?4 AND t.video_id=?5 AND ${due}
    ON CONFLICT(track_id) DO UPDATE SET version=excluded.version,video_id=excluded.video_id,stage='reading',attempted=excluded.attempted
    WHERE video_archive_state.stage IN ('reading','observed')`)
    .bind(cutoff,version,at,t.id,t.video_id).run();
  if(!lock.meta.changes)return;
  const rows=(await db.prepare(`SELECT ${base} FROM video_samples WHERE track_id=? AND bucket_n IS NULL
    ORDER BY at LIMIT ${maxRows+1}`).bind(t.id).all<Point>()).results;
  if(!rows.length||rows.length>maxRows)throw Error('video size');
  const manifests:Archive[]=[];
  for(let i=0;i<rows.length;){
    const part=partRows(rows.slice(i),r=>r.at);
    if(manifests.length>=64)throw Error('video parts');
    manifests.push(await savePart(env,'video_samples',t.id,part,r=>r.at));
    i+=part.length;
  }
  const result=hourly(rows,t.cycle_start,t.last_sample_at);
  const claim=db.prepare(`UPDATE video_archive_state SET stage=?2,records=?3,kept=?4,manifests=?5
    WHERE track_id=?6 AND version=?7 AND stage='reading'
    AND (SELECT COUNT(*) FROM video_samples WHERE track_id=?6)=?3
    AND EXISTS(SELECT 1 FROM video_tracks t WHERE t.id=?6 AND ${due} AND t.video_id=?8
      AND t.cycle_start=?9 AND t.last_sample_at IS ?10 AND t.track_until=?11 AND t.ended_at=?12)`)
    .bind(cutoff,observe?'observed':'moving',rows.length,result.length,JSON.stringify(manifests),
      t.id,version,t.video_id,t.cycle_start,t.last_sample_at,t.track_until,t.ended_at);
  const ok=observe?(await claim.run()).meta.changes:await replacePoints(env,claim,t.id,version,rows.length,result,true);
  if(!ok)return;
  totals.batches+=manifests.length;
  totals.archived+=rows.length;
  if(!observe)totals.removed+=rows.length-result.length;
}

export async function retainVideos(env:Env,at:number,observe:boolean,t:Totals,until:number) {
  const cutoff=at-30*DAY;
  const from=`FROM video_tracks t LEFT JOIN video_archive_state a ON a.track_id=t.id
    WHERE ${due} AND (a.track_id IS NULL OR a.stage='reading' ${observe?'':"OR a.stage='observed'"})`;
  const tracks=(await env.DB.prepare(`SELECT t.id,t.video_id,t.cycle_start,t.last_sample_at,t.ended_at,t.track_until
    ${from} ORDER BY IFNULL(a.attempted,0),t.ended_at,t.id LIMIT 80`).bind(cutoff).all<Target>()).results;
  let errors=0;
  for(const track of tracks){
    if(Date.now()>=until||t.batches>=70)break;
    try{await pack(env,track,at,cutoff,observe,t)}
    catch{errors++}
    if(errors>=3)break;
  }
  const left=await env.DB.prepare(`SELECT COUNT(*) n,MIN(t.ended_at) first_at ${from}`).bind(cutoff)
    .first<{n:number;first_at:number|null}>();
  if(!left)throw Error('video stats');
  t.pending=left.n; // 待处理以视频条数计；归档和节省以采集点计。
  t.oldest=left.first_at;
  if(errors)throw Error('video archive');
}
