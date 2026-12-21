import {productPicture} from './product_photos';
import {seesOwn} from './section_access';
import {canSeeKol} from '../kol/rules';
import type { Context } from 'hono';
// 爆款发现页 /videos/hot（2026-12-09）：hub/video_hot.ts 每小时判出来的苗头 / 爆款，带复盘数据（发布时段、涨速、互动率、商品、带来的订单和 GMV）
import { portrait } from './portraits';
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { numLocale } from '../lib/fmt';
import { seesAllCollabs } from '../kol/rules';
import { hotRules } from '../hub/video_hot';
import { postFromId } from '../hub/creator_videos';
import { sortScript } from './fulfillment';
import type { Lang } from './i18n';
import { esc, money, page, pageOf, pager, panelHead } from './layout';
import { videoHead } from './video_nav';

const H = {
  title: ['爆款发现', 'Breakout videos', 'Video meledak'],
  note: ['采集器里的视频每小时判一次：苗头 = 发布 72 小时内每小时涨 ≥ {vph} 播放，或发布 24 小时内破 {d1}；爆款 = 播放 ≥ {hot}。新命中的发 Lark；到爆款的自动延长采集到 14 天。订单 / GMV：达人视频 = 归因到这条视频的订单买家实付（含取消），自营视频 = 数据分析里这条视频的 GMV（约晚 1–2 天）。只覆盖已加入采集器的视频（新发视频每 2 小时自动加入）。', 'Collector videos are checked hourly: rising = ≥ {vph} plays/hour within 72h of posting, or ≥ {d1} within 24h; breakout = ≥ {hot} plays. New hits go to Lark; breakouts get collection extended to 14 days.', 'Dicek tiap jam: naik = ≥ {vph} tayangan/jam dalam 72 jam, atau ≥ {d1} dalam 24 jam; meledak = ≥ {hot} tayangan.'],
  all: ['全部', 'All', 'Semua'],
  rising: ['苗头', 'Rising', 'Naik'],
  hot: ['爆款', 'Breakout', 'Meledak'],
  own: ['自营', 'Own', 'Sendiri'],
  kol: ['达人', 'Creator', 'Kreator'],
  d7: ['近 7 天发现', 'Found in 7 days', '7 hari'],
  d30: ['近 30 天发现', 'Found in 30 days', '30 hari'],
  k_hot: ['爆款', 'Breakouts', 'Meledak'],
  k_rising: ['苗头（还没到爆款）', 'Rising (not yet breakout)', 'Naik'],
  k_own: ['其中自营', 'of which own', 'milik sendiri'],
  k_gmv: ['这些视频带来的 GMV', 'GMV from these videos', 'GMV dari video ini'],
  h_video: ['视频', 'Video', 'Video'],
  h_level: ['等级', 'Level', 'Level'],
  h_found: ['发现时', 'When found', 'Saat ditemukan'],
  h_plays: ['现在播放', 'Plays now', 'Tayangan'],
  h_er: ['互动率', 'Engagement', 'Engagement'],
  h_post: ['发布（雅加达）', 'Posted (WIB)', 'Diposting (WIB)'],
  h_prod: ['商品', 'Product', 'Produk'],
  h_ord: ['订单', 'Orders', 'Pesanan'],
  h_gmv: ['GMV', 'GMV', 'GMV'],
  f_age: ['发布 {h} 小时', '{h}h after post', '{h} jam'],
  f_vph: ['每小时 +{v}', '+{v}/h', '+{v}/jam'],
  ext: ['已自动延长采集', 'Collection extended', 'Diperpanjang'],
  none: ['这段时间还没有命中的视频', 'No hits in this period', 'Belum ada'],
  no_perm: ['没有权限', 'No access', 'Tidak ada akses'],
} as const;
type K = keyof typeof H;
const h = (L: Lang, k: K, v: Record<string, string | number> = {}) => {
  let s: string = H[k][L === 'en' ? 1 : L === 'id' ? 2 : 0];
  for (const [a, b] of Object.entries(v)) s = s.replaceAll(`{${a}}`, String(b));
  return s;
};

type Row = {
  video_id: string; track_id: number; shop_id: number | null; kind: string | null; account: string | null; level: string; reason: string | null;
  rising_at: number | null; hot_at: number | null; age_h: number | null; plays_at_flag: number | null; vph_at_flag: number | null; extended: number;
  plays: number | null; likes: number | null; comments: number | null; shares: number | null; product_id: string | null; ptitle: string | null;
  kol_ord: number | null; kol_gmv: number | null; own_gmv: number | null; own_ord: number | null;
};

const hotFrom=`FROM video_hot v JOIN video_tracks t ON t.id=v.track_id AND t.video_id=v.video_id
             AND (t.shop_id IS NULL OR t.shop_id=v.shop_id)
             AND (t.collab_id IS NULL OR EXISTS(SELECT 1 FROM kol_collabs k WHERE k.id=t.collab_id AND k.shop_id=v.shop_id))`;
