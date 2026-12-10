// Lark 对话机器人的指令（只读）。口径和工作台一致：GMV = 买家实付、含取消单；签收率按 FATE_SQL。
import type { Env } from '../env';
import { now } from '../env';
import { FATE_SQL } from '../app/fulfillment';
import { jakDay } from '../hub/own';
import { productTrends, reasonText, R_DAYS, B_DAYS } from '../hub/product_trends';
import { postFromId } from '../hub/creator_videos';

const APP = 'https://app.tobiahwork.com';
const nf = (v: number | null | undefined) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'));
const idr = (minor: number | null | undefined) => `IDR ${nf((Number(minor) || 0) / 100)}`;
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—');
const hm = (t: number) => new Date((t + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
const FIN = `(${FATE_SQL.delivered} OR ${FATE_SQL.rejected} OR ${FATE_SQL.postCancel})`;

export const HELP = [
  '能查这些（只读）：',
  '• 今天 / 昨天 —— 两店订单、GMV、取消',
  '• 新视频 [MG|Anna] —— 近 24 小时新发现的达人视频和链接',
  '• 爆款 —— 近 7 天起势 / 爆款视频',
  '• 起量 —— 正在起量、掉量的商品和原因',
  '• 商品 关键词 —— 例：商品 Blue Fire（近 7 天流量、订单、签收率）',
  '• 达人 账号 —— 例：达人 lidyalidya253（合作状态、视频、带单）',
  '也可以直接问，例：「上周 MG 卖得最好的 5 个商品」「这个月两个店对比」「昨天哪些达人带单最多」',
  `详细的在工作台看：${APP}`,
].join('\n');

/** 文本里的店铺：MG / MerryGift → 1，Anna / Maiden → 2；没写返回 null（两店都看） */
export function shopOf(text: string): number | null {
  const s = text.toLowerCase();
  if (/\b(mg|merry\s*gift|merrygift)\b|merry/.test(s)) return 1;
  if (/anna|maiden/.test(s)) return 2;
  return null;
}

/** 认指令：返回 [指令, 参数] */
export function parseCommand(raw: string): [string, string] {
  const t = raw.trim().replace(/^[\/／]/, '');
  const m = /^(\S+)\s*(.*)$/s.exec(t);
  if (!m) return ['help', ''];
  const w = m[1].toLowerCase();
  const rest = m[2].trim();
  const table: Array<[RegExp, string]> = [
    [/^(帮助|help|\?|？|菜单)$/, 'help'],
    [/^(今天|今日|today)$/, 'today'],
    [/^(昨天|昨日|yesterday)$/, 'yday'],
    [/^(新视频|新发视频|达人视频|videos?)$/, 'videos'],
    [/^(爆款|爆款视频|hot)$/, 'hot'],
    [/^(起量|掉量|趋势|trend|trends)$/, 'trends'],
    [/^(商品|产品|product)$/, 'product'],
    [/^(达人|creator|kol)$/, 'creator'],
  ];
  for (const [re, cmd] of table) if (re.test(w)) return [cmd, rest];
  if (/^@[\w.]+$/.test(w)) return ['creator', w.slice(1)]; // 直接发 @账号
  // 「MG 新视频」「Anna 今天」这种店铺在前的
  if (shopOf(w) && rest) {
    const [c, r] = parseCommand(rest);
    if (c !== 'help') return [c, `${m[1]} ${r}`.trim()];
  }
  return ['help', ''];
}

export async function shopNames(env: Env) {
  return new Map((await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results.map((r) => [r.id, r.name]));
}

async function daySummary(env: Env, day: string, label: string) {
  const names = await shopNames(env);
  const ids = [...names.keys()];
  const rows = (
    await env.DB.prepare(
      `SELECT shop_id, COUNT(*) AS n, SUM(IFNULL(status, '') = 'CANCELLED') AS c, IFNULL(SUM(IFNULL(total_minor, 0)), 0) AS g
         FROM orders WHERE shop_id IN (${ids.map(() => '?').join(',')}) AND day = ? AND order_type = 'sale' GROUP BY shop_id`,
    ).bind(...ids, day).all<{ shop_id: number; n: number; c: number; g: number }>()
  ).results;
  const by = new Map(rows.map((r) => [r.shop_id, r]));
  const lines = ids.map((id) => {
    const r = by.get(id);
    return `【${names.get(id)}】订单 ${nf(r?.n ?? 0)}（取消 ${nf(r?.c ?? 0)}）· GMV ${idr(r?.g ?? 0)}`;
  });
  return `${label} ${day}（系统订单，含取消，买家实付）\n${lines.join('\n')}${day === jakDay(0) ? `\n截至 ${hm(now())}，订单每小时同步一次` : ''}`;
}

export async function newVideos(env: Env, arg: string) {
  const shop = shopOf(arg);
  const names = await shopNames(env);
  const since = now() - 86400;
  const rows = (
    await env.DB.prepare(
      `SELECT shop_id, video_id, username, post_time, products_json FROM creator_videos
        WHERE kind = 'kol' AND first_seen > ? ${shop ? 'AND shop_id = ?' : ''} ORDER BY shop_id, COALESCE(post_time, 0) DESC LIMIT 60`,
    ).bind(...(shop ? [since, shop] : [since])).all<{ shop_id: number; video_id: string; username: string | null; post_time: number | null; products_json: string | null }>()
  ).results;
  if (!rows.length) return `近 24 小时${shop ? `（${names.get(shop)}）` : ''}没有新发现的达人视频。`;
  const out: string[] = [`近 24 小时新发现的达人视频 ${rows.length} 条${rows.length >= 60 ? '（只列前 60）' : ''}：`];
  let cur = 0;
  for (const r of rows) {
    if (r.shop_id !== cur) {
      cur = r.shop_id;
      out.push(`【${names.get(cur) ?? cur}】`);
    }
    const post = r.post_time ?? postFromId(r.video_id);
    let prod = '';
    try {
      const p = JSON.parse(r.products_json ?? '[]')?.[0];
      if (p?.name) prod = `｜${String(p.name).slice(0, 28)}`;
    } catch {}
    out.push(`• @${r.username ?? '?'}${post ? ` ${hm(post)}` : ''}${prod}\n  https://www.tiktok.com/@${r.username ?? ''}/video/${r.video_id}`);
  }
  return out.join('\n');
}

export async function hotVideos(env: Env) {
  const rows = (
    await env.DB.prepare(
      `SELECT v.video_id, v.account, v.kind, v.level, v.rising_at, v.vph_at_flag, s.plays FROM video_hot v LEFT JOIN video_stats s ON s.video_id = v.video_id
        WHERE IFNULL(v.rising_at, v.hot_at) >= ? ORDER BY (v.level = 'hot') DESC, IFNULL(s.plays, 0) DESC LIMIT 12`,
    ).bind(now() - 7 * 86400).all<{ video_id: string; account: string | null; kind: string | null; level: string; rising_at: number | null; vph_at_flag: number | null; plays: number | null }>()
  ).results;
  if (!rows.length) return '近 7 天没有起势或爆款的视频（规则：发布 72 小时内每小时 +2000 播放，或 24 小时内破 5 万；爆款 = 30 万播放）。';
  return [
    `近 7 天起势 / 爆款视频 ${rows.length} 条：`,
    ...rows.map(
      (r) =>
        `• ${r.level === 'hot' ? '🔥爆款' : '📈苗头'} @${r.account ?? '?'}（${r.kind === 'own' ? '自营' : '达人'}）播放 ${nf(r.plays)}${r.vph_at_flag ? `，发现时每小时 +${nf(r.vph_at_flag)}` : ''}\n  https://www.tiktok.com/@${r.account ?? ''}/video/${r.video_id}`,
    ),
    `详情：${APP}/videos/hot`,
  ].join('\n');
}

export async function trends(env: Env) {
  const names = await shopNames(env);
  const { list, end } = await productTrends(env, [...names.keys()]);
  const ups = list.filter((x) => x.trend === 'up' || x.trend === 'new').sort((a, b) => b.r_ord - a.r_ord).slice(0, 6);
  const downs = list.filter((x) => x.trend === 'down').sort((a, b) => b.b_ord - a.b_ord).slice(0, 6);
  const avg = (n: number, d: number) => (n / d).toFixed(1);
  const nm = (x: (typeof list)[number]) => `${names.get(x.shop_id) ?? ''}·${String(x.name ?? x.product_id).slice(0, 36)}`;
  const out = [`商品起量 / 掉量（截至 ${end}，近 ${R_DAYS} 天日均 vs 前 ${B_DAYS} 天日均，系统订单）`];
  out.push(ups.length ? '↑ 起量：' : '↑ 没有起量的商品');
  for (const x of ups) out.push(`• ${nm(x)}：${avg(x.r_ord, R_DAYS)} 单/天（之前 ${avg(x.b_ord, B_DAYS)}）。${reasonText(x)}`);
  out.push(downs.length ? '↓ 掉量：' : '↓ 没有掉量的商品');
  for (const x of downs) out.push(`• ${nm(x)}：${avg(x.r_ord, R_DAYS)} 单/天（之前 ${avg(x.b_ord, B_DAYS)}）`);
  out.push(`详情：${APP}/orders/trends`);
  return out.join('\n');
}

export async function product(env: Env, arg: string, range?: [string, string]) {
  const kw = arg.replace(/\b(mg|merrygift|anna|maiden)\b/gi, '').trim();
  if (kw.length < 2) return '要带关键词，例：商品 Blue Fire';
  const shop = shopOf(arg);
  const names = await shopNames(env);
  const prods = (
    await env.DB.prepare(
      `SELECT shop_id, product_id, title FROM products WHERE (LOWER(title) LIKE ? OR product_id = ?) ${shop ? 'AND shop_id = ?' : ''}
        AND IFNULL(status, '') NOT IN ('DELETED', 'DRAFT') ORDER BY (status = 'ACTIVATE') DESC, shop_id LIMIT 4`,
    ).bind(...[`%${kw.toLowerCase()}%`, kw, ...(shop ? [shop] : [])]).all<{ shop_id: number; product_id: string; title: string }>()
  ).results;
  if (!prods.length) return `没找到包含「${kw}」的商品。`;
  const [from, to] = range ?? [jakDay(-7), jakDay(-1)];
  const span = dayCount(from, to);
  const out = [range ? `${from} ~ ${to}` : `近 7 天（${from} ~ ${to}）`];
  for (const p of prods) {
    const [perf, sys] = await env.DB.batch([
      env.DB.prepare(
        `SELECT IFNULL(SUM(impressions), 0) AS imp, IFNULL(SUM(visitors), 0) AS vis, IFNULL(SUM(orders), 0) AS ord, IFNULL(SUM(gmv_minor), 0) AS gmv, COUNT(DISTINCT day) AS nd
           FROM product_perf_days WHERE shop_id = ? AND product_id = ? AND day BETWEEN ? AND ?`,
      ).bind(p.shop_id, p.product_id, from, to),
      env.DB.prepare(
        `SELECT COUNT(DISTINCT o.order_id) AS ord, COUNT(DISTINCT CASE WHEN ${FATE_SQL.delivered} THEN o.order_id END) AS signed, COUNT(DISTINCT CASE WHEN ${FIN} THEN o.order_id END) AS fin
           FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
          WHERE o.shop_id = ? AND o.order_type = 'sale' AND o.day BETWEEN ? AND ? AND i.product_id = ?`,
      ).bind(p.shop_id, from, to, p.product_id),
    ]);
    const a = (perf.results[0] ?? {}) as any;
    const b = (sys.results[0] ?? {}) as any;
    out.push(
      `【${names.get(p.shop_id)}】${String(p.title).slice(0, 50)}\n  TikTok：曝光 ${nf(a.imp)} · 访客 ${nf(a.vis)} · 订单 ${nf(a.ord)} · 转化 ${pct(a.ord, a.vis)} · GMV ${idr(a.gmv)}${a.nd < span ? `（TikTok 数据 ${a.nd}/${span} 天）` : ''}\n  系统订单 ${nf(b.ord)} · 签收率（发货后）${pct(b.signed, b.fin)}`,
    );
  }
  out.push(`漏斗详情：${APP}/orders/funnel`);
  return out.join('\n');
}

export async function creator(env: Env, arg: string) {
  const h = arg.replace(/^@/, '').trim().toLowerCase().split(/\s+/)[0];
  if (!h) return '要带账号，例：达人 lidyalidya253';
  const c = await env.DB.prepare('SELECT id, handle, nickname, follower_count FROM creators WHERE handle = ?').bind(h).first<{ id: number; handle: string; nickname: string | null; follower_count: number | null }>();
  const since = now() - 30 * 86400;
  const [collabs, vids, aff] = await env.DB.batch([
    env.DB.prepare(`SELECT stage, COUNT(*) AS n FROM kol_collabs WHERE creator_id = ? GROUP BY stage`).bind(c?.id ?? -1),
    env.DB.prepare(`SELECT COUNT(*) AS n, MAX(COALESCE(post_time, 0)) AS last FROM creator_videos WHERE username = ? AND kind = 'kol'`).bind(h),
    env.DB.prepare(
      `SELECT a.shop_id, COUNT(DISTINCT a.order_id) AS n FROM affiliate_orders a CROSS JOIN orders o ON o.shop_id = a.shop_id AND o.order_id = a.order_id
        WHERE LOWER(a.creator_username) = ? AND o.create_time >= ? GROUP BY a.shop_id`,
    ).bind(h, since),
  ]);
  const names = await shopNames(env);
  const v = (vids.results[0] ?? {}) as any;
  const affRows = aff.results as Array<{ shop_id: number; n: number }>;
  if (!c && !v.n && !affRows.length) return `系统里没有 @${h} 的记录（达人库、视频、带单都没有）。`;
  const STAGE: Record<string, string> = { draft: '草稿', list_review: '名单审核', negotiating: '谈判中', contract_review: '合同审核', contracted: '已签约', invited: '已邀约', content: '内容制作', published: '已发布', accepted: '已验收', closed: '已结束', rejected: '已拒绝', cancelled: '已取消' };
  const st = (collabs.results as Array<{ stage: string; n: number }>).map((r) => `${STAGE[r.stage] ?? r.stage} ${r.n}`).join('、');
  return [
    `@${h}${c?.nickname ? `（${c.nickname}）` : ''}${c?.follower_count ? ` · 粉丝 ${nf(c.follower_count)}` : ''}`,
    c ? `达人库：在${st ? ` · 合作：${st}` : ' · 还没有合作记录'}` : '达人库：不在',
    `挂我们商品的视频：${nf(v.n)} 条${v.last ? `（最近 ${hm(v.last)}）` : ''}`,
    `近 30 天带单：${affRows.length ? affRows.map((r) => `${names.get(r.shop_id)} ${nf(r.n)} 单`).join('、') : '没有'}`,
    `https://www.tiktok.com/@${h}`,
  ].join('\n');
}

export async function runCommand(env: Env, text: string): Promise<string> {
  const [cmd, arg] = parseCommand(text);
  switch (cmd) {
    case 'today':
      return daySummary(env, jakDay(0), '今天');
    case 'yday':
      return daySummary(env, jakDay(-1), '昨天');
    case 'videos':
      return newVideos(env, arg);
    case 'hot':
      return hotVideos(env);
    case 'trends':
      return trends(env);
    case 'product':
      return product(env, arg);
    case 'creator':
      return creator(env, arg);
    default:
      return HELP;
  }
}

// ===== 二期：按日期段查（给自然语言提问用，也可单独调用） =====
export const dayCount = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
const shiftDay = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
const chg = (cur: number, prev: number) => (prev ? `${cur >= prev ? '+' : ''}${(((cur - prev) / prev) * 100).toFixed(0)}%` : '—');

async function shopScope(env: Env, shop: number | null) {
  const names = await shopNames(env);
  const ids = shop && names.has(shop) ? [shop] : [...names.keys()];
  return { names, ids, ph: ids.map(() => '?').join(',') };
}

/** 期间汇总 + 和前一段同样长的期间对比（系统订单：含取消、买家实付；签收率按 FATE_SQL） */
export async function periodSummary(env: Env, from: string, to: string, shop: number | null) {
  const { names, ids, ph } = await shopScope(env, shop);
  const n = dayCount(from, to);
  const pFrom = shiftDay(from, -n);
  const pTo = shiftDay(from, -1);
  const q = (a: string, b: string) =>
    env.DB.prepare(
      `SELECT o.shop_id, COUNT(*) AS n, SUM(IFNULL(o.status, '') = 'CANCELLED') AS c, IFNULL(SUM(IFNULL(o.total_minor, 0)), 0) AS g,
              SUM(${FATE_SQL.delivered}) AS signed, SUM(${FIN}) AS fin, SUM(o.creator_username IS NOT NULL) AS aff
         FROM orders o WHERE o.shop_id IN (${ph}) AND o.order_type = 'sale' AND o.day BETWEEN ? AND ? GROUP BY o.shop_id`,
    ).bind(...ids, a, b);
  const [cur, prev] = await env.DB.batch([q(from, to), q(pFrom, pTo)]);
  type R = { shop_id: number; n: number; c: number; g: number; signed: number; fin: number; aff: number };
  const cm = new Map((cur.results as R[]).map((r) => [r.shop_id, r]));
  const pm = new Map((prev.results as R[]).map((r) => [r.shop_id, r]));
  const z: R = { shop_id: 0, n: 0, c: 0, g: 0, signed: 0, fin: 0, aff: 0 };
  const out = [`${from} ~ ${to}（${n} 天，系统订单，含取消，买家实付；对比前 ${n} 天 ${pFrom} ~ ${pTo}）`];
  for (const id of ids) {
    const r = cm.get(id) ?? z;
    const p = pm.get(id) ?? z;
    out.push(
      `【${names.get(id)}】订单 ${nf(r.n)}（${chg(r.n, p.n)}）· GMV ${idr(r.g)}（${chg(r.g, p.g)}）· 取消 ${nf(r.c)}（${pct(r.c, r.n)}）· 达人带单 ${nf(r.aff)} · 签收率（发货后）${pct(r.signed, r.fin)}`,
    );
  }
  if (to >= jakDay(-1)) out.push('最近一两天还有订单在发货 / 派送，签收率会继续变。');
  return out.join('\n');
}

/** 按天走势（最多 31 天） */
export async function dailyTrend(env: Env, from: string, to: string, shop: number | null) {
  const { names, ids, ph } = await shopScope(env, shop);
  if (dayCount(from, to) > 31) from = shiftDay(to, -30);
  const rows = (
    await env.DB.prepare(
      `SELECT o.day, o.shop_id, COUNT(*) AS n, IFNULL(SUM(IFNULL(o.total_minor, 0)), 0) AS g FROM orders o
        WHERE o.shop_id IN (${ph}) AND o.order_type = 'sale' AND o.day BETWEEN ? AND ? GROUP BY o.day, o.shop_id ORDER BY o.day`,
    ).bind(...ids, from, to).all<{ day: string; shop_id: number; n: number; g: number }>()
  ).results;
  const by = new Map<string, Map<number, { n: number; g: number }>>();
  for (const r of rows) (by.get(r.day) ?? by.set(r.day, new Map()).get(r.day)!).set(r.shop_id, r);
  const out = [`每天订单 / GMV（${from} ~ ${to}，系统订单，含取消）`];
  for (let d = from; d <= to; d = shiftDay(d, 1)) {
    const m = by.get(d);
    out.push(`${d.slice(5)} ` + ids.map((id) => `${ids.length > 1 ? `${names.get(id)} ` : ''}${nf(m?.get(id)?.n ?? 0)} 单 / ${idr(m?.get(id)?.g ?? 0)}`).join('｜'));
  }
  return out.join('\n');
}

/** 商品排行（系统订单明细：件数、商品 GMV = 明细实付、订单数） */
export async function topProducts(env: Env, from: string, to: string, shop: number | null, by: 'orders' | 'gmv' = 'orders', limit = 10) {
  const { names, ids, ph } = await shopScope(env, shop);
  limit = Math.max(1, Math.min(15, limit || 10));
  const rows = (
    await env.DB.prepare(
      `SELECT i.shop_id, i.product_id, MAX(i.product_name) AS name, COUNT(DISTINCT o.order_id) AS ord, COUNT(*) AS units, SUM(IFNULL(i.sale_price_minor, 0)) AS sales,
              SUM(${FATE_SQL.preCancel}) AS cancel
         FROM orders o CROSS JOIN order_items i ON i.shop_id = o.shop_id AND i.order_id = o.order_id
        WHERE o.shop_id IN (${ph}) AND o.order_type = 'sale' AND o.day BETWEEN ? AND ?
        GROUP BY i.shop_id, i.product_id ORDER BY ${by === 'gmv' ? 'sales' : 'ord'} DESC LIMIT ?`,
    ).bind(...ids, from, to, limit).all<{ shop_id: number; product_id: string; name: string; ord: number; units: number; sales: number; cancel: number }>()
  ).results;
  if (!rows.length) return `${from} ~ ${to} 没有订单。`;
  return [
    `商品排行（${from} ~ ${to}，按${by === 'gmv' ? '商品 GMV' : '订单数'}，系统订单，含取消）`,
    ...rows.map((r, k) => `${k + 1}. ${ids.length > 1 ? `${names.get(r.shop_id)}·` : ''}${String(r.name ?? r.product_id).slice(0, 40)}：${nf(r.ord)} 单 · ${nf(r.units)} 件 · ${idr(r.sales)} · 发货前取消 ${nf(r.cancel)} 件`),
    `详情：${APP}/orders`,
  ].join('\n');
}

/** 达人带单排行（订单上的达人归因） */
export async function topCreators(env: Env, from: string, to: string, shop: number | null, limit = 10) {
  const { names, ids, ph } = await shopScope(env, shop);
  limit = Math.max(1, Math.min(15, limit || 10));
  const rows = (
    await env.DB.prepare(
      `SELECT LOWER(o.creator_username) AS h, COUNT(*) AS n, IFNULL(SUM(IFNULL(o.total_minor, 0)), 0) AS g, SUM(${FATE_SQL.preCancel}) AS c,
              GROUP_CONCAT(DISTINCT o.shop_id) AS shops
         FROM orders o WHERE o.shop_id IN (${ph}) AND o.order_type = 'sale' AND o.day BETWEEN ? AND ? AND o.creator_username IS NOT NULL
        GROUP BY 1 ORDER BY g DESC LIMIT ?`,
    ).bind(...ids, from, to, limit).all<{ h: string; n: number; g: number; c: number; shops: string }>()
  ).results;
  if (!rows.length) return `${from} ~ ${to} 没有达人带的单。`;
  return [
    `达人带单排行（${from} ~ ${to}，按 GMV，系统订单，含取消）`,
    ...rows.map((r, k) => `${k + 1}. @${r.h}${ids.length > 1 ? `（${String(r.shops).split(',').map((x) => names.get(Number(x))).join('/')}）` : ''}：${nf(r.n)} 单 · ${idr(r.g)} · 发货前取消 ${nf(r.c)}`),
    `详情：${APP}/orders/insights`,
  ].join('\n');
}
