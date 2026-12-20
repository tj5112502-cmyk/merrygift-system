import type { Lang } from './i18n';

const labels={
  density:['表格行高','Row height','Tinggi baris'],
  compact:['紧凑','Compact','Rapat'],
  normal:['舒适','Comfortable','Nyaman'],
  appearance:['外观','Appearance','Tampilan'],
  system:['跟随系统','System','Ikuti sistem'],
  light:['浅色','Light','Terang'],
  dark:['深色','Dark','Gelap'],
} as const;
export function appearanceControl(L:Lang){
  const say=(k:keyof typeof labels)=>labels[k][L==='zh'?0:L==='en'?1:2];
  return `<label class="ui-pref" hidden>${say('appearance')}<select id="ui-theme">
    ${(['system','light','dark'] as const).map(v=>`<option value="${v}">${say(v)}</option>`).join('')}</select></label>
    <label class="ui-pref" hidden>${say('density')}<select id="ui-density">
    <option value="normal">${say('normal')}</option><option value="compact">${say('compact')}</option></select></label>`;
}

// 先于样式读取偏好，禁用存储或脚本时仍跟随系统。只存展示设置。
export const themeInit=`<script>(function(){
try{
  var mode=localStorage.getItem('mg.appearance');
  if(mode==='dark'||mode==='light')document.documentElement.dataset.theme=mode;
  if(localStorage.getItem('mg.density')==='compact')document.documentElement.dataset.density='compact';
}catch(_){}
})()</script>`;
const dark=`color-scheme:dark;--bg:#101113;--surface:#1c1d20;--hover:#26272b;--text:#f5f5f7;--text-body:#e1e1e5;
--text-2:#bebfc6;--text-3:#abacb5;--text-4:#9b9da6;--faint:#565861;--hairline:rgba(255,255,255,.14);
--accent:#72baff;--accent-link:#7bbfff;--heat:#ffae69;--heat-bg:rgba(255,159,72,.15);--live:#56de81;--track:#35363b;
--sel-text:var(--accent);--bad-on-tint:var(--bad);
--bad:#ff8990;--bad-bg:rgba(255,85,95,.16);--ok:#68de90;--ok-bg:rgba(82,217,123,.14);--sel:rgba(64,156,255,.17);
--control:rgba(255,255,255,.29);--wash:rgba(255,255,255,.07);--button:#0867c7;--button-hover:#075bb2;
--glass:rgba(16,17,19,.86);--floating:rgba(33,34,38,.96);--shine:rgba(255,255,255,.08);
--sh-card:0 0 0 1px var(--hairline),0 6px 18px rgba(0,0,0,.12);
--sh-panel:0 0 0 1px var(--hairline),0 14px 42px rgba(0,0,0,.34)`;
export const themeCSS=`
:root{color-scheme:light;--control:rgba(0,0,0,.16);--wash:rgba(0,0,0,.045);--button:#0066cc;--button-hover:#005fbf;
  --glass:rgba(245,245,247,.82);--floating:rgba(255,255,255,.96);--shine:rgba(255,255,255,.55);
  --sel-text:#005bb7;--bad-on-tint:#b80014;
  --text-2:#5f5f65;--text-3:#66666d;--ok:#167337;--heat:#a44400}
@media screen and (prefers-color-scheme:dark){:root:not([data-theme=light]){${dark}}}
@media screen{:root[data-theme=dark]{${dark}}}
.ui-pref:not([hidden]){display:flex;align-items:center;justify-content:space-between;gap:8px;margin:8px 0;padding-inline:10px;font-size:13px}
.ui-pref select{width:auto;max-width:65%;min-height:44px;font-size:14px}
input::placeholder,textarea::placeholder{opacity:1;color:var(--text-3)}
:focus-visible{outline:2px solid var(--accent-link);outline-offset:3px}
::selection{background:color-mix(in srgb,var(--accent-link) 23%,transparent);color:var(--text)}
option{background:var(--surface);color:var(--text)}
body.workspace{--veil:rgba(0,0,0,.38)}
@media(prefers-reduced-transparency:reduce){.workspace-bar,.secnav,.menu-pop,.pp-pop,.lc-tip{background:var(--surface);backdrop-filter:none;-webkit-backdrop-filter:none}}
@media print{:root{color-scheme:light}body{background:var(--surface)}}
`;

export const themeJS=`<script>(function(){
var doc=document.documentElement,theme=document.getElementById('ui-theme');
var media=matchMedia('(prefers-color-scheme:dark)'),meta=document.querySelector('meta[name=theme-color]');
function tint(){if(meta)meta.content=getComputedStyle(doc).getPropertyValue('--bg').trim()}
function apply(value){
  if(value==='light'||value==='dark')doc.dataset.theme=value;
  else delete doc.dataset.theme;
  if(theme)theme.value=doc.dataset.theme||'system';
  tint();
}
if(theme){
  theme.value=doc.dataset.theme||'system';
  theme.parentNode.hidden=false;
  theme.addEventListener('change',function(){
    apply(theme.value);try{localStorage.setItem('mg.appearance',theme.value)}catch(_){}
  });
}
var density=document.getElementById('ui-density');
function rows(value){
  if(value==='compact')doc.dataset.density='compact';
  else delete doc.dataset.density;
  if(density)density.value=doc.dataset.density||'normal';
}
if(density){
  rows(doc.dataset.density);
  density.parentNode.hidden=false;
  density.addEventListener('change',function(){
    rows(density.value);try{localStorage.setItem('mg.density',density.value)}catch(_){}
  });
}
addEventListener('storage',function(e){if(e.key==='mg.density'||e.key===null)rows(e.newValue)});
addEventListener('pageshow',function(e){if(e.persisted)try{rows(localStorage.getItem('mg.density'))}catch(_){}});
if(media.addEventListener)media.addEventListener('change',tint);
addEventListener('storage',function(e){if(e.key==='mg.appearance'||e.key===null)apply(e.newValue)});
addEventListener('pageshow',function(e){if(e.persisted)try{apply(localStorage.getItem('mg.appearance'))}catch(_){}});
tint();
})()</script>`;
export const reportTheme=themeInit+`<style>:root{--bg:#fff;--surface:#fff;--text:#1d1d1f;--hairline:#d2d2d7;--track:#e8e8ed;--bad:#b22637;--accent-link:#0066cc}${themeCSS}
body{background:var(--bg);color:var(--text)}a{color:var(--accent-link)}</style>`;
