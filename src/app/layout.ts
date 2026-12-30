import {teamButton,teamDialog,teamStyle} from './kol_team_view';
import {canSeeKol} from '../kol/rules';
import { productPhotoCSS,pickedScript } from './product_photos';
import {homeResources} from './install';
import {cardsCSS,cardsJS} from './list_cards';
import {dataSection,tableCSS,tableJS} from './data_grid';
import {themeInit,themeCSS,themeJS} from './appearance';
import {emptyHelp,emptyCSS} from './empty';
import {todayCSS} from './today_style';
import {commandButton,commandCSS,commandJS,commandPanel} from './command_panel';
import {motionJS,quickJS} from './quick_pages';
import {filterCSS,filterJS} from './filters';
import {flowCSS,flowJS} from './actions';
import type { SessionUser } from '../env';
import { numLocale } from '../lib/fmt';
import { t, type Lang } from './i18n';
import { trMsg } from './msg_i18n';

export { esc } from './escape';
import { esc } from './escape';
import { workspaceNav, navCSS, navJS } from './navigation';

export const portraitCss=`.kol-face{position:relative;display:inline-grid;place-items:center;flex:none;width:30px;height:30px;vertical-align:middle;margin-inline-end:8px;border-radius:50%;overflow:hidden;background:var(--track);box-shadow:inset 0 0 0 1px var(--hairline);isolation:isolate;user-select:none}
.kol-face:before{content:attr(data-initial);font:600 11px/1 var(--font);letter-spacing:.15px;color:var(--text-2)}
.kol-face.is-large{width:46px;height:46px;margin-inline-end:11px}
.kol-face.is-large:before{font-size:15px}
.kol-face img{display:block;position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit;background:var(--surface)}
.rk-name>.kol-face{margin:0}
`;
const css = `${productPhotoCSS}
${portraitCss}
${flowCSS}
${filterCSS}
.inline-cost{white-space:normal}
.inline-cost summary{color:var(--accent);cursor:pointer;white-space:nowrap}
.inline-cost[open]{min-width:180px}
.inline-cost form{display:grid;gap:8px;margin:8px 0;text-align:start}
@media(max-width:680px){.inline-cost summary{display:flex;align-items:center;min-height:44px}}
a.drill{color:inherit;text-decoration:underline;text-decoration-thickness:1px;text-decoration-color:var(--hairline);text-underline-offset:4px}
a.drill:hover,a.drill:focus-visible{color:var(--accent);text-decoration-color:currentColor}
/* 设计：Apple Liquid Glass（.claude/skills/apple-liquid-glass），token 值照搬 tokens.css，不要另起颜色 */
:root{--bg:#f5f5f7;--surface:#fff;--hover:#fbfbfd;--text:#1d1d1f;--text-body:#424245;--text-2:#6e6e73;--text-3:#86868b;--text-4:#aeaeb2;--faint:#d2d2d7;
--hairline:rgba(0,0,0,0.07);--accent:#0071e3;--accent-link:#0066cc;--heat:#ff6b00;--heat-bg:rgba(255,107,0,0.1);--live:#30d158;--track:#e8e8ed;
--bad:#d70015;--bad-bg:rgba(255,59,48,0.1);--ok:#248a3d;--ok-bg:rgba(52,199,89,0.12);--sel:rgba(0,113,227,0.08);
--font:-apple-system,BlinkMacSystemFont,'SF Pro Text','SF Pro Display','Helvetica Neue','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif;
--r-pill:999px;--r-chip:6px;--r-thumb:12px;--r-card:18px;--r-panel:22px;
--sh-card:0 1px 2px rgba(0,0,0,0.04),0 8px 24px rgba(0,0,0,0.05);--sh-panel:0 1px 3px rgba(0,0,0,0.05),0 14px 40px rgba(0,0,0,0.05);
--ease-out-quart:cubic-bezier(0.25,1,0.5,1);
/* 旧变量名，页面里内联样式还在用 */
--card:var(--surface);--ink:var(--text);--quiet:var(--text-2);--line:var(--hairline)}
*{box-sizing:border-box}
html{scroll-padding-top:72px;-webkit-tap-highlight-color:transparent}
a,button,input,select,textarea,label,summary{touch-action:manipulation}
.skip{position:absolute;left:12px;top:-60px;z-index:100;padding:8px 14px;border-radius:var(--r-pill);background:var(--text);color:var(--surface)}.skip:focus{top:10px;text-decoration:none}
body{margin:0;font:14px/1.6 var(--font);font-optical-sizing:auto;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;background:var(--bg);color:var(--text)}
a{color:var(--accent-link);text-decoration:none}a:hover{text-decoration:underline}
header{position:sticky;top:0;z-index:50;display:flex;align-items:center;gap:16px;padding:0 22px;min-height:54px;flex-wrap:wrap;
background:var(--glass);backdrop-filter:saturate(180%) blur(20px);-webkit-backdrop-filter:saturate(180%) blur(20px);
border-bottom:1px solid transparent;transition:border-color .3s,box-shadow .3s}
header.scrolled{border-bottom-color:var(--hairline);box-shadow:0 1px 12px rgba(0,0,0,0.04)}
header .brand{font-size:15px;font-weight:650;letter-spacing:-0.01em;color:var(--text)}
.right{display:flex;gap:8px;align-items:center;color:var(--text-3);font-size:12.5px}
main{max-width:1180px;margin:0 auto;padding:clamp(20px,3vw,32px) 22px 56px}
.card{background:var(--surface);border-radius:var(--r-card);box-shadow:var(--sh-card);padding:clamp(16px,2.4vw,22px);margin-bottom:16px}
.card .card{box-shadow:none;background:var(--hover);border:1px solid var(--hairline)}
h1{font-size:clamp(24px,3.6vw,32px);font-weight:700;letter-spacing:-0.03em;line-height:1.15;margin:4px 0 18px}
h2{font-size:clamp(17px,2.2vw,20px);font-weight:700;letter-spacing:-0.02em;line-height:1.3;margin:0 0 12px}
h3{font-size:15.5px;font-weight:600;letter-spacing:-0.01em;line-height:1.4;margin:0 0 8px}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:9px 10px;border-bottom:1px solid var(--hairline);vertical-align:top}
tr:last-child>td{border-bottom:none}tbody tr:hover>td,table tr:hover>td{background:var(--hover)}
th{color:var(--text-2);font-weight:500;font-size:12.5px}
input,select,textarea{font:inherit;padding:8px 11px;border:1px solid var(--control);border-radius:var(--r-thumb);background:var(--surface);color:var(--text);max-width:100%;transition:border-color .15s,box-shadow .15s}
input:focus-visible,select:focus-visible,textarea:focus-visible{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px rgba(0,113,227,0.18)}
textarea{width:100%;min-height:120px}
button{font:inherit;font-weight:600;font-size:13.5px;min-height:36px;padding:7px 18px;border-radius:var(--r-pill);border:none;background:var(--button);color:#fff;cursor:pointer;transition:transform .1s,background .2s,box-shadow .2s}
button:hover{background:var(--button-hover)}button:active{transform:scale(0.97)}
button.ghost{background:var(--surface);color:var(--text);border:1px solid rgba(0,0,0,0.08);box-shadow:0 1px 2px rgba(0,0,0,0.05);font-weight:550}
button.ghost:hover{background:var(--hover)}
button:focus-visible,a:focus-visible,summary:focus-visible{outline:none;box-shadow:0 0 0 3px rgba(0,113,227,0.35)}
input[type=checkbox]:focus-visible,input[type=radio]:focus-visible{outline:2px solid var(--accent);outline-offset:2px;box-shadow:none}
h1,h2,h3{text-wrap:balance}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}
.grid:has(>.card.kpi){gap:0;background:var(--surface);border-radius:var(--r-panel);box-shadow:var(--sh-panel);overflow:hidden;margin-bottom:16px}
.grid>.card.kpi{margin:0;border-radius:0;box-shadow:1px 0 0 var(--hairline),0 1px 0 var(--hairline);background:transparent;border:none}
.card .grid:has(>.card.kpi){box-shadow:none;border:1px solid var(--hairline);background:var(--hover)}
.kpi .v{font-size:clamp(22px,2.8vw,28px);font-weight:700;letter-spacing:-0.02em;line-height:1.2;font-variant-numeric:tabular-nums;margin:2px 0}
.kpi .l{color:var(--text-2);font-size:13px;font-weight:500}
@media(min-width:900px){
.grid:has(>.card.kpi:nth-child(4):last-child),.grid:has(>.card.kpi:nth-child(7):last-child),.grid:has(>.card.kpi:nth-child(8):last-child),
.kpi>.grid:has(>div:nth-child(4):last-child),.kpi>.grid:has(>div:nth-child(7):last-child),.kpi>.grid:has(>div:nth-child(8):last-child){grid-template-columns:repeat(4,minmax(0,1fr))}
.grid:has(>.card.kpi:nth-child(5):last-child),.grid:has(>.card.kpi:nth-child(10):last-child),.kpi>.grid:has(>div:nth-child(5):last-child),.kpi>.grid:has(>div:nth-child(10):last-child){grid-template-columns:repeat(5,minmax(0,1fr))}
.grid:has(>.card.kpi:nth-child(6):last-child),.grid:has(>.card.kpi:nth-child(9):last-child),.kpi>.grid:has(>div:nth-child(6):last-child),.kpi>.grid:has(>div:nth-child(9):last-child){grid-template-columns:repeat(3,minmax(0,1fr))}}
.muted{color:var(--text-2)}.bad{color:var(--bad)}.ok{color:var(--ok)}
form.inline{display:flex;gap:10px;flex-wrap:wrap;align-items:end}form.inline label{display:flex;flex-direction:column;gap:4px;font-size:12.5px;color:var(--text-2)}
div.inline,p.inline{display:flex;gap:10px;flex-wrap:wrap;align-items:end}div.inline>label:not(:has(>input[type=checkbox],>input[type=radio])),p.inline>label:not(:has(>input[type=checkbox],>input[type=radio])){display:flex;flex-direction:column;gap:4px;font-size:12.5px;color:var(--text-2)}
.flash{padding:12px 16px;border-radius:var(--r-thumb);background:var(--ok-bg);color:var(--text);margin-bottom:16px}.flash.err{background:var(--bad-bg)}
.page-tools{display:flex;align-items:center;flex-wrap:wrap;gap:6px 18px;margin:10px 0}
.page-tools>a{display:inline-flex;align-items:center;min-height:34px;color:var(--accent-link);font-weight:550}
@media(max-width:680px){main .page-tools>a{min-height:44px}.page-tools .muted{width:100%}}
.bar{height:6px;background:var(--track);border-radius:var(--r-pill);overflow:hidden;margin-top:4px}.bar i{display:block;height:100%;background:var(--accent);border-radius:var(--r-pill)}
.pill{display:inline-block;padding:2px 10px;border-radius:var(--r-pill);background:var(--wash);color:var(--text-2);font-size:11.5px;font-weight:550;line-height:1.6}
a.pill{padding:4px 12px;font-size:12.5px;margin:2px 0}a.pill:hover{text-decoration:none;background:var(--wash);color:var(--text)}
.pill.on,a.pill.on:hover{background:var(--sel);color:var(--sel-text);font-weight:600}
.pill.ok{background:var(--ok-bg);color:var(--ok)}.pill.bad{background:var(--bad-bg);color:var(--bad-on-tint)}
details>summary{cursor:pointer}
/* 子菜单（分段）：全站统一用 subnav()，一级在页面顶，二级在一级下 */
.seg{position:relative;display:flex;flex-wrap:wrap;gap:4px;margin:0 0 18px;padding:4px;background:var(--wash);border-radius:var(--r-pill);width:fit-content;max-width:100%}
.seg a{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:5px 14px;border-radius:var(--r-pill);color:var(--text-2);font-size:13.5px;font-weight:500;white-space:nowrap;transition:background .2s var(--ease-out-quart),color .2s}
.seg a:hover{text-decoration:none;color:var(--text);background:var(--surface)}
.seg a.on{background:var(--surface);color:var(--text);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,0.08),0 2px 8px rgba(0,0,0,0.04)}
.seg .n{min-width:18px;padding:0 6px;border-radius:var(--r-pill);background:var(--bad-bg);color:var(--bad-on-tint);font-size:11px;font-weight:600;line-height:18px;text-align:center}
.seg.sub{background:none;padding:0;margin:0 0 14px;gap:6px}.seg+.seg.sub,.seg+div>.seg.sub{margin-top:-8px}
.seg.sub a{min-height:28px;padding:3px 12px;font-size:12.5px}.seg.sub a.on{background:var(--sel);color:var(--sel-text);box-shadow:none}
/* 表单网格：标签在上，自动分列；筛选面板 = 常用条件 + 更多条件（details.more）+ 已选条件（.chips） */
.fgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px 14px;align-items:end}
.fgrid>label{display:flex;flex-direction:column;gap:4px;font-size:12.5px;color:var(--text-2);min-width:0}
.fgrid>label>input,.fgrid>label>select{width:100%}.fgrid select,.fgrid input:not([type=checkbox]):not([type=radio]){height:38px}
.fgrid .wide{grid-column:span 2}.fgrid>label>button{align-self:flex-start;height:38px}
details.more{margin-top:12px}details.more>summary{font-size:13px;color:var(--accent-link);list-style:none;padding:4px 0}
details.more>summary::-webkit-details-marker{display:none}details.more>summary::before{content:'▸ ';color:var(--text-3)}details.more[open]>summary::before{content:'▾ '}
details.more>.fgrid{margin-top:10px;padding-top:12px;border-top:1px solid var(--hairline)}
.fbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:14px;padding-top:12px;border-top:1px solid var(--hairline)}
.chip{display:inline-flex;align-items:center;gap:4px;padding:3px 10px;border-radius:var(--r-pill);background:var(--sel);color:var(--sel-text);font-size:12.5px;font-weight:500}
a.chip:hover{text-decoration:none;background:rgba(0,113,227,0.14)}a.chip::after{content:'×';font-size:14px;line-height:1;opacity:.7}
.fbar .sp{flex:1}
/* 告警收拢、空状态 */
details.alert{padding:10px 14px;border-radius:var(--r-thumb);background:var(--bad-bg);margin-bottom:16px;font-size:13.5px}
details.alert>summary{color:var(--bad);font-weight:550}details.alert>div{margin-top:8px;color:var(--text-body);font-size:12.5px;max-height:240px;overflow:auto}
/* 列表与指标：数字列右对齐、不换行；小按钮 / 文字按钮；指标网格 .stats（标签在上、数值在下） */
th.num,td.num{text-align:right;white-space:nowrap}
table.sortable th{cursor:pointer;white-space:nowrap;user-select:none;transition:color .15s}table.sortable th:hover{color:var(--text)}
table.sortable th[data-asc]::after{color:var(--accent);margin-left:3px;font-size:10px}table.sortable th[data-asc='1']::after{content:'▲'}table.sortable th[data-asc='0']::after{content:'▼'}.nowrap{white-space:nowrap}table.list td{vertical-align:middle}
button.sm{min-height:30px;padding:4px 12px;font-size:12.5px}
button.link{background:none;border:none;box-shadow:none;color:var(--accent-link);padding:0;min-height:0;font-size:12.5px;font-weight:500}button.link:hover{background:none;text-decoration:underline}
.meta{font-size:12.5px;color:var(--text-2);line-height:1.5}
.stats{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:0;border-top:1px solid var(--hairline)}
.stats>div{padding:14px 16px 14px 0;border-bottom:1px solid var(--hairline)}
.stats .l{font-size:12.5px;color:var(--text-2);font-weight:500}
.stats .v{font-size:19px;font-weight:650;letter-spacing:-0.01em;line-height:1.35;font-variant-numeric:tabular-nums;margin-top:2px}
.stats .v small{font-size:12px;font-weight:500;color:var(--text-2);margin-left:4px}.stats .v.na{font-size:14px;font-weight:500;color:var(--text-3)}
.bars>div{display:grid;grid-template-columns:minmax(0,1fr) 52px;gap:4px 10px;align-items:center;font-size:13px;margin-bottom:8px}
.bars .bar{grid-column:1/-1;margin:0}.bars b{font-weight:550;text-align:right;font-variant-numeric:tabular-nums}
/* 报表表格 table.rpt：第一列是指标名（滚动时固定），其余列数字右对齐；分组行 tr.sec；格子里的输入框紧凑、右对齐 */
table.rpt th,table.rpt td{text-align:right;white-space:nowrap;vertical-align:middle;padding:6px 12px;height:40px}
table.rpt th:first-child,table.rpt td:first-child{text-align:left;position:sticky;left:0;background:var(--surface);z-index:1}
table.rpt thead th{font-size:12px;line-height:1.35;vertical-align:bottom}table.rpt thead th .muted{font-weight:400;font-size:11px}
table.rpt tr.sec>th,table.rpt tr.sec>td{background:var(--bg);color:var(--text);font-weight:650;font-size:12.5px;text-align:left;padding:7px 12px;letter-spacing:.01em}
table.rpt tr.sec:hover>th{background:var(--bg)}table.rpt td.sub{padding-left:26px;color:var(--text-body)}table.rpt tr.total td{font-weight:650;border-top:1px solid var(--faint)}
table.rpt input{height:30px;padding:4px 8px;text-align:right;font-size:13px;border-radius:8px}
table.rpt .pc{font-size:11.5px;color:var(--text-3);margin-left:6px;font-weight:400}
/* 紧凑表格（table.dense）：13.5px、行更矮；table.sticky：表头吸顶 + .stick 列横向固定（外面包 .tbl-wrap 限高滚动） */
table.dense td{font-size:13.5px;padding:7px 10px;line-height:1.45}table.dense th{font-size:12px;padding:8px 10px}
.tbl-wrap{overflow:auto;max-height:78vh;border-top:1px solid var(--hairline)}
table.sticky thead th{position:sticky;top:0;z-index:2;background:var(--surface);box-shadow:inset 0 -1px 0 var(--hairline)}
table.sticky .stick{position:sticky;left:0;z-index:1;background:var(--surface);box-shadow:inset -1px 0 0 var(--hairline)}table.sticky thead th.stick{z-index:3}
table.sticky tr:hover>td.stick{background:var(--hover)}table.sticky tr.sel>td{background:var(--sel)}
select.sm{padding:3px 26px 3px 8px;font-size:12.5px;height:30px}
/* 「⋯」操作菜单 */
details.menu{display:inline-block;position:relative}details.menu>summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:50%;color:var(--text-2);font-weight:700;letter-spacing:1px}
details.menu>summary::-webkit-details-marker{display:none}details.menu>summary:hover,details.menu[open]>summary{background:var(--track);color:var(--text)}
.menu-pop{position:absolute;right:0;top:34px;z-index:20;min-width:140px;background:var(--floating);backdrop-filter:saturate(180%) blur(20px);-webkit-backdrop-filter:saturate(180%) blur(20px);border:1px solid var(--hairline);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,0.12);padding:4px}
.menu-pop form{margin:0}.menu-item{display:block;width:100%;text-align:left;background:none;border:none;box-shadow:none;color:var(--text);font-weight:400;font-size:13.5px;padding:8px 12px;border-radius:8px;min-height:36px}.menu-item:hover{background:var(--track)}.menu-item.bad{color:var(--bad)}
/* 商品单元格：缩略图 + 最多两行名字；商品卡片墙 */
.pthumb{display:inline-block;flex:none;border-radius:8px;object-fit:cover;background:var(--track)}
.pcell{display:flex;gap:10px;align-items:center}.pname{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;line-height:1.4;font-weight:550;word-break:break-word}
tr.muted .pname,tr.muted td{color:var(--text-3)}
/* 长表格每行重复的样式收成类（2026-12-09 页面瘦身） */
.pthumb.s32{width:32px;height:32px}form.il{display:inline}.cv-acc{min-width:200px}.cv-prod{min-width:220px;max-width:300px}.cv-prod .pcell{margin:2px 0}.cv-prod .pname{font-weight:400}
.or-prods{max-height:420px;overflow:auto;border:1px solid var(--hairline);border-radius:var(--r-chip);padding:2px 10px}.or-prod{display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid var(--hairline)}.or-prod:last-child{border-bottom:0}.or-pick{display:flex;align-items:center;gap:10px;flex:1;min-width:0;min-height:44px;cursor:pointer}.or-pick span{overflow:hidden;text-overflow:ellipsis}.or-rates{display:flex;gap:8px;flex:none}.or-rates label{display:flex;flex-direction:column;font-size:11.5px;color:var(--text-2);margin:0}.or-rates input{width:76px}.or-sum{margin:4px 0 8px}.or-sum .or-prod{padding:4px 0}.or-r{margin-left:auto;font-size:12.5px;white-space:nowrap}.or-msg{white-space:pre-wrap;border-left:3px solid var(--hairline);padding-left:8px;margin:6px 0}.or-tpl-act{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:10px}@media(max-width:640px){.or-prod{flex-wrap:wrap}.or-rates{width:100%;justify-content:flex-end}}.thumb{display:inline-block;object-fit:cover;border-radius:var(--r-chip);background:var(--track);flex:none}.f12{font-size:12px}.strike{text-decoration:line-through}.pr-name{display:flex;gap:10px;align-items:flex-start}tr.cv88{content-visibility:auto;contain-intrinsic-size:auto 88px}.f13{font-size:13px}.tk-take{margin:6px 0 0}.tk-btn{min-height:32px;padding:4px 14px;font-size:12.5px}.tk-st{min-width:150px}
.tk-more{margin-top:6px}.tk-more>summary{font-size:12.5px;color:var(--accent-link)}.tk-more>div{display:grid;gap:6px;margin-top:6px;min-width:200px}
.tk-row{display:flex;gap:6px}.tk-row>input,.tk-row>select{flex:1;min-width:0}.tk-row>button{min-height:32px;padding:4px 12px;font-size:12.5px}
.pager{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:14px 0 0;font-size:13px;color:var(--text-2)}.pager a,.pager span.cur{min-width:36px;min-height:36px;display:inline-flex;align-items:center;justify-content:center;padding:0 10px;border-radius:var(--r-pill,999px)}.pager a{border:1px solid var(--hairline);color:var(--text)}.pager span.cur{background:var(--sel);color:var(--text);font-weight:600}.pager .sp{flex:1}
/* ===== 2026-12-09 订单与经营：环比胶囊、比例条、面板标题、分区导航、骨架屏、动效 ===== */
.dchip{display:inline-flex;align-items:center;gap:2px;padding:1px 8px;border-radius:var(--r-pill);font-size:12px;font-weight:600;line-height:20px;font-variant-numeric:tabular-nums;white-space:nowrap}
.dchip.ok{background:var(--ok-bg);color:var(--ok)}.dchip.bad{background:var(--bad-bg);color:var(--bad-on-tint)}.dchip.muted{background:var(--wash);color:var(--text-2)}
.kpi .meta{display:flex;align-items:center;gap:6px;min-height:22px}
.stats .v{font-variant-numeric:tabular-nums}
.rb{display:inline-flex;flex-direction:column;gap:3px;min-width:56px;vertical-align:middle}
.rb-v{font-variant-numeric:tabular-nums}.rb.bad .rb-v{color:var(--bad);font-weight:600}
.rb-t{display:block;height:4px;border-radius:2px;background:var(--track);overflow:hidden}
.rb-t>i{display:block;height:100%;border-radius:2px;background:var(--text-3);transform-origin:left;animation:rbGrow .5s var(--ease-out-quart) both}
.rb.good .rb-t>i{background:var(--ok)}.rb.bad .rb-t>i{background:var(--bad)}
@keyframes rbGrow{from{transform:scaleX(0)}}
.ph{display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap;margin:0 0 14px}.ph>div:first-child{flex:1;min-width:220px}.ph h2{margin:0}
.ph-note{margin:3px 0 0;font-size:12.5px;color:var(--text-2);line-height:1.5;max-width:860px}
.ph-act{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.secnav{position:sticky;z-index:5;display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;margin:0 0 16px;padding:6px;background:var(--glass);backdrop-filter:saturate(180%) blur(20px);-webkit-backdrop-filter:saturate(180%) blur(20px);border-radius:var(--r-pill);box-shadow:0 0 0 1px var(--hairline)}
.secnav::-webkit-scrollbar{display:none}
.secnav a{flex:none;min-height:32px;display:inline-flex;align-items:center;padding:4px 14px;border-radius:var(--r-pill);font-size:13px;font-weight:500;color:var(--text-2);transition:background .25s var(--ease-out-quart),color .2s}
.secnav a:hover{text-decoration:none;color:var(--text)}.secnav a.on{background:var(--surface);color:var(--text);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,0.08)}
[id].sec-anchor{scroll-margin-top:120px}
.skel{position:relative;overflow:hidden}
.skel .sk{display:block;height:14px;margin:10px 0;border-radius:6px;background:var(--track)}
.skel .sk.h{height:22px;width:30%;margin-top:0}.skel .sk.w6{width:60%}.skel .sk.w8{width:80%}
.skel::after{content:'';position:absolute;inset:0;background:linear-gradient(90deg,transparent,var(--shine),transparent);transform:translateX(-100%);animation:skShine 1.4s infinite}
@keyframes skShine{to{transform:translateX(100%)}}
.frag-in{animation:fragIn .35s var(--ease-out-quart)}
@keyframes fragIn{from{opacity:0;transform:translateY(6px)}}
.rk-name{display:flex;gap:12px;align-items:center;min-width:220px;max-width:300px}
/* 表格里挂在上一行下面的明细行（如商品下的渠道）：小一号、次要色，首列缩进；排序时跟着上一行走（sortScript） */
tr.sub td{font-size:12.5px;color:var(--text-2);padding-top:6px;padding-bottom:6px}tr.sub td:first-child{padding-left:68px}tr.sub .chn{color:var(--text)}
.rk-name .t{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;white-space:normal;line-height:1.35;font-weight:500}
.rk-name .s{font-size:11.5px;color:var(--text-2);margin-top:2px;white-space:normal}
table.sticky-head thead th{position:sticky;top:0;z-index:2;background:var(--surface);box-shadow:inset 0 -1px 0 var(--hairline)}table.sticky-head thead th{white-space:normal!important;max-width:112px;min-width:52px;line-height:1.3}.tbl-scroll table.sticky-head td:first-child,.tbl-scroll table.sticky-head th:first-child{position:sticky;left:0;background:var(--surface);box-shadow:inset -1px 0 0 var(--hairline)}.tbl-scroll table.sticky-head thead th:first-child{z-index:3}
.tbl-scroll{max-height:70vh;overflow:auto;overscroll-behavior:contain}
.anim .lc svg{animation:lcReveal .7s var(--ease-out-quart) both}
@keyframes lcReveal{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}
th[data-sort="asc"]::after{content:' ▲';font-size:9px;color:var(--accent)}th[data-sort="desc"]::after{content:' ▼';font-size:9px;color:var(--accent)}
@media(prefers-reduced-motion:no-preference){@view-transition{navigation:auto}}
::view-transition-group(*){animation-duration:.3s;animation-timing-function:cubic-bezier(0.25,1,0.5,1)}
::view-transition-old(root),::view-transition-new(root){animation-duration:.18s}
:root{interpolate-size:allow-keywords}
details.more::details-content,details.mf::details-content{block-size:0;overflow:clip;transition:block-size .28s var(--ease-out-quart),content-visibility .28s allow-discrete}
details.more[open]::details-content,details.mf[open]::details-content{block-size:auto}
details.mf>summary{display:none}
@media(max-width:680px){
  .grid:has(>.card.kpi){grid-template-columns:repeat(2,minmax(0,1fr))!important}
  .kpi .v{font-size:20px}
  details.mf>summary{display:flex;align-items:center;gap:8px;min-height:44px;padding:0 4px;font-size:14px;font-weight:600;list-style:none;cursor:pointer}
  details.mf>summary::-webkit-details-marker{display:none}
  details.mf>summary .muted{font-weight:400;font-size:12.5px}
  table.sortable td:first-child,table.sortable th:first-child{position:sticky;left:0;z-index:1;background:var(--surface);box-shadow:inset -1px 0 0 var(--hairline)}
  .rk-name{min-width:200px}
  .secnav{position:static!important;border-radius:14px}.secnav a{min-height:44px}
}
@media(prefers-reduced-motion:reduce){
  .anim .lc svg,.rb-t>i,.frag-in,.skel::after{animation:none!important}
  ::view-transition-group(*),::view-transition-old(*),::view-transition-new(*){animation:none!important}
  details.more::details-content,details.mf::details-content{transition:none}
}
.seg-mini{margin-left:14px;padding-left:14px;border-left:1px solid var(--hairline)}
.pcards{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:16px}
.pcard{display:flex;flex-direction:column;border:1px solid var(--hairline);border-radius:14px;overflow:hidden;color:var(--text);background:var(--surface);transition:box-shadow .2s,transform .2s}
.pcard:hover{box-shadow:0 8px 24px rgba(0,0,0,0.08);transform:translateY(-1px);text-decoration:none}
.pcard-img{aspect-ratio:1/1;background:var(--track)}.pcard-img img{width:100%;height:100%;object-fit:cover;display:block}
.pcard.none .pcard-img{aspect-ratio:3/1}.pcard.none{opacity:.75}
.pcard-body{padding:12px 14px 14px}.pcard-body .pname{font-size:14px;min-height:2.8em}
.pcard-kv{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px 8px;margin-top:10px;padding-top:10px;border-top:1px solid var(--hairline)}
.pcard-kv .l{font-size:11px;color:var(--text-2);line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.pcard-kv .hl{color:var(--accent)}.pcard-kv .v{font-size:15px;font-weight:650;font-variant-numeric:tabular-nums;letter-spacing:-0.01em;margin-top:2px}
/* 带图商品选择框（product_picker.ts）：按钮 + 弹出面板（搜索 + 缩略图 + 完整商品名） */
.pp{position:relative;min-width:0}.pp-btn{display:flex;align-items:center;gap:10px;width:100%;min-height:38px;padding:4px 12px 4px 6px;background:var(--surface);color:var(--text);border:1px solid var(--faint);border-radius:var(--r-input,10px);font-weight:400;font-size:14px;text-align:left;box-shadow:none}
.pp-btn:hover{background:var(--surface);border-color:var(--text-3)}.pp-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pp-caret{color:var(--text-3);font-size:11px}
.pp.sm .pp-btn{min-height:30px;padding:2px 8px 2px 4px;font-size:12.5px;gap:6px}.pp.sm{max-width:230px}
.pp-img{width:32px;height:32px;object-fit:cover;border-radius:6px;background:var(--track);flex:none;display:inline-block}.pp.sm .pp-img{width:24px;height:24px}
.pp-pop{position:fixed;z-index:50;max-height:420px;display:flex;flex-direction:column;background:var(--floating);backdrop-filter:saturate(180%) blur(20px);-webkit-backdrop-filter:saturate(180%) blur(20px);border:1px solid var(--hairline);border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,0.14);padding:8px}
.pp-q{width:100%;margin-bottom:6px}.pp-list{overflow:auto;display:flex;flex-direction:column;gap:2px}
.pp-item{display:flex;align-items:center;gap:10px;width:100%;padding:6px 8px;background:none;border:none;border-radius:8px;box-shadow:none;color:var(--text);font-weight:400;font-size:13.5px;text-align:left;min-height:44px}
.pp-item .pp-img{width:36px;height:36px}.pp-item:hover{background:var(--track)}.pp-item.on{background:var(--sel)}.pp-t{flex:1;min-width:0;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.pp-off{font-size:11px;color:var(--text-3);flex:none}.pp-empty{padding:12px;color:var(--text-3);font-size:13px}
/* 曲线图（charts.ts lineChart）：SVG 只画线（拉伸），刻度 / 圆点 / 读数是 HTML，字号不随宽度缩放 */
.lc{margin-top:4px}.lc-box{position:relative;padding-top:8px;padding-bottom:24px;font-variant-numeric:tabular-nums}
.lc-plot{position:relative;height:100%}.lc-plot svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.lc-yt{position:absolute;left:0;transform:translateY(-50%);font-size:11px;color:var(--text-3);line-height:1;white-space:nowrap}
.lc-ys{position:absolute;left:0;top:8px;bottom:24px}.lc-xs{position:absolute;right:0;bottom:0;height:16px}
.lc-ys.lc-right{left:auto;right:0}.lc-ys.lc-right .lc-yt{left:10px}.lc-ys.lc-right .lc-yt::before{content:"";position:absolute;left:-9px;top:50%;width:5px;border-top:1px solid var(--faint)}
.lc-xt{position:absolute;top:0;font-size:11px;color:var(--text-3);white-space:nowrap;line-height:16px}
.product-trend .lc-yt,.product-trend .lc-xt{color:var(--text-2)}
.product-trend .lc-xs{container:trend-dates / inline-size}
@container trend-dates (max-width:760px){.lc-xt:not(:first-child):not(:last-child):not([data-mid]){display:none}}
@container trend-dates (max-width:240px){.lc-xt:not(:first-child):not(:last-child){display:none}}
.lc-dot{position:absolute;width:8px;height:8px;border-radius:50%;transform:translate(-50%,-50%);box-shadow:0 0 0 2px var(--surface);pointer-events:none}.lc-dot.sm{width:5px;height:5px;box-shadow:none}.lc-dot.on{width:9px;height:9px;z-index:1}
.lc-mark{position:absolute;bottom:-6px;width:2px;height:6px;margin-left:-1px;background:var(--bad);border-radius:1px}
.lc-x{position:absolute;top:0;bottom:0;width:1px;background:var(--faint);pointer-events:none}
.lc-legend{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:12.5px;color:var(--text-2);margin:0 0 10px}.lc-legend span{display:inline-flex;align-items:center;gap:6px}
.lc-legend i{display:inline-block;width:14px;height:3px;border-radius:2px}.lc-legend b{color:var(--text);font-weight:600;font-variant-numeric:tabular-nums}
.lc-tip{position:absolute;pointer-events:none;background:var(--floating);backdrop-filter:saturate(180%) blur(16px);-webkit-backdrop-filter:saturate(180%) blur(16px);border:1px solid var(--hairline);border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,0.08);padding:6px 10px;font-size:12px;line-height:1.5;white-space:nowrap;z-index:2}
.lc-tip .h{color:var(--text-2);font-size:11.5px;margin-bottom:2px}.lc-tip i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px}.lc-tip b{font-variant-numeric:tabular-nums}
.product-trend .lc-tip{width:max-content;max-width:100%;white-space:normal;overflow-wrap:anywhere}
.lc-head{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap}.lc-head h3{margin:0}.lc-block+.lc-block{margin-top:20px;padding-top:16px;border-top:1px solid var(--hairline)}
.lc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:22px 28px}.lc-grid>.lc-block+.lc-block{margin-top:0;padding-top:0;border-top:none}
.empty{padding:14px 0;color:var(--text-2);font-size:13px;text-align:center}
.adm{display:grid;grid-template-columns:190px minmax(0,1fr);gap:20px;align-items:start}
.toc{position:sticky;top:72px;display:flex;flex-direction:column;gap:1px;max-height:calc(100vh - 90px);overflow:auto;padding-bottom:12px}
.toc a{padding:6px 10px;border-radius:var(--r-chip);color:var(--text-2);font-size:13px;line-height:1.35}.toc a:hover{text-decoration:none;background:var(--wash);color:var(--text)}
.toc a.on{background:var(--surface);color:var(--text);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,0.06)}
.toc-g{font-size:11.5px;font-weight:600;color:var(--text-2);margin:12px 10px 4px}.toc-g:first-child{margin-top:0}
@media(max-width:900px){.adm{grid-template-columns:minmax(0,1fr)}.toc{position:static;flex-direction:row;flex-wrap:wrap;max-height:none}.toc-g{display:none}}
.split{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}
.split-aside{position:sticky;top:72px;max-height:calc(100vh - 88px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
.split-aside .card{padding:16px 18px}.split-aside h2,.split-aside h3{font-size:15.5px;margin-bottom:6px}.split-aside table{font-size:13px}.split-aside th,.split-aside td{padding:6px 4px}
.split-main>.card:first-child{margin-top:0}
.kv{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid var(--hairline);font-size:13.5px}.kv:last-of-type{border-bottom:none}.kv>span:last-child{text-align:right;font-weight:550;font-variant-numeric:tabular-nums}
.li{padding:8px 0;border-bottom:1px solid var(--hairline);font-size:13px;line-height:1.5}.li:last-child{border-bottom:none}details>.li:first-of-type{border-top:1px solid var(--hairline)}
@media(max-width:1000px){.split{grid-template-columns:minmax(0,1fr)}.split-aside{position:static;max-height:none}}
button.link{background:none;border:none;box-shadow:none;padding:4px 2px;min-height:0;color:var(--accent-link);font-size:12.5px;font-weight:500;cursor:pointer}button.link:hover{text-decoration:underline;background:none}
.note{color:var(--text-2);font-size:12px;margin:10px 0 0}
.kol-desk .li{overflow-wrap:anywhere}
.kol-desk .li>a{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;color:var(--text)}
.kol-desk .li .target{color:var(--accent-link)}
.kol-desk .li .meta{max-width:45%;text-align:right;color:var(--text-2)}
.kol-desk .li .pill{white-space:nowrap}
.kol-desk .seg.sub a,.kol-desk .ph-act a{display:inline-flex;align-items:center;min-height:44px}
.deskTypes{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 12px}
@media(max-width:680px){.deskTypes{flex-wrap:nowrap;overflow-x:auto}.deskTypes a.pill{display:flex;align-items:center;min-height:44px;flex:none}}
.kol-desk form select{max-width:100%}
.kol-desk form{padding-bottom:14px;border-bottom:1px solid var(--hairline)}
.koc-panel{overflow-wrap:anywhere}
.koc-panel summary,.koc-panel .koc-check{display:flex;align-items:center;gap:8px;min-height:44px}
.koc-panel a:not(.li>a){display:inline-flex;align-items:center;min-height:44px;min-width:44px}
.koc-panel .ph{margin-bottom:0}
.koc-panel .ph-act{column-gap:16px}
.koc-panel #manual{margin:0 0 8px}
.koc-panel form+h3{margin-top:16px}
.koc-panel .koc-check{margin:8px 0;cursor:pointer}
.koc-panel .koc-check input{flex:none}
.sample-wa{min-width:194px;margin-top:8px;text-align:left}
.sample-wa select,.sample-wa input{display:block;width:100%;min-height:44px;scroll-margin-block:24px}
[data-wa][hidden],[data-wa] label[hidden]{display:none}
.partner-book .partner-row{padding:16px 0;overflow-wrap:anywhere}
.partner-head,.partner-tags{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.partner-head{justify-content:space-between;font-size:15px}
.partner-tags{margin:10px 0 2px}
.partner-book .ph-act{align-items:end;margin-top:6px}
.partner-book .partner-row details.more{margin:0}
.partner-book .ph-act label{min-width:0}
.partner-book :is(input,select,button){min-height:44px}
.partner-book .fgrid{grid-template-columns:repeat(auto-fit,minmax(min(210px,100%),1fr))}
.koc-panel form{margin-top:12px}
.koc-panel .fgrid>label:has(textarea){grid-column:1/-1}
.koc-panel .fgrid>label,.koc-panel :is(input,textarea,select){min-width:0;max-width:100%}
.koc-panel .seg.sub{flex-wrap:wrap;border-radius:var(--r-chip)}
.koc-panel .seg.sub a{white-space:pre-line;text-align:center;border-radius:var(--r-thumb);min-width:92px;justify-content:center}
@media(max-width:680px){
  .kol-desk .li>a{display:block}
  .kol-desk .li .meta{display:block;max-width:100%;text-align:left;margin-top:4px}
  .kol-desk .seg.sub{width:100%}
  .kol-desk .seg.sub a{flex:1 1 0;min-width:0;justify-content:center;white-space:pre-line;overflow-wrap:anywhere;text-align:center;padding:6px 2px;border-radius:var(--r-chip)}
  .kol-desk .pager a{min-height:44px;min-width:44px}
  .kol-desk.koc-panel .seg.sub a{flex:1 1 40%;padding:6px}
  .koc-panel form.inline label,.koc-panel form.inline button{width:100%}
  .koc-panel .fgrid{grid-template-columns:minmax(0,1fr)}
  .koc-panel form.koc-filters{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
  .koc-panel .koc-filters label:nth-child(n+3){grid-column:1/-1}
  .koc-panel .koc-filters button{grid-column:1/-1}
  main form[action^="/kol/"] button:is(.sm,.link){min-width:44px;min-height:44px}
}
@media(max-width:680px){button,input,select{min-height:44px}main label{min-width:0;max-width:100%}main .card>table,.split-aside table{display:block;overflow-x:auto}.seg{flex-wrap:nowrap;overflow-x:auto;max-width:100%;scrollbar-width:none;-webkit-overflow-scrolling:touch}.seg::-webkit-scrollbar{display:none}.seg a{min-height:40px}.seg.sub a,a.chip,a.pill{min-height:36px;display:inline-flex;align-items:center}.fgrid{grid-template-columns:repeat(auto-fill,minmax(140px,1fr))}main{padding:16px 14px 40px}header{padding:0 14px}th,td{padding:7px 6px;font-size:13px}.right{width:100%;padding-bottom:6px}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
/* 小屏的行内链接同样需要可点高度。低优先级默认值保留卡片、导航和隐藏项原有布局。 */
@media screen and (max-width:680px){
  :where(main a[href],header .right a,body>.skip):where(:not([hidden])){display:inline-block;vertical-align:middle}
  #main :is(a[href],summary,button,select,textarea),body>.skip,header .right a{
    min-block-size:44px;align-content:center
  }
  #main :is(.menu>summary,.pager a,.pp-btn),header .right a{min-inline-size:44px}
  #main form :is(input[type=file],textarea,select){min-width:0;max-width:100%}
  /* span 2 会在单列网格旁新建窄列，把店铺选择挤到只剩箭头。 */
  .fgrid>.wide{grid-column:1/-1}
  #main p code{overflow-wrap:anywhere}
}
@media(prefers-reduced-transparency:reduce){header{background:var(--bg);backdrop-filter:none;-webkit-backdrop-filter:none}}
`;

