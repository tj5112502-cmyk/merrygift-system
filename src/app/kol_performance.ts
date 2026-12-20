import { portrait } from './portraits';
import { now,jakartaDay,type Env,type SessionUser } from '../env';
import { deliveryReport } from '../kol/fulfilment_report';
import { KolError } from '../kol/service';
import { k } from './kol_i18n';
import type { Lang } from './i18n';
import { esc,money,ts } from './layout';

const labels={
  scope:['按合作创建日筛选，从签约审批完成或 KOC 立项通过起统计，展示截至当前的记录。','Filter by creation date. Includes approved contracts and active KOC deals through today.','Filter tanggal pembuatan. Termasuk kontrak disetujui dan KOC aktif sampai sekarang.'],
  start:['创建自','Created from','Dibuat mulai'],end:['创建至','Created through','Dibuat sampai'],
  all:['全部','All','Semua'],apply:['筛选','Apply','Terapkan'],gaps:['资料待核','Review gaps','Periksa data'],
  product:['合同商品 ID','Contract product ID','ID produk kontrak'],video:['付费短视频','Paid video','Video berbayar'],
  ontime:['准时验收 / 已到期或已验收条数','On time / due or accepted videos','Tepat waktu / video jatuh tempo atau diterima'],
  rework:['脚本、初稿及发布退回轮次','Script, draft and delivery returns','Pengembalian naskah, draf dan hasil'],
  koc:['KOC 换样','KOC seeding','Sampel KOC'],produced:['有合格视频 / 签收已到期合作','Accepted video / due sample deals','Video diterima / kerja sama sampel jatuh tempo'],
  unit:['每条合格视频成本','Cost per accepted video','Biaya per video diterima'],
  live:['达人直播','Creator LIVE','LIVE kreator'],length:['达标分钟 / 到期或验收约定分钟','Credited / contracted minutes due or accepted','Menit diakui / target jatuh tempo atau diterima'],
  hours:['已验收小时','Hours accepted','Jam disetujui'],hourly:['每小时净成交','Net GMV per hour','GMV bersih per jam'],
  facts:['每笔 KOC 成本含已到期未出片的投入。补播只抵本场差额。缺少费用、房间归属或时间证据时，相关金额或比率留空。','KOC costs include due deals without videos. Make-up time covers only the original shortfall. Missing evidence leaves metrics blank.','Biaya KOC mencakup kontrak jatuh tempo tanpa video. Menit pengganti hanya menutup kekurangan sesi asal. Metrik kosong jika bukti belum lengkap.'],
  details:['明细','Details','Rincian'],minutes:['分钟','min','menit'],due:['约定日','Due','Jatuh tempo'],
  accepted:['已验收','Accepted','Diterima'],cost:['投入','Cost','Biaya'],net:['净成交','Net GMV','GMV bersih'],
  prev:['上一页','Previous','Sebelumnya'],next:['下一页','Next','Berikutnya'],
};
export async function performancePanel(env:Env,u:SessionUser,L:Lang,shops:{id:number;name:string}[],q:Record<string,string>) {
  const l=(name:keyof typeof labels)=>esc(labels[name][{zh:0,en:1,id:2}[L]]);
  const id=(v:string)=>{if(v && !/^[1-9]\d{0,10}$/.test(v))throw new KolError('没有权限');return Number(v||0);};
  const shop=id(q.shop);
  const scope={shop,start:q.start??jakartaDay(now()-29*86400)!,end:q.end??jakartaDay(now())!,project:id(q.project),
    bd:id(q.bd),handle:(q.handle||'').slice(0,80),product:(q.product||'').slice(0,50)};
  const {rows,at,summary:{video,koc,live,gaps}}=await deliveryReport(env,u,scope);
  const view=['video','koc','live','gaps'].includes(q.view)?q.view:'all';
  const shown=rows.filter(r=>view==='all'||(view==='gaps'?r.missing:r.kind===view));
  const page=Math.min(Math.max(1,Math.ceil(shown.length/40)),Number.parseInt(q.page,10)>0?Number.parseInt(q.page,10):1);
  const url=(v:string,n=1)=>{
    const p=new URLSearchParams({view:v,page:String(n)});
    for(const [key,value] of Object.entries(scope)) if(value) p.set(key,String(value));
    return '/kol/performance?'+esc(p.toString())+'#breakdown';
  };
  const ratio=(n:number,base:number)=>base?n+' / '+base+' · '+(100*n/base).toFixed(1)+'%':'—';
  const moneyOf=(v:number|null)=>v==null?'—':money(v,'IDR');
  return `<section class="card"><h2>${k(L,'df_title')}</h2>
  <form data-live-filter class="inline" method="get" action="/kol/performance">
    <label>${l('start')}<input type="date" required name="start" value="${esc(scope.start)}"></label>
    <label>${l('end')}<input type="date" required name="end" value="${esc(scope.end)}"></label>
    <label>${k(L,'shop')}<select name="shop"><option value="">${l('all')}</option>
    ${shops.map(s=>`<option value="${s.id}" ${s.id===shop?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
    <label>${k(L,'project')} #<input size="5" name="project" inputmode="numeric" value="${scope.project||''}"></label>
    <label>${k(L,'handle')}<input name="handle" size="12" value="${esc(scope.handle)}"></label>
    <label>${l('product')}<input name="product" size="16" value="${esc(scope.product)}"></label>
    ${u.role==='bd'?'':`<label>BD #<input size="5" name="bd" inputmode="numeric" value="${scope.bd||''}"></label>`}
    <button>${l('apply')}</button></form>
  <p class="muted">${l('scope')} ${ts(at)} WIB</p>
  <div class="li"><a href="${url('video')}"><b>${l('video')} →</b></a>
    <p>${l('ontime')} · ${ratio(video.ontime,video.eligible)} · ${l('rework')} · ${video.rework}</p></div>
  <div class="li"><a href="${url('koc')}"><b>${l('koc')} →</b></a>
    <p>${l('produced')} · ${ratio(koc.produced,koc.mature)} · ${l('unit')} · ${moneyOf(koc.perVideo)} (${koc.videos})</p></div>
  <div class="li"><a href="${url('live')}"><b>${l('live')} →</b></a>
    <p>${l('length')} · ${ratio(live.credit,live.required)} · ${l('hours')} · ${live.hours.toFixed(2)} · ${l('hourly')} · ${moneyOf(live.perHour)}</p></div>
  <p class="muted">${l('facts')}</p><div id="breakdown" class="inline"><h3>${l('details')} · ${l(view as keyof typeof labels)} · ${shown.length}</h3>
    <a href="${url('all')}">${l('all')} · ${rows.length}</a>
    <a href="${url('gaps')}">${l('gaps')} · ${gaps} →</a></div>
  ${shown.slice((page-1)*40,page*40).map(r=>`<div class="li">
    <a href="/kol/c/${r.id}"><b>#${r.id} · ${portrait(r.handle,r.shop_id)}@${esc(r.handle)}</b> · ${esc(r.shop)} · ${l(r.kind as keyof typeof labels)} →</a>
    <div class="muted">${k(L,'project')} #${r.project??'—'} · BD ${esc(r.bd??'—')} ${r.missing?'· '+l('gaps'):''}</div>
    ${r.kind==='video'?`${l('due')} · ${esc(r.due??'—')} · ${l('ontime')} · ${ratio(r.ontime,r.eligible)} · ${l('rework')} · ${r.rework}`:
      r.kind==='koc'?`${l('due')} · ${esc(r.sampleDue??'—')} · ${l('accepted')} · ${r.done} · ${l('cost')} · ${moneyOf(r.cost)}`:
      `${l('length')} · ${ratio(r.credit,r.required)} · ${r.actual} ${l('minutes')} · ${l('net')} · ${moneyOf(r.net)}`}
    </div>`).join('') || `<p>${k(L,'none')}</p>`}
  <div class="inline">${page>1?`<a href="${url(view,page-1)}">← ${l('prev')}</a>`:''}
    ${page*40<shown.length?`<a href="${url(view,page+1)}">${l('next')} →</a>`:''}</div></section>`;
}
