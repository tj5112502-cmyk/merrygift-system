import {esc} from './escape';
import {t,type Lang} from './i18n';
import {homeIcons} from './home_icons';

// 公开的安装资源不需要查会话。工作台和启动页仍经过登录与授权，不缓存业务响应。
export const homeResources=(lang:Lang)=>`<link rel="manifest" href="/app.webmanifest?lang=${lang}">
<link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png">
<link rel="apple-touch-icon" href="/icon-192.png">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="${esc(t(lang,'app_name'))}">`;

const cache={'Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'};
export function manifest(locale?:string){
  const lang=locale==='en'||locale==='id'?locale:'zh';
  const name=t(lang,'app_name');
  return new Response(JSON.stringify({
    id:'/',lang,name,short_name:name,start_url:'/',scope:'/',display:'standalone',
    background_color:'#f5f5f7',theme_color:'#0864ca',
    icons:[192,512].map(n=>({src:`/icon-${n}.png`,type:'image/png',sizes:`${n}x${n}`,purpose:'any maskable'})),
  }),{headers:{...cache,'Content-Type':'application/manifest+json; charset=utf-8'}});
}

export function homeIcon(size:192|512){
  const data=Uint8Array.from(atob(homeIcons[size]),s=>s.charCodeAt(0));
  return new Response(data,{headers:{...cache,'Content-Type':'image/png'}});
}
