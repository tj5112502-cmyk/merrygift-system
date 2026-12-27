// 市场热销榜 /products/hot：全印尼市场前 100，标出两家自营店的商品和达人库已有的达人
import type {Env,SessionUser} from '../env';
import {HOT_KINDS,HOT_SLOTS,hotList,type HotKind,type HotRow,type HotSlot} from '../hub/bestsellers';
import {MIN_FOLLOWERS} from '../hub/creator_radar';
import {activeShops} from '../hub/sync';
import {TtsError} from '../lib/tts';
import {numLocale} from '../lib/fmt';
import {inShopScope} from '../lib/db';
import {canOutreach,categoryTree} from '../kol/outreach';
import {canSeeKol} from '../kol/rules';
import {canSeeBiz} from './section_access';
import type {Lang} from './i18n';
import {esc,ts} from './layout';

const W={
  title:['市场热销榜','Market bestsellers','Terlaris di pasar'],
  note:['TikTok 官方的印尼全市场榜单，最多前 100 名，金额是区间。用来选品、看爆款视频和找达人，不代表本店销量。',
    'Official TikTok ranking for the whole Indonesian market, up to 100, GMV shown as a range. Not your own shop sales.',
    'Peringkat resmi TikTok untuk seluruh pasar Indonesia, maks 100, GMV dalam rentang. Bukan penjualan toko Anda.'],
  products:['商品','Products','Produk'],videos:['视频','Videos','Video'],creators:['达人','Creators','Kreator'],lives:['直播','LIVE','LIVE'],
  '1D':['最近 1 天','1 day','1 hari'],'7D':['近 7 天','7 days','7 hari'],'30D':['近 30 天','30 days','30 hari'],
  cat:['类目','Category','Kategori'],all:['全部类目','All categories','Semua kategori'],q:['关键词','Keywords','Kata kunci'],
  q_ph:['商品名或达人，多个用逗号隔开','Product or creator, comma separated','Produk atau kreator, pisahkan koma'],go:['筛选','Filter','Filter'],
  perfume:['香水','Perfume','Parfum'],gift:['礼盒','Gift sets','Hampers'],
  upto:['截至 {d}，{t} 更新','Up to {d}, updated {t}','Sampai {d}, diperbarui {t}'],
  stale:['TikTok 暂时读不到，下面是上次的榜单','TikTok is unavailable. Showing the last ranking.','TikTok tidak tersedia. Menampilkan peringkat terakhir.'],
  fail:['TikTok 暂时没有返回榜单，请稍后再试','TikTok did not return the ranking. Try again later.','TikTok tidak mengembalikan peringkat. Coba lagi nanti.'],
  tiny:['已隐藏 {n} 个粉丝不到 1,000 的账号，多是广告代理号，名次按 TikTok 原榜','{n} accounts under 1,000 followers are hidden, mostly ad agencies. Ranks follow TikTok.','{n} akun di bawah 1.000 pengikut disembunyikan, umumnya agensi iklan. Peringkat mengikuti TikTok.'],
  none:['榜单里没有符合的','No match in this ranking','Tidak ada yang cocok'],
  rank:['名次','Rank','Peringkat'],gmv:['成交额区间','GMV range','Rentang GMV'],shop:['店铺','Shop','Toko'],rating:['评分','Rating','Rating'],
  views:['播放','Views','Tayangan'],eng:['点赞 / 评论 / 分享','Likes / comments / shares','Suka / komentar / bagikan'],posted:['发布时间','Posted','Diposting'],
  hung:['挂的商品','Products','Produk'],fans:['粉丝','Followers','Pengikut'],likes:['获赞','Likes','Suka'],start:['开播时间','Started','Mulai'],length:['时长','Length','Durasi'],
  ours:['我们的','Ours','Milik kita'],known:['达人库已有','In library','Ada di pustaka'],invite:['去邀约','Invite','Undang'],watch:['看视频','Watch','Tonton'],
} as const;
const w=(L:Lang,k:keyof typeof W,v:Record<string,string>={})=>(W[k][L==='en'?1:L==='id'?2:0] as string).replace(/\{(\w)\}/g,(_,x)=>v[x]??'');
export const hotTitle=(L:Lang)=>w(L,'title');
export const canSeeHot=(u:SessionUser)=>canSeeBiz(u)||canSeeKol(u);
const DEFAULT_CAT='601450'; // 美妆个护（香水在这个一级类目下）
const QUICK={perfume:'parfum,perfume,edp,body mist',gift:'hampers,gift,kado,hadiah'} as const;

