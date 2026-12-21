// 模板只登记已授权且实际展示的商品。一次请求内合并查图，不从整页文字推断商品。
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Env, SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import type { Lang } from './i18n';

type Item={shop:number;pid:string|null;sku:string|null;title:string|null};
type Row={n:number;k:string|null;images_json:string|null};
type Sheet={user:SessionUser;seed:string;rows:Item[];slots:Map<string,number>;lang:Lang};
const requests=new AsyncLocalStorage<Sheet>();
const absent={zh:'暂无商品图',en:'Product image unavailable',id:'Gambar produk belum tersedia'};
const text=(x:unknown,n=128)=>typeof x==='string'&&x.trim()&&x.length<=n?x.trim():null;
export const validPhoto=(x:unknown)=>typeof x==='string'&&/^[a-f0-9]{24}$/.test(x)?x:null;
export function photoCover(json:string|null|undefined){
  try{return validPhoto(JSON.parse(json??'[]')?.[0]?.k)}catch{return null}
}
const fallback=(L:Lang)=>`<svg width="21" height="21" viewBox="0 0 24 24" role="img" aria-label="${absent[L]}" fill="none" stroke="currentColor" stroke-width="1.5"><title>${absent[L]}</title><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m4 17 5-4 3 2 4-4 5 5"/></svg>`;

// 有平台 ID 时只认该 ID。手工件缺 ID 时允许同店唯一的完整商家 SKU 或完整商品名。
export function productPicture(shop:number,product?:unknown,sku?:unknown,size=40,name?:unknown){
  const b=requests.getStore();
  const pid=text(product),sid=text(sku),title=!pid&&!sid?text(name,512):null;
  let slot='';
  if(b&&(pid||sid||title)&&Number.isSafeInteger(shop)&&shop>0&&inShopScope(b.user.shop_scope,shop)){
    const item={shop,pid,sku:sid,title},key=JSON.stringify(item);
    let id=b.slots.get(key);
    if(id==null){id=b.rows.length;b.rows.push(item);b.slots.set(key,id)}
    slot=`<!--${b.seed}:${id}-->`;
  }
  return `<span class="mg-product-photo" style="--photo:${size}px">${slot}${fallback(b?.lang??'zh')}</span>`;
}
export const productPhotoCSS=`
.mg-product-photo{display:inline-grid;place-items:center;vertical-align:middle;flex:none;overflow:hidden;width:var(--photo);height:var(--photo);margin-inline-end:8px;background:var(--track);color:var(--text-2);border-radius:var(--r-thumb)}
.mg-product-photo img{width:100%;height:100%;object-fit:cover;display:block}
.mg-product-photo img+svg{display:none}
.mg-product-photo svg{width:55%;height:55%}
[data-mg-picks]:not([hidden]){display:flex;gap:4px;flex-wrap:wrap;margin-block-start:5px}
[data-mg-picks] .pick-store{display:inline-flex;gap:5px;align-items:center;font-size:12px;color:var(--text-2);max-width:100%;overflow-wrap:anywhere}
[data-mg-picks] [hidden],[data-mg-picks][hidden]{display:none!important}
`;

// 以请求的有序 ID 为驱动，分别按商品和 SKU 复合主键查找。商家 SKU 和名称只在缺编号时批查。
export const pictureSql=`WITH ids AS (SELECT CAST(key AS INTEGER) n,value->>'shop' shop,
    value->>'pid' pid,value->>'sku' sku FROM json_each(?))
  SELECT ids.n,k.image_k k,p.images_json FROM ids
  LEFT JOIN product_skus k ON k.shop_id=ids.shop AND k.sku_id=ids.sku AND (ids.pid IS NULL OR k.product_id=ids.pid)
  LEFT JOIN products p ON p.shop_id=ids.shop AND p.product_id=COALESCE(ids.pid,k.product_id)`;