const rankingCSS=`
.rk-form{margin:0;container-type:inline-size}
.rk-form .ph{margin-bottom:2px}
.rk-form .ph-note{text-wrap:pretty}
.rk-form .ph-act{min-width:0;max-width:100%;gap:8px 14px}
.rk-form .ph-act .seg{margin:0}
.rk-search{position:relative;display:flex;min-width:0;max-width:100%}
.rk-search input{width:250px;min-width:0;padding-inline-end:44px;height:44px;font-size:13px}
.rk-search button{position:absolute;right:0;top:0;display:grid;place-items:center;min-width:44px;height:100%;padding:0;background:none;color:var(--text-2);border-radius:var(--r-thumb)}
.rk-search button:hover{color:var(--accent-link)}
.rk-options{display:flex;align-items:start;gap:12px;margin-bottom:6px}
.rk-options details{flex:1;min-width:0}
.rk-options summary{display:flex;align-items:center;list-style:none;gap:16px;min-height:44px;font-size:13px}
.rk-options summary::-webkit-details-marker{display:none}
.rk-options summary span:first-child{display:inline-flex;align-items:center;gap:8px;flex:none;color:var(--accent-link);font-weight:550}
.rk-options summary span:first-child::after{content:"";width:6px;height:6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:translateY(-2px) rotate(45deg)}
.rk-options details[open] summary span:first-child::after{transform:translateY(2px) rotate(225deg)}
.rk-options .meta{overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.rk-options details[open]+a{display:none}
.rk-reset{display:inline-flex;align-items:center;min-height:44px;font-size:13px;color:var(--accent-link)}
.rk-select{grid-template-columns:minmax(0,2fr) minmax(0,1fr) minmax(0,1fr);padding-top:12px;border-top:1px solid var(--hairline)}
.rk-rules{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-top:14px}
.rk-rules fieldset{margin:0;padding:0;border:0;min-width:0}
.rk-rules legend{color:var(--text-2);font-size:12.5px;margin-bottom:4px;padding:0}
.rk-rules fieldset>div{display:grid;grid-template-columns:minmax(0,1fr) 74px minmax(96px,.55fr);gap:8px}
.rk-options :is(select,input){width:100%;min-width:0;min-height:40px;font-size:14px}
.rk-options [aria-invalid=true]{border-color:var(--bad)}
.rk-options .fbar{gap:14px;padding-block:8px 12px}
#products .tbl-scroll :is(td,th):not(:first-child){text-align:right}
#products .tbl-scroll td:not(:first-child){white-space:nowrap}
#products .tbl-scroll th{padding-block:0}
#products .tbl-scroll th a{display:flex;align-items:center;min-height:44px;color:inherit}
#products .tbl-scroll th:not(:first-child) a{justify-content:flex-end}
#products .tbl-scroll th[aria-sort] a,#products .tbl-scroll th a:hover{color:var(--accent-link)}
#products .tbl-scroll th[aria-sort] a::after{content:"↓";margin-inline-start:3px}
#products .tbl-scroll th[aria-sort=ascending] a::after{content:"↑"}
#products .rk-name>div{min-width:0;overflow-wrap:anywhere}
#products .rk-name .s{display:flex;flex-wrap:wrap;align-items:center;gap:2px 9px}
#products .rk-name .s a{white-space:nowrap;color:var(--accent-link)}
@container(max-width:960px){
  .rk-form .ph>div:first-child{flex-basis:100%}
  .rk-form .ph-act{width:100%}
  .rk-search{flex:1 1 240px}
  .rk-search input{width:100%}
}
@container(max-width:740px){
  .rk-select{grid-template-columns:repeat(2,minmax(0,1fr))}
  .rk-select label:first-child{grid-column:1/-1}
  .rk-rules{grid-template-columns:1fr}
  .rk-options .fbar .meta{width:100%}
  .rk-options :is(select,input,button),.rk-form .seg a{min-height:44px}
}
@container(max-width:540px){
  .rk-form .ph-act{justify-content:space-between;gap:8px}
  .rk-form .ph-act .seg a{padding-inline:9px}
  .rk-search{flex-basis:100%}
  .rk-rules fieldset>div{grid-template-columns:minmax(0,1fr) 58px minmax(78px,.6fr);gap:6px}
  .rk-options :is(select,input){padding-inline:7px}
  .rk-options summary{gap:12px}
}
@container(max-width:314px){
  .rk-rules fieldset>div{grid-template-columns:74px 1fr}
  .rk-rules select:first-child{grid-column:1/-1}
}
@media(max-width:540px){
  #products .rk-name{display:grid;grid-template-columns:32px minmax(0,1fr);min-width:0;width:clamp(122px,38vw,202px);gap:2px 7px}
  #products .rk-name>div{display:contents}
  #products .rk-name .thumb{width:32px!important;height:32px!important}
  #products .rk-name .t{font-size:13px;overflow-wrap:anywhere}
  #products .rk-name .s{grid-column:1/-1;gap:0 6px;font-size:12px;overflow-wrap:anywhere}
  #products .tbl-scroll :is(td,th){padding-inline:6px}
  #products .tbl-scroll th:nth-child(2){min-width:40px}
  #products .tbl-scroll td:not(:first-child){font-size:13px}
}
`;

