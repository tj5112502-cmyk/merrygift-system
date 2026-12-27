// 仅用于寄样工作台。阶段、筛选和每笔的主操作分开，保留原生表单和键盘导航。
export const deskCSS=`
.ks-board{--ks-gap:14px}
.ks-board :is(summary,button,select,input){min-height:44px}
.ks-board summary{cursor:pointer;list-style:none;color:var(--accent-link)}
.ks-board summary::-webkit-details-marker{display:none}
.ks-board details.more>summary::before{display:none}
.ks-board summary:after,.ks-detail .sample-breakdown summary:after{content:'';width:6px;height:6px;flex:none;border:solid currentColor;border-width:0 1.6px 1.6px 0;transform:rotate(45deg);margin:0 4px 4px 0}
.ks-board details[open]>summary:after,.ks-detail .sample-breakdown[open] summary:after{transform:rotate(225deg);margin-top:6px}
.ks-board :is(a,summary):focus-visible{outline:3px solid var(--accent-link);outline-offset:2px}
.ks-head,.ks-more>div,.ks-tools{display:flex;align-items:center;gap:0 18px;flex-wrap:wrap}
.ks-head{margin:-6px 0 8px}
.ks-head h2{flex:auto;margin:0}
.ks-flow{padding:0 0 0 22px;margin:4px 0 10px;display:grid;gap:6px 38px;grid-template-columns:repeat(2,minmax(0,1fr));border-bottom:1px solid var(--hairline)}
@media(max-width:740px){.ks-flow{grid-template-columns:minmax(0,1fr)}}
.ks-flow li{padding:6px 0;min-width:0;overflow-wrap:anywhere}
.ks-flow li::marker{font-variant-numeric:tabular-nums;font-weight:600}
.ks-flow .muted{margin-top:4px;font-size:13px;line-height:1.5}
.ks-flow .ks-tools a{min-height:44px;display:inline-flex;align-items:center;max-width:100%}
.ks-head .ks-batch{font-weight:650}
.ks-board .ks-head #manual{margin:0}
.ks-head>details[open]{flex:1 0 100%;min-width:0;order:2}
.ks-head>details:not([open]){margin:0}
.ks-head>details[open]>summary{width:max-content;max-width:100%}
.ks-head>details#manual form{padding-bottom:16px}
.ks-board nav.ks-stages{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;background:var(--track);border-radius:var(--r-thumb);padding:4px}
.ks-board nav.ks-stages a{display:flex;justify-content:center;gap:8px;color:var(--text-2);border-radius:calc(var(--r-thumb) - 3px);font-size:14px;line-height:1.25}
.ks-stages a b{font-size:17px;font-weight:650;font-variant-numeric:tabular-nums;color:var(--text)}
.ks-board .ks-stages a[aria-current],.ks-board .ks-stages a[aria-current] b{color:var(--accent-link);font-weight:650}
.ks-board .ks-stages a[aria-current]{background:var(--surface);box-shadow:0 1px 4px #0001}
.ks-board form.ks-filters{display:grid;grid-template-columns:minmax(118px,20%) minmax(0,1fr) auto minmax(80px,auto);align-items:start;column-gap:8px;margin:12px 0 0;padding:0}
.ks-filters>input,.ks-filters>select{width:100%;border-radius:10px}
.ks-filters>button{border-radius:10px;min-width:48px}
.ks-options{min-width:0}
.ks-options[open]{grid-column:1/-1}
.ks-options>summary{justify-content:center}
.ks-options[open]>summary{justify-content:flex-start}
.ks-options>div{display:flex;align-items:end;gap:10px;flex-wrap:wrap;padding-bottom:12px}
.ks-options label{display:grid;gap:5px;flex:1 1 150px;min-width:0;text-align:left;color:var(--text-2);font-size:13px}
.ks-options select{width:100%;color:var(--text)}
.ks-result{display:flex;gap:12px;align-items:center;margin:8px 0 0}
.ks-result a{font-size:13px;font-weight:400}
.ks-results{margin-top:8px}
.koc-panel.ks-board a.ks-row{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1.2fr) minmax(0,.9fr) auto;
  gap:var(--ks-gap);align-items:center;color:var(--text);padding:15px 0;border-top:1px solid var(--hairline);text-align:start}
.ks-row:hover{background:var(--hover);text-decoration:none}
.ks-row>span,.ks-item>span{min-width:0}
.ks-row small,.ks-item small{display:block;color:var(--text-2);font-size:12.5px;line-height:1.45}
.ks-who{display:flex;align-items:center;flex-wrap:wrap;gap:5px 8px}
.ks-handle{display:inline-flex;align-items:center;min-width:0;font-size:15px}
.ks-who small{flex-basis:100%}
.ks-board .ks-row .sample-score{font-size:12px;line-height:1.5;padding:2px 6px}
.ks-row .sample-score b{font-size:14px}
.ks-item{display:flex;align-items:center;gap:10px;line-height:1.45}
.ks-item .ks-photos{display:flex;flex:0 0 auto;max-width:45%;gap:4px;flex-wrap:wrap}
.ks-photos .mg-product-photo{margin:0}
.ks-item b{font-size:14px;font-weight:550;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ks-state b{font-size:14px;font-weight:600}
.ks-open{font-size:14px;color:var(--accent-link);white-space:nowrap;font-weight:600}
.ks-detail .ks-item{margin:12px 0}
.ks-detail .ks-item b{display:block;overflow:visible;font-size:15px}
.ks-detail .ks-meta{display:flex;align-items:center;flex-wrap:wrap;gap:4px 14px}
.ks-meta small{color:var(--text-2)}
.ks-detail .ks-main{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:22px}
.ks-main>div{min-width:0}
.ks-decision{border-inline-start:1px solid var(--hairline);padding-inline-start:22px}
.ks-decision h3{margin-top:0}
.ks-decision .fgrid{grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))}
.ks-detail .ks-ops{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0 12px}
.ks-detail .ks-key{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.ks-detail .ks-key h2{margin:0;display:flex;align-items:center}
.ks-detail .ks-key .pill{white-space:normal}
@media(max-width:980px){
 .koc-panel.ks-board a.ks-row{grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:10px 16px}
 .ks-state{grid-column:1/3}
 .ks-open{grid-row:1/3;grid-column:3}
 .ks-row .ks-state small{display:inline;margin-inline-start:8px}
 .ks-board nav.ks-stages a{flex-direction:column;gap:2px;padding:6px 2px;text-align:center}
 .ks-detail .ks-main{grid-template-columns:1fr;gap:12px}
 .ks-decision{border-inline-start:0;padding-inline-start:0;border-top:1px solid var(--hairline);padding-block-start:14px}
}
@media(max-width:680px){
 .ks-head{justify-content:space-between;gap:0 10px;font-size:13px}
 .ks-head h2{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
 .ks-head>details:not([open]){max-width:40%}
 .ks-head .ks-more>div{gap:0 12px}
 .ks-board nav.ks-stages{gap:2px}
 .ks-board nav.ks-stages a{font-size:12.5px;min-width:0}
 .ks-stages a b{font-size:16px}
 .ks-board form.ks-filters{grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:6px 6px}
 .ks-filters>button{min-width:44px;padding:6px 9px}
 .ks-filters>select,.ks-filters>input{padding-inline:7px;font-size:14px}
 .ks-options{grid-column:1/-1}
 .ks-options>summary{justify-content:flex-start;font-size:13px}
 .ks-options label{flex-basis:100%}
 .ks-result{margin:0;font-size:14px}
 .ks-board .ks-results{margin-top:0}
 .koc-panel.ks-board a.ks-row{grid-template-columns:minmax(0,1fr) auto;gap:9px 5px}
 .ks-who,.ks-item{grid-column:1/-1}
 .ks-row .ks-state{grid-column:1;line-height:1.45}
 .ks-row .ks-state small{display:block;margin:0}
 .ks-row .ks-open{grid-column:2;grid-row:auto;white-space:nowrap;text-align:end;font-size:13px;align-self:center}
 .ks-who{justify-content:space-between}
 .ks-row .ks-photos{max-width:38%}
 .ks-row .ks-handle b{font-size:14px}
 .ks-filters>select{font-size:13px;padding-inline:4px}
 .ks-board .ks-who .sample-score{max-width:100%}
 .ks-detail .ks-item .ks-photos{max-width:42%}
}
`;

