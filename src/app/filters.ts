// 只有页面明确标记的本地只读筛选才增强。复杂条件保留提交按钮，所有页面都能无脚本使用。
export const filterCSS=`
[data-filter-button][hidden]{display:none!important}
.pill{white-space:nowrap}
.pill.long{white-space:normal;overflow-wrap:anywhere}
details.mf>summary .muted{min-width:0;overflow-wrap:anywhere}
.koc-panel details.mf>summary{display:none}
@media(max-width:680px){
  .koc-panel details.mf>summary{display:flex;cursor:pointer}
  .catalog-filters>summary::after{content:"";flex:none;width:7px;height:7px;margin-inline:auto 3px;transform:rotate(45deg);border:solid var(--text-2);border-width:0 1.5px 1.5px 0}
  .catalog-filters[open]>summary::after{transform:rotate(225deg)}
  .catalog-filters>summary .muted{max-width:56%}
  .catalog-filters[open]>form{margin-block:8px}
  .catalog-filters+.page-tools{margin-block:2px 0}
  .koc-panel details.mf{border-block:1px solid var(--hairline);padding:4px 0;margin-top:8px}
  .koc-panel details.mf[open]{padding-bottom:12px}
}`;

export const filterJS=`<script>(function(){
document.querySelectorAll('main .pill').forEach(function(el){if(el.textContent.trim().length>28)el.classList.add('long')});
var small=matchMedia('(max-width:680px)');
function fit(){document.querySelectorAll('details.mf').forEach(function(d){d.open=!small.matches})}
fit();if(small.addEventListener)small.addEventListener('change',fit);
if(!HTMLFormElement.prototype.requestSubmit)return;
var dirty=false,armed=[],timer;
function clear(){clearTimeout(timer)}
function reveal(){armed.forEach(function(node){node.hidden=false})}
function editing(e){
  if(e.target.form&&e.target.form.method.toLowerCase()==='post'){
    dirty=true;clear();reveal();
  }
}
document.addEventListener('input',editing,true);
document.addEventListener('change',editing,true);
document.addEventListener('submit',clear,true);
addEventListener('pagehide',clear);
document.querySelectorAll('form[data-live-filter]').forEach(function(form){
  if(form.method.toLowerCase()!=='get'||new URL(form.action,location.href).origin!==location.origin||
     form.querySelector('[formaction],[formmethod],button[name],input[type=submit],input[type=file]'))return;
  var extra=form.querySelector('textarea,select[multiple],input:not([type=hidden]):not([type=date]):not([type=month])');
  var button=form.querySelector('button:not([type]),button[type=submit]');
  var box=button&&button.parentElement.tagName==='LABEL'&&button.parentElement.children.length===1?button.parentElement:button;
  function dates(){
    var valid=true,bounds={};
    form.querySelectorAll('input[type=date],input[type=month]').forEach(function(d){
      if(!d.value&&d.hasAttribute('data-optional')&&d.validity.valid)return;
      if(!d.value||!d.validity.valid||!/^\\d{4}-/.test(d.value))valid=false;
      bounds[d.name]=d.value;
    });
    return valid&&(!bounds.from||!bounds.to||bounds.from<=bounds.to)&&(!bounds.pf||!bounds.pt||bounds.pf<=bounds.pt);
  }
  function toggle(){if(box)box.hidden=!dirty&&!extra&&dates()}
  if(box){box.dataset.filterButton='';armed.push(box)}
  var touched=false;
  form.addEventListener('input',function(e){
    clear();
    if(!e.target.matches('select,input[type=date],input[type=month]'))touched=true;
    toggle();
  });
  form.addEventListener('change',function(e){
    clear();toggle();
    if(dirty||touched||e.isComposing||!e.target.matches('select:not([multiple]),input[type=date],input[type=month]'))return;
    timer=setTimeout(function(){
      if(!dirty&&!touched&&form.isConnected&&dates()&&form.checkValidity())form.requestSubmit();
    },e.target.matches('select')?100:400);
  });
  toggle();
});
})()</script>`;
