// 采集项目和对应商品（2026-12-09）：/videos/projects
// 每个项目（常规 / 圣诞节日…）勾选店铺里的商品；视频数据汇总页按项目看这些商品的 GMV / 订单（projectSales）。
// 管理员 / 主管可改，其他人只读。项目名单仍是 setting video_projects（采集器页也能改）。
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, inShopScope } from '../lib/db';
import { videoProjects } from '../hub/video_watch';
import { FATE_SQL } from './fulfillment';
import type { Lang } from './i18n';
import { esc, page } from './layout';
import { coverOf, imgTag } from './products';
import { videoHead } from './video_nav';

const T = {
  title: ['项目对应商品', 'Project products', 'Produk proyek'],
  intro: ['给每个采集项目勾选对应的店铺商品，视频数据汇总页会按项目统计这些商品的 GMV 和订单。', 'Pick the shop products for each collection project; the video summary then shows GMV and orders of these products per project.', 'Pilih produk toko untuk tiap proyek; ringkasan video menampilkan GMV dan pesanan produk ini per proyek.'],
  products: ['商品', 'Products', 'Produk'],
  none: ['还没选商品', 'No products yet', 'Belum ada produk'],
  add: ['添加商品', 'Add products', 'Tambah produk'],
  search: ['搜商品名或商品 ID', 'Search name or product ID', 'Cari nama atau ID produk'],
  shop: ['店铺', 'Shop', 'Toko'],
  find: ['搜索', 'Search', 'Cari'],
  add_sel: ['加入这个项目', 'Add to project', 'Tambahkan'],
  remove: ['移除', 'Remove', 'Hapus'],
  added: ['已加入 {n} 个商品', 'Added {n} products', '{n} produk ditambahkan'],
  removed: ['已移除', 'Removed', 'Dihapus'],
  no_perm: ['没有权限', 'No permission', 'Tidak ada izin'],
  readonly: ['只有管理员和主管能改', 'Only admins and supervisors can edit', 'Hanya admin dan supervisor'],
  results: ['搜索结果（最多 60 个）', 'Results (max 60)', 'Hasil (maks 60)'],
  off: ['已下架', 'Inactive', 'Nonaktif'],
  in_proj: ['已在项目里', 'Already added', 'Sudah ada'],
  back_sum: ['看视频数据汇总 →', 'Video summary →', 'Ringkasan video →'],
} as const;
const t = (L: Lang, k: keyof typeof T) => T[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string;
const canEdit = (u: SessionUser) => u.role === 'admin' || u.role === 'supervisor';

/** 项目商品的成交（汇总页用）：订单行按下单日期，商品 GMV = 商品行实付合计（不含运费），含取消单，口径同经营主页商品排行 */
export async function projectSales(env: Env, shopIds: number[], from: string, to: string) {
  if (!shopIds.length) return [];
  const ph = shopIds.map(() => '?').join(',');
  return (
    await env.DB.prepare(
      `SELECT p.project, i.shop_id, i.product_id, MAX(i.product_name) AS name, (SELECT images_json FROM products pr WHERE pr.shop_id = i.shop_id AND pr.product_id = i.product_id) AS images_json, COUNT(*) AS units, COUNT(DISTINCT i.order_id) AS orders,
              SUM(IFNULL(i.sale_price_minor, 0)) AS gmv, MAX(i.currency) AS cur,
              SUM(CASE WHEN o.creator_username IS NOT NULL AND o.creator_username <> '' THEN IFNULL(i.sale_price_minor, 0) ELSE 0 END) AS kol_gmv,
              SUM(${FATE_SQL.preCancel}) AS cancel, SUM(${FATE_SQL.rejected}) AS rejected, SUM(${FATE_SQL.delivered}) AS delivered
         FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
         JOIN video_project_products p ON p.shop_id = i.shop_id AND p.product_id = i.product_id
        WHERE o.shop_id IN (${ph}) AND o.order_type = 'sale' AND o.day BETWEEN ? AND ?
        -- 从订单按 (shop_id, day) 取期间内的再关联（原来按项目商品逐个扫全店历史明细）
        GROUP BY p.project, i.shop_id, i.product_id`,
    )
      .bind(...shopIds, from, to)
      .all<{ project: string; shop_id: number; product_id: string; name: string | null; images_json: string | null; units: number; orders: number; gmv: number; cur: string | null; kol_gmv: number; cancel: number; rejected: number; delivered: number }>()
  ).results;
}

export function registerVideoProjects(videos: Hono<{ Bindings: Env; Variables: any }>, d: { seesAny: (u: SessionUser) => boolean }) {
  videos.get('/projects', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const env = c.env as Env;
    const q = c.req.query();
    if (!d.seesAny(u)) return c.html(page(u, L, '/video', t(L, 'title'), `<div class="card">${esc(t(L, 'no_perm'))}</div>`), 403);
    const projects = await videoProjects(env);
    const shops = (await env.DB.prepare(`SELECT id, name FROM shops ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
    const sid = shops.map((s) => s.id);
    const picked = sid.length
      ? (
          await env.DB.prepare(
            `SELECT p.project, p.shop_id, p.product_id, pr.title, pr.status, pr.images_json FROM video_project_products p
               LEFT JOIN products pr ON pr.shop_id = p.shop_id AND pr.product_id = p.product_id
              WHERE p.shop_id IN (${sid.map(() => '?').join(',')}) ORDER BY p.added_at`,
          )
            .bind(...sid)
            .all<{ project: string; shop_id: number; product_id: string; title: string | null; status: string | null; images_json: string | null }>()
        ).results
      : [];
    const edit = canEdit(u);
    const shopName = (id: number) => shops.find((s) => s.id === id)?.name ?? `#${id}`;
    const cur = projects.includes(q.p ?? '') ? q.p! : projects[0];

    // 搜索结果（当前项目）
    let results = '';
    if (edit && cur && (q.kw || q.shop)) {
      const shop = sid.includes(Number(q.shop)) ? Number(q.shop) : 0;
      const kw = String(q.kw ?? '').trim().slice(0, 60);
      const where = [`shop_id IN (${(shop ? [shop] : sid).map(() => '?').join(',')})`, `IFNULL(status, '') <> 'DELETED'`];
      const args: unknown[] = shop ? [shop] : [...sid];
      if (kw) {
        where.push('(title LIKE ? OR product_id = ?)');
        args.push(`%${kw}%`, kw);
      }
      const found = (
        await env.DB.prepare(`SELECT shop_id, product_id, title, status, images_json FROM products WHERE ${where.join(' AND ')} ORDER BY (status = 'ACTIVATE') DESC, update_time DESC LIMIT 60`)
          .bind(...args)
          .all<{ shop_id: number; product_id: string; title: string | null; status: string | null; images_json: string | null }>()
      ).results;
      const have = new Set(picked.filter((x) => x.project === cur).map((x) => `${x.shop_id}:${x.product_id}`));
      results = `<form method="post" action="/videos/projects/add"><input type="hidden" name="project" value="${esc(cur)}">
<h3 style="margin:18px 0 8px">${esc(t(L, 'results'))} · ${found.length}</h3>${
        found.length
          ? `<div style="display:grid;gap:6px">${found
              .map((p) => {
                const k = `${p.shop_id}:${p.product_id}`;
                const on = have.has(k);
                return `<label style="display:flex;gap:10px;align-items:center;font-weight:400;padding:6px 0;border-bottom:1px solid var(--hairline)"><input type="checkbox" name="pick" value="${esc(k)}"${on ? ' disabled checked' : ''}>${imgTag(coverOf(p.images_json), 40)}<span style="flex:1;min-width:0"><span style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.title ?? p.product_id)}</span><span class="meta">${esc(shopName(p.shop_id))} · ${esc(p.product_id)}${p.status && p.status !== 'ACTIVATE' ? ` · ${esc(t(L, 'off'))}` : ''}${on ? ` · ${esc(t(L, 'in_proj'))}` : ''}</span></span></label>`;
              })
              .join('')}</div><p style="margin-top:12px"><button>${esc(t(L, 'add_sel'))}</button></p>`
          : `<p class="empty" style="text-align:left">—</p>`
      }</form>`;
    }

    const tabs = projects.map((p) => `<a class="pill${p === cur ? ' on' : ''}" href="/videos/projects?p=${encodeURIComponent(p)}">${esc(p)} <span class="muted">${picked.filter((x) => x.project === p).length}</span></a>`).join(' ');
    const mine = picked.filter((x) => x.project === cur);
    const list = mine.length
      ? `<div style="display:grid;gap:0">${mine
          .map(
            (p) => `<div style="display:flex;gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid var(--hairline)">${imgTag(coverOf(p.images_json), 44)}<div style="flex:1;min-width:0"><div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.title ?? p.product_id)}</div><div class="meta">${esc(shopName(p.shop_id))} · ${esc(p.product_id)}${p.status && p.status !== 'ACTIVATE' ? ` · ${esc(t(L, 'off'))}` : ''}</div></div>${
              edit
                ? `<form method="post" action="/videos/projects/remove"><input type="hidden" name="project" value="${esc(cur)}"><input type="hidden" name="k" value="${esc(`${p.shop_id}:${p.product_id}`)}"><button class="ghost sm">${esc(t(L, 'remove'))}</button></form>`
                : ''
            }</div>`,
          )
          .join('')}</div>`
      : `<p class="empty" style="text-align:left">${esc(t(L, 'none'))}</p>`;
    const addBox = edit
      ? `<div class="card"><h2>${esc(t(L, 'add'))} · ${esc(cur)}</h2><form method="get" action="/videos/projects" class="fgrid" style="grid-template-columns:repeat(auto-fill,minmax(180px,1fr))"><input type="hidden" name="p" value="${esc(cur)}">
<label>${esc(t(L, 'shop'))}<select name="shop"><option value="">—</option>${shops.map((s) => `<option value="${s.id}"${String(s.id) === q.shop ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
<label class="wide">${esc(t(L, 'search'))}<input name="kw" value="${esc(q.kw ?? '')}" autocomplete="off"></label><label>&nbsp;<button class="ghost">${esc(t(L, 'find'))}</button></label></form>${results}</div>`
      : `<p class="meta">${esc(t(L, 'readonly'))}</p>`;
    const body = `${videoHead(L, 'summary')}<div class="card"><div class="lc-head"><h2>${esc(t(L, 'title'))}</h2><a href="/videos/summary?g=project">${esc(t(L, 'back_sum'))}</a></div><p class="meta" style="margin:4px 0 14px">${esc(t(L, 'intro'))}</p>
<div style="margin-bottom:14px">${tabs}</div><h3 style="margin:0 0 4px">${esc(cur ?? '')} · ${esc(t(L, 'products'))} ${mine.length}</h3>${list}</div>${addBox}`;
    return c.html(page(u, L, '/video', t(L, 'title'), body, q.m ? { msg: q.m, err: q.err === '1' } : undefined));
  });

  const go = (c: any, project: string, msg: string, err = false) => c.redirect(`/videos/projects?p=${encodeURIComponent(project)}&m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);

  videos.post('/projects/add', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const env = c.env as Env;
    const b = await c.req.parseBody({ all: true });
    const project = String(b.project ?? '');
    if (!canEdit(u) || !(await videoProjects(env)).includes(project)) return go(c, project, t(L, 'no_perm'), true);
    const picks = ([] as unknown[]).concat(b.pick ?? []).map(String).slice(0, 100);
    let n = 0;
    for (const k of picks) {
      const [shop, pid] = k.split(':');
      const shopId = Number(shop);
      if (!shopId || !pid || !inShopScope(u.shop_scope, shopId)) continue;
      const ok = await env.DB.prepare('SELECT 1 FROM products WHERE shop_id = ? AND product_id = ?').bind(shopId, pid).first();
      if (!ok) continue;
      const r = await env.DB.prepare('INSERT OR IGNORE INTO video_project_products (project, shop_id, product_id, added_by, added_at) VALUES (?, ?, ?, ?, ?)').bind(project, shopId, pid, u.id, now()).run();
      n += r.meta.changes ?? 0;
    }
    await audit(env, { actor_type: 'user', actor_id: u.id, action: 'video.project_products.add', target: project, after: { n, picks } });
    return go(c, project, t(L, 'added').replace('{n}', String(n)));
  });

  videos.post('/projects/remove', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const env = c.env as Env;
    const b = await c.req.parseBody();
    const project = String(b.project ?? '');
    const [shop, pid] = String(b.k ?? '').split(':');
    if (!canEdit(u) || !inShopScope(u.shop_scope, Number(shop))) return go(c, project, t(L, 'no_perm'), true);
    await env.DB.prepare('DELETE FROM video_project_products WHERE project = ? AND shop_id = ? AND product_id = ?').bind(project, Number(shop), pid ?? '').run();
    await audit(env, { actor_type: 'user', actor_id: u.id, action: 'video.project_products.remove', target: project, before: { shop_id: Number(shop), product_id: pid } });
    return go(c, project, t(L, 'removed'));
  });
}