export const batchControls=`<script>(function(){
 const all=document.querySelector('[data-sample-all]'),count=document.querySelector('[data-picked]');
 const rows=Array.from(document.querySelectorAll('.ks-approvals input.sp'));
 if(!all||!count)return;
 function update(){
   const n=rows.filter(x=>x.checked).length;
   count.textContent=String(n);
   all.checked=n===rows.length&&n>0;
   all.indeterminate=n>0&&n<rows.length;
   all.disabled=!rows.length;
 }
 for(const x of rows)x.addEventListener('change',update);
 all.addEventListener('change',()=>{
   const next=all.checked;
   for(const x of rows)if(x.checked!==next){x.checked=next;x.dispatchEvent(new Event('change'))}
   update();
 });
 window.addEventListener('pageshow',e=>{
   if(e.persisted)for(const x of rows)x.dispatchEvent(new Event('change'));
   update();
 });
 update();
})()</script>`;

// 初始保留全部链接，脚本可用后才折叠手机菜单。宽屏始终展示同一组链接。
export const stageControls=`<script>(function(){
  const wrap=document.currentScript.parentElement,button=wrap.querySelector('.ks-toggle');
  button.addEventListener('click',()=>button.setAttribute('aria-expanded',String(button.getAttribute('aria-expanded')!=='true')));
  wrap.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&button.offsetWidth&&button.getAttribute('aria-expanded')==='true'){
      e.preventDefault();button.setAttribute('aria-expanded','false');button.focus();
    }
  });
  button.hidden=false;
})();</script>`;

