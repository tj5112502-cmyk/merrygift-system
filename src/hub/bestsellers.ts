// 印尼市场热销榜（TikTok 官方接口，只读）：商品、视频、达人、直播各最多前 100 名。榜单是全市场的，不是本店数据
import type {Env} from '../env';
import {now} from '../env';
import {loadShopCtx,ttsCall,TtsError} from '../lib/tts';
import {activeShops} from './sync';

export const HOT_KINDS=['products','videos','creators','lives'] as const;
export type HotKind=typeof HOT_KINDS[number];
export const HOT_SLOTS=['1D','7D','30D'] as const;
export type HotSlot=typeof HOT_SLOTS[number];
export type HotRow={rank:number;gmv:string;id:string;name:string;
  img?:string;shop?:string;shopId?:string;rating?:string;                       // 商品
  views?:number;likes?:number;comments?:number;shares?:number;at?:number;items?:{id:string;name:string}[]; // 视频
  handle?:string;followers?:number;secs?:number};                                // 达人、直播
export type HotList={day:string;at:number;rows:HotRow[];stale?:boolean};

const FRESH=6*3600,BACK=4;
const text=(v:unknown,n=200)=>String(v??'').slice(0,n);
const num=(v:unknown)=>{const n=Number(v);return v===undefined||v===null||v===''||!Number.isFinite(n)?undefined:n};
const link=(v:unknown)=>{const s=String(v??'');return /^https:\/\/[^\s"'<>]+$/.test(s)?s:undefined};

export function parseHot(kind:HotKind,d:any):HotRow[]{
  const list=Array.isArray(d?.[kind])?d[kind]:[];
  return list.map((x:any):HotRow=>{
    const base={rank:Number(x.rank)||0,gmv:text(x.gmv_range,80)};
    if(kind==='products')return {...base,id:text(x.id,30),name:text(x.name),shop:text(x.shop_name,80),shopId:text(x.shop_id,30),
      rating:text(x.rating,8)||undefined,img:link(x.product_image?.thumb_urls?.[0])??link(x.product_image?.urls?.[0])};
    if(kind==='videos')return {...base,id:text(x.id,30),name:text(x.nick_name,80),views:num(x.views),likes:num(x.likes),comments:num(x.comments),
      shares:num(x.shares),at:num(x.publish_time),items:(x.product_infos??[]).slice(0,5).map((p:any)=>({id:text(p.product_id,30),name:text(p.product_name)}))};
    if(kind==='creators')return {...base,id:'',name:text(x.nick_name,80),handle:text(x.user_name,60).replace(/^@/,''),followers:num(x.followers_count),likes:num(x.likes_count)};
    return {...base,id:text(x.id,30),name:text(x.title),handle:text(x.creator_name,60).replace(/^@/,''),at:num(x.start_time),secs:num(x.duration)||undefined};
  }).filter((x:HotRow)=>x.rank>0).sort((a:HotRow,b:HotRow)=>a.rank-b.rank);
}

/** 每种榜单只留最近一份，6 小时内直接用缓存；平台报错时用旧的并标明。date 从昨天往前找，平台当天的数常常还没出 */
export async function hotList(env:Env,kind:HotKind,slot:HotSlot,cat=''):Promise<HotList>{
  const key=`best:${kind}:${slot}:${kind==='products'?cat:''}`;
  const old=await env.DB.prepare('SELECT body,at FROM api_cache WHERE key=?').bind(key).first<{body:string;at:number}>();
  if(old&&old.at>now()-FRESH)return JSON.parse(old.body);
  try{
    let last:unknown=null;
    for(const s of await activeShops(env)){
      let ctx;
      try{ctx=await loadShopCtx(env,s.id)}catch(e){last=e;continue}
      for(let i=1;i<=BACK;i++){
        const day=new Date((now()+7*3600-i*86400)*1000).toISOString().slice(0,10);
        try{
          const rows=parseHot(kind,await ttsCall<any>(env,ctx,`/analytics/202511/${kind}/bestselling`,{retries:1,query:{date:day,time_slot:slot,currency:'LOCAL',
            ...(kind==='products'&&cat?{category_id:cat}:{}),...(kind==='creators'?{author_type:'ALL'}:{})}}));
          if(!rows.length)continue;
          const v:HotList={day,at:now(),rows};
          await env.DB.prepare('INSERT OR REPLACE INTO api_cache(key,body,at) VALUES(?,?,?)').bind(key,JSON.stringify(v),v.at).run();
          return v;
        }catch(e){
          if(e instanceof TtsError&&e.isRateLimited)throw e;
          last=e;
        }
      }
    }
    if(last)throw last;
    return old?{...JSON.parse(old.body),stale:true}:{day:'',at:now(),rows:[]};
  }catch(e){
    if(!old)throw e;
    // 出错后先用旧榜 10 分钟，不在每次打开页面时都重试一遍
    const v:HotList={...JSON.parse(old.body),stale:true};
    await env.DB.prepare('UPDATE api_cache SET body=?,at=? WHERE key=? AND at=?').bind(JSON.stringify(v),now()-FRESH+600,key,old.at).run();
    return v;
  }
}