const n=(v?:number)=>v===undefined?'—':v.toLocaleString(numLocale());
/** 「Rp97000000.00~Rp191000000.00」加千分位，去掉小数 */
export const rangeText=(s:string)=>s?s.replace(/\d+(?:\.\d+)?/g,x=>Math.round(Number(x)).toLocaleString(numLocale())).replace('~',' – '):'—';
const words=(q:string)=>q.toLowerCase().split(/[,，]/).map(x=>x.trim().replace(/^@/,'')).filter(Boolean).slice(0,10);

export async function hotPage(env:Env,u:SessionUser,L:Lang,q:Record<string,string|undefined>){
  const kind:HotKind=HOT_KINDS.find(k=>k===q.kind)??'products',slot:HotSlot=HOT_SLOTS.find(s=>s===q.t)??'7D';
  const cat=kind!=='products'||q.cat==='all'?'':/^\d{1,12}$/.test(q.cat??'')?q.cat!:DEFAULT_CAT;
  const key=(q.q??'').trim().slice(0,100);
  const url=(o:Record<string,string>)=>'/products/hot?'+new URLSearchParams({kind,t:slot,...(kind==='products'&&q.cat?{cat:q.cat}:{}),...(key?{q:key}:{}),...o});
  const shops=(await activeShops(env)).filter(s=>inShopScope(u.shop_scope,s.id));
  const seg=(items:string,cls='seg')=>`<div class="${cls}" role="group">${items}</div>`;
  const tab=(href:string,label:string,on:boolean)=>`<a href="${esc(href)}"${on?' class="on" aria-current="true"':''}>${esc(label)}</a>`;
  const cats=kind==='products'&&shops.length?await categoryTree(env,shops[0].id).catch(()=>[]):[];
  const head=`<div class="card"><h2>${esc(w(L,'title'))}</h2><p class="muted">${esc(w(L,'note'))}</p>
${seg(HOT_KINDS.map(k=>tab('/products/hot?'+new URLSearchParams({kind:k,t:slot}),w(L,k),k===kind)).join(''))}
${seg(HOT_SLOTS.map(s=>tab(url({t:s}),w(L,s),s===slot)).join(''),'seg sub')}
<form method="get" action="/products/hot" class="inline"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="t" value="${slot}">
${cats.length?`<label>${esc(w(L,'cat'))}<select name="cat"><option value="all">${esc(w(L,'all'))}</option>${cats.map(c=>`<option value="${esc(c.id)}"${c.id===cat?' selected':''}>${esc(c.name)}</option>`).join('')}</select></label>`:''}
<label>${esc(w(L,'q'))}<input name="q" type="search" maxlength="100" value="${esc(key)}" placeholder="${esc(w(L,'q_ph'))}"></label><button class="ghost">${esc(w(L,'go'))}</button></form>
${kind==='creators'?'':`<div class="page-tools">${(['perfume','gift'] as const).map(k=>`<a href="${esc(url({q:QUICK[k]}))}">${esc(w(L,k))}</a>`).join('')}</div>`}`;
  let list;
  try{list=await hotList(env,kind,slot,cat)}
  catch(e){return `${head}</div><div class="card"><p class="bad">${esc(w(L,'fail'))}${e instanceof TtsError?` (${e.code})`:''}</p></div>`}
  const find=words(key),hit=(r:HotRow)=>!find.length||find.some(x=>`${r.name} ${r.handle??''} ${r.shop??''} ${(r.items??[]).map(i=>i.name).join(' ')}`.toLowerCase().includes(x));
  // 投放代理号靠广告消耗上榜，没有粉丝，邀约没意义；门槛和达人雷达一致
  const real=(r:HotRow)=>kind!=='creators'||r.followers===undefined||r.followers>=MIN_FOLLOWERS;
  const rows=list.rows.filter(r=>real(r)&&hit(r)),tiny=list.rows.filter(r=>!real(r)).length;
  const [mine,ownItems,known]=await env.DB.batch([
    env.DB.prepare("SELECT tts_shop_id id FROM shops WHERE tts_shop_id IS NOT NULL"),
    env.DB.prepare('SELECT DISTINCT product_id id FROM products WHERE product_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(rows.flatMap(r=>(r.items??[]).map(i=>i.id)))),
    env.DB.prepare('SELECT handle id FROM creators WHERE handle IN (SELECT value FROM json_each(?))').bind(JSON.stringify(rows.flatMap(r=>r.handle?[r.handle.toLowerCase()]:[]))),
  ]).then(r=>r.map(x=>new Set((x.results as {id:string}[]).map(y=>String(y.id)))));
  const pill=(k:'ours'|'known')=>` <span class="pill${k==='ours'?' ok':''}">${esc(w(L,k))}</span>`;
  const out=(href:string,label:string)=>`<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  const who=(r:HotRow)=>{
    if(!r.handle)return esc(r.name||'—');
    const h=r.handle.toLowerCase();
    return `${out(`https://www.tiktok.com/@${encodeURIComponent(r.handle)}`,'@'+esc(r.handle))}${canSeeKol(u)&&known.has(h)?pill('known'):''}`;
  };
  const invite=(r:HotRow)=>r.handle&&canOutreach(u)&&shops.length?`<div class="f12">${shops.map(s=>`<a href="/kol/outreach/search?${esc(new URLSearchParams({keyword:r.handle!,shop:String(s.id)}).toString())}">${esc(w(L,'invite'))} · ${esc(s.name)}</a>`).join(' ')}</div>`:'';
  const cols:Record<HotKind,[string,(r:HotRow)=>string][]>={
    products:[[w(L,'products'),r=>`<div class="pr-name">${r.img?`<img src="${esc(r.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" width="44" height="44" class="thumb" onerror="this.removeAttribute('src')">`:'<span class="thumb" style="width:44px;height:44px"></span>'}<div style="min-width:180px">${esc(r.name)}${mine.has(r.shopId??'')?pill('ours'):''}<div class="muted f12">${esc(r.id)}</div></div></div>`],
      [w(L,'shop'),r=>esc(r.shop||'—')],[w(L,'rating'),r=>Number(r.rating)>0?Number(r.rating).toFixed(1):'—']],
    videos:[[w(L,'videos'),r=>`<b>${esc(r.name||'—')}</b><div class="f12">${/^\d+$/.test(r.id)?out(`https://www.tiktok.com/@/video/${r.id}`,esc(w(L,'watch'))+' ↗'):''}</div>`],
      [w(L,'hung'),r=>(r.items??[]).map(i=>`<div class="f12">${esc(i.name)}${ownItems.has(i.id)?pill('ours'):''}</div>`).join('')||'—'],
      [w(L,'views'),r=>n(r.views)],[w(L,'eng'),r=>`${n(r.likes)} / ${n(r.comments)} / ${n(r.shares)}`],[w(L,'posted'),r=>ts(r.at)]],
    creators:[[w(L,'creators'),r=>`${who(r)}<div class="muted f12">${esc(r.name)}</div>${invite(r)}`],[w(L,'fans'),r=>n(r.followers)],[w(L,'likes'),r=>n(r.likes)]],
    lives:[[w(L,'lives'),r=>`${esc(r.name||'—')}<div class="f12">${who(r)}</div>${invite(r)}`],[w(L,'start'),r=>ts(r.at)],
      [w(L,'length'),r=>r.secs?`${Math.floor(r.secs/3600)}h ${Math.round(r.secs%3600/60)}m`:'—']],
  };
  const c=cols[kind];
  return `${head}
<p class="f12 ${list.stale?'bad':'muted'}" role="status">${list.stale?esc(w(L,'stale'))+' · ':''}${list.day?esc(w(L,'upto',{d:list.day,t:ts(list.at)})):''}${tiny?`<br>${esc(w(L,'tiny',{n:String(tiny)}))}`:''}</p></div>
<div class="card">${rows.length?`<table><thead><tr><th>${esc(w(L,'rank'))}</th><th>${esc(c[0][0])}</th><th>${esc(w(L,'gmv'))}</th>${c.slice(1).map(x=>`<th>${esc(x[0])}</th>`).join('')}</tr></thead><tbody>
${rows.map(r=>`<tr><td>${r.rank}</td><td>${c[0][1](r)}</td><td>${esc(rangeText(r.gmv))}</td>${c.slice(1).map(x=>`<td>${x[1](r)}</td>`).join('')}</tr>`).join('')}</tbody></table>`:`<p class="empty">${esc(w(L,'none'))}</p>`}</div>`;
}
