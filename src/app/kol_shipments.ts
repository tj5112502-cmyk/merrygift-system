import { productPicture } from './product_photos';
import type { Env } from '../env';
import { jakartaDay,now } from '../env';
import { shipped,type ShipLine } from '../kol/shipments';
import type { Collab } from '../kol/service';
import type { Lang } from './i18n';
import { k } from './kol_i18n';
import { esc,money } from './layout';

export function parcelFields(L:Lang,mode:'plan'|'ship'|'cost',lines?:string|null,requireLines=false) {
  const values=lines?(JSON.parse(lines) as ShipLine[]).map(x=>[x.sku??'',x.spec,x.qty,x.unit===null?'':x.unit/100].join('|')).join('\n'):'';
  return `<label>${k(L,mode==='plan'?'parcel_plan':'parcel_lines')}
    <textarea name="lines" rows="2"${requireLines?' required maxlength="12000"':''} placeholder="SKU01|10 mL|2${mode==='plan'?'':'|12000'}">${esc(values)}</textarea></label>
    ${mode==='plan'?`<label>${k(L,'parcel_by')}<input type="date" name="ship_by"></label>`:
      `<label>${k(L,'shipping')} (IDR)<input name="freight" inputmode="numeric" pattern="[0-9]+"></label>`}
    ${mode==='ship'?`<label>${k(L,'parcel_sent')}<input type="date" name="sent" value="${jakartaDay(now())}" max="${jakartaDay(now())}" required></label>`:''}`;
}
export function receiveFields(L:Lang) {
  return `<label>${k(L,'parcel_received')}<input type="date" name="received" max="${jakartaDay(now())}" required></label>
    <label>${k(L,'parcel_receipt')}<input name="receipt" maxlength="300"></label>`;
}

// 手工包裹可能含多款，逐项显示。缩略图不输出成本、运单和其它内部字段。
export function parcelPictures(r:{shop_id:number;product_id?:string|null;sku_id?:string|null;product_title?:string|null;shipment_lines?:string|null},size:number){
  if(!r.product_id&&r.shipment_lines){
    try {
      const lines=JSON.parse(r.shipment_lines) as ShipLine[];
      if(Array.isArray(lines)&&lines.length)
        return lines.map(l=>productPicture(r.shop_id,null,l.sku,size,l.sku?null:l.spec||r.product_title)).join('');
    } catch { /* 旧单仍可按商品编号或标题定位 */ }
  }
  return productPicture(r.shop_id,r.product_id,r.sku_id,size,r.product_title);
}

export function showItems(L:Lang,lines?:string|null,planned=false,shop?:number) {
  if (!lines) return '';
  return (JSON.parse(lines) as ShipLine[]).map(l=>`<div>${shop?productPicture(shop,null,l.sku,36,l.spec):''}${esc(l.sku??'—')} · ${esc(l.spec)} × ${esc(l.qty)}
    ${planned?'':l.unit===null?`<span class="bad">${k(L,'roi_no_cost')}</span>`:money(l.unit,'IDR')}</div>`).join('');
}

export async function parcelHistory(env:Env,L:Lang,c:Collab,op:boolean,manager:boolean) {
  const rows=(await env.DB.prepare(`SELECT s.*,o.collection_time collected FROM kol_samples s LEFT JOIN orders o ON o.order_id=s.order_id
    AND o.shop_id=s.shop_id WHERE s.shop_id=? AND s.collab_id=? ORDER BY s.first_seen_at DESC`).bind(c.shop_id,c.id).all<any>()).results;
  if (!rows.length) return '';
  return `<div class="card" id="parcels"><h2>${k(L,'parcel_history')}</h2>
    ${rows.map(s=>{
      const dispatched=s.shipped_seen_at || shipped.includes(s.status) || (s.collected && /CANCEL/.test(s.status) && !/REJECT|NOT_SHIP/.test(s.status));
      const root=`/kol/c/${c.id}/parcels/${encodeURIComponent(s.id)}`;
      const canSend=op && ['negotiating','contract_review','contracted','invited','content','published'].includes(c.stage);
      return `<div class="li"><div><b>${esc(s.id)}</b> ${s.parent_sample?'← '+esc(s.parent_sample):''} · ${esc(s.status)}
      ${s.incident?`<span class="pill bad">${k(L,('parcel_'+s.incident) as any)}</span>`:''}
      ${s.cost_decision?`<span class="pill">${k(L,('parcel_'+s.cost_decision) as any)}</span>`:
        dispatched && /CANCEL/.test(s.status)?`<span class="pill bad">${k(L,'parcel_verify')}</span>`:''}
      <div>${s.shipment_lines?'':parcelPictures(s,40)}${esc(s.product_title??'')} · ${esc(s.courier??'')} ${esc(s.tracking_number??'')}</div>
      <div class="muted">${k(L,'parcel_sent')} ${jakartaDay(s.dispatched_at)??'—'} · ${k(L,'parcel_received')} ${jakartaDay(s.received_at)??'—'} ${esc(s.receipt_note??'')}
      · ${k(L,'shipping')} ${s.freight_minor==null?'—':money(s.freight_minor,'IDR')}</div>
      ${showItems(L,s.shipment_lines,false,c.shop_id)}
      ${!op||!dispatched?'':`<details><summary>${k(L,'parcel_adjust')}</summary><form class="inline" method="post" action="${root}/adjust">
        <input type="hidden" name="revision" value="${esc(s.sample_revision??'legacy')}"><select name="action" aria-label="${k(L,'parcel_adjust')}" required>
        <option value="">—</option>${['damaged','returned','lost',...(manager?['incurred','waived']:[])].map(a=>`<option value="${a}">${k(L,('parcel_'+a) as any)}</option>`).join('')}</select>
        ${manager?parcelFields(L,'cost',s.shipment_lines):''}
        <label>${k(L,'reason')}<input name="reason" required></label><button class="ghost">${k(L,'save')}</button></form></details>`}
      ${!canSend||!s.incident?'':`<details><summary>${k(L,'parcel_again')}</summary><form class="inline" method="post" action="${root}/reship">
        <label>${k(L,'product')}<input name="product" value="${esc(s.product_title??'')}" required></label>
        <label>${k(L,'courier')}<input name="courier" required></label><label>${k(L,'tracking')}<input name="tracking" required></label>
        ${parcelFields(L,'ship')}<label>${k(L,'reason')}<input name="note" required></label><button>${k(L,'record_ship')}</button></form></details>`}
      </div></div>`;
    }).join('')}</div>`;
}
