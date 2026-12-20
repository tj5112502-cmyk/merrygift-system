// 一次只改一个在库的单币种 SKU，分币种记录始终走原成本表单。
import type {Env,SessionUser} from '../env';
import {now} from '../env';
import {inShopScope} from '../lib/db';
import {parseQuote} from '../kol/quotes';
import {canEditCosts} from './biz';
import type {SkuRow} from './products';
import {esc,money} from './layout';
import type {Lang} from './i18n';

const dict={
  edit:['修改成本','Edit cost','Ubah biaya'],
  split:['分币种成本','Cost breakdown','Rincian biaya'],
  prompt:['只更新这一项内部成本，售价不变。','Update this internal cost only. The sale price stays the same.','Hanya biaya internal ini yang diperbarui. Harga jual tetap.'],
  apply:['保存成本','Save cost','Simpan biaya'],
  saved:['已保存单件成本','Unit cost saved','Biaya per unit tersimpan'],
  equal:['单件成本未变','No cost change','Biaya tidak berubah'],
  denied:['当前账号无法修改此成本','This account cannot edit this cost','Akun ini tidak dapat mengubah biaya ini'],
  invalid:['请输入有效的印尼盾单件成本','Enter a valid unit cost in IDR','Masukkan biaya per unit dalam IDR'],
  changed:['单件成本或 SKU 已变化，请刷新后核对','The cost or SKU has changed. Refresh and check it.','Biaya atau SKU berubah. Muat ulang dan periksa.'],
} as const;
const text=(L:Lang,k:keyof typeof dict)=>dict[k][L==='zh'?0:L==='en'?1:2];

export function unitCost(u:SessionUser,L:Lang,r:SkuRow,back:string){
  const amount=money(r.cost,'IDR');
  if(!canEditCosts(u))return amount;
  if(r.split_cost||r.currency&&r.currency!=='IDR'){
    const query=new URLSearchParams({shop:String(r.shop_id),sku:r.sku_id,scope:'all'});
    return `<a href="/products/costs?${esc(query)}">${amount} · ${esc(text(L,'split'))}</a>`;
  }
  const hidden=Object.entries({shop:r.shop_id,sku:r.sku_id,product:r.product_id,was:r.cost??'none',stamp:r.cost_at??0,back})
    .map(([key,v])=>`<input type="hidden" name="${key}" value="${esc(v)}">`).join('');
  return `<details class="inline-cost"><summary title="${esc(text(L,'edit'))}">${r.cost===null?esc(text(L,'edit')):amount}</summary>
    <form action="/products/cost" method="post" data-prompt="${esc(text(L,'prompt')+' '+r.shop_name+' · '+r.sku_id+' · '+amount)}"
      onsubmit="return mgAsk(event,this.dataset.prompt+' → IDR '+this.elements.cost.value)">
      ${hidden}<label>${esc(text(L,'edit'))} · IDR<input required name="cost" maxlength="28" inputmode="decimal" autocomplete="off" placeholder="${r.cost==null?'':r.cost/100}"></label>
      <button name="apply" value="1">${esc(text(L,'apply'))}</button>
    </form></details>`;
}

export async function saveUnitCost(env:Env,u:SessionUser,L:Lang,f:Record<string,unknown>){
  const err=(k:keyof typeof dict)=>({msg:text(L,k),err:true});
  const str=(key:string)=>typeof f[key]==='string'?(f[key] as string):'';
  const shop=Number(str('shop')),sku=str('sku'),product=str('product');
  if(!canEditCosts(u)||!Number.isSafeInteger(shop)||shop<=0||!inShopScope(u.shop_scope,shop))return err('denied');
  const cost=parseQuote(str('cost')),was=str('was'),stamp=Number(str('stamp'));
  if(!cost||!sku||!product||sku.length>140||product.length>140||str('apply')!=='1'||
     !(was==='none'||(/^\d+$/.test(was)&&Number.isSafeInteger(Number(was))))||
     !/^\d+$/.test(str('stamp'))||!Number.isSafeInteger(stamp))return err('invalid');
  const previous=was==='none'?null:Number(was);
  const at=now();
  const valid=`SELECT 1 FROM product_skus s JOIN products p ON p.shop_id=s.shop_id AND p.product_id=s.product_id
    JOIN shops h ON h.id=s.shop_id WHERE s.shop_id=? AND s.sku_id=? AND s.product_id=? AND h.status='active'
    AND IFNULL(s.currency,'IDR')='IDR' AND IFNULL(p.status,'')!='DELETED'`;
  if(previous===cost)return {msg:text(L,'equal'),err:false};
  const write=previous===null
    ?env.DB.prepare(`INSERT INTO sku_costs(shop_id,sku_id,cost_minor,updated_by,updated_at)
        SELECT ?,?,?,?,? WHERE EXISTS(${valid}) ON CONFLICT(shop_id,sku_id) DO NOTHING`)
      .bind(shop,sku,cost,u.id,at,shop,sku,product)
    :env.DB.prepare(`UPDATE sku_costs SET cost_minor=?,updated_by=?,updated_at=?
      WHERE shop_id=? AND sku_id=? AND cost_minor=? AND updated_at=? AND currency='IDR'
        AND cny_milli IS NULL AND idr_part_minor IS NULL AND EXISTS(${valid})`)
      .bind(cost,u.id,at,shop,sku,previous,stamp,shop,sku,product);
  const change={from:previous,to:cost,cny_milli:null,idr_part_minor:null};
  const [result]=await env.DB.batch([write,
    env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
      SELECT ?,'user',?,'sku_costs.update','1 skus',?,? WHERE changes()=1`)
      .bind(at,String(u.id),shop,JSON.stringify({changes:{[shop+'|'+sku]:change}})),
  ]);
  if(!result.meta.changes)return err('changed');
  return {msg:text(L,'saved')+' · '+money(cost,'IDR'),err:false};
}
