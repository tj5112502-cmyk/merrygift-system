import type {Lang} from './i18n';

const labels={
  zh:['更多信息','收起','全选','排序'],
  en:['More details','Show less','Select all','Sort'],
  id:['Selengkapnya','Tutup','Pilih semua','Urutkan'],
} as const;

// 只折叠次要信息，保留原来的节点、表单关联、必填项、行选择和排序处理。
export const cardsJS=(L:Lang)=>`<script>(function(){
var small=matchMedia('(max-width:679px)'),words=${JSON.stringify(labels[L])},seq=0;
function enable(){
  if(!small.matches)return;
  document.querySelectorAll('main table[data-cards]:not(.as-cards)').forEach(function(t){
    var kind=t.dataset.cards,head=t.rows[0];
    if(!head||!head.querySelector('th'))return;
    var select=head.querySelector('input[type=checkbox]');
    var fold=kind==='payment'||kind==='decision'?function(){return false}:
      kind==='products'?function(i){return i>3}:
      kind==='deals'?function(i){return i===3||i===5||i===6}:
      kind==='review'?function(i){return i>1&&i<9&&i!==3&&i!==7}:
      function(i){var j=i-(select?1:0);return j>=2&&j<=4};
    var labels=Array.from(head.cells,function(c){return c.textContent.trim()});
    var name=select||kind==='deals'?1:0;
    Array.from(t.rows).slice(1).forEach(function(r){
      if(r.cells.length!==labels.length)return;
      var ids=[];
      Array.from(r.cells).forEach(function(c,i){
        if(i===name)c.classList.add('card-primary');
        else if(i===0)c.classList.add('card-select');
        else if(labels[i])c.dataset.column=labels[i];
        if(!fold(i)||kind!=='products'&&c.querySelector('input,select,textarea,button'))return;
        c.classList.add('card-extra');
        if(!c.id)c.id='cell-extra-'+(++seq);
        ids.push(c.id);
      });
      if(!ids.length)return;
      var last=r.insertCell(),btn=document.createElement('button');
      last.className='fold-actions';btn.type='button';btn.className='ghost';
      btn.setAttribute('aria-controls',ids.join(' '));
      function update(open){
        r.classList.toggle('card-open',open);
        btn.setAttribute('aria-expanded',String(open));
        btn.textContent=words[open?1:0];
      }
      btn.addEventListener('click',function(){update(!r.classList.contains('card-open'))});
      update(false);last.appendChild(btn);
    });
    head.classList.add('card-head');
    if(select)head.cells[0].dataset.select=words[2];
    if(t.classList.contains('sortable')){
      head.dataset.sortLabel=words[3];
      Array.from(head.cells).forEach(function(th){
        th.tabIndex=0;
        th.addEventListener('keydown',function(e){
          if(e.key==='Enter'||e.key===' '){e.preventDefault();th.click()}
        });
      });
    }
    t.querySelectorAll('.card-head input[type=checkbox],.card-select input[type=checkbox]').forEach(function(box){
      var hit=document.createElement('label');
      hit.className='card-check';box.before(hit);hit.appendChild(box);
    });
    t.classList.add('as-cards');
  });
}
enable();
if(small.addEventListener)small.addEventListener('change',enable);
else small.addListener(enable);
document.addEventListener('frag:loaded',enable);
})()</script>`;


export const cardsCSS=`
.fold-actions{display:none}
@media screen and (max-width:679px){
  .workspace :is(.grid-window,.tbl-scroll):has(>table.as-cards){
    max-height:none;overflow:visible;overscroll-behavior:auto
  }
  .workspace table.as-cards{min-width:0!important;width:100%;display:block;overflow:visible;white-space:normal}
  main table.as-cards.sortable :is(th,td):first-child{position:static;box-shadow:none}
  .as-cards :is(thead,tbody){display:block}
  /* WebKit 会沿用原表格的行高，导致卡片底部展开按钮被裁掉。 */
  .as-cards tr.cv88{content-visibility:visible;contain-intrinsic-size:none}
  .workspace .as-cards .grid-pin{position:static}
  .as-cards .card-head{display:flex;align-items:center;gap:4px;overflow:auto;scrollbar-width:thin;margin-bottom:10px}
  .as-cards .card-head[data-sort-label]::before{
    content:attr(data-sort-label);color:var(--text-2);font-size:13px;flex:none;margin-right:4px
  }
  .as-cards .card-head th{display:inline-flex;align-items:center;min-height:44px;gap:6px;flex:none}
  .as-cards .card-head th[data-select]::after{content:attr(data-select)}
  .as-cards:not(.sortable) th:not([data-select]){position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .as-cards .card-head:not(:has([data-select])):not([data-sort-label]){margin:0}
  main .as-cards tr:not(.card-head){
    display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 12px;align-items:start;
    overflow-wrap:anywhere;border:1px solid var(--hairline);border-radius:var(--r-chip);padding:12px;margin-bottom:12px
  }
  main .as-cards tr:not(.card-head):has(input:checked){border-color:var(--accent);background:var(--sel)}
  main .as-cards tr:not(.card-head):hover>td{background-color:transparent}
  main table.as-cards tr td{
    display:block;border:0;padding:3px 0;min-width:0;max-width:100%;text-align:left;white-space:normal
  }
  .as-cards td[data-column]::before{
    content:attr(data-column);display:block;margin-bottom:3px;font-size:12px;color:var(--text-2)
  }
  .as-cards :is(.card-primary,.card-select,.fold-actions,td:has(form),td:has(.inline-cost)){
    grid-column:1/-1
  }
  .as-cards:is([data-cards=payment],[data-cards=decision]) td:last-child{grid-column:1/-1}
  .as-cards:is([data-cards=payment],[data-cards=decision]) td:nth-child(4){grid-column:1/-1}
  .as-cards :is(.card-primary,.pr-name>div){min-width:0}
  .as-cards .card-primary{font-size:15px}
  .as-cards a,.as-cards .fold-actions button{
    display:inline-flex;align-items:center;min-height:44px;max-width:100%;white-space:normal;overflow-wrap:anywhere
  }
  .as-cards .card-primary .pill{width:fit-content}
  .as-cards .fold-actions button{justify-content:center;font-size:14px;width:100%;border-radius:var(--r-chip)}
  .as-cards :is(.inline-cost[open],.sample-wa,form.inline,select,input){min-width:0;max-width:100%}
  .as-cards form.inline {align-items:center}
  .as-cards label.card-check{display:grid;place-items:center;width:44px;min-height:44px;margin:0;cursor:pointer}
  .as-cards label.card-check input[type=checkbox]{width:22px;min-height:22px;height:22px;margin:0;cursor:pointer}
  main table.as-cards .card-select:empty,main table.as-cards tr:not(.card-open) .card-extra{display:none}
  main .as-cards .card-select:not(:empty){position:relative;z-index:1;justify-self:end;padding:0;margin-bottom:-48px}
  main .as-cards .card-select:not(:empty)+.card-primary{padding-inline-end:49px;min-height:48px}
  .as-cards[data-cards=samples] .card-primary+td,.as-cards td:has(.bad){grid-column:1/-1}
  @media(min-width:360px){
    main .as-cards[data-cards=products] tr:not(.card-head){grid-template-columns:minmax(0,.83fr) minmax(0,1.4fr) minmax(0,.77fr)}
  }
  main .kol-desk .li{border:1px solid var(--hairline);border-radius:var(--r-chip);margin:10px 0;padding:12px}
  main .kol-desk .li>a{min-height:44px}
}
`;
