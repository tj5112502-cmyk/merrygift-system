// 只发容量、增长和任务状态，不发送记录内容、链接、凭据或异常正文。
import { systemName } from '../lib/system_name';
import {jakartaDay, now, type Env} from '../env';
import {storageLimits,type StorageLimits} from './storage_limits';
import {sha256Hex, toHex} from '../lib/crypto';
import {DAY, notifyOnce, retentionDays} from './retention';
import {readR2Usage} from './r2usage';

export type Stats={
  day:string; at:number; size:number; counts?:Record<string,number>;
  backup?:{bytes:number;seconds:number;tables:number;verified?:boolean};
  r2?:{at:number;all:number;raw:number;backup:number;archive:number;media:number;rawAudit?:{over182:number;other:number}};
  rules: {name:string;removed:number;archived:number;pending:number|null;failures:number;lag:number;state:string}[];
};
const gb=1e9, mb=1e6;
const fmt=(n:number)=>Number((n/mb).toFixed(2))+' MB';
const delta=(n:number)=>n>0?'+'+n:String(n);
const num=(n:number)=>n.toLocaleString('en-US');
const dayOf=(at:number)=>new Date(at*1000).toISOString().slice(0,10);
const warnSeconds=900; // 独立 cron 的 15 分钟墙钟限制，CPU 上限另计。
export function compareStorage(s:Stats,prev:Stats|undefined,limits:StorageLimits) {
  if(!prev||prev.at>=s.at)return '新基线，待积累增长数据';
  const change=s.size-prev.size;
  const days=(s.at-prev.at)/DAY;
  const remaining=Math.ceil((limits.capacity*gb-s.size)*days/change);
  return '较上周 '+(change>0?'+':'')+fmt(change)+(change>0 && days>=6.9 && s.size<limits.capacity*gb?'，按周净增长约 '+remaining+' 天到容量上限':'');
}

export function storageMessage(s:Stats,prev:Stats|undefined,limits:StorageLimits) {
  const lines=[
    `【${systemName.zh}】存储周报 · `+s.day+'（雅加达）',
    `D1  ${fmt(s.size)} / ${limits.capacity} GB，${compareStorage(s,prev,limits)}`,
    s.r2 ? `R2  ${fmt(s.r2.all)} · 原始 ${fmt(s.r2.raw)} · 备份 ${fmt(s.r2.backup)} · 归档 ${fmt(s.r2.archive)} · 素材 ${fmt(s.r2.media)}（${jakartaDay(s.r2.at)} 扫描）`:'R2  暂无完整扫描',
    ...(s.r2?.rawAudit ? [`原始响应  上传已超 182 天 ${s.r2.rawAudit.over182} 个 · 其他原始前缀 ${s.r2.rawAudit.other} 个`] : []),
    s.backup ? `最近备份  ${s.backup.tables} 表 · ${fmt(s.backup.bytes)} · ${s.backup.seconds} 秒 · ${s.backup.verified?'分片和附件巡检通过':'独立巡检待核实'}`:'备份  未找到当日有效清单',
    '数据表前十 · 行数与一周变化',
  ];
  for(const [name,n] of Object.entries(s.counts??{}).sort((a,b)=>b[1]-a[1]).slice(0,10)){
    const old=prev?.counts?.[name];
    lines.push(name+'  '+num(n)+(old!=null?'  ('+delta(n-old)+')':''));
  }
  lines.push('近 7 天 · 清理 / 归档或压缩 / 仍待处理');
  for(const r of s.rules) lines.push(`${r.name}  ${r.removed} / ${r.archived} / ${r.pending??'未知'}${r.name==='video_samples'?' 条视频':''}${r.state==='observe'?'（观察期）':r.state!=='ok'?'（异常）':''}`);
  return lines.join('\n');
}

