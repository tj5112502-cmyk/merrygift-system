// 两店推送对齐：读每家店已订阅的主题，用店铺授权把缺的补开，不用换 TikTok 后台账号
import type {Env} from '../env';
import {now} from '../env';
import {getSetting,setSetting} from '../lib/db';
import {loadShopCtx,ttsCall,TtsError} from '../lib/tts';
import {activeShops} from './sync';

// key = 接口里的主题名。官方接口文档没列出的写 null，只能在 Partner Center 里开
export const TOPICS=[
  {type:1,key:'ORDER_STATUS_CHANGE'},
  {type:11,key:'CANCELLATION_STATUS_CHANGE'},{type:12,key:'RETURN_STATUS_CHANGE'},{type:33,key:'NEW_MESSAGE_LISTENER'},
  {type:27,key:null},{type:56,key:null},{type:67,key:null},
] as const;
export type PushState={at:number;err?:string;failed?:string[];on:{type:string;ok:boolean}[]};
const PATH='/event/202309/webhooks',stateKey=(shop:number)=>'push_topics:'+shop;
export const pushUrl=(env:Env)=>`https://${env.API_HOST}/webhooks/tiktok`;

export async function readPush(env:Env,shop:number):Promise<PushState|null>{
  try{return JSON.parse(await getSetting(env,stateKey(shop))??'null')}catch{return null}
}
/** 接口只列出用接口开的订阅，看不到在 Partner Center 开的；所以近 14 天真收到过的主题也算已开，不重复订阅 */
export async function pushSeen(env:Env,shop:number){
  const {results}=await env.DB.prepare('SELECT type,MAX(received_at) at FROM webhook_events WHERE shop_id=? AND received_at>? GROUP BY type')
    .bind(shop,now()-14*86400).all<{type:number;at:number}>();
  return new Map(results.map(r=>[r.type,r.at]));
}
const code=(e:unknown)=>e instanceof TtsError?String(e.code):'network';

/** fix=false 只查看。补开只针对缺的或地址不对的主题，写接口不重试；某个主题失败不影响其他主题 */
export async function checkPush(env:Env,shop:number,fix:boolean){
  const url=pushUrl(env),old=await readPush(env,shop);
  try{
    const ctx=await loadShopCtx(env,shop);
    const list=async()=>{
      const d=await ttsCall<{webhooks?:{event_type?:string;address?:string}[];total_count?:number}>(env,ctx,PATH);
      if(!d?.webhooks&&Number(d?.total_count??0)>0)throw new Error('webhook list missing');
      return (d?.webhooks??[]).map(x=>({type:String(x.event_type??''),ok:x.address===url}));
    };
    let on=await list();
    const failed:string[]=[];
    if(fix){
      const seen=await pushSeen(env,shop);
      for(const t of TOPICS){
        if(!t.key||seen.has(t.type)||on.some(x=>x.type===t.key&&x.ok))continue;
        try{await ttsCall(env,ctx,PATH,{method:'PUT',body:{event_type:t.key,address:url},retries:0})}
        catch(e){failed.push(`${t.key} ${code(e)}`)}
      }
      on=await list();
    }
    const st:PushState={at:now(),on,...(failed.length?{failed}:{})};
    await setSetting(env,stateKey(shop),JSON.stringify(st));
    return st;
  }catch(e){
    const st:PushState={at:old?.at??0,on:old?.on??[],err:code(e)};
    await setSetting(env,stateKey(shop),JSON.stringify(st));
    return st;
  }
}
export async function checkAllPush(env:Env,fix:boolean){
  const out:{shop:number;st:PushState}[]=[];
  for(const s of await activeShops(env))out.push({shop:s.id,st:await checkPush(env,s.id,fix)});
  return out;
}
