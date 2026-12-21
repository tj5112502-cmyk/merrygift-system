import {productPicture} from './product_photos';
import type {Env,SessionUser} from '../env';
import {inShopScope} from '../lib/db';
import {canSeeBiz} from './biz';
import type {Lang} from './i18n';
import {esc,money,panelHead} from './layout';
import {orderLink} from './order_list';
import {pt} from './products';

const dict={
  title:['销售单与库存','Sales and stock','Penjualan dan stok'],
  from:['按所选日期去重，库存和单件成本取当前值。','Distinct orders in this period, current inventory and unit costs.','Pesanan unik pada periode ini, stok dan biaya per unit saat ini.'],
  n:['销售单','Sales orders','Pesanan'],signed:['签收','Delivered','Diterima'],review:['查看 SKU','View SKUs','Lihat SKU'],
  clips:['关联视频','Related videos','Video terkait'],
  clipNote:['最近关联的 12 条可查看视频，按视频 ID 去重。','Up to 12 recent linked videos, one entry per video ID.','Maksimal 12 video terkait terbaru, satu per ID video.'],
  price:['售价','Price','Harga'],gp:['单件毛利','Unit margin','Margin per unit'],
  more:['到视频工作台','Video workspace','Ruang video'],
} as const;
type Sku={sku_id:string;sku_name:string;seller_sku:string;stock:number|null;price:number|null;currency:string;cost:number|null};
type Clip={id:string;title:string|null;at:number};
export async function productContext(env:Env,u:SessionUser,L:Lang,id:number,pid:string,from:string,to:string,orders:number,signed:number){
  if(!canSeeBiz(u)||!inShopScope(u.shop_scope,id))return '';
  const w=(v:keyof typeof dict)=>esc(dict[v][L==='zh'?0:L==='en'?1:2]);
  // 关联只来自同店采集任务和已同步的平台商品清单。不读取采集点，不用跨店视频补齐。
  const [a,b]=await env.DB.batch([
    env.DB.prepare(`SELECT s.sku_id,s.sku_name,s.seller_sku,s.stock,
        COALESCE(s.sale_price_minor,s.list_price_minor) price,s.currency,c.cost_minor cost
      FROM product_skus s LEFT JOIN sku_costs c ON c.shop_id=s.shop_id AND c.sku_id=s.sku_id
      WHERE s.shop_id=? AND s.product_id=? ORDER BY s.stock,s.sku_id`).bind(id,pid),
    env.DB.prepare(`WITH linked AS (
        SELECT t.video_id id,NULL title,t.started_at at FROM video_tracks t
        LEFT JOIN kol_collabs d ON d.id=t.collab_id
        WHERE t.shop_id=?1 AND t.product_id=?2 AND t.video_id IS NOT NULL AND (t.collab_id IS NULL OR d.shop_id=?1)
        UNION ALL
        SELECT v.video_id,v.title,COALESCE(v.post_time,v.first_seen) FROM creator_videos v
        WHERE v.shop_id=?1 AND EXISTS (
          SELECT 1 FROM json_each(CASE WHEN json_valid(v.products_json) THEN v.products_json ELSE '[]' END) j
          WHERE CASE WHEN j.type='object' THEN CAST(json_extract(j.value,'$.id') AS TEXT) END=?2)
        AND (EXISTS(SELECT 1 FROM own_videos a WHERE a.shop_id=?1 AND a.video_id=v.video_id)
          OR EXISTS(SELECT 1 FROM video_tracks t LEFT JOIN kol_collabs c ON c.id=t.collab_id
                    WHERE t.video_id=v.video_id AND t.shop_id=?1 AND (t.collab_id IS NULL OR c.shop_id=?1))))
      SELECT id,MAX(title) title,MAX(at) at FROM linked WHERE id!='' GROUP BY id ORDER BY at DESC,id LIMIT 12`).bind(id,pid)
  ]);
  const rows=a.results as Sku[], clips=b.results as Clip[];
  const items=rows.map(r=>{
    const gain=r.price!=null&&r.cost!=null?r.price-r.cost:null;
    const sku=`/products/costs?shop=${id}&amp;scope=all&amp;sku=${encodeURIComponent(r.sku_id)}`;
    return `<tr><td>${productPicture(id,pid,r.sku_id,34)}${esc(r.sku_name||r.seller_sku||r.sku_id)}<div class="meta">${esc(r.sku_id)}</div></td>
      <td class="num"><span class="${r.stock===0?'bad':''}">${r.stock??'—'}</span></td>
      <td class="num">${money(r.price,r.currency)}</td><td class="num"><a href="${sku}">${money(r.cost,'IDR')}</a></td>
      <td class="num">${money(gain,r.currency)}</td></tr>`;
  }).join('');
  const overview=`<div class="page-tools">
    ${orderLink(w('n')+' · '+orders,id,from,to,'all',{pid})}
    ${orderLink(w('signed')+' · '+signed,id,from,to,'delivered',{pid})}
    </div>`;
  const table=items?`<div style="overflow-x:auto"><table><thead><tr><th>SKU</th><th>${esc(pt(L,'stock'))}</th>
    <th>${w('price')}</th><th>${esc(pt(L,'cost'))}</th><th>${w('gp')}</th></tr></thead><tbody>${items}</tbody></table></div>`:'';
  const link=`<a href="/products?shop=${id}&amp;product=${encodeURIComponent(pid)}&amp;full=1">${w('review')} →</a>`;
  return `<section class="card">${panelHead(w('title'),w('from'),link)}${overview}${table}</section>`+
    (clips.length?`<section class="card">${panelHead(w('clips'),w('clipNote'),`<a href="/video?shop=${id}">${w('more')} →</a>`)}
    ${clips.map(c=>`<div class="li"><a href="/video/v/${encodeURIComponent(c.id)}?shop=${id}">${esc(c.title||c.id)}</a></div>`).join('')}</section>`:'');
}