export function storageWarnings(s:Stats,l:StorageLimits) {
  const warn:string[]=[],urgent:string[]=[];
  const flag=(value:number,a:number,b:number,msg:string)=>{
    if(value>=b) urgent.push(msg);else if(value>=a)warn.push(msg);
  };
  flag(s.size/gb,l.warn,l.urgent,'D1 '+fmt(s.size));
  if(s.backup)flag(s.backup.seconds/warnSeconds*100,l.backupWarn,l.backupUrgent,'备份 '+s.backup.seconds+' 秒');
  if(!s.backup)warn.push('备份清单未能读取或校验');
  else if(s.backup.verified===false)warn.push('备份清单缺少匹配的独立巡检回执');
  if(s.r2?.rawAudit?.over182)warn.push('R2 仍有 '+s.r2.rawAudit.over182+' 个上传超过 182 天的原始响应，请核对索引和清理进度');
  if(s.r2&&s.at-s.r2.at>3*DAY)warn.push('R2 容量已超过三天没有完整扫描');
  if(!s.rules.length) warn.push('未找到保留任务记录');
  for(const r of s.rules){
    if(r.failures>=l.failures)urgent.push(r.name+' 连续 '+r.failures+' 天失败');
    else if(r.state==='missing'||r.state==='running')warn.push(r.name+' 未完成');
    else if(r.state==='ok' && r.lag>l.lag)warn.push(r.name+' 积压超 '+l.lag+' 天');
  }
  return {warn,urgent};
}


type Run={rule:string;scheduled_at:number;status:string;removed:number;archived:number;pending:number|null;oldest:number|null};
async function retentionStats(env:Env,at:number) {
  // Cron 的调度时间可带秒数。以雅加达自然日划分，读取截至本次采样的记录，
  // 不把 03:23:17 的成功误判为 03:23:00 漏跑，也不把上周同一天算进本周。
  const offset=7*3600;
  const localDay=(ts:number)=>Math.floor((ts+offset)/DAY);
  const today=localDay(at);
  const runs=(await env.DB.prepare(`SELECT rule,scheduled_at,status,removed,archived,pending,oldest
    FROM retention_runs WHERE scheduled_at BETWEEN ? AND ? ORDER BY scheduled_at`)
    .bind((today-29)*DAY-offset,at).all<Run>()).results;
  return Object.entries(retentionDays()).map(([name,days])=>{
    // 同日多次运行按最后状态判断，实际清理量则逐次累计。启用前不计为漏跑。
    const byDay=new Map<number,Run>();
    let removed=0,archived=0,failures=0;
    for(const r of runs)if(r.rule===name){
      const day=localDay(r.scheduled_at);
      byDay.set(day,r);
      if(day>=today-6) {
        removed+=r.removed; archived+=r.archived;
      }
    }
    const last=byDay.get(today);
    const oldest=Math.min(...byDay.keys());
    for(let day=today;day>=oldest;day--){
      const state=byDay.get(day)?.status;
      if(state==='ok'||state==='observe')break;
      failures++;
    }
    return {name,removed,archived,pending:last?.pending??null,failures,
      lag:last?.oldest==null?0:Math.max(0,(last.scheduled_at-last.oldest)/DAY-days),state:last?.status??'missing'};
  });
}

// 只在周一做一次精确计数。不扫业务字段，跳过系统、迁移与内部表。
async function rowCounts(db:D1Database) {
  const tables=(await db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all<{name:string}>())
    .results.map(r=>r.name).filter(n=>/^[a-z][a-z0-9_]*$/.test(n)&&!/^(?:sqlite_|d1_|cf_)/.test(n));
  const counts:Record<string,number>={};
  for(let i=0;i<tables.length;i+=25){
    const chunk=tables.slice(i,i+25);
    const rows=await db.batch<{n:number}>(chunk.map(n=>db.prepare('SELECT COUNT(*) n FROM "' + n + '"')));
    for(const [j,n] of chunk.entries())counts[n]=rows[j].results[0].n;
  }
  return counts;
}

