// 带商品图的商品选择框（2026-12-09，机主要求「商品名称旁边加上商品图，方便筛选」）：
// 原生 <select> 不能放图，这里用一个按钮 + 弹出面板（搜索框 + 缩略图 + 完整商品名），选中写进隐藏输入框。
// 用法：页面里放一次 productPickerData(...)（商品清单 JSON + 脚本），每个选择框用 productPicker(...)。
// - shopFrom：同一个表单里店铺下拉框的 CSS 选择器，按它过滤商品、换店时清空；或者 shop 固定店铺
// - autosubmit：选完直接提交所在表单（清单里每行改商品用）
import { esc } from './layout';
import { photoCover } from './product_photos';

export interface PickerProduct {
  shop_id: number;
  product_id: string;
  title: string | null;
  status?: string | null;
  images_json?: string | null;
}

const short = (t: string) => t.replace(/^Merry\s*Gift\s*-\s*/i, '');
const thumb = (k: string | null, size = 32) =>
  k
    ? `<img src="/img/${esc(k)}_t.jpg" alt="" loading="lazy" width="${size}" height="${size}" class="pp-img" onerror="this.remove()">`
    : `<span class="pp-img pp-noimg" style="width:${size}px;height:${size}px"></span>`;

/** 商品清单 + 弹出面板脚本（每页一次） */
export function productPickerData(prods: PickerProduct[], labels: { none: string; search: string; empty: string; off: string }) {
  const data = prods.map((p) => ({ s: p.shop_id, id: p.product_id, t: p.title ?? p.product_id, k: photoCover(p.images_json ?? null), off: p.status && p.status !== 'ACTIVATE' ? 1 : 0 }));
  return `<script type="application/json" id="ppData">${JSON.stringify({ items: data, l: labels }).replace(/</g, '\\u003c')}</script>
<script>(function(){if(window.__pp)return;window.__pp=1;
var D=JSON.parse(document.getElementById('ppData').textContent),L=D.l,pop=null,cur=null;
function el(t,c){var e=document.createElement(t);if(c)e.className=c;return e}
function img(k){if(!k){var s=el('span','pp-img pp-noimg');return s}var i=el('img','pp-img');i.onerror=function(){i.remove()};i.src='/img/'+k+'_t.jpg';i.alt='';i.loading='lazy';i.width=36;i.height=36;return i}
function shopOf(p){var f=p.getAttribute('data-shop-from');if(f){var s=p.closest('form').querySelector(f);return s?s.value:''}return p.getAttribute('data-shop')||''}
function label(p,id){var b=p.querySelector('.pp-btn');b.innerHTML='';var shop=shopOf(p),it=D.items.find(function(x){return x.id===id&&String(x.s)===shop});p.dataset.pickedShop=it?shop:'';if(it){b.appendChild(img(it.k));var t=el('span','pp-name');t.textContent=it.t.replace(/^Merry\\s*Gift\\s*-\\s*/i,'');b.appendChild(t)}else{var n=el('span','pp-name muted');n.textContent=L.none;b.appendChild(n)}var c=el('span','pp-caret');c.textContent='▾';b.appendChild(c)}
function close(){if(pop){pop.remove();pop=null;cur=null;document.removeEventListener('mousedown',outside,true)}}
function outside(e){if(pop&&!pop.contains(e.target)&&!(cur&&cur.contains(e.target)))close()}
function open(p){close();cur=p;var shop=shopOf(p),val=p.querySelector('input[type=hidden]').value;pop=el('div','pp-pop');var q=el('input','pp-q');q.placeholder=L.search;q.type='search';q.autocomplete='off';pop.appendChild(q);var list=el('div','pp-list');pop.appendChild(list);
function render(){list.innerHTML='';var w=q.value.trim().toLowerCase();var rows=[{id:'',t:L.none,k:null}].concat(D.items.filter(function(x){return(!shop||String(x.s)===shop)&&(!w||x.t.toLowerCase().indexOf(w)>=0||x.id.indexOf(w)>=0)}));if(rows.length===1&&w){var e=el('div','pp-empty');e.textContent=L.empty;list.appendChild(e)}
rows.slice(0,300).forEach(function(x){var r=el('button','pp-item'+(x.id===val?' on':''));r.type='button';if(x.id){r.appendChild(img(x.k));var tx=el('span','pp-t');tx.textContent=x.t;r.appendChild(tx);if(x.off){var o=el('span','pp-off');o.textContent=L.off;r.appendChild(o)}}else{var n=el('span','pp-t muted');n.textContent=x.t;r.appendChild(n)}
r.addEventListener('click',function(){p.querySelector('input[type=hidden]').value=x.id;label(p,x.id);close();if(p.hasAttribute('data-autosubmit'))p.closest('form').submit()});list.appendChild(r)})}
q.addEventListener('input',render);q.addEventListener('keydown',function(e){if(e.key==='Escape')close();if(e.key==='Enter'){e.preventDefault();var f=list.querySelector('.pp-item');if(f)f.click()}});render();document.body.appendChild(pop);
var b=p.querySelector('.pp-btn').getBoundingClientRect(),W=Math.min(520,window.innerWidth-16);pop.style.width=W+'px';pop.style.left=Math.max(8,Math.min(b.left,window.innerWidth-W-8))+'px';var below=window.innerHeight-b.bottom-12,above=b.top-12;if(below<260&&above>below){pop.style.bottom=(window.innerHeight-b.top+6)+'px';pop.style.maxHeight=Math.min(420,above)+'px'}else{pop.style.top=(b.bottom+6)+'px';pop.style.maxHeight=Math.min(420,Math.max(200,below))+'px'}q.focus({preventScroll:true});setTimeout(function(){document.addEventListener('mousedown',outside,true)},0)}
document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('.pp-btn');if(b){e.preventDefault();var p=b.closest('.pp');if(cur===p)close();else open(p)}});
window.addEventListener('scroll',function(){if(pop)close()},{passive:true});
document.addEventListener('change',function(e){if(e.target.matches&&e.target.matches('select[name=shop]')){document.querySelectorAll('.pp[data-shop-from]').forEach(function(p){if(p.closest('form')!==e.target.form)return;var h=p.querySelector('input[type=hidden]');if(h.value&&p.dataset.pickedShop!==e.target.value){h.value='';label(p,'')}})}});
})();</script>`;
}

/** 一个选择框（按钮显示当前商品的图和名字） */
export function productPicker(o: { name: string; prods: PickerProduct[]; value?: string | null; shop?: number | null; shopFrom?: string; autosubmit?: boolean; noneLabel: string; compact?: boolean }) {
  const cur = o.value && o.shop!=null ? o.prods.find((p) => p.product_id===o.value && p.shop_id===o.shop) : undefined;
  const inner = cur
    ? `${thumb(photoCover(cur.images_json ?? null), o.compact ? 24 : 32)}<span class="pp-name">${esc(short(cur.title ?? cur.product_id))}</span>`
    : `<span class="pp-name muted">${esc(o.value ? o.value : o.noneLabel)}</span>`;
  return `<div class="pp${o.compact ? ' sm' : ''}"${o.shopFrom ? ` data-shop-from="${esc(o.shopFrom)}"` : ''}${o.shop != null ? ` data-shop="${o.shop}"` : ''}${o.autosubmit ? ' data-autosubmit' : ''}><input type="hidden" name="${esc(o.name)}" value="${esc(o.value ?? '')}"><button type="button" class="pp-btn" aria-haspopup="listbox">${inner}<span class="pp-caret">▾</span></button></div>`;
}
