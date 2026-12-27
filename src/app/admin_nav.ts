// 设置区：各管理页顶部同一条子菜单；长页（系统设置）按分区出左侧目录
import { t, type Lang } from './i18n';
import { esc, subnav } from './layout';

export type AdminKey = 'home' | 'shop_check' | 'users' | 'shops' | 'system' | 'api_clients' | 'audit' | 'ads';

export function adminNav(L: Lang, on: AdminKey) {
  const ads = L === 'en' ? 'Ads API' : L === 'id' ? 'API iklan' : '广告 API';
  const home = L === 'en' ? 'Overview' : L === 'id' ? 'Ringkasan' : '概览';
  return subnav([
    { href: '/admin', label: home, on: on === 'home' },
    { href: '/admin/users', label: t(L, 'users'), on: on === 'users' },
    { href: '/admin/shops', label: t(L, 'shops'), on: on === 'shops' },
    { href: '/admin/checks', label: t(L,'shop_check'), on: on === 'shop_check' },
    { href: '/admin/system', label: t(L, 'system'), on: on === 'system' },
    { href: '/admin/api-clients', label: t(L, 'api_clients'), on: on === 'api_clients' },
    { href: '/admin/audit', label: t(L, 'audit'), on: on === 'audit' },
    { href: '/admin/ads', label: ads, on: on === 'ads' },
  ]);
}

/** 把一串 <div class="card"><h2>标题… 的区块加上锚点，左边出分组目录（宽屏吸顶，窄屏横排） */
export function withToc(html: string, groupOf: (title: string) => string) {
  const items: Array<{ id: string; title: string; group: string }> = [];
  let n = 0;
  const body = html.replace(/<div class="card"><h2>([^<]+)/g, (_m, title: string) => {
    const id = `sec-${++n}`;
    items.push({ id, title: title.trim(), group: groupOf(title) });
    return `<div class="card" id="${id}"><h2>${title}`;
  });
  if (items.length < 4) return html;
  const groups: string[] = [];
  for (const i of items) if (!groups.includes(i.group)) groups.push(i.group);
  const toc = groups
    .map((g) => `<div class="toc-g">${esc(g)}</div>${items.filter((i) => i.group === g).map((i) => `<a href="#${i.id}">${i.title}</a>`).join('')}`)
    .join('');
  return `<div class="adm"><nav class="toc" aria-label="sections">${toc}</nav><div style="min-width:0">${body}</div></div>`;
}
