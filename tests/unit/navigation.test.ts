import {web} from '../../src/app/web';
import {cardsCSS,cardsJS} from '../../src/app/list_cards';
import {tableCSS,tableJS} from '../../src/app/data_grid';
import {themeInit,themeJS,themeCSS} from '../../src/app/appearance';
import {readFileSync} from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionUser } from '../../src/env';
import { sections, navJS } from '../../src/app/navigation';
import { page } from '../../src/app/layout';
import { videoHead } from '../../src/app/video_nav';

const user=(role:SessionUser['role'])=>({role,display_name:'"><script>',id:1,shop_scope:'1'} as SessionUser);
test('导航六组共用权限。老板、主管、品牌、BD、剪辑、直播、运营、仓库各取自己的入口',()=>{
  for(const role of ['admin','supervisor','brand_manager','bd','editor','live','ops','warehouse'] as const){
    const groups=sections(user(role),'zh');
    const paths=groups.flatMap(g=>g.links.map(i=>i.href));
    assert.equal(groups.length,['admin','supervisor','brand_manager','bd'].includes(role)?6:5);
    assert.equal(new Set(paths).size,paths.length);
    assert.equal(paths.includes('/admin'),role==='admin');
    assert.equal(paths.includes('/tickets'),['admin','supervisor','ops','warehouse'].includes(role));
    assert.equal(paths.includes('/orders'),['admin','supervisor','brand_manager'].includes(role));
    assert.equal(paths.includes('/videos/collector'),role!=='warehouse');
    assert.equal(paths.includes('/video'),role!=='warehouse');
    assert.equal(paths.includes('/kol/work/inbox'),['admin','supervisor','bd'].includes(role));
    assert.equal(paths.includes('/kol/creators/radar'),paths.includes('/kol/work/inbox'));
    assert.ok(paths.includes('/orders/list'));
    const html=page(user(role),'en','/','Test','');
    assert.equal((html.match(/ data-tab="/g)||[]).length,5);
    assert.ok(!html.includes('"><script></strong>'));
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(html.includes('href="/logout"'));
  }
});
test('系统入口取代视频页的采集器，原 URL 保留。游客无内部导航',()=>{
  assert.doesNotMatch(videoHead('id','all'),/videos\/collector/);
  assert.doesNotMatch(page(null,'zh','','登录',''),/workspace-nav/);
  assert.doesNotThrow(()=>new Function(navJS.slice(8,-9)));
});
test('经营日报和商品操作链接不能套用六像素进度条样式',()=>{
  for(const name of ['products','product_context','biz']){
    const source=readFileSync('src/app/'+name+'.ts','utf8');
    assert.match(source,/class="page-tools"/);
    assert.doesNotMatch(source,/class="bar"/);
  }
});
test('外观用系统偏好，登录页和账号菜单共用颜色并保留打印浅色',()=>{
  for(const js of [themeInit,themeJS])assert.doesNotThrow(()=>new Function(js.slice(8,-9)));
  const anon=page(null,'zh','','登录','');
  assert.ok(anon.indexOf('mg.appearance')<anon.indexOf('<style>'));
  assert.ok(themeCSS.includes('prefers-color-scheme:dark'));
  assert.ok(themeCSS.includes('@media print'));
  assert.ok(page(user('warehouse'),'id','/','Home','').includes('Ikuti sistem'));
  assert.ok(!anon.includes('id="ui-theme"'));
});
test('数据页按内容拓宽，长表支持固定首行、片段和紧凑行高',()=>{
  assert.doesNotThrow(()=>new Function(tableJS.slice(8,-9)));
  for(const area of ['/products','/orders','/video','/kol']){
    const full=page(user('admin'),'en',area,'Test','<table></table>');
    assert.match(full,/<main [^>]* data-grid>/);
    assert.ok(full.includes('id="ui-density"')&&full.includes('Comfortable'));
    assert.ok(full.includes(tableJS));
  }
  for(const area of ['/','/kb','/brain','/admin'])
    assert.doesNotMatch(page(user('admin'),'id',area,'Test',''),/<main [^>]* data-grid>/);
  assert.ok(tableCSS.includes('1600px')&&tableJS.includes('frag:loaded'));
  assert.ok(!page(null,'zh','','','').includes('id="ui-density"'));
});
test('窄屏卡片只在指定清单生效，三语展开按钮不提交表单，报表保留表格',()=>{
  for(const lang of ['zh','en','id'] as const){
    const js=cardsJS(lang);
    assert.doesNotThrow(()=>new Function(js.slice(8,-9)));
    assert.ok(js.includes("btn.type='button'")&&js.includes("aria-expanded"));
    assert.ok(js.includes('table[data-cards]')&&!js.includes('innerHTML'));
    assert.ok(page(user('admin'),lang,'/kol','Test','').includes(js));
  }
  assert.ok(cardsCSS.includes('max-width:679px'));
});
test('三语系统名称在登录页、工作台导航和手机安装清单中一致，店名保持原样',async()=>{
  for(const [lang,name] of [['zh','跨境电商系统'],['en','Cross-Border E-commerce'],['id','E-Commerce Lintas Negara']] as const){
    const manifestUrl='/app.webmanifest?lang='+lang;
    const guest=page(null,lang,'','Login','');
    assert.ok(guest.includes('<span class="brand">'+name+'</span>'));
    const workspace=page(user('admin'),lang,'/','Home','<p>MerryGift / Maiden Anna</p>');
    assert.ok(workspace.includes('<title>Home · '+name+'</title>'));
    assert.ok(workspace.includes('aria-label="'+name+'"')&&workspace.includes('</span>'+name+'</a>'));
    assert.ok(workspace.includes('<p>MerryGift / Maiden Anna</p>'));
    for(const html of [guest,workspace]){
      assert.ok(html.includes('rel="manifest" href="'+manifestUrl+'"'));
      assert.ok(html.includes('name="apple-mobile-web-app-title" content="'+name+'"'));
    }
    const res=await web.request(manifestUrl);
    const data=await res.json();
    assert.equal(data.lang,lang);
    assert.equal(data.name,name);
    assert.equal(data.short_name,name);
    assert.equal(data.id,'/');
  }
  for(const url of ['/app.webmanifest','/app.webmanifest?lang=other']){
    assert.equal((await (await web.request(url)).json()).name,'跨境电商系统');
  }
});
test('主屏幕安装资源无需登录或数据库，启动仍从工作台开始',async()=>{
  const icons=await web.request('/app.webmanifest');
  assert.equal(icons.status,200);
  assert.match(icons.headers.get('Content-Type')||'',/^application\/manifest\+json/);
  const data=await icons.json();
  assert.equal(data.display,'standalone');
  assert.equal(data.scope,'/');
  assert.equal(data.start_url,'/');
  assert.equal(data.id,'/');
  assert.equal(data.icons.length,2);
  for(const n of [192,512]){
    const item=data.icons.find((a:{sizes:string})=>a.sizes===n+'x'+n);
    assert.equal(item.src,'/icon-'+n+'.png');
    const res=await web.request(item.src);
    assert.equal(res.status,200);
    assert.equal(res.headers.get('Content-Type'),'image/png');
    assert.ok(!res.headers.has('Set-Cookie'));
    const bytes=new DataView(await res.arrayBuffer());
    assert.equal(bytes.getUint32(0),0x89504e47);
    assert.equal(bytes.getUint32(16),n);
    assert.equal(bytes.getUint32(20),n);
  }
  const html=page(null,'zh','','Test','');
  assert.ok(html.includes('rel="manifest"')&&html.includes('rel="apple-touch-icon"'));
  assert.ok(!html.includes('serviceWorker.register'));
});
test('窄屏操作入口与披露控件保留至少 44 像素高，上传选择不撑破手机',()=>{
  for (const lang of ['zh','en','id'] as const) {
    const html=page(null,lang,'','','');
    assert.match(html,/@media screen and \(max-width:680px\)[^@]+#main :is\(a\[href\],summary,button,select,textarea\)[^@]+min-block-size:44px/);
    assert.ok(html.includes('#main p code{overflow-wrap:anywhere}'));
    assert.match(html,/input\[type=file\],textarea,select\)\{min-width:0;max-width:100%/);
  }
});
test('小屏只合并顶栏完整显示的同名纯文本标题，保留标题语义、工具与打印',()=>{
  assert.ok(navJS.includes('!heading.childElementCount'));
  assert.ok(navJS.includes('heading.textContent.trim()===title.textContent.trim()'));
  assert.ok(navJS.includes('title.scrollWidth<=title.clientWidth'));
  assert.doesNotThrow(()=>new Function(navJS.slice(8,-9)));
});
test('选中项与警示数字在浅色叠底上保留普通文字对比度，深色跟随原主题',()=>{
  const html=page(user('admin'),'zh','/kol','Test','');
  function luminance(rgb:number[]){
    const [r,g,b]=rgb.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    return .2126*r+.7152*g+.0722*b;
  }
  // 覆盖选中底、警示底在分段控件与浅背景叠加时的实际采样色。
  for(const [token,backgrounds] of [
    ['sel-text',[[226,235,246],[235,244,253]]],
    ['bad-on-tint',[[237,217,217],[246,226,227],[229,217,226]]],
  ] as const){
    const hit=themeCSS.match(new RegExp('--'+token+':#([0-9a-f]{6})'));
    assert.ok(hit);
    const fg=luminance(hit[1].match(/../g)!.map(s=>parseInt(s,16)));
    for(const bg of backgrounds)assert.ok((luminance([...bg])+.05)/(fg+.05)>=4.5,token);
    assert.ok(html.includes('color:var(--'+token+')'));
  }
  assert.ok(themeCSS.includes('--sel-text:var(--accent);--bad-on-tint:var(--bad)'));
});
test('窄屏表单的宽字段只占已有列，避免在单列网格中挤窄店铺选择',()=>{
  for(const lang of ['zh','en','id'] as const){
    const html=page(user('admin'),lang,'/videos/collector','Test','');
    assert.match(html,/\.fgrid \.wide\{grid-column:span 2\}/);
    assert.match(html,/@media screen and \(max-width:680px\)[^@]+\.fgrid>\.wide\{grid-column:1\/-1\}/);
  }
});
test('商品卡片按实际内容计算整行高度，普通表格保留长列表绘制优化',()=>{
  const html=page(user('admin'),'zh','/products','Test','');
  assert.ok(html.includes('tr.cv88{content-visibility:auto;contain-intrinsic-size:auto 88px}'));
  assert.ok(html.includes(cardsCSS));
  assert.match(cardsCSS,/@media screen and \(max-width:679px\)[^@]+\.as-cards tr\.cv88\{content-visibility:visible;contain-intrinsic-size:none\}/);
});