async function backupStats(env:Env,at:number) {
  const day=dayOf(at);
  const obj=await env.RAW.get('backup/'+day+'/manifest.json');
  if(!obj?.checksums.sha256)return;
  const text=await obj.text();
  if(await sha256Hex(text)!==toHex(obj.checksums.sha256))return;
  const m=JSON.parse(text);
  if(m.day!==day||m.version!==1||!Array.isArray(m.tables)||!m.tables.length
    ||!Number.isSafeInteger(m.started)||!Number.isSafeInteger(m.finished)||m.finished<m.started)return;
  let bytes=0;
  for(const t of m.tables)for(const p of t.parts) {
    if(!Number.isSafeInteger(p.bytes)||p.bytes<0)return;
    bytes+=p.bytes;
  }
  // 同一天重新发布过的清单不能继承旧清单的成功记录。
  let verified=false;
  try{
    const raw=await env.DB.prepare("SELECT value FROM settings WHERE key='backup_check_last' AND encrypted=0").first<string>('value');
    const check=JSON.parse(raw||'null');
    verified=check?.ok===true&&check.digest===toHex(obj.checksums.sha256)&&check.tables===m.tables.length
      &&Number.isSafeInteger(check.scheduled)&&dayOf(check.scheduled)===day&&check.scheduled<=at;
  }catch{/* 没有可信回执时仍报告存储大小。 */}
  return {tables:m.tables.length,seconds:m.finished-m.started,bytes,verified};
}

async function takeSnapshot(env:Env,at:number,monday:boolean):Promise<Stats> {
  const size=(await env.DB.prepare('SELECT 1 AS ping').all()).meta.size_after;
  if(!Number.isFinite(size)||size<=0)throw new Error('size');
  const u=await readR2Usage(env).catch(()=>null);
  const part=(key:string)=>u?.by[key]?.bytes??0;
  return {day:jakartaDay(at)!,at,size,counts:monday?await rowCounts(env.DB):undefined,
    backup:await backupStats(env,at).catch(()=>undefined),
    r2:u?{at:u.at,all:u.total,raw:part('raw'),backup:part('backup'),archive:part('archive'),
      media:part('media')+part('cuts')+part('assets'),rawAudit:u.rawAudit}:undefined,
    rules:await retentionStats(env,at)};
}

export async function storageReport(env:Env,at=now()) {
  const day=jakartaDay(at)!;
  const monday=new Date(day+'T00:00:00Z').getUTCDay()===1;
  try{
    const row=await env.DB.prepare('SELECT snapshot,sent_at,warn_sent FROM storage_snapshots WHERE day=?')
      .bind(day).first<{snapshot:string;sent_at:number|null;warn_sent:number|null}>();
    if(row&&row.warn_sent&&(!monday||row.sent_at))return;
    const s:Stats=row?JSON.parse(row.snapshot):await takeSnapshot(env,at,monday);
    if(!row)await env.DB.prepare('INSERT OR IGNORE INTO storage_snapshots(day,snapshot) VALUES (?,?)')
      .bind(day,JSON.stringify(s)).run();
    const limits=await storageLimits(env);
    if(!row?.warn_sent) {
      const {urgent,warn}=storageWarnings(s,limits);
      const list=[...urgent.map(x=>'紧急 · '+x),...warn.map(x=>'提醒 · '+x)];
      if(!list.length||await notifyOnce(env,'threshold',`【${systemName.zh}】存储监控\n`+list.join('\n'),12*3600)==='accepted')
        await env.DB.prepare('UPDATE storage_snapshots SET warn_sent=? WHERE day=?').bind(now(),day).run();
    }
    if(monday&&!row?.sent_at){
      const prior=await env.DB.prepare('SELECT snapshot FROM storage_snapshots WHERE day=?')
        .bind(jakartaDay(at-7*DAY)).first<string>('snapshot');
      const msg=storageMessage(s,prior?JSON.parse(prior):undefined,limits);
      if(await notifyOnce(env,'weekly',msg,6*DAY)==='accepted')
        await env.DB.prepare('UPDATE storage_snapshots SET sent_at=? WHERE day=?').bind(now(),day).run();
    }
  }catch{
    await notifyOnce(env,'snapshot',`【${systemName.zh}】容量采样或周报生成失败，请查看运行状态。`);
    throw new Error('storage_snapshot');
  }
}
