import {productPicture} from './product_photos';
import type {Env, SessionUser} from '../env';
import {inShopScope} from '../lib/db';
import {FATE_SQL as f} from './fulfillment';
import {t, type Lang} from './i18n';
import {esc, money, pageOf, pager, ts, panelHead} from './layout';

const words={
  orders:['订单','Orders','Pesanan'],all:['全部','All','Semua'],sale:['销售单','Sales','Penjualan'],sample:['样品单','Samples','Sampel'],zero:['零元单','Zero value','Tanpa biaya'],
  pre:['发货前取消','Cancelled before shipment','Batal sebelum dikirim'],post:['发货后取消','Cancelled after shipment','Batal setelah dikirim'],
  rejected:['拒收','Rejected','Ditolak'],redelivery:['派送失败待定','Failed attempt, pending','Gagal antar, menunggu'],delivered:['已签收','Delivered','Diterima'],shipped:['已发货','Shipped','Dikirim'],
  creator:['达人订单','Creator orders','Pesanan kreator'],refund:['已退款','Refunded','Dikembalikan'],
  id:['订单号','Order ID','ID pesanan'],fate:['订单范围','Order filter','Filter pesanan'],type:['类型','Type','Jenis'],
  from:['起始日','From','Dari'],to:['截止日','To','Sampai'],source:['来源','Source','Sumber'],
  find:['查询','Search','Cari'],reset:['清除条件','Reset filters','Atur ulang'],province:['省份','Province','Provinsi'],
  sales:['买家实付','Buyer payment','Pembayaran pembeli'],detail:['订单详情','Order details','Detail pesanan'],
  back:['返回订单','Back to orders','Kembali ke pesanan'],product:['商品','Product','Produk'],
  hint:['按雅加达下单日筛选，同一订单只列一次。','Jakarta order date. Each order is listed once.','Tanggal pemesanan Jakarta. Setiap pesanan dicantumkan sekali.'],
  item:['商品条件匹配订单中的明细，金额为整单实付。','Item filters match order lines. Amounts are for the whole order.','Filter berlaku untuk item pesanan. Nilai untuk seluruh pesanan.'],
  range:['请检查日期范围','Check the date range','Periksa rentang tanggal'],
  empty:['没有符合条件的订单','No matching orders','Tidak ada pesanan yang cocok'],
} as const;
const label=(L:Lang,key:keyof typeof words)=>esc(words[key][L==='zh'?0:L==='id'?2:1]);
export const refundDone=`(a.kind = 'return' AND (a.status LIKE '%COMPLETE%' OR a.status LIKE '%SUCCESS%'))`;
export const orderSource=`COALESCE(UPPER((SELECT MAX(aff.content_type) FROM affiliate_orders aff
    WHERE aff.shop_id=o.shop_id AND aff.order_id=o.order_id)), CASE WHEN o.creator_username IS NOT NULL THEN 'creator' ELSE 'own' END)`;
const states={pre:f.preCancel,rejected:f.rejected,redelivery:f.redelivery,post:f.postCancel,delivered:f.delivered,shipped:f.shipped,
  creator:'o.creator_username IS NOT NULL',
  refund:`EXISTS(SELECT 1 FROM after_sales a WHERE a.shop_id=o.shop_id AND a.order_id=o.order_id AND ${refundDone})`,
};
type State=keyof typeof states;
type Query=Record<string,string|undefined>;
const path=(q:Query)=>{
  const p=new URLSearchParams();
  for(const [k,v] of Object.entries(q))if(v)p.set(k,v);
  return '/orders/list'+(p.size?'?'+p:'');
};
export const orderDetailPath=(shop:number,id:string)=>path({shop:String(shop),id,detail:'1'});
export function orderLink(html:string,shop:number,from:string,to:string,fate:State|'all'='all',extra:{sku?:string|null;pid?:string;src?:string}={}){
  const {sku,...rest}=extra;
  const missing=sku===null?'null':sku===''?'empty':'';
  return `<a class="drill" href="${esc(path({shop:String(shop),from,to,type:'sale',active:'1',fate,sku:sku??'',missing,...rest}))}">${html}</a>`;
}
type Row={shop_id:number;order_id:string;create_time:number;status:string;currency:string;total_minor:number;
  order_type:string;creator_username:string|null;region_l1:string|null;synced_at:number};
