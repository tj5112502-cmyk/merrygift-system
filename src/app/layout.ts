import type { SessionUser } from '../env';
import { t, type Lang } from './i18n';
import { trMsg } from './msg_i18n';

export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const css = `
:root{--bg:#f6f7f9;--card:#fff;--ink:#1f2328;--quiet:#646a73;--line:#e3e5e8;--accent:#2f6fde;--bad:#c0392b;--ok:#1e8e3e}
*{box-sizing:border-box}body{margin:0;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Noto Sans",sans-serif;background:var(--bg);color:var(--ink)}
a{color:var(--accent);text-decoration:none}header{display:flex;align-items:center;gap:16px;padding:10px 20px;background:var(--card);border-bottom:1px solid var(--line);flex-wrap:wrap}
header .brand{font-weight:600}header nav{display:flex;gap:4px;flex-wrap:wrap;flex:1}header nav a{padding:6px 10px;border-radius:6px;color:var(--ink)}
header nav a.on{background:#e8effc;color:var(--accent)}header nav a .soon{font-size:11px;color:var(--quiet);margin-left:4px}
.right{display:flex;gap:10px;align-items:center;color:var(--quiet)}main{max-width:1180px;margin:0 auto;padding:20px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px 18px;margin-bottom:16px}
h1{font-size:20px;margin:0 0 12px}h2{font-size:16px;margin:0 0 10px}table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--quiet);font-weight:500;font-size:13px}
input,select,textarea{font:inherit;padding:7px 9px;border:1px solid var(--line);border-radius:6px;background:#fff;max-width:100%}
textarea{width:100%;min-height:120px}button{font:inherit;padding:7px 14px;border-radius:6px;border:1px solid var(--accent);background:var(--accent);color:#fff;cursor:pointer}
button.ghost{background:#fff;color:var(--accent)}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}
.kpi .v{font-size:24px;font-weight:600}.kpi .l{color:var(--quiet);font-size:13px}.muted{color:var(--quiet)}.bad{color:var(--bad)}.ok{color:var(--ok)}
form.inline{display:flex;gap:8px;flex-wrap:wrap;align-items:end}form.inline label{display:flex;flex-direction:column;font-size:13px;color:var(--quiet)}
.flash{padding:10px 14px;border-radius:8px;background:#e8f5ec;margin-bottom:14px}.flash.err{background:#fbeaea}
.bar{height:6px;background:#eef0f3;border-radius:3px;overflow:hidden;margin-top:4px}.bar i{display:block;height:100%;background:var(--accent)}.pill{display:inline-block;padding:1px 8px;border-radius:10px;background:#eef0f3;font-size:12px}
@media(max-width:640px){main{padding:12px}th,td{padding:6px 4px;font-size:13px}}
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
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · ${esc(t(lang, 'app_name'))}</title><style>${css}</style></head><body>
<header><span class="brand">${esc(t(lang, 'app_name'))}</span><nav>${nav}</nav>
<span class="right">${langs}${user ? ` · ${esc(user.display_name)} · <a href="/logout">${esc(t(lang, 'logout'))}</a>` : ''}</span></header>
<main>${flash ? `<div class="flash ${flash.err ? 'err' : ''}">${esc(trMsg(lang, flash.msg))}</div>` : ''}${body}</main></body></html>`;
}

export function money(minor: number | null | undefined, currency?: string | null) {
  if (minor == null) return '—';
  const v = minor / 100;
  return `${currency ?? ''} ${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}`.trim();
}

export function ts(sec: number | null | undefined) {
  if (!sec) return '—';
  return new Date((sec + 7 * 3600) * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' WIB';
}
