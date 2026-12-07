import type { SessionUser } from '../env';
import { numLocale } from '../lib/fmt';
import { t, type Lang } from './i18n';
import { trMsg } from './msg_i18n';

export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const css = `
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
.skip{position:absolute;left:12px;top:-60px;z-index:100;padding:8px 14px;border-radius:var(--r-pill);background:var(--text);color:#fff}.skip:focus{top:10px;text-decoration:none}
body{margin:0;font:14px/1.6 var(--font);font-optical-sizing:auto;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;background:var(--bg);color:var(--text)}
a{color:var(--accent-link);text-decoration:none}a:hover{text-decoration:underline}
header{position:sticky;top:0;z-index:50;display:flex;align-items:center;gap:16px;padding:0 22px;min-height:54px;flex-wrap:wrap;
background:rgba(245,245,247,0.72);backdrop-filter:saturate(180%) blur(20px);-webkit-backdrop-filter:saturate(180%) blur(20px);
border-bottom:1px solid transparent;transition:border-color .3s,box-shadow .3s}
header.scrolled{border-bottom-color:var(--hairline);box-shadow:0 1px 12px rgba(0,0,0,0.04)}
header .brand{font-size:15px;font-weight:650;letter-spacing:-0.01em;color:var(--text)}
header nav{display:flex;gap:2px;flex-wrap:wrap;flex:1;padding:6px 0}
header nav a{padding:6px 12px;border-radius:var(--r-pill);color:var(--text-2);font-size:13px;font-weight:500;transition:background .2s var(--ease-out-quart),color .2s}
header nav a:hover{text-decoration:none;color:var(--text);background:rgba(0,0,0,0.04)}
header nav a.on{background:var(--text);color:#fff;font-weight:600}
header nav a .soon{font-size:11px;color:var(--text-3);margin-left:4px}header nav a.on .soon{color:rgba(255,255,255,0.7)}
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
input,select,textarea{font:inherit;padding:8px 11px;border:1px solid rgba(0,0,0,0.12);border-radius:var(--r-thumb);background:#fff;color:var(--text);max-width:100%;transition:border-color .15s,box-shadow .15s}
input:focus-visible,select:focus-visible,textarea:focus-visible{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px rgba(0,113,227,0.18)}
textarea{width:100%;min-height:120px}
button{font:inherit;font-weight:600;font-size:13.5px;min-height:36px;padding:7px 18px;border-radius:var(--r-pill);border:none;background:var(--accent);color:#fff;cursor:pointer;transition:transform .1s,background .2s,box-shadow .2s}
button:hover{background:#0077ed}button:active{transform:scale(0.97)}
button.ghost{background:rgba(255,255,255,0.8);color:var(--text);border:1px solid rgba(0,0,0,0.08);box-shadow:0 1px 2px rgba(0,0,0,0.05);font-weight:550}
button.ghost:hover{background:#fff}
button:focus-visible,a:focus-visible,summary:focus-visible{outline:none;box-shadow:0 0 0 3px rgba(0,113,227,0.35)}
input[type=checkbox]:focus-visible,input[type=radio]:focus-visible{outline:2px solid var(--accent);outline-offset:2px;box-shadow:none}
h1,h2,h3{text-wrap:balance}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}
.grid:has(>.card.kpi){gap:0;background:var(--surface);border-radius:var(--r-panel);box-shadow:var(--sh-panel);overflow:hidden;margin-bottom:16px}
.grid>.card.kpi{margin:0;border-radius:0;box-shadow:1px 0 0 var(--hairline),0 1px 0 var(--hairline);background:transparent;border:none}
.card .grid:has(>.card.kpi){box-shadow:none;border:1px solid var(--hairline);background:var(--hover)}
.kpi .v{font-size:clamp(22px,2.8vw,28px);font-weight:700;letter-spacing:-0.02em;line-height:1.2;font-variant-numeric:tabular-nums;margin:2px 0}
.kpi .l{color:var(--text-2);font-size:13px;font-weight:500}
.muted{color:var(--text-2)}.bad{color:var(--bad)}.ok{color:var(--ok)}
form.inline{display:flex;gap:10px;flex-wrap:wrap;align-items:end}form.inline label{display:flex;flex-direction:column;gap:4px;font-size:12.5px;color:var(--text-2)}
.flash{padding:12px 16px;border-radius:var(--r-thumb);background:var(--ok-bg);color:var(--text);margin-bottom:16px}.flash.err{background:var(--bad-bg)}
.bar{height:6px;background:var(--track);border-radius:var(--r-pill);overflow:hidden;margin-top:4px}.bar i{display:block;height:100%;background:var(--accent);border-radius:var(--r-pill)}
.pill{display:inline-block;padding:2px 10px;border-radius:var(--r-pill);background:rgba(0,0,0,0.05);color:var(--text-2);font-size:11.5px;font-weight:550;line-height:1.6}
a.pill:hover{text-decoration:none;background:rgba(0,0,0,0.08);color:var(--text)}
.pill.ok{background:var(--ok-bg);color:var(--ok)}.pill.bad{background:var(--bad-bg);color:var(--bad)}
details>summary{cursor:pointer}
@media(max-width:680px){button,input,select{min-height:44px}main{padding:16px 14px 40px}header{padding:0 14px}th,td{padding:7px 6px;font-size:13px}.right{width:100%;padding-bottom:6px}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
@media(prefers-reduced-transparency:reduce){header{background:var(--bg);backdrop-filter:none;-webkit-backdrop-filter:none}}
`;