const fields='o.shop_id,o.order_id,o.create_time,o.status,o.currency,o.total_minor,o.order_type,o.creator_username,o.region_l1,o.synced_at';
const valid=(s:string)=>!s||(/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s);
export async function orderList(env:Env,u:SessionUser,L:Lang,q:Query,business:boolean){
  const active=q.active==='1';
  const shops=(await env.DB.prepare(`SELECT id,name FROM shops ${active?"WHERE status='active'":''} ORDER BY id`)
    .all<{id:number;name:string}>()).results.filter(s=>inShopScope(u.shop_scope,s.id));
  const shop=Number(q.shop||0),ids=shops.filter(s=>shop===0||s.id===shop).map(s=>s.id);
  const id=(q.id??'').trim(), detail=q.detail==='1';
  if(id.length>100||[q.sku,q.pid,q.src].some(v=>v&&v.length>140))return null;
  const from=q.day||q.from||'',to=q.day||q.to||'';
  const w=(key:keyof typeof words)=>label(L,key);
  const reset=`<a href="/orders/list">${w('reset')}</a>`;
  if(!Number.isSafeInteger(shop)||shop<0||shop&&!ids.length)return null;
  if(!valid(from)||!valid(to)||(from&&to&&from>to))return `<div class="card">${w('range')} · ${reset}</div>`;
  const types=['sale','sample','zero'] as const;
  const type=types.find(t=>t===q.type),keys=business?Object.keys(states) as State[]:[];
  const fate=keys.find(k=>k===q.fate);
  const sku=business?q.sku?.trim():'',pid=business?q.pid?.trim():'',src=business?q.src:'';
  const missing=business&&!sku&&(q.missing==='null'||q.missing==='empty')?q.missing:'';
  const cancelled=q.cancelled==='1'?'1':'';
  const filters={cancelled,missing,shop:String(shop),active:active?'1':'',from,to,type,fate,id,sku,pid,src};
  const args:(string|number)[]=[...ids],clauses=[`o.shop_id IN (${ids.map(()=>'?').join(',')||'NULL'})`];
  function add(sql:string,v?:string){if(v){clauses.push(sql);args.push(v)}}
  add('o.day>=?',from);add('o.day<=?',to);add('o.order_type=?',type);add('o.order_id=?',id);
  if(cancelled)clauses.push("o.status='CANCELLED'");
  if(fate)clauses.push(states[fate]);
  add(orderSource+'=?',src);
  if(sku||pid||missing){
    clauses.push(`EXISTS(SELECT 1 FROM order_items i WHERE i.shop_id=o.shop_id AND i.order_id=o.order_id${sku?' AND +i.sku_id=?':''}${pid?' AND +i.product_id=?':''}${missing==='null'?' AND +i.sku_id IS NULL':missing==='empty'?" AND +i.sku_id=''":''})`);
    if(sku)args.push(sku);
    if(pid)args.push(pid);
  }
  const where=`FROM orders o WHERE ${clauses.join(' AND ')}`;
  const ask=(pg:number)=>{
    const p=pageOf({pg:String(pg)},Number.MAX_SAFE_INTEGER);
    return env.DB.prepare(`SELECT ${fields} ${where} ORDER BY o.create_time DESC,o.shop_id,o.order_id DESC LIMIT ? OFFSET ?`).bind(...args,p.per,p.offset);
  };
  const opt=(v:string,name:string,sel?:string)=>`<option value="${esc(v)}"${sel===v?' selected':''}>${esc(name)}</option>`;
  const shopName=(r:Row)=>esc(shops.find(s=>s.id===r.shop_id)?.name);
  const cols=(vals:string[],cell='td')=>`<tr>${vals.map(s=>`<${cell}>${s}</${cell}>`).join('')}</tr>`;
  const table=(heads:string[],rows:string)=>`<div class="scroll-x" style="overflow-x:auto"><table class="list"><thead>${cols(heads,'th')}</thead><tbody>${rows}</tbody></table></div>`;
  const header=[t(L,'shop'),w('id'),t(L,'day'),t(L,'status'),w('sales'),t(L,'creator'),w('province')];
  const row=(o:Row,link:boolean)=>{
    const k=`<span class="nowrap">${esc(o.order_id)}</span>`;
    return cols([shopName(o),link?`<a href="${esc(path({...filters,shop:String(o.shop_id),id:o.order_id,detail:'1',origin:String(shop),exact:id?'1':'',pg:q.pg}))}">${k}</a>`:k,
      ts(o.create_time),`<span class="pill${o.status==='CANCELLED'?' bad':['COMPLETED','DELIVERED'].includes(o.status)?' ok':''}">${esc(o.status)}</span>${o.order_type==='sale'?'':' '+esc(o.order_type)}`,
      money(o.total_minor,o.currency),o.creator_username?'@'+esc(o.creator_username):'—',esc(o.region_l1??'—')]);
  };
  if(detail){
    if(!id||!shop||ids.length!==1||!Number.isSafeInteger(shop))return null;
    const o=await env.DB.prepare(`SELECT ${fields} ${where}`).bind(...args).first<Row>();
    if(!o)return null;
    const lines=(await env.DB.prepare(`SELECT product_id,sku_id,sku_name,seller_sku,product_name,sale_price_minor,currency
      FROM order_items WHERE shop_id=? AND order_id=? ORDER BY line_id`).bind(shop,id)
      .all<{product_id:string;sku_id:string;sku_name:string;seller_sku:string;product_name:string;sale_price_minor:number;currency:string}>()).results;
    const items=lines.map(l=>cols([productPicture(shop,l.product_id,l.sku_id,42)+esc(l.product_name||l.product_id||'—'),esc(l.seller_sku||l.sku_id||'—'),esc(l.sku_name||'—'),money(l.sale_price_minor,l.currency)])).join('');
    const back=path({...filters,shop:q.origin==='0'?'0':filters.shop,id:q.exact==='1'?id:'',pg:q.pg});
    return `<section class="card">${panelHead(w('detail'),ts(o.synced_at),`<a href="${esc(back)}">← ${w('back')}</a>`)}${table(header,row(o,false))}
      ${items?table([w('product'),'SKU',w('type'),t(L,'amount')],items):''}</section>`;
  }
  const requested=pageOf(q,Number.MAX_SAFE_INTEGER);
  const [count,r]=await env.DB.batch([env.DB.prepare('SELECT COUNT(*) n '+where).bind(...args),ask(requested.pg)]);
  const total=Number((count.results[0] as {n:number})?.n??0),p=pageOf(q,total);
  const rows=total&&p.pg!==requested.pg?(await ask(p.pg).all<Row>()).results:r.results as Row[];
  const fixed=Object.entries({sku,pid,src,missing,active:filters.active}).map(([k,v])=>v?`<input type="hidden" name="${k}" value="${esc(v)}">`:'').join('');
  return `<section class="card"><form class="inline" data-live-filter method="get" action="/orders/list">
    ${fixed}<label>${t(L,'shop')}<select name="shop">${opt('0',t(L,'all_shops'))}${shops.map(s=>opt(String(s.id),s.name,String(shop))).join('')}</select></label>
    <label>${w('from')}<input type="date" data-optional name="from" value="${esc(from)}"></label><label>${w('to')}<input type="date" data-optional name="to" value="${esc(to)}"></label>
    ${cancelled?`<label>${t(L,'status')}<select name="cancelled">${opt('',w('all'))}${opt('1','CANCELLED',cancelled)}</select></label>`:''}
    <label>${w('type')}<select name="type">${opt('',w('all'))}${types.map(v=>opt(v,w(v),type)).join('')}</select></label>
    ${business?`<label>${w('fate')}<select name="fate">${opt('',w('all'))}${keys.map(v=>opt(v,w(v),fate)).join('')}</select></label>`:''}
    <label>${w('id')}<input type="search" name="id" value="${esc(id)}" maxlength="100"></label><button>${w('find')}</button>${reset}</form>
    ${sku||pid||src||missing?`<p class="note">${esc([sku?'SKU '+sku:missing?'SKU —':'',pid?w('product')+' '+pid:'',src?w('source')+' '+src:''].filter(Boolean).join(' · '))}</p>`:''}
    ${panelHead(w('orders')+' · '+total,w('hint')+(sku||pid||missing?' '+w('item'):''))}
    ${total?table(header,rows.map(o=>row(o,true)).join('')):`<p class="empty">${w('empty')} · ${reset}</p>`}
    ${pager(L,total,p,n=>path({...filters,pg:String(n)}))}</section>`;
}
