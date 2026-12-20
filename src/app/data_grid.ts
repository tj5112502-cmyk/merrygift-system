/** 只拓宽数据页。正文、录入和说明页保留原来的阅读宽度。 */
export const dataSection=(active:string)=>['/orders','/products','/kol','/video','/own','/ads','/tickets'].includes(active);

export const tableCSS=`
@media screen and (min-width:1181px){
  main[data-grid]:has(table, [data-frag]){max-width:1600px}
}
@media screen{
  main .grid-window{max-width:100%;max-height:min(72vh,1100px);overflow:auto;scroll-padding-block:64px 12px}
  main .grid-window:focus-visible{outline-offset:1px}
  main .grid-pin{position:sticky;top:0;z-index:3;background:var(--surface)}
  main .grid-pin th{background:var(--surface);box-shadow:inset 0 -1px var(--hairline)}
  main table.sticky-head .grid-pin th,main table.sticky .grid-pin th:not(.stick){position:static}
  main table.sticky .grid-pin th.stick{top:auto}
  main table,main table :is(td,th,input,select,button){font-variant-numeric:tabular-nums}
  :root[data-density=compact] main table tr :is(td,th){padding-block:4px}
  :root[data-density=compact] main table td{line-height:1.4}
  main table tr:hover>td{background-color:var(--hover)}
}
@media print{
  .grid-window,main .tbl-scroll,main .tbl-wrap{max-height:none;overflow:visible}
}
`;

// 不复制表单，不改变行顺序。已有横向滚动区、固定首列和片段加载继续使用。
export const tableJS=`<script>(function(){
function pin(){
  document.querySelectorAll('main table:not([data-pinned])').forEach(function(table){
    if(table.rows.length<9||table.closest('dialog')||table.parentElement.closest('table'))return;
    var heading=table.tHead||table.rows[0];
    if(!heading.querySelector('th'))return;
    var box=table.parentElement;
    if(!box.matches('.tbl-scroll,.tbl-wrap')&&!(box.tagName==='DIV'&&box.childElementCount===1&&
      (box.style.overflowX==='auto'||box.style.overflow==='auto'))){
      box=document.createElement('div');
      table.before(box);
      box.appendChild(table);
    }
    table.dataset.pinned='';
    box.classList.add('grid-window');
    heading.classList.add('grid-pin');
    if(!box.hasAttribute('tabindex'))box.tabIndex=0;
  });
}
pin();
document.addEventListener('frag:loaded',pin);
})()</script>`;