async function resolve(env:Env,items:Item[]){
  const json=JSON.stringify(items);
  const sql=[env.DB.prepare(pictureSql).bind(json)];
  if(items.some(x=>!x.pid&&x.sku)){
    sql.push(env.DB.prepare(`WITH ids AS MATERIALIZED (SELECT CAST(key AS INTEGER) n,value->>'shop' shop,value->>'sku' sku
        FROM json_each(?1) WHERE value->>'pid' IS NULL AND value->>'sku' IS NOT NULL)
      SELECT x.n,k.image_k k,p.images_json FROM product_skus k JOIN ids x ON x.shop=k.shop_id AND x.sku=k.seller_sku
      LEFT JOIN products p ON p.shop_id=k.shop_id AND p.product_id=k.product_id
      WHERE k.shop_id IN (SELECT shop FROM ids) AND NOT EXISTS(
        SELECT 1 FROM product_skus a WHERE a.shop_id=x.shop AND a.sku_id=x.sku)
      GROUP BY x.n HAVING COUNT(*)=1`).bind(json));
  }
  if(items.some(x=>x.title)){
    sql.push(env.DB.prepare(`WITH ids AS MATERIALIZED (SELECT CAST(key AS INTEGER) n,value->>'shop' shop,value->>'title' title
        FROM json_each(?1) WHERE value->>'title' IS NOT NULL)
      SELECT x.n,NULL k,p.images_json FROM products p JOIN ids x ON x.shop=p.shop_id AND x.title=p.title
      WHERE p.shop_id IN (SELECT shop FROM ids) GROUP BY x.n HAVING COUNT(*)=1`).bind(json));
  }
  const images=new Map<number,string>();
  for(const batch of await env.DB.batch<Row>(sql)){
    for(const r of batch.results){
      const main=photoCover(r.images_json),id=validPhoto(r.k)??main;
      if(!id)continue;
      const alt=main&&id!==main?` data-cover="/img/${main}_t.jpg"`:'';
      images.set(r.n,`<img src="/img/${id}_t.jpg"${alt} alt="" loading="lazy" decoding="async" onerror="if(this.dataset.cover){this.src=this.dataset.cover;delete this.dataset.cover}else this.remove()">`);
    }
  }
  return images;
}
export async function withProductPictures(env:Env,user:SessionUser,L:Lang,render:()=>Promise<Response>){
  if(requests.getStore())return render();
  const b:Sheet={user,lang:L,rows:[],slots:new Map(),seed:crypto.randomUUID()};
  const res=await requests.run(b,render);
  if(!b.rows.length||res.status!==200||!res.headers.get('content-type')?.startsWith('text/html')||res.headers.has('content-disposition'))return res;
  const images=await resolve(env,b.rows).catch(()=>new Map<number,string>());
  const body=(await res.text()).replace(new RegExp('<!--'+b.seed+':([0-9]+)-->','g'),(_,id)=>images.get(+id)??'');
  const out=new Response(body,res);
  out.headers.delete('Content-Length');
  out.headers.set('Cache-Control','private, no-store');
  return out;
}

// 原生选择器保留原选项及提交值，只为实际选中的商品加载缩略图，和表单里的店铺一起核对。
type Choice={shop_id:number;product_id:string;images_json?:string|null};
export function selectedPhotos(items:Choice[], delimiter: '' | '|' | ':' = ''){
  const photos=items.flatMap(p=>{
    const k=photoCover(p.images_json);
    const id=delimiter?p.shop_id+delimiter+p.product_id:p.product_id;
    return k?[[id,p.shop_id,k]]:[];
  });
  if(!photos.length)return '';
  const data=JSON.stringify(photos).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  return `<span hidden data-mg-picks="${data}"></span>`;
}
export const pickedScript=`<script>(function(){
  for(const box of document.querySelectorAll('[data-mg-picks]')){
    const field=box.previousElementSibling;
    if(!field||field.tagName!=='SELECT')continue;
    const shop=field.form?.querySelector('select[name="shop"],select[name="s"]');
    const list=box.dataset.mgPicks?JSON.parse(box.dataset.mgPicks):null;
    function sync(){
      const active=new Map(Array.from(field.selectedOptions,x=>[x.value,x.text]));
      if(list){
        box.replaceChildren();
        const allStores=shop&&(!shop.value||shop.value==='0');
        const stores=allStores?new Map(Array.from(shop.options,o=>[o.value,o.text])):null;
        for(const [id,s,k] of list){
          if(!active.has(id)||!id||shop&&!allStores&&String(s)!==shop.value||!/^[a-f0-9]{24}$/.test(k))continue;
          const img=document.createElement('img');
          img.className='thumb';img.width=36;img.height=36;img.alt='';img.title=active.get(id);
          let entry=img;
          const store=stores?.get(String(s));
          if(store){
            entry=document.createElement('span');entry.className='pick-store';entry.append(img,store);
          }
          img.onerror=()=>{entry.remove();if(!box.children.length)box.hidden=true};
          img.src='/img/'+k+'_t.jpg';box.append(entry);
        }
      }else for(const item of box.children)item.hidden=!active.has(item.dataset.pick);
      box.hidden=!box.querySelector(':scope > :not([hidden])');
    }
    field.addEventListener('change',sync);shop?.addEventListener('change',sync);
    field.form?.addEventListener('reset',()=>setTimeout(sync,0));window.addEventListener('pageshow',sync);
    sync();
  }
})();</script>`;
