import type {Lang} from './i18n';
import {esc,subnav} from './layout';
import {k} from './kol_i18n';
import {hotTitle} from './hot_rank';

const labels={
  low:['粉丝数 ≥','Followers ≥','Pengikut ≥'],high:['粉丝数 ≤','Followers ≤','Pengikut ≤'],
  new:['无平台合作标记','No partnership flag','Tanpa tanda kerja sama'],
  solo:['排除 MCN','Exclude MCNs','Tanpa MCN'],
} as const;
const count=(v:string|undefined)=>v&&/^\d{1,12}$/.test(v)?v:'';
type Query=Record<string,string|undefined>;
export function commonCriteria(q:Query) {
  const f:Record<string,string>={};
  const text=(q.keyword??q.q??'').trim().slice(0,100);
  if(text)f.q=text;
  for(const key of ['fmin','fmax'])if(count(q[key]))f[key]=q[key]!;
  for(const key of ['new_only','no_mcn'])if(q[key]==='1')f[key]='1';
  if(count(q.shop))f.shop=q.shop!;
  return f;
}
export function searchUrl(tab:'creators'|'radar'|'market',q:Query){
  const params=new URLSearchParams(commonCriteria(q));
  if(tab==='market'&&params.has('q')){
    params.set('keyword',params.get('q')!);
    params.delete('q');
  }
  return '/kol/creators'+(tab==='creators'?'':'/'+tab)+(params.size?'?'+params:'');
}
export function findTabs(L:Lang,on:string,q:Query){
  return subnav([...(['creators','radar','market'] as const).map(tab=>({
    label:k(L,tab==='market'?'market_search':tab),href:searchUrl(tab,q),on:on===tab,
  })),{label:k(L,'outreach'),href:'/kol/outreach',on:false},
    {label:hotTitle(L),href:'/products/hot?kind=creators',on:false}],2);
}
export function findForm(L:Lang,on:'creators'|'radar',q:Query,extra=''){
  const val=commonCriteria(q);
  const l=(key:keyof typeof labels)=>esc(labels[key][L==='zh'?0:L==='en'?1:2]);
  return `<form method="get" action="${searchUrl(on,{})}" class="inline findCreator" role="search">
    ${extra}${val.shop?`<input type="hidden" name="shop" value="${val.shop}">`:''}
    <label>${l('low')}<input name="fmin" type="number" min="0" max="999999999999" value="${val.fmin??''}"></label>
    <label>${l('high')}<input name="fmax" type="number" min="0" max="999999999999" value="${val.fmax??''}"></label>
    <label><input type="checkbox" name="new_only" value="1"${val.new_only?' checked':''}> ${l('new')}</label>
    <label><input type="checkbox" name="no_mcn" value="1"${val.no_mcn?' checked':''}> ${l('solo')}</label>
    <input aria-label="@username" name="q" type="search" maxlength="100" value="${esc(val.q??'')}" placeholder="@username"><button class="ghost">${k(L,'search')}</button></form>`;
}
export function filterCreators(q:Query){
  const f=commonCriteria(q);
  const word=(f.q??'').replace(/^@/,'').toLowerCase();
  const args:(string|number)[]=[],where:string[]=[];
  if(word){
    where.push(`(instr(cr.handle,?)>0 OR cr.id IN (SELECT creator_id FROM kol_creator_names WHERE instr(handle,?)>0)
      OR instr(lower(cr.nickname),?)>0)`);
    args.push(word,word,word);
  }
  if(f.fmin){where.push('cr.follower_count>=?');args.push(Number(f.fmin));}
  if(f.fmax){where.push('cr.follower_count<=?');args.push(Number(f.fmax));}
  if(f.no_mcn)where.push("IFNULL(cr.mcn_name,'')=''");
  if(f.new_only)where.push('IFNULL(cr.has_collaborated,0)=0');
  return {word,args,query:where.length?'WHERE '+where.join(' AND '):'',f};
}
export function matchRadar(f:Query,r:{handle:string;nickname:string|null;follower_count:number|null;mcn_name:string|null;has_collaborated:unknown}){
  const q=(f.q??'').toLowerCase().replace(/^@/,'');
  return (!q||r.handle.toLowerCase().includes(q)||String(r.nickname??'').toLowerCase().includes(q))
    && (!f.fmin||r.follower_count!=null&&r.follower_count>=Number(f.fmin))
    && (!f.fmax||r.follower_count!=null&&r.follower_count<=Number(f.fmax))
    && (!f.no_mcn||!r.mcn_name)&&(!f.new_only||!r.has_collaborated);
}
