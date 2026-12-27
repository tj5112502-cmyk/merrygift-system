// 只展示最后一次巡检回执。它是某一轮清单的可信比对值，不表示 R2 现有文件仍相同。
import {now,type Env} from '../env';
import type {Lang} from './i18n';
import {ts} from './layout';

const text={
  title:['最近备份巡检','Latest backup check','Pemeriksaan cadangan terakhir'],
  absent:['尚无有效回执','No valid receipt','Belum ada bukti yang valid'],
  failed:['巡检失败，请检查备份任务','Check failed. Review the backup job.','Pemeriksaan gagal. Periksa tugas pencadangan.'],
  passed:['巡检通过','Check passed','Pemeriksaan berhasil'],
  stale:['最近应执行的巡检尚未确认','Latest expected check is unconfirmed','Pemeriksaan terjadwal belum dikonfirmasi'],
  files:['个附件','attachments','lampiran'],
  tables:['张表','tables','tabel'],
  parts:['个分片','parts','bagian'],
  day:['归档日','Archive date','Tanggal arsip'],
  hint:['离线恢复时请核对该轮清单的 SHA-256。同日重跑须重新巡检。巡检通过不代表已完成独立复制或恢复演练。',
    'Use this manifest SHA-256 for an offline drill. A new run needs a new check. A check does not prove an independent copy or restore.',
    'Gunakan SHA-256 manifes ini untuk pemulihan luring. Cadangan baru perlu pemeriksaan baru. Pemeriksaan tidak membuktikan penyalinan atau pemulihan.'],
} as const;

export async function backupStatus(env:Env,L:Lang,at=now()){
  const w=(k:keyof typeof text)=>text[k][L==='zh'?0:L==='en'?1:2];
  const title=`<h2>${w('title')}</h2>`;
  const absent=title+`<p class="muted">${w('absent')}</p>`;
  const raw=await env.DB.prepare("SELECT value FROM settings WHERE key='backup_check_last' AND encrypted=0").first<string>('value');
  if(!raw)return absent;
  let r;
  try{r=JSON.parse(raw)}catch{return absent}
  const count=(v:number)=>Number.isSafeInteger(v)&&v>=0;
  if(!count(r?.scheduled)||!count(r.checked)||r.scheduled>r.checked||r.checked>at||!r.scheduled)return absent;
  if(r.ok===false)return title+`<p class="bad">${w('failed')} · ${ts(r.checked)}</p>`;
  if(r.ok!==true||!count(r.tables)||!r.tables||!count(r.parts)||!count(r.attachments)||
    typeof r.digest!=='string'||!/^[0-9a-f]{64}$/.test(r.digest))return absent;
  const day=new Date(r.scheduled*1000).toISOString().slice(0,10);
  // 04:07 WIB 独立巡检，允许 15 分钟运行时间，跨 UTC 日期仍依据计划时刻。
  const stamp=(s:number)=>Math.floor((s+7*3600-247*60)/86400);
  const stale=stamp(r.scheduled)<stamp(at-900);
  return title+`<p class="${stale?'bad':'ok'}">${w(stale?'stale':'passed')} · ${ts(r.checked)}</p>
    <p>${w('day')} ${day} UTC · ${r.tables} ${w('tables')} · ${r.parts} ${w('parts')} · ${r.attachments} ${w('files')}</p>
    <details class="more"><summary>manifest.json · SHA-256</summary>
      <p class="note">${w('hint')}</p><code style="overflow-wrap:anywhere">${r.digest}</code></details>`;
}
