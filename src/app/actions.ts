import type {Env} from '../env';

// 同一页面发起的同一次点击只领取一次。沿用 api_cache 作为短期防重记录，绝不缓存业务正文或返回结果。
// 老页面、无脚本客户端仍走原审批版本、平台防重和权限检查。
export async function claimForm(env:Env, user:number, token:string) {
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(token)) return false;
  const result=await env.DB.prepare(`INSERT INTO api_cache(key,body,at) VALUES(?,'',unixepoch()) ON CONFLICT(key) DO NOTHING`)
    .bind('form:'+user+':'+token).run();
  return result.meta.changes===1;
}
export function invitationMode(fields:Record<string,unknown>) {
  if(fields.save_only==='1' && fields.send_now==null) return 'save';
  if(fields.send_now==='1' && fields.save_only==null) return 'send';
  return null;
}
export const flowCSS=`
.flow-dialog{background:var(--surface);color:var(--text);border:none;border-radius:var(--r-panel);box-shadow:var(--sh-panel);padding:24px;width:min(420px,calc(100% - 32px))}
.flow-dialog::backdrop{background:var(--veil,rgba(0,0,0,.32))}
.flow-dialog h2{margin:0 0 10px}
.flow-dialog p{margin:0 0 20px;white-space:pre-line;overflow-wrap:anywhere}
.flow-dialog footer{display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap}
.flow-dialog button{min-height:44px}
.flow-toast{position:fixed;inset:auto 20px calc(20px + var(--dock-height,0px) + env(safe-area-inset-bottom)) auto;
  z-index:100;display:flex;align-items:center;gap:12px;max-width:min(470px,calc(100vw - 32px));max-height:44dvh;overflow:auto;
  padding:10px 10px 10px 16px;background:var(--surface);color:var(--text);border-radius:var(--r-card);box-shadow:var(--sh-panel);overflow-wrap:anywhere}
.flow-toast::before{content:"";width:5px;flex:none;align-self:stretch;border-radius:var(--r-pill);background:var(--ok)}
.flow-toast.err::before{background:var(--bad)}
.flow-toast button{flex:none;min-height:44px;min-width:44px;padding:4px 8px}
[aria-busy=true].flow-lock :is(button,input[type=submit]){pointer-events:none;cursor:wait}
.flow-working{display:inline-flex;align-items:center;gap:8px}
.flow-working::before{content:"";border:2px solid currentColor;border-top-color:transparent;border-radius:50%;width:12px;height:12px}
@media(prefers-reduced-motion:no-preference){.flow-working::before{animation:flowSpin .8s linear infinite}}
@keyframes flowSpin{to{transform:rotate(360deg)}}
`;

// 放在所有页面脚本之后。使用原生 submitter 完成提交，不修改 name/value、formaction 或 formnovalidate。
export const flowJS=`<script>(function(){
var ask=document.getElementById('flow-confirm'),yes=ask.querySelector('[data-yes]'),no=ask.querySelector('[data-no]');
var active=null,locks=new Map();
window.mgReview=function(message,caption,send){
  if(ask.open)return;
  if(!ask.showModal){if(window.confirm(message))send();return}
  ask.querySelector('p').textContent=message;
  yes.textContent=caption||ask.dataset.ok;
  no.onclick=function(){ask.close()};
  yes.onclick=function(){ask.close();send()};
  ask.showModal();no.focus();
};
window.mgAsk=function(event,message){
  var byClick=event.type==='click',b=byClick?event.target.closest('button'):event.submitter;
  var f=b?b.form:event.target;
  if(typeof message!=='string'||!message.trim())return false;
  if(active && active.f===f && active.b===b){active=null;return true}
  if(!ask.showModal||!f||!f.requestSubmit||!b)return window.confirm(message);
  if(ask.open||locks.has(f))return false;
  var count=f.querySelector('[name=want]');
  var detail=count&&f.id==='dir'&&count.value?'\\n'+ask.dataset.count+' '+count.value:'';
  window.mgReview(message+detail,b.dataset.confirmLabel||b.textContent.trim(),function(){
    if(!b.isConnected||b.disabled||b.form!==f)return;
    active={f:f,b:b};
    try{if(byClick)b.click();else f.requestSubmit(b)}finally{active=null}
  });
  return false;
};
var toast=document.querySelector('main>.flash[role]');
if(toast){
  toast.classList.replace('flash','flow-toast');
  var close=document.createElement('button');
  close.type='button';close.className='ghost';close.setAttribute('aria-label',ask.dataset.close);
  close.textContent='×';close.onclick=function(){toast.remove()};toast.append(close);
  if(!toast.classList.contains('err')){
    var timer;
    function start(){clearTimeout(timer);timer=setTimeout(function(){if(!toast.matches(':hover,:focus-within'))toast.remove()},4000)}
    toast.addEventListener('pointerleave',start);toast.addEventListener('focusout',start);start();
  }
}
function block(e){e.preventDefault();e.stopImmediatePropagation()}
window.addEventListener('submit',function(e){if(locks.has(e.target))block(e)},true);
window.addEventListener('submit',function(e){
  var f=e.target,b=e.submitter;
  if(e.defaultPrevented || !(f instanceof HTMLFormElement) || !b || !(b instanceof HTMLButtonElement))return;
  var method=b.getAttribute('formmethod')||f.getAttribute('method')||'get',to=b.getAttribute('formtarget')||f.getAttribute('target');
  if(method.toLowerCase()!=='post'||(to&&to!=='_self')||f.hasAttribute('data-local-submit'))return;
  var item=b.hasAttribute('formaction')?b:f,attr=item===b?'formaction':'action',old=item.getAttribute(attr);
  var url=new URL(old||location.href,document.baseURI);
  if(url.origin!==location.origin)return;
  if(f.hasAttribute('data-review')){
    var caption=b.textContent.trim();
    var message=caption+(f.dataset.review?' · '+f.dataset.review:'');
    if(f.hasAttribute('data-review-items')){
      // 批量寄样的复选框通过 form 属性关联，不一定是表单的子节点。
      var selected=Array.from(f.elements).filter(function(el){
        return el.type==='checkbox'&&el.name==='ids'&&el.checked&&!el.disabled;
      });
      message+='\\n'+ask.dataset.selected+' '+selected.length;
    }
    if(!window.mgAsk(e,message)){e.preventDefault();return}
  }
  if(self.crypto&&crypto.randomUUID){url.searchParams.set('_mg_once',crypto.randomUUID());item.setAttribute(attr,url.pathname+url.search)}
  var label=Array.from(b.childNodes),before=b.getAttribute('aria-disabled');
  var undo=function(){
    f.removeAttribute('aria-busy');f.classList.remove('flow-lock');
    b.classList.remove('flow-working');b.replaceChildren.apply(b,label);
    if(before===null)b.removeAttribute('aria-disabled');else b.setAttribute('aria-disabled',before);
    if(old===null)item.removeAttribute(attr);else item.setAttribute(attr,old);
    locks.delete(f);
  };
  locks.set(f,undo);
  f.setAttribute('aria-busy','true');f.classList.add('flow-lock');
  b.setAttribute('aria-disabled','true');b.classList.add('flow-working');b.textContent=ask.dataset.busy;
  // 如上传控件等更晚的监听器接管提交，立即恢复。正常跳转由 pageshow 解除锁。
  queueMicrotask(function(){if(e.defaultPrevented && locks.has(f))undo()});
});
window.addEventListener('pageshow',function(){locks.forEach(function(undo){undo()})});
})()</script>`;
