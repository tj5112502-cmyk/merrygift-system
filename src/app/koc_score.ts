import {maxPoints,type KocScore} from '../kol/koc_score';
import {esc,money} from './layout';
import type {Lang} from './i18n';

const words={
  score:['初评分','Preliminary score','Skor awal'],
  absent:['待补资料','No data yet','Data belum tersedia'],
  partial:['资料不全','Partial data','Data sebagian'],
  stats:['评分依据','Breakdown','Rincian'],
  rate:['申样履约率','Fulfilment rate','Tingkat pemenuhan'],
  gmv:['30 天带货额','30-day GMV','GMV 30 hari'],
  orders:['本店 90 天有效订单','Shop orders · 90 days','Pesanan toko · 90 hari'],
  posts:['平台内容数','Platform content count','Jumlah konten platform'],
  help:['按比例计分。四项满分标准分别为 100%、1,000 万印尼盾、5 单、20 条。缺项不计入分母，订单排除取消、未付、自营和归属冲突。仅供人工参考。',
    'Proportional caps are 100%, Rp 10 million, 5 orders and 20 posts. Missing metrics are excluded. Orders exclude cancellations, unpaid, own-channel and disputed sales. For manual review only.',
    'Batas nilai penuh 100%, Rp 10 juta, 5 pesanan, 20 konten. Data kosong tidak dihitung. Pesanan batal, belum dibayar, kanal sendiri dan atribusi ganda dikecualikan. Hanya untuk pertimbangan.'],
  preview:['查看初评分','Check score','Cek skor'],
  choose:['请先选择店铺并输入达人账号','Choose a shop and enter a username','Pilih toko dan masukkan nama pengguna'],
  loading:['查询中…','Checking…','Memeriksa…'],
  retry:['暂时无法评分，请核对店铺和账号。','Score unavailable. Check the shop and username.','Skor belum tersedia. Periksa toko dan nama pengguna.'],
} as const;
const word=(L:Lang,key:keyof typeof words)=>esc(words[key][L==='en'?1:L==='id'?2:0]);

export function scoreBadge(L:Lang,r?:KocScore){
  const body=r?.score==null?word(L,'absent'):`<b>${r.score}</b>/${r.weight}${r.weight<100?' · '+word(L,'partial'):''}`;
  return `<span class="sample-score" data-koc-score>${word(L,'score')} ${body}</span>`;
}
export function scoreCard(L:Lang,r?:KocScore){
  if(!r||r.score==null)return scoreBadge(L,r);
  const values=[r.rate==null?null:r.rate+'%',r.gmv==null?null:money(r.gmv,'IDR'),r.orders,r.content];
  const keys=['rate','gmv','orders','posts'] as const;
  return `<details class="sample-breakdown"><summary>${scoreBadge(L,r)} <span class="target">${word(L,'stats')}</span></summary>
    <dl>${keys.map((key,i)=>`<div><dt>${word(L,key)} · ${esc(values[i]??'—')}</dt><dd>${r.points[i]??'—'}/${maxPoints[i]}</dd></div>`).join('')}</dl>
    <p class="muted">${word(L,'help')}</p></details>`;
}
export const scoreStyles=`
.sample-score{display:inline-block;vertical-align:middle;white-space:normal;border-radius:var(--r-chip);padding:3px 7px;color:var(--text);background:var(--track);font-size:13px;font-variant-numeric:tabular-nums}
.sample-score b{font-size:15px}
.sample-breakdown{max-width:28rem;white-space:normal;overflow-wrap:anywhere}
.sample-breakdown summary{display:flex;flex-wrap:wrap;align-items:center;min-height:44px;gap:6px;cursor:pointer;font-size:13px}
.sample-breakdown dl>div{display:flex;justify-content:space-between;gap:8px;margin:5px 0}
.sample-breakdown dd{margin:0;flex:none;font-variant-numeric:tabular-nums}
`;
export function scorePreview(L:Lang){
  return `<div data-preview-koc>
  <button type="button" class="ghost">${word(L,'preview')}</button>
  <div aria-live="polite" data-choose="${word(L,'choose')}" data-retry="${word(L,'retry')}" data-loading="${word(L,'loading')}"></div>
  <script>(function(){
    const box=document.currentScript.parentElement,form=box.closest('form');
    const store=form.querySelector('[name=store],[name=shop_id],[name=shop]'),person=form.querySelector('[name=handle],[name=handles]');
    if(!store||!person)return;
    const out=box.querySelector('[aria-live]');
    let version=0;
    function clear(){version++;out.textContent=''}
    for(const field of [person,store]){
      field.addEventListener('input',clear);
      field.addEventListener('change',()=>{clear();if(person.value.trim()&&store.value)load()});
    }
    async function load(){
      const id=++version,handle=person.value.trim();
      if(!store.value||!/^@?[a-zA-Z0-9._]{2,40}$/.test(handle)){out.textContent=out.dataset.choose;return}
      out.textContent=out.dataset.loading;
      try{
        const url='/kol/koc/estimate?'+new URLSearchParams({store:store.value,handle});
        const r=await fetch(url,{cache:'no-store',redirect:'error'});
        if(!r.ok)throw Error();
        const data=await r.json();
        if(id===version&&typeof data.card==='string')out.innerHTML=data.card;
      }catch{if(id===version)out.textContent=out.dataset.retry}
    }
    box.querySelector('button').addEventListener('click',load);
  })()</script></div>`;
}
