// 预取仅限已检查、低开销、不消耗草稿或写入的固定路径。增加一项要检查整条渲染路径及中间件。
export const quickPaths=[
  '/tickets','/products/changes','/kb/products','/own/lives','/own/schedule','/own/hosts',
] as const;
export function prefetchAllowed(url:URL){
  return !url.search && (quickPaths as readonly string[]).includes(url.pathname);
}
export function speculative(req:Request){
  return ['sec-purpose','purpose'].some(h=>/\bprefetch\b/i.test(req.headers.get(h)??''));
}

// 只匹配原样的本站相对链接。浏览器判断悬停意图，不支持时沿用普通导航。按下提交即撤销预取。
const rules={prefetch:[{source:'document',eagerness:'moderate',where:{and:[
  {selector_matches:quickPaths.map(p=>`a[href="${p}"]`).join(',')},
  {not:{selector_matches:'[download],[target],[rel~=external],[data-no-prefetch]'}},
]}}]};
export const quickJS=`<script>(function(){
var data=navigator.connection;
if(!window.isSecureContext||!HTMLScriptElement.supports||!HTMLScriptElement.supports('speculationrules')||
   !matchMedia('(hover:hover) and (pointer:fine)').matches||
   (data&&(data.saveData||/2g/.test(data.effectiveType))))return;
var tag=document.createElement('script');
tag.type='speculationrules';
tag.textContent=JSON.stringify(${JSON.stringify(rules)});
document.head.append(tag);
function stop(){tag.remove()}
document.addEventListener('submit',stop,true);
document.addEventListener('input',function(e){if(e.target.form&&e.target.form.method==='post')stop()},true);
})()</script>`;

// 每种角色只给第一个可见标题、当前项及第一组 KPI 取名，防止重复名称导致整页过渡失效。
export const motionJS=`<script>(function(){
if(matchMedia('(prefers-reduced-motion:reduce)').matches)return;
function name(selector,id,limit){
  var i=0;
  document.querySelectorAll(selector).forEach(function(el){
    if(i<limit&&el.getClientRects().length)el.style.viewTransitionName=id+ ++i;
  });
}
name('main h1','mg-title-',1);
name('[data-main-nav] a[aria-current=page],header nav a.on','mg-main-',1);
name('.seg:not(.sub) a.on','mg-tab-',1);
name('.seg.sub a.on','mg-sub-',1);
name('main .grid>.kpi','mg-stat-',8);
})()</script>`;
