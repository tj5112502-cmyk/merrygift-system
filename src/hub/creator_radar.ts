// 达人雷达（2026-12-09，机主定）：每天夜里从达人广场按类目拉达人，按近 30 天 GMV 排名存快照（creator_radar），
// 页面 /kol/radar 看 新冒头 / 涨势 / 合作覆盖。只读，不发任何邀约或私信。
// 达人广场搜索只有「相关度」排序，所以按 GMV 区间筛（≥ 1000 美元）多翻几页，再在本地按 GMV 排，取前 top 名。
import type { Env } from '../env';
import { getSetting } from '../lib/db';
import { amountIdr, usdIdr } from '../lib/fx';
import { collectAll } from '../kol/outreach';
import type { MarketCreator } from '../kol/tiktok';
import { alert } from '../ops/alerts';
import { jakDay } from './own';

export interface RadarWatch {
  shop: number;
  cat: string;
  subcat: string[];
  top: number;
  label: string;
}
// 默认：美妆个护 › 香水（Kecantikan & Perawatan Pribadi › Pewangi），前 200
export const DEFAULT_WATCH: RadarWatch = { shop: 1, cat: '601450', subcat: ['856208'], top: 200, label: 'Pewangi' };
export const watchKey = (w: RadarWatch) => `${w.cat}:${w.subcat.join(',')}`;

export async function radarWatch(env: Env): Promise<RadarWatch> {
  try {
    const v = JSON.parse((await getSetting(env, 'radar_watch')) ?? 'null');
    if (v && /^\d+$/.test(String(v.cat))) {
      return {
        shop: Number(v.shop) || DEFAULT_WATCH.shop,
        cat: String(v.cat),
        subcat: (Array.isArray(v.subcat) ? v.subcat : []).map(String).filter((x: string) => /^\d+$/.test(x)),
        top: Math.min(500, Math.max(20, Number(v.top) || 200)),
        label: String(v.label ?? '').slice(0, 60),
      };
    }
  } catch {}
  return DEFAULT_WATCH;
}

/** 一条达人 → 快照行需要的字段（GMV 换成印尼盾主单位） */
export function radarRow(m: MarketCreator, rate: number) {
  const r = (o?: { currency?: string; amount?: string }) => {
    const v = amountIdr(o, rate);
    return v == null || !Number.isFinite(v) ? null : Math.round(v);
  };
  return {
    open_id: String(m.creator_open_id ?? ''),
    handle: String(m.username ?? '').toLowerCase().replace(/^@/, ''),
    nickname: m.nickname ?? null,
    avatar_url: m.avatar?.url ?? null,
    follower_count: m.follower_count ?? null,
    gmv: r(m.gmv),
    vgmv: r(m.video_gmv),
    lgmv: r(m.live_gmv),
    units: m.units_sold_range?.formatted_range ?? null,
    avgv: m.avg_ec_video_view_count ?? null,
    liveuv: m.avg_ec_live_uv ?? null,
    level: m.creator_profile?.creator_level ?? null,
    mcn: m.creator_profile?.creator_bind_mcn_name ?? null,
    coop: m.creator_profile?.has_collaborated ? 1 : 0,
  };
}

// 粉丝不到 1000 的不进榜：多是联盟推广网络 / 跨境店铺挂的号（几十个粉丝却有上千亿 GMV，没有视频 / 直播拆分），不是能合作的达人（2026-12-10 首份完整快照前 8 名有 7 个这种）
export const MIN_FOLLOWERS = 1000;
/** 去重（同一 open_id 留 GMV 最高的一条）、按 GMV 从高到低排、取前 top 名；GMV 相同按粉丝数，再按 handle 固定顺序 */
export function rankCreators<T extends { open_id: string; handle: string; gmv: number | null; follower_count: number | null }>(rows: T[], top: number): T[] {
  // 先排序再去重：同一达人出现多次时留 GMV 最高的那条
  const seen = new Set<string>();
  return rows
    .filter((x) => x.open_id && x.handle && (x.follower_count ?? 0) >= MIN_FOLLOWERS)
    .sort((a, b) => (b.gmv ?? -1) - (a.gmv ?? -1) || (b.follower_count ?? -1) - (a.follower_count ?? -1) || a.handle.localeCompare(b.handle))
    .filter((x) => !seen.has(x.open_id) && (seen.add(x.open_id), true))
    .slice(0, top);
}

/** 拉今天的快照（今天已有就跳过，force 时重拉覆盖）。返回存了几个达人 */
export async function runCreatorRadar(env: Env, force = false, budgetMs = 120_000): Promise<number> {
  const w = await radarWatch(env);
  const key = watchKey(w);
  const day = jakDay(0);
  if (!force) {
    const have = await env.DB.prepare('SELECT 1 FROM creator_radar WHERE watch = ? AND day = ? LIMIT 1').bind(key, day).first();
    if (have) return 0;
  }
  const rate = await usdIdr(env);
  const filters = { cat: w.cat, subcat: w.subcat, gmv: ['GMV_RANGE_1000_10000', 'GMV_RANGE_10000_AND_ABOVE'] };
  // 多拉几倍再本地排名（搜索结果是按相关度，不是按 GMV）
  const got = await collectAll(env, w.shop, filters, Math.max(w.top * 4, 400), Date.now() + budgetMs);
  const top = rankCreators(got.creators.map((m) => radarRow(m, rate)), w.top);
  if (!top.length) return 0;
  const stmts = [env.DB.prepare('DELETE FROM creator_radar WHERE watch = ? AND day = ?').bind(key, day)];
  top.forEach((x, i) =>
    stmts.push(
      env.DB.prepare(
        `INSERT INTO creator_radar (day, watch, open_id, handle, nickname, avatar_url, rank, follower_count, gmv_idr, video_gmv_idr, live_gmv_idr,
           units_sold_range, avg_video_views, avg_live_uv, creator_level, mcn_name, has_collaborated)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(day, key, x.open_id, x.handle, x.nickname, x.avatar_url, i + 1, x.follower_count, x.gmv, x.vgmv, x.lgmv, x.units, x.avgv, x.liveuv, x.level, x.mcn, x.coop),
    ),
  );
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  // Lark：昨天还不在前 50、今天进了前 50 的（setting radar_notify=0 关）
  if ((await getSetting(env, 'radar_notify')) !== '0') {
    const prev = await env.DB.prepare('SELECT MAX(day) AS d FROM creator_radar WHERE watch = ? AND day < ?').bind(key, day).first<{ d: string | null }>();
    if (prev?.d) {
      const old = new Set(
        (await env.DB.prepare('SELECT open_id FROM creator_radar WHERE watch = ? AND day = ? AND rank <= 50').bind(key, prev.d).all<{ open_id: string }>()).results.map((r) => r.open_id),
      );
      const fresh = top.slice(0, 50).filter((x) => !old.has(x.open_id));
      if (fresh.length)
        await alert(
          env,
          `radar:${day}`,
          `达人雷达（${w.label || key}）今天新进前 50：${fresh
            .slice(0, 10)
            .map((x) => `@${x.handle}（第 ${top.indexOf(x) + 1}，GMV ${x.gmv != null ? Math.round(x.gmv / 1e6).toLocaleString('en-US') + ' jt' : '—'}${x.coop ? '，合作过' : ''}）`)
            .join('、')}${fresh.length > 10 ? ` 等 ${fresh.length} 人` : ''}。详情：/kol/radar`,
        );
    }
  }
  return top.length;
}
