// 批量审样页的数据状态：最近更新时间，以及是否已和 TikTok 各状态总数核对
import type {Env} from '../env';
import type {Lang} from './i18n';
import {now} from '../env';
import {sampleKey} from '../kol/sample_status';
import {sampleStateKey} from '../kol/sample_sync';
import {esc,ts} from './layout';

const words={
  updated:['数据更新到','Updated','Diperbarui'],
  checked:['已和 TikTok 核对总数','Totals checked with TikTok','Total dicocokkan dengan TikTok'],
  running:['还没和 TikTok 核对完，数量可能不准，系统会接着补读','Not fully checked with TikTok yet, counts may be off. The system will continue.',
    'Belum selesai dicocokkan dengan TikTok, jumlah bisa belum tepat. Sistem akan melanjutkan.'],
  none:['还没有完整更新','No complete update yet','Belum ada pembaruan lengkap'],
};
export async function sampleSyncNote(env:Env,L:Lang,shop:number){
  const w=(k:keyof typeof words)=>words[k][L==='en'?1:L==='id'?2:0];
  const {results}=await env.DB.prepare('SELECT key,value FROM settings WHERE key IN (?,?,?) AND encrypted=0')
    .bind(sampleKey(shop,'active'),sampleKey(shop,'full'),sampleStateKey(shop)).all<{key:string;value:string}>();
  const get=(mode:'active'|'full')=>{
    try{return JSON.parse(results.find(r=>r.key===sampleKey(shop,mode))?.value??'null') as {state:string;ok:number}|null}
    catch{return null}
  };
  const a=get('active'),f=get('full');
  let err='';
  try{err=String(JSON.parse(results.find(r=>r.key===sampleStateKey(shop))?.value??'{}').err??'')}catch{}
  const good=!!f?.ok&&f.state==='ok'&&f.ok>now()-30*3600;
  return `<p class="f12 ${good?'muted':'bad'}" role="status">${a?.ok?w('updated')+' '+esc(ts(a.ok)):w('none')} · ${good?w('checked')+' '+esc(ts(f!.ok)):w('running')+(err?` (${esc(err)})`:'')}</p>`;
}
