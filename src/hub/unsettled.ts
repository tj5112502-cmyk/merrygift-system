// 未结算订单（TikTok 官方预估，只读）：整店读一遍汇总成一份快照；明细按页实时看，不落库
import type {Env} from '../env';
import {jakartaDay,now,toMinor} from '../env';
import {getSetting,setSetting} from '../lib/db';
import {loadShopCtx,ttsCall,ttsCooling,TtsError} from '../lib/tts';
import {activeShops} from './sync';

const PATH='/finance/202507/orders/unsettled',LOCK=600;
export type Sum={n:number;net:number};
export type Totals={n:number;net:number;revenue:number;fee:number;ship:number;adjust:number};
/** done=delivered 已签收 / 还没签收；days 按预计到账日；fees 是扣费明细（TikTok 原字段名） */
export type Snap={cur:string;all:Totals;delivered:Totals;open:Totals;days:Record<string,Sum>;noDate:Sum;reasons:Record<string,Sum>;fees:Record<string,number>;mixed?:boolean};
export type State={at:number;snap:Snap|null;run?:{start:number;token:string;snap:Snap;seen:number};err?:string};
const key=(s:number)=>'unsettled:'+s,lockKey=(s:number)=>'unsettled_lock:'+s;
const tot=():Totals=>({n:0,net:0,revenue:0,fee:0,ship:0,adjust:0});
const blank=():Snap=>({cur:'',all:tot(),delivered:tot(),open:tot(),days:{},noDate:{n:0,net:0},reasons:{},fees:{}});
const m=(v:unknown)=>toMinor(v as string)??0;

export type Tx={id:string;type:string;orderId:string;created:number;delivered:number;due:string;dueText:string;reason:string;cur:string;
  net:number;revenue:number;fee:number;ship:number;adjust:number;fees:Record<string,number>};
// 参考或互相包含的字段，不能和实际扣费一起列
const SKIP=/before_pit|pit_withheld|_payment_|_refund_amount|^sales_tax/;
export function parseTx(x:any):Tx{
  const est=String(x.estimated_settlement??'').trim(),unix=/^\d{10}$/.test(est)?Number(est):0;
  const fees:Record<string,number>={};
  for(const part of [x.fee_tax_breakdown?.fee,x.fee_tax_breakdown?.tax,x.shipping_cost_breakdown])
    for(const [k,v] of Object.entries(part??{}))
      if(typeof v!=='object'&&!SKIP.test(k)&&Number(v))fees[k]=(fees[k]??0)+m(v);
  return {id:String(x.id??''),type:String(x.type??'ORDER'),orderId:String(x.order_id||x.adjustment_order_id||''),created:Number(x.order_create_time)||0,
    delivered:Number(x.order_delivery_time)||0,due:unix?jakartaDay(unix)??'':'',dueText:unix?'':est.slice(0,60),reason:String(x.unsettled_reason??'').trim().slice(0,120),
    cur:String(x.currency??''),net:m(x.est_settlement_amount),revenue:m(x.est_revenue_amount),fee:m(x.est_fee_tax_amount),ship:m(x.est_shipping_cost_amount),
    adjust:m(x.est_adjustment_amount),fees};
}
export function addTx(s:Snap,t:Tx){
  if(!s.cur)s.cur=t.cur;
  else if(t.cur&&t.cur!==s.cur){s.mixed=true;return} // 不同币种不能相加
  for(const g of [s.all,t.delivered?s.delivered:s.open]){g.n++;for(const k of ['net','revenue','fee','ship','adjust'] as const)g[k]+=t[k]}
  const add=(o:Sum)=>{o.n++;o.net+=t.net};
  if(t.delivered)add(t.due?(s.days[t.due]??={n:0,net:0}):s.noDate);
  if(t.reason)add(s.reasons[t.reason]??={n:0,net:0});
  for(const [k,v] of Object.entries(t.fees))s.fees[k]=(s.fees[k]??0)+v;
}

export async function readUnsettled(env:Env,shop:number):Promise<State>{
  try{return JSON.parse(await getSetting(env,key(shop))??'null')??{at:0,snap:null}}catch{return {at:0,snap:null}}
}
type Page={transactions?:any[];next_page_token?:string;total_count?:number|string};
async function page(env:Env,shop:number,query:Record<string,string|number|undefined>){
  const d=await ttsCall<Page>(env,await loadShopCtx(env,shop),PATH,{query:{sort_field:'order_create_time',...query}});
  if(!Array.isArray(d?.transactions)&&(Number(d?.total_count??0)>0||d?.next_page_token))throw new Error('unsettled list missing');
  return {rows:(d?.transactions??[]).map(parseTx),next:d?.next_page_token||'',total:Number(d?.total_count??0)||0};
}
export const listUnsettled=(env:Env,shop:number,token:string,order:string)=>
  page(env,shop,{page_size:50,sort_order:'DESC',page_token:token||undefined,order_id:order||undefined});

/** 读到时间就停，下一轮从断点接着读；读完才替换页面上的快照。返回 true = 读完 */
export async function syncUnsettled(env:Env,shop:number,budgetMs:number){
  const t=now();
  const lock=await env.DB.prepare(`INSERT INTO settings(key,value,encrypted,updated_at) VALUES(?,'1',0,?)
    ON CONFLICT(key) DO UPDATE SET updated_at=excluded.updated_at WHERE settings.updated_at<=?`).bind(lockKey(shop),t,t-LOCK).run();
  if((lock.meta.changes??0)!==1)return false;
  const until=Date.now()+budgetMs,st=await readUnsettled(env,shop),save=()=>setSetting(env,key(shop),JSON.stringify(st));
  // 断点超过 2 小时就重来：期间已结算的会退出名单，接着读会混在一起
  if(!st.run||st.run.start<t-7200)st.run={start:t,token:'',snap:blank(),seen:0};
  try{
    for(;;){
      if(Date.now()>=until){await save();return false}
      const r=await page(env,shop,{page_size:100,sort_order:'ASC',page_token:st.run.token||undefined});
      for(const x of r.rows)addTx(st.run.snap,x);
      st.run.seen+=r.rows.length;
      if(r.next&&r.next===st.run.token)throw new Error('unsettled cursor');
      st.run.token=r.next;
      if(!r.next)break;
    }
    st.snap=st.run.snap;st.at=now();delete st.run;delete st.err;
    await save();
    return true;
  }catch(e){
    if(!(e instanceof TtsError&&e.isRateLimited))delete st.run;
    st.err=e instanceof TtsError?String(e.code):'read';
    await save();
    return false;
  }finally{
    await env.DB.prepare('UPDATE settings SET updated_at=0 WHERE key=?').bind(lockKey(shop)).run().catch(()=>{});
  }
}
/** 每小时调用：没读完的接着读；读完的满 5.5 小时再读一遍 */
export async function syncAllUnsettled(env:Env){
  for(const s of await activeShops(env)){
    if(await ttsCooling(env))return;
    const st=await readUnsettled(env,s.id);
    if(st.run||st.at<now()-19800)await syncUnsettled(env,s.id,90_000);
  }
}