const menu: Array<{ href: string; key: Parameters<typeof t>[1]; soon?: boolean; adminOnly?: boolean; roles?: string[] }> = [
  { href: '/', key: 'today' },
  { href: '/kol', key: 'kol' },
  { href: '/own', key: 'own' },
  { href: '/videos', key: 'videos', roles: ['admin', 'supervisor', 'brand_manager', 'bd', 'editor', 'live', 'ops'] },
  { href: '/products', key: 'products' },
  { href: '/orders', key: 'orders' },
  { href: '/tickets', key: 'tickets', roles: ['admin', 'supervisor', 'ops', 'warehouse'] },
  { href: '/ads', key: 'ads', soon: true },
  { href: '/kb', key: 'kb' },
  { href: '/brain', key: 'brain' },
  { href: '/admin', key: 'settings', adminOnly: true },
];

export function page(user: SessionUser | null, lang: Lang, active: string, title: string, body: string, flash?: { msg: string; err?: boolean }) {
  const nav = user
    ? menu
        .filter((m) => (!m.adminOnly || user.role === 'admin') && (!m.roles || m.roles.includes(user.role)))
        .map(
          (m) =>
            `<a href="${m.href}" class="${active === m.href ? 'on' : ''}">${esc(t(lang, m.key))}${m.soon ? `<span class="soon">${esc(t(lang, 'coming_soon'))}</span>` : ''}</a>`,
        )
        .join('')
    : '';
  const langs = (['zh', 'en', 'id'] as Lang[])
    .map((l) => (l === lang ? `<b>${l.toUpperCase()}</b>` : `<a href="/lang/${l}">${l.toUpperCase()}</a>`))
    .join(' · ');
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f5f5f7">
<title>${esc(title)} · ${esc(t(lang, 'app_name'))}</title><style>${css}</style></head><body>
<a class="skip" href="#main">${esc(t(lang, 'skip_main'))}</a>
<header><span class="brand">${esc(t(lang, 'app_name'))}</span><nav>${nav}</nav>
<span class="right">${langs}${user ? ` · ${esc(user.display_name)} · <a href="/logout">${esc(t(lang, 'logout'))}</a>` : ''}</span></header>
<main id="main" tabindex="-1">${flash ? `<div class="flash ${flash.err ? 'err' : ''}" role="status" aria-live="polite">${esc(trMsg(lang, flash.msg))}</div>` : ''}${body}</main><script>(function(){var h=document.querySelector('header');if(!h)return;var f=function(){h.classList.toggle('scrolled',scrollY>8)};addEventListener('scroll',f,{passive:true});f()})()</script></body></html>`;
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