export function page(user: SessionUser | null, lang: Lang, active: string, title: string, body: string, flash?: { msg: string; err?: boolean }) {
  const team=user&&canSeeKol(user);
  const langs = (['zh', 'en', 'id'] as Lang[])
    .map((l) => (l === lang ? `<b>${l.toUpperCase()}</b>` : `<a href="/lang/${l}">${l.toUpperCase()}</a>`))
    .join(' · ');
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#f5f5f7">
<title>${esc(title)} · ${esc(t(lang, 'app_name'))}</title>${homeResources(lang)}${themeInit}<style>${css}${user?navCSS+commandCSS+todayCSS+tableCSS+cardsCSS+emptyCSS:''}${body.includes('class="rk-form"')?rankingCSS:''}${themeCSS}${team?teamStyle:''}</style></head><body${user?' class="workspace"':''}>
<a class="skip" href="#main">${esc(t(lang, 'skip_main'))}</a>
${user?workspaceNav(user,lang,active,title,langs,(team?teamButton(lang):'')+commandButton(lang)):`<header><span class="brand">${esc(t(lang,'app_name'))}</span><span class="right">${langs}</span></header>`}
<main id="main" tabindex="-1"${user&&dataSection(active)?' data-grid':''}>${flash ? `<div class="flash ${flash.err ? 'err' : ''}" role="${flash.err?'alert':'status'}" aria-live="${flash.err?'assertive':'polite'}">${esc(trMsg(lang, flash.msg))}</div>` : ''}${body}</main>
<dialog class="flow-dialog" id="flow-confirm" aria-labelledby="flow-title" aria-describedby="flow-message" data-busy="${esc(t(lang,'flow_busy'))}" data-count="${esc(t(lang,'flow_count'))}" data-selected="${esc(t(lang,'flow_selected'))}" data-close="${esc(t(lang,'flow_close'))}" data-ok="${esc(t(lang,'flow_yes'))}">
<h2 id="flow-title">${esc(t(lang,'flow_title'))}</h2><p id="flow-message"></p><footer><button type="button" class="ghost" data-no autofocus>${esc(t(lang,'flow_no'))}</button><button type="button" data-yes>${esc(t(lang,'flow_yes'))}</button></footer></dialog>
${team?teamDialog(lang):''}${user&&body.includes('data-mg-picks')?pickedScript:''}${themeJS}${flowJS}${filterJS}${user?commandPanel(user,lang)+navJS+commandJS+emptyHelp(user,lang,body)+quickJS+motionJS+tableJS+cardsJS(lang):''}<script>(function(){var h=document.querySelector('header');if(!h)return;var f=function(){h.classList.toggle('scrolled',scrollY>8)};addEventListener('scroll',f,{passive:true});f();var tl=document.querySelectorAll('.toc a');if(tl.length&&'IntersectionObserver' in window){var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){tl.forEach(function(a){a.classList.toggle('on',a.getAttribute('href')==='#'+e.target.id)})}})},{rootMargin:'-80px 0px -70% 0px'});tl.forEach(function(a){var t=document.querySelector(a.getAttribute('href'));if(t)io.observe(t)})}document.querySelectorAll('.seg a.on').forEach(function(a){var n=a.parentNode;if(n.scrollWidth>n.clientWidth)n.scrollLeft=a.offsetLeft-n.clientWidth/2+a.offsetWidth/2})})()</script></body></html>`;
}

/** 子菜单：一级（level 1）放页面顶，二级（2）放一级下面；badge>0 显示红色数字 */
export type NavItem = { href: string; label: string; on?: boolean; badge?: number };
export function subnav(items: NavItem[], level: 1 | 2 = 1) {
  return `<nav class="seg${level === 2 ? ' sub' : ''}">${items
    .map(
      (i) =>
        `<a href="${esc(i.href)}"${i.on ? ' class="on" aria-current="page"' : ''}>${esc(i.label)}${i.badge ? `<span class="n">${i.badge}</span>` : ''}</a>`,
    )
    .join('')}</nav>`;
}

/** 已选筛选条件：每项一个可点掉的标签，href = 去掉这一项后的地址 */
export function chips(items: Array<{ label: string; href: string }>, clearHref?: string, clearLabel = '×') {
  if (!items.length) return '';
  return `${items.map((i) => `<a class="chip" href="${esc(i.href)}">${esc(i.label)}</a>`).join('')}${clearHref ? `<a href="${esc(clearHref)}" style="font-size:12.5px">${esc(clearLabel)}</a>` : ''}`;
}

/** 面板标题：标题 + 一句口径说明 + 右侧操作，同一行（2026-12-09 订单与经营统一） */
export function panelHead(title: string, note?: string, actions?: string, leading = '') {
  return `<div class="ph"><div><h2>${leading}${esc(title)}</h2>${note ? `<p class="ph-note">${esc(note)}</p>` : ''}</div>${actions ? `<div class="ph-act">${actions}</div>` : ''}</div>`;
}
/**
 * 比例单元格：数字 + 迷你横条。tone：good = 越高越好（签收率），bad = 越高越差（取消、拒收）。
 * 和本期整体比差 5 个百分点以上标红（越差越红），没有分母显示「—」
 */
export function rateBar(v: number | null, avg: number | null, tone: 'good' | 'bad') {
  if (v == null || !Number.isFinite(v)) return '<span class="muted">—</span>';
  const worse = avg != null && (tone === 'bad' ? v - avg >= 0.05 : avg - v >= 0.05);
  const w = Math.max(0, Math.min(100, v * 100));
  return `<span class="rb${worse ? ' bad' : tone === 'good' ? ' good' : ''}"><span class="rb-v">${(v * 100).toFixed(1)}%</span><span class="rb-t"><i style="width:${w.toFixed(1)}%"></i></span></span>`;
}
/** 骨架屏占位：data-frag 的地址由 FRAG_JS 依次取回替换（一块接一块，不同时打 D1） */
export const skeleton = (href: string, id?: string, lines = 5) =>
  `<div class="card skel"${id ? ` id="${esc(id)}"` : ''} data-frag="${esc(href)}" aria-busy="true"><span class="sk h"></span>${Array.from({ length: lines }, (_, i) => `<span class="sk${i % 3 === 1 ? ' w8' : i % 3 === 2 ? ' w6' : ''}"></span>`).join('')}</div>`;
/** 依次加载骨架屏、出错时留一行提示；加载进来的内容里的 <script> 也执行（排序、菜单等） */
export const FRAG_JS = `<script>(function(){var q=[].slice.call(document.querySelectorAll('[data-frag]'));function run(el,html){var t=document.createElement('div');t.innerHTML=html;var n=t.firstElementChild&&t.children.length===1?t.firstElementChild:t;if(el.id&&n!==t&&!n.id)n.id=el.id;n.classList&&n.classList.add('frag-in');el.replaceWith(n);[].slice.call(n.querySelectorAll?n.querySelectorAll('script'):[]).forEach(function(s){var x=document.createElement('script');x.textContent=s.textContent;s.replaceWith(x)});document.dispatchEvent(new Event('frag:loaded'))}function next(){var el=q.shift();if(!el)return;fetch(el.getAttribute('data-frag'),{credentials:'same-origin'}).then(function(r){if(!r.ok)throw new Error(r.status);return r.text()}).then(function(h){run(el,h)}).catch(function(){el.removeAttribute('aria-busy');el.classList.remove('skel');el.innerHTML='<p class="bad" style="margin:0">'+(document.documentElement.lang==='en'?'Failed to load, refresh to retry':document.documentElement.lang==='id'?'Gagal memuat, muat ulang':'这块没加载出来，刷新页面重试')+'</p>'}).finally(next)}next()})()</script>`;
/** KPI 数字从 0 滚到实际值（保留原来的格式：货币前缀、千分位、小数位、百分号）；减少动态效果时不动 */
export const COUNTUP_JS = `<script>(function(){if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;document.querySelectorAll('[data-cu]').forEach(function(el){var t=el.textContent,m=t.match(/^([^0-9\\-−]*)([0-9][0-9.,]*)(.*)$/);if(!m)return;var num=m[2],dec=num.match(/[.,](\\d{1,2})$/),grp=dec?num.slice(0,-dec[0].length):num,sep=(grp.match(/[.,]/)||[''])[0],dch=dec?dec[0][0]:'',d=dec?dec[1].length:0,v=parseFloat(grp.split(sep||'#').join('')+(dec?'.'+dec[1]:''));if(!isFinite(v)||v===0)return;var t0=performance.now(),dur=600;function fmt(x){var s=x.toFixed(d),p=s.split('.'),i=p[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g,sep);return m[1]+i+(d?dch+p[1]:'')+m[3]}function f(now){var k=Math.min(1,(now-t0)/dur),e=1-Math.pow(1-k,3);el.textContent=fmt(v*e);if(k<1)requestAnimationFrame(f);else el.textContent=t}requestAnimationFrame(f)})})()</script>`;
/** 分区导航：吸在顶栏下面（按顶栏实际高度），滚动时高亮当前区 */
export const SECNAV_JS = `<script>(function(){var nav=document.querySelector('.secnav');if(!nav)return;var h=document.querySelector('header');function top(){nav.style.top=((h?h.getBoundingClientRect().height:0)+8)+'px'}top();addEventListener('resize',top);var links=[].slice.call(nav.querySelectorAll('a'));function on(id){links.forEach(function(a){var x=a.getAttribute('href')==='#'+id;a.classList.toggle('on',x);if(x)a.setAttribute('aria-current','true');else a.removeAttribute('aria-current')})}var vis={};var io=new IntersectionObserver(function(es){es.forEach(function(e){vis[e.target.id]=e.isIntersecting?e.intersectionRatio:0});var best=null,b=0;links.forEach(function(a){var id=a.getAttribute('href').slice(1);if((vis[id]||0)>b){b=vis[id];best=id}});if(best)on(best)},{rootMargin:'-120px 0px -45% 0px',threshold:[0,0.1,0.3,0.6]});function watch(){links.forEach(function(a){var el=document.getElementById(a.getAttribute('href').slice(1));if(el&&!el.__w){el.__w=1;io.observe(el)}})}watch();document.addEventListener('frag:loaded',watch)})()</script>`;
/** 手机上筛选默认收起（桌面一直展开） */
export const MF_JS = `<script>document.querySelectorAll('details.mf').forEach(function(d){if(matchMedia('(max-width:680px)').matches)d.removeAttribute('open')})</script>`;

/** 长列表翻页（2026-12-09）：默认每页 100 行，?pg= 第几页（从 1 开始）。页码越界时回到最后一页 */
export const PER_PAGE = 100;
export function pageOf(q: Record<string, string | undefined>, total: number, per = PER_PAGE) {
  const last = Math.max(1, Math.ceil(total / per));
  const pg = Math.min(last, Math.max(1, Math.floor(Number(q.pg)) || 1));
  return { pg, last, offset: (pg - 1) * per, per };
}
/** 翻页条：「第 101–200 行 / 共 523」+ 页码（首页、末页、当前前后两页）。href(pg) 给出带原筛选条件的链接 */
export function pager(L: Lang, total: number, p: { pg: number; last: number; per: number }, href: (pg: number) => string) {
  if (total <= p.per) return '';
  const from = (p.pg - 1) * p.per + 1;
  const to = Math.min(total, p.pg * p.per);
  const word = L === 'en' ? { rows: 'Rows', of: 'of', prev: 'Previous', next: 'Next' } : L === 'id' ? { rows: 'Baris', of: 'dari', prev: 'Sebelumnya', next: 'Berikutnya' } : { rows: '第', of: '共', prev: '上一页', next: '下一页' };
  const info = L === 'zh' ? `第 ${from}–${to} 行 / 共 ${total}` : `${word.rows} ${from}–${to} ${word.of} ${total}`;
  const nums = [...new Set([1, p.pg - 2, p.pg - 1, p.pg, p.pg + 1, p.pg + 2, p.last])].filter((n) => n >= 1 && n <= p.last).sort((a, b) => a - b);
  const links = nums
    .map((n, i) => `${i && n - nums[i - 1] > 1 ? '<span>…</span>' : ''}${n === p.pg ? `<span class="cur" aria-current="page">${n}</span>` : `<a href="${esc(href(n))}">${n}</a>`}`)
    .join('');
  return `<nav class="pager" aria-label="pagination"><span>${esc(info)}</span><span class="sp"></span>${p.pg > 1 ? `<a href="${esc(href(p.pg - 1))}" aria-label="${esc(word.prev)}">‹</a>` : ''}${links}${p.pg < p.last ? `<a href="${esc(href(p.pg + 1))}" aria-label="${esc(word.next)}">›</a>` : ''}</nav>`;
}

export function money(minor: number | null | undefined, currency?: string | null) {
  if (minor == null) return '—';
  const v = minor / 100;
  return `${currency ?? ''} ${v.toLocaleString(numLocale(), { maximumFractionDigits: 2 })}`.trim();
}

export function ts(sec: number | null | undefined) {
  if (!sec) return '—';
  return new Date((sec + 7 * 3600) * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' WIB';
}

/** 「⋯」菜单（details.menu）：同时只开一个、点外面关、弹层按屏幕定位（不被滚动表格裁掉）、滚动时关 */
export const MENU_JS = `<script>(function(){if(window.__menu)return;window.__menu=1;
function closeAll(x){document.querySelectorAll('details.menu[open]').forEach(function(d){if(d!==x)d.open=false})}
document.addEventListener('toggle',function(e){var d=e.target;if(!d.matches||!d.matches('details.menu')||!d.open)return;closeAll(d);var p=d.querySelector('.menu-pop'),r=d.querySelector('summary').getBoundingClientRect();p.style.position='fixed';p.style.right='auto';var w=p.offsetWidth||160,h=p.offsetHeight||120;p.style.left=Math.max(8,Math.min(r.right-w,innerWidth-w-8))+'px';p.style.top=(r.bottom+h+8>innerHeight?r.top-h-4:r.bottom+4)+'px'},true);
document.addEventListener('click',function(e){if(!e.target.closest||!e.target.closest('details.menu'))closeAll(null)});
var openedAt=0;document.addEventListener('pointerdown',function(e){if(e.target.closest&&e.target.closest('details.menu>summary'))openedAt=Date.now()},true);document.addEventListener('keydown',function(e){if(e.target.closest&&e.target.closest('details.menu>summary'))openedAt=Date.now()},true);
document.addEventListener('scroll',function(){if(Date.now()-openedAt>500)closeAll(null)},true);document.addEventListener('keydown',function(e){if(e.key==='Escape')closeAll(null)})})();</script>`;