function hotFilter(u:SessionUser,kinds:string[],lv:string,days:number) {
    const since = Math.floor(Date.now() / 1000) - days * 86400;
    const where = ['IFNULL(v.rising_at, v.hot_at) >= ?', `v.kind IN (SELECT value FROM json_each(?))`];
    const args: unknown[] = [since, JSON.stringify(kinds)];
    if (lv) {
      where.push('v.level = ?');
      args.push(lv);
    }
    if (!seesAllCollabs(u)) {
      where.push(`(v.kind <> 'kol' OR EXISTS (SELECT 1 FROM kol_collabs kc WHERE kc.id = t.collab_id AND kc.bd_user_id = ?))`);
      args.push(u.id);
    }
    return {where,args};
}
export async function hotCount(env:Env,u:SessionUser){
  const kinds=[seesOwn(u)&&'own',canSeeKol(u)&&'kol'].filter(Boolean) as string[];
  if(!kinds.length)return null;
  const {where,args}=hotFilter(u,kinds,'hot',7);
  if(u.shop_scope!=='*'){
    where.push('(v.shop_id IS NULL OR v.shop_id IN (SELECT value FROM json_each(?)))');
    args.push(JSON.stringify(u.shop_scope.split(',').map(Number).filter(Number.isSafeInteger)));
  }
  return await env.DB.prepare(`SELECT COUNT(*) n ${hotFrom} WHERE ${where.join(' AND ')}`).bind(...args).first<number>('n')??0;
}
export function registerHot(videos: Hono<{ Bindings: Env; Variables: any }>, d: { seesOwn: (u: SessionUser) => boolean; seesKol: (u: SessionUser) => boolean }) {
  const showHot=async (c:Context<{Bindings:Env;Variables:any}>)=>{
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const env = c.env as Env;
    const q = c.req.query() as Record<string, string>;
    const kinds = [d.seesOwn(u) && 'own', d.seesKol(u) && 'kol'].filter(Boolean) as string[];
    if (!kinds.length) return c.html(page(u, L, '/video', h(L, 'title'), `${videoHead(L, 'hot')}<div class="card">${esc(h(L, 'no_perm'))}</div>`), 403);
    const lv = q.lv === 'hot' || q.lv === 'rising' ? q.lv : '';
    const kd = kinds.includes(q.k ?? '') ? q.k! : '';
    const days = q.d === '30' ? 30 : 7;
    const {where,args}=hotFilter(u,kd?[kd]:kinds,lv,days);
    const rows = (
      await env.DB.prepare(
        `SELECT v.video_id, v.track_id, v.shop_id, v.kind, v.account, v.level, v.reason, v.rising_at, v.hot_at, v.age_h, v.plays_at_flag, v.vph_at_flag, v.extended,
                s.plays, s.likes, s.comments, s.shares, t.product_id, p.title AS ptitle,
                (SELECT COUNT(*) FROM orders o WHERE o.shop_id=v.shop_id AND o.content_id = v.video_id AND o.order_type = 'sale') AS kol_ord,
                (SELECT SUM(IFNULL(o.total_minor, 0)) FROM orders o WHERE o.shop_id=v.shop_id AND o.content_id = v.video_id AND o.order_type = 'sale') AS kol_gmv,
                (SELECT SUM(d.gmv_minor) FROM own_video_days d WHERE d.shop_id = v.shop_id AND d.video_id = v.video_id) AS own_gmv,
                (SELECT SUM(d.sku_orders) FROM own_video_days d WHERE d.shop_id = v.shop_id AND d.video_id = v.video_id) AS own_ord
           ${hotFrom}
           LEFT JOIN video_stats s ON s.video_id = v.video_id
           LEFT JOIN products p ON p.shop_id = t.shop_id AND p.product_id = t.product_id
          WHERE ${where.join(' AND ')}
          ORDER BY (v.level = 'hot') DESC, IFNULL(s.plays, 0) DESC`,
      ).bind(...args).all<Row>()
    ).results.filter((r) => r.shop_id == null || inShopScope(u.shop_scope, r.shop_id));
    const r = await hotRules(env);
    const nf = (v: number | null | undefined) => (v == null ? '—' : Math.round(v).toLocaleString(numLocale()));
    const ord = (x: Row) => (x.kind === 'own' ? x.own_ord : x.kol_ord) ?? 0;
    const gmv = (x: Row) => (x.kind === 'own' ? x.own_gmv : x.kol_gmv) ?? 0;
    const kpi = (label: string, v: string, sub = '') => `<div class="card kpi"><div class="l">${esc(label)}</div><div class="v">${v}</div><div class="meta">${sub || '&nbsp;'}</div></div>`;
    const hots = rows.filter((x) => x.level === 'hot');
    const ris = rows.filter((x) => x.level === 'rising');
    const kpis = `<div class="grid">${kpi(h(L, 'k_hot'), nf(hots.length), `${esc(h(L, 'k_own'))} ${nf(hots.filter((x) => x.kind === 'own').length)}`)}${kpi(h(L, 'k_rising'), nf(ris.length), `${esc(h(L, 'k_own'))} ${nf(ris.filter((x) => x.kind === 'own').length)}`)}${kpi(h(L, 'k_gmv'), esc(money(rows.reduce((a, x) => a + gmv(x), 0), 'IDR')))}</div>`;
    const qs = (o: Record<string, string>) => {
      const all: Record<string, string> = { lv, k: kd, d: days === 30 ? '30' : '', ...o };
      for (const [a, b] of Object.entries(all)) if (!b) delete all[a];
      const str = new URLSearchParams(all).toString();
      return `/video/hot${str ? `?${str}` : ''}`;
    };
    const seg = (items: Array<[string, string, string]>, key: string) =>
      `<nav class="seg sub" style="margin:0">${items.map(([v, label]) => `<a href="${esc(qs({ [key]: v, pg: '' }))}"${(key === 'lv' ? lv : key === 'k' ? kd : days === 30 ? '30' : '') === v ? ' class="on"' : ''}>${esc(label)}</a>`).join('')}</nav>`;
    const acts = `${seg([['', h(L, 'all'), ''], ['hot', h(L, 'hot'), ''], ['rising', h(L, 'rising'), '']], 'lv')}${kinds.length > 1 ? seg([['', h(L, 'all'), ''], ['own', h(L, 'own'), ''], ['kol', h(L, 'kol'), '']], 'k') : ''}${seg([['', h(L, 'd7'), ''], ['30', h(L, 'd30'), '']], 'd')}`;
    const pg = pageOf({ pg: q.pg }, rows.length);
    const jak = (unix: number) => new Date((unix + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
    const td = (html: string, v: string | number) => `<td data-v="${esc(v)}">${html}</td>`;
    const tr = rows.slice(pg.offset, pg.offset + pg.per).map((x) => {
      const post = postFromId(x.video_id);
      const er = x.plays ? ((x.likes ?? 0) + (x.comments ?? 0) + (x.shares ?? 0)) / x.plays : null;
      const found = `${x.rising_at ? esc(jak(x.rising_at)) : ''}<div class="muted f12">${x.age_h != null ? esc(h(L, 'f_age', { h: Math.round(x.age_h) })) : ''}${x.vph_at_flag != null ? ` · ${esc(h(L, 'f_vph', { v: nf(x.vph_at_flag) }))}` : ''}</div>`;
      const level = `<span class="pill ${x.level === 'hot' ? 'bad' : 'ok'}">${esc(h(L, x.level === 'hot' ? 'hot' : 'rising'))}</span>${x.extended ? `<div class="muted f12">${esc(h(L, 'ext'))}</div>` : ''}`;
      const name = `<a href="/video/v/${encodeURIComponent(x.video_id)}?via=hot&amp;origin=${x.kind==='own'?'own':'kol'}${x.shop_id?'&amp;sid='+x.shop_id:''}">${x.kind==='kol'?portrait(x.account,x.shop_id??0):''}@${esc(x.account ?? '?')}</a><div class="muted f12">${esc(h(L, x.kind === 'own' ? 'own' : 'kol'))} · <a href="https://www.tiktok.com/@${encodeURIComponent(x.account ?? 'x')}/video/${encodeURIComponent(x.video_id)}" target="_blank" rel="noopener">TikTok ↗</a></div>`;
      return `<tr>${td(name, x.account ?? '')}${td(level, x.level === 'hot' ? 2 : 1)}${td(found, x.rising_at ?? 0)}${td(nf(x.plays), x.plays ?? -1)}${td(er == null ? '—' : `${(er * 100).toFixed(1)}%`, er ?? -1)}${td(post ? esc(jak(post)) : '—', post ?? 0)}<td class="f12" style="max-width:260px;white-space:normal">${x.product_id?productPicture(x.shop_id??0,x.product_id,null,34):''}${esc(x.ptitle ?? x.product_id ?? '—')}</td>${td(nf(ord(x)), ord(x))}${td(esc(money(gmv(x), 'IDR')), gmv(x))}</tr>`;
    });
    const head = ['h_video', 'h_level', 'h_found', 'h_plays', 'h_er', 'h_post', 'h_prod', 'h_ord', 'h_gmv'].map((k, i) => `<th data-i="${i}">${esc(h(L, k as K))}</th>`).join('');
    const table = tr.length
      ? `<div style="overflow-x:auto" class="tbl-scroll"><table class="sortable sticky-head"><thead><tr>${head}</tr></thead><tbody>${tr.join('')}</tbody></table></div>${pager(L, rows.length, pg, (n) => qs({ pg: String(n) }))}`
      : `<p class="empty">${esc(h(L, 'none'))}</p>`;
    const fmt = (v: number) => v.toLocaleString(numLocale());
    const body = `${videoHead(L, 'hot')}${kpis}<div class="card">${panelHead(h(L, 'title'), h(L, 'note', { vph: fmt(r.vph), d1: fmt(r.d1), hot: fmt(r.hot) }), acts)}${table}</div>${sortScript}`;
    return c.html(page(u, L, '/video', h(L, 'title'), body));
  };
  videos.get('/hot',showHot);
  return showHot;
}