export const batchCSS=`
.ks-bulk{overflow-wrap:anywhere}
.ks-bulk [data-batch-shops]{display:flex;gap:4px;align-items:center}
.ks-bulk [data-batch-shops] a{min-height:44px;display:inline-flex;align-items:center;margin:0;white-space:normal;font-weight:600}
.ks-bulk [data-batch-shops] a:last-child{margin-inline-start:auto}
.ks-bulk .ks-tabs{display:flex;align-items:center;gap:8px;min-width:0}
.ks-bulk .ks-tabs>form{flex:none}
.ks-bulk .ks-toggle,.ks-bulk .ks-sync-short{display:none}
.ks-bulk .ks-states{display:flex;gap:4px 6px;flex-wrap:wrap;flex:auto;min-width:0}
.ks-bulk .ks-states a{display:flex;align-items:center;flex:none;min-height:44px;margin:0}
.ks-bulk .ks-states a:not(.on){background:transparent}
.ks-help{font-size:13px;color:var(--text-2)}
.ks-bulk summary{cursor:pointer;min-height:44px;align-content:center}
.ks-selection{display:flex;gap:12px;flex-wrap:wrap;align-items:center;justify-content:space-between;border-block:1px solid var(--hairline)}
.ks-selection label,.ks-selection a,.ks-approvals .ks-pick label{display:inline-flex;align-items:center;min-height:44px;min-width:44px}
.ks-selection label,.ks-approvals .ks-pick label{cursor:pointer;justify-content:center}
.ks-approvals,.ks-approvals tbody{display:block;min-width:0;width:100%;white-space:normal;border-spacing:0}
.ks-approvals tbody tr{display:grid;grid-template-columns:44px 1.15fr 1fr .7fr .65fr;align-items:center;gap:0 10px;padding:12px 0;border-top:1px solid var(--hairline)}
.ks-approvals tbody tr:has(.sp:checked){background:var(--sel);border-inline-start:3px solid var(--accent)}
.ks-approvals tbody tr td{position:static;min-width:0;max-width:none;border:0;white-space:normal;text-align:start;overflow-wrap:anywhere;padding:0;background:none;box-shadow:none}
.ks-approvals .ks-primary>a{display:inline-flex;align-items:center;min-height:44px;font-weight:650;color:var(--text)}
.ks-approvals .ks-profile summary{font-size:13px;color:var(--accent-link)}
.ks-approvals .ks-product>div{display:flex;align-items:center;gap:6px}
.ks-product .mg-product-photo{margin:0}
.ks-approvals small{display:block;color:var(--text-2)}
.ks-approvals .ks-due{font-variant-numeric:tabular-nums}
.ks-approvals .ks-review summary{color:var(--bad)}
.ks-approvals .ks-review :is(select,button,input:not([type=checkbox])){width:100%;max-width:100%;min-height:44px;min-width:0}
.ks-approvals .ks-contact{grid-column:2/-1}
.ks-approvals .sample-wa:not([hidden]){display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px;min-width:0;padding:8px}
.ks-approvals .sample-wa label{min-width:0;display:block}
.ks-approvals .sample-wa label[hidden]{display:none}
.ks-approvals .sample-wa :is(select,input){max-width:100%;min-width:0}
.ks-approvals .ks-person:has(details[open]){grid-column:2/-1}
.ks-approvals .ks-person:has(details[open])+.ks-product{grid-column:2/4}
.ks-approvals .ks-review:has(details[open]){grid-column:2/-1}
.ks-approvals .ks-review:has(details[open]) form{max-width:350px}
.ks-bulk #sampleApproval{scroll-margin-top:90px;border-top:1px solid var(--hairline)}
.ks-bulk #sampleApproval label{display:inline-flex;align-items:center;min-height:44px}
@media(max-width:890px){
 .ks-approvals tbody tr{grid-template-columns:minmax(0,1fr) auto;gap:7px 8px;align-items:start}
 .ks-approvals .ks-pick{grid-area:1/2;justify-self:end;z-index:1}
 .ks-approvals .ks-person,.ks-approvals .ks-person:has(details[open]){grid-area:1/1/2/-1;padding-inline-end:48px}
 .ks-approvals .ks-product,.ks-approvals .ks-person:has(details[open])+.ks-product{grid-column:1/-1}
 .ks-approvals .ks-due{grid-column:1}
 .ks-approvals .ks-review{grid-column:2}
 .ks-approvals .ks-review:has(details[open]),.ks-approvals .ks-review:has(form[action$="/release"]),.ks-approvals .ks-contact{grid-column:1/-1}
 .ks-approvals .ks-contact:has([hidden].sample-wa),.ks-approvals .ks-contact:empty{display:none}
 .ks-bulk .ks-selection{font-size:13px}
 .ks-bulk .ks-tabs{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 8px;margin-top:6px}
 .ks-bulk .ks-tabs>form{grid-area:1/2}
 .ks-bulk .ks-tabs>form button{padding-inline:10px;font-size:13px;min-height:44px}
 .ks-bulk .ks-sync-short{display:inline}
 .ks-bulk .ks-sync-full{display:none}
 .ks-bulk .ks-toggle:not([hidden]){display:flex;align-items:center;justify-content:space-between;gap:6px;min-height:44px;min-width:0;white-space:normal;text-align:start;font-size:14px;line-height:1.4;padding:8px 12px;color:var(--accent-link);background:var(--sel);box-shadow:none;border-radius:var(--r-chip)}
 .ks-bulk .ks-toggle::after{content:"";flex:none;width:7px;height:7px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:translateY(-2px) rotate(45deg)}
 .ks-bulk .ks-toggle[aria-expanded=true]::after{transform:translateY(2px) rotate(225deg)}
 .ks-bulk .ks-toggle:not([hidden])[aria-expanded=false]+.ks-states{display:none}
 .ks-bulk .ks-states{grid-column:1/-1;grid-row:2;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;padding-bottom:6px;border-bottom:1px solid var(--hairline)}
 .ks-bulk .ks-states a{white-space:normal;line-height:1.4;overflow-wrap:anywhere;padding:7px 9px;min-width:0}
 .ks-approvals .ks-product>div{flex-wrap:wrap}
 .ks-approvals .ks-product span:last-child{min-width:0;flex:1 1 45%}
}
@media(max-width:359px){
 .ks-bulk .ks-tabs>form button{max-width:98px;white-space:normal;line-height:1.4;padding-block:6px}
}
@media(min-width:600px) and (max-width:890px){.ks-bulk .ks-states{grid-template-columns:repeat(4,minmax(0,1fr))}}
`;
