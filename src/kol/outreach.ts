// 批量触达：达人广场全条件筛选 → 批量定向邀约 / 批量私信。
// 规则（用户确认 2026-11-27）：发起人核对名单和内容后确认一次，整批进队列；TikTok 写接口不自动重试；
// 发之前去掉已有同商品邀约（冲突检查）和近期已触达的达人；私信每店每天有上限（设置可调）。
import { rememberAvatars } from './avatars';
import { alert } from '../ops/alerts';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, getSetting, inShopScope } from '../lib/db';
import { loadShopCtx, TtsError, ttsCall } from '../lib/tts';
import { amountIdr, usdIdr } from '../lib/fx';
import type { MarketCreator } from './tiktok';
import { skipRestricted } from './identity';
import { openConversation, sendMessage } from './messages';
import { checkpoint, claim, finishBatch, parts, recoverInterrupted, settle, uncertain } from './outreach_delivery';
import { KolError } from './service';

export const AGE_RANGES = ['AGE_RANGE_18_24', 'AGE_RANGE_25_34', 'AGE_RANGE_35_44', 'AGE_RANGE_45_54', 'AGE_RANGE_55_AND_ABOVE'] as const;
export const GMV_RANGES = ['GMV_RANGE_0_100', 'GMV_RANGE_100_1000', 'GMV_RANGE_1000_10000', 'GMV_RANGE_10000_AND_ABOVE'] as const;
export const UNITS_RANGES = ['UNITS_SOLD_RANGE_0_10', 'UNITS_SOLD_RANGE_10_100', 'UNITS_SOLD_RANGE_100_1000', 'UNITS_SOLD_RANGE_1000_AND_ABOVE'] as const;
export const COMMISSION = ['LESS_THAN_20%', 'LESS_THAN_15%', 'LESS_THAN_10%', 'LESS_THAN_5%'] as const;
export const POST_RATE = ['OK', 'GOOD', 'BETTER'] as const;
export const DM_CAP_DEFAULT = 4000;

/** 页面表单里的全部筛选条件（字符串，原样留档） */
export type Filters = Record<string, string | string[]>;
const one = (f: Filters, k: string) => {
  const v = f[k];
  return (Array.isArray(v) ? v[0] : v ?? '').toString().trim();
};
const many = (f: Filters, k: string) => (Array.isArray(f[k]) ? (f[k] as string[]) : f[k] ? [String(f[k])] : []).map((x) => x.trim()).filter(Boolean);
const num = (s: string) => (s !== '' && Number.isFinite(Number(s)) ? Number(s) : null);

/** 表单 → 达人广场搜索请求体（只放 TikTok 支持的条件） */
export function searchBody(f: Filters) {
  const b: Record<string, any> = {};
  if (one(f, 'keyword')) b.keyword = one(f, 'keyword');
  const fd: Record<string, any> = {};
  const ages = many(f, 'ages').filter((a) => (AGE_RANGES as readonly string[]).includes(a));
  if (ages.length) fd.age_ranges = ages;
  const fmin = num(one(f, 'fmin'));
  const fmax = num(one(f, 'fmax'));
  if (fmin != null || fmax != null) fd.count_range = { count_ge: fmin ?? 0, count_le: fmax ?? -1 };
  const g = one(f, 'gender');
  if (g === 'MALE' || g === 'FEMALE') fd.gender_distribution = { gender: g, percentage_ge: Math.round((num(one(f, 'gender_pct')) ?? 50) * 100) };
  if (Object.keys(fd).length) b.follower_demographics = fd;
  const gmv = many(f, 'gmv').filter((x) => (GMV_RANGES as readonly string[]).includes(x));
  if (gmv.length) b.gmv_ranges = gmv;
  const units = many(f, 'units').filter((x) => (UNITS_RANGES as readonly string[]).includes(x));
  if (units.length) b.units_sold_ranges = units;
  const cat = one(f, 'cat');
  if (/^\d+$/.test(cat)) {
    const subs = many(f, 'subcat').filter((x) => /^\d+$/.test(x));
    b.category = [{ parent_category_id: cat, ...(subs.length ? { child_category_id_list: subs } : {}) }];
  }
  const cp: Record<string, string> = {};
  const views = num(one(f, 'views'));
  if (views != null) cp[one(f, 'views_kind') === 'shoppable' ? 'avg_shoppable_video_views' : 'avg_video_views'] = String(Math.min(100000, Math.max(0, Math.round(views))));
  const er = num(one(f, 'er'));
  if (er != null) cp[one(f, 'er_kind') === 'shoppable' ? 'avg_shopable_engagement_rate' : 'avg_engagement_rate'] = String(Math.min(20, Math.max(0, Math.round(er))));
  const live = num(one(f, 'live'));
  if (live != null) cp[one(f, 'live_kind') === 'shoppable' ? 'avg_shoppable_live_avg_viewers_ge' : 'avg_live_avg_viewers_ge'] = String(Math.min(100000, Math.max(0, Math.round(live))));
  if (Object.keys(cp).length) b.content_performance = cp;
  const ad: Record<string, any> = {};
  if ((COMMISSION as readonly string[]).includes(one(f, 'commission'))) ad.avg_commission_rate = one(f, 'commission');
  if ((POST_RATE as readonly string[]).includes(one(f, 'post_rate'))) ad.post_rate = one(f, 'post_rate');
  if (one(f, 'agency') === 'AGENCY_MANAGED' || one(f, 'agency') === 'INDEPENDENT') ad.creator_agency_staus = one(f, 'agency');
  if (one(f, 'fast') === '1') ad.is_fast_growing = true;
  if (one(f, 'not_invited') === '1') ad.not_invited_l90_days = true;
  if (Object.keys(ad).length) b.affiliate_data = ad;
  const adv: Record<string, any> = {};
  const content = many(f, 'content').filter((x) => x === 'VIDEO' || x === 'LIVE');
  if (content.length) adv.content_preference_type = content;
  const opts: any[] = [];
  for (const [field, type] of [
    ['lang', 'OPTION_LANGUAGE'],
    ['vpro', 'OPTION_VERTICAL_PRO'],
    ['clevel', 'OPTION_CREATOR_LEVEL'],
  ] as const) {
    const ids = many(f, field).filter((x) => /^[\w-]{1,40}$/.test(x));
    if (ids.length) opts.push({ option_type: type, options: ids.map((id) => ({ id })) });
  }
  if (opts.length) adv.option_list = opts;
  if (/^[\w-]{1,20}$/.test(one(f, 'sorter'))) adv.sorter_algorithm_id = one(f, 'sorter');
  if (Object.keys(adv).length) b.advanced_filters = adv;
  return b;
}

/** 系统自己再按精确数值筛一遍（TikTok 的 GMV 只有美元区间；这里的金额条件按印尼盾填，换算后比较） */
export function localPass(f: Filters, x: MarketCreator, rate: number) {
  const amt = (o?: { currency?: string; amount?: string }) => amountIdr(o, rate);
  const checks: Array<[string, number | null]> = [
    ['gmv_min', amt(x.gmv)],
    ['vgmv_min', amt(x.video_gmv)],
    ['lgmv_min', amt(x.live_gmv)],
    ['avgv_min', x.avg_ec_video_view_count ?? null],
    ['liveuv_min', x.avg_ec_live_uv ?? null],
  ];
  for (const [k, v] of checks) {
    const min = num(one(f, k));
    if (min != null && (v == null || v < min)) return false;
  }
  const lv = x.creator_profile?.creator_level ?? null;
  const lmin = num(one(f, 'lvl_min'));
  const lmax = num(one(f, 'lvl_max'));
  if (lmin != null && (lv == null || lv < lmin)) return false;
  if (lmax != null && (lv == null || lv > lmax)) return false;
  if (one(f, 'no_mcn') === '1' && x.creator_profile?.creator_bind_mcn_name) return false;
  if (one(f, 'new_only') === '1' && x.creator_profile?.has_collaborated) return false;
  return true;
}

export async function searchPage(env: Env, shopId: number, f: Filters, pageToken?: string, searchKey?: string, snapshotRate?: number) {
  const ctx = await loadShopCtx(env, shopId);
  const body = searchBody(f);
  if (searchKey) body.search_key = searchKey;
  // 同样的条件和页在 10 分钟内直接用缓存（来回翻页、重复点筛选不再调 TikTok）
  const ck = `mkt:${shopId}:${await hashText(JSON.stringify({ body, pageToken: pageToken ?? '' }))}`;
  const hit = await env.DB.prepare('SELECT body FROM api_cache WHERE key = ? AND at > ?').bind(ck, Math.floor(Date.now() / 1000) - 600).first<{ body: string }>();
  let d: { creators?: MarketCreator[]; next_page_token?: string; search_key?: string };
  if (hit) d = JSON.parse(hit.body);
  else {
    // 人在页面上等：多重试几次（指数退避，最长约 20 秒）
    d = await ttsCall(env, ctx, '/affiliate_seller/202608/marketplace_creators/search', { method: 'POST', query: { page_size: 20, page_token: pageToken }, body, retries: 5 });
    await env.DB.prepare('INSERT INTO api_cache (key, body, at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body, at = excluded.at')
      .bind(ck, JSON.stringify(d), Math.floor(Date.now() / 1000))
      .run();
  }
  const all = d.creators ?? [];
  if(!hit) await rememberAvatars(env,shopId,all,'market');
  const rate = snapshotRate ?? await usdIdr(env);
  return { rate, creators: all.filter((x) => localPass(f, x, rate)), scanned: all.length, next: d.next_page_token || undefined, searchKey: d.search_key };
}

/** 按筛选条件翻页拉，直到凑够 max 个或扫了 maxPages 页 */
/** skip：已知不用再找的达人（本系统邀约过这些商品 / 近期触达过），翻页时直接略过、不占名额，好往后找新人 */
export async function collectAll(env: Env, shopId: number, f: Filters, max: number, deadlineMs: number, skip?: Set<string>) {
  const rate = await usdIdr(env); // 同一批次的各页使用同一换算标准。
  const out: MarketCreator[] = [];
  let token: string | undefined;
  let key: string | undefined;
  let pages = 0;
  let scanned = 0;
  do {
    if (pages) await new Promise((res) => setTimeout(res, 400)); // 翻页之间留点间隔，别一口气打满额度
    let r;
    try {
      r = await searchPage(env, shopId, f, token, key, rate);
    } catch (e) {
      // 翻到一半被限流：已经拿到的先用上
      if (e instanceof TtsError && e.isRateLimited && out.length) return { creators: out.slice(0, max), scanned, more: true, limited: true };
      throw e;
    }
    out.push(...(skip ? r.creators.filter((c) => !skip.has(String(c.creator_open_id ?? ''))) : r.creators));
    scanned += r.scanned;
    token = r.next;
    key = r.searchKey;
    pages++;
  } while (token && out.length < max && pages < 40 && Date.now() < deadlineMs);
  return { creators: out.slice(0, max), scanned, more: !!token };
}

// ---------- 字典缓存 ----------
async function cached<T>(env: Env, key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const r = await env.DB.prepare('SELECT body, at FROM api_cache WHERE key = ?').bind(key).first<{ body: string; at: number }>();
  if (r && now() - r.at < ttl) return JSON.parse(r.body);
  try {
    const v = await load();
    await env.DB.prepare('INSERT OR REPLACE INTO api_cache (key, body, at) VALUES (?, ?, ?)').bind(key, JSON.stringify(v), now()).run();
    return v;
  } catch (e) {
    if (r) return JSON.parse(r.body); // 取新的失败就用旧的
    throw e;
  }
}

export interface FilterOptions {
  langs: Array<{ id: string; name: string }>;
  vpro: Array<{ id: string; name: string }>;
  levels: Array<{ id: string; name: string }>;
  sorters: Array<{ id: string; name: string }>;
}
export function filterOptions(env: Env, shopId: number): Promise<FilterOptions> {
  return cached(env, `market_filters:${shopId}`, 86400, async () => {
    const ctx = await loadShopCtx(env, shopId);
    const d = await ttsCall<any>(env, ctx, '/affiliate_seller/202608/marketplace_creators/search/filter', {
      method: 'POST',
      body: { options: ['OPTION_LANGUAGE', 'OPTION_VERTICAL_PRO', 'OPTION_CREATOR_LEVEL', 'OPTION_SORTER'].map((option_type) => ({ option_type })) },
    });
    const data = d?.data ?? d ?? {};
    const of = (t: string) =>
      ((data.option_list ?? []).find((o: any) => o.option_type === t)?.options ?? []).map((o: any) => ({ id: String(o.id), name: String(o.name ?? o.id) }));
    return { langs: of('OPTION_LANGUAGE'), vpro: of('OPTION_VERTICAL_PRO'), levels: of('OPTION_CREATOR_LEVEL'), sorters: (data.sorters ?? []).map((s: any) => ({ id: String(s.algorithm_id), name: String(s.name) })) };
  });
}

export interface Cat {
  id: string;
  name: string;
  children: Array<{ id: string; name: string }>;
}
export function categoryTree(env: Env, shopId: number): Promise<Cat[]> {
  return cached(env, `categories:${shopId}`, 7 * 86400, async () => {
    const ctx = await loadShopCtx(env, shopId);
    const d = await ttsCall<any>(env, ctx, '/product/202309/categories', {});
    const cats: any[] = d?.categories ?? [];
    const top = cats.filter((c) => String(c.parent_id) === '0');
    return top.map((t) => ({
      id: String(t.id),
      name: String(t.local_name ?? t.id),
      children: cats.filter((c) => String(c.parent_id) === String(t.id)).map((c) => ({ id: String(c.id), name: String(c.local_name ?? c.id) })),
    }));
  });
}

// ---------- 批次 ----------
export const canOutreach = (u: SessionUser) => ['admin', 'supervisor', 'bd'].includes(u.role);

export async function addToBatch(env: Env, u: SessionUser, o: { shopId: number; batchId?: number; kind?: 'invite' | 'dm'; filters: Filters; creators: MarketCreator[] }) {
  if (!canOutreach(u)) throw new KolError('只有管理员、电商主管和 BD 能发起批量触达');
  let id = o.batchId;
  if (id) {
    const b = await env.DB.prepare('SELECT shop_id, status, created_by FROM outreach_batches WHERE id = ?').bind(id).first<{ shop_id: number; status: string; created_by: number }>();
    if (!b || b.status !== 'draft' || b.created_by !== u.id) throw new KolError('只能往自己的草稿批次里加');
    if (b.shop_id !== o.shopId) throw new KolError('批次和搜索用的不是同一个店铺');
  } else {
    const kind = o.kind === 'dm' ? 'dm' : 'invite';
    const d = new Date((now() + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
    const r = await env.DB.prepare(`INSERT INTO outreach_batches (shop_id, kind, name, filters_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(o.shopId, kind, `${kind === 'dm' ? '批量私信' : '批量邀约'} ${d}`, JSON.stringify(o.filters), u.id, now())
      .run();
    id = Number(r.meta.last_row_id);
  }
  const rows = o.creators.filter((c) => c.creator_open_id && c.username);
  const rate = await usdIdr(env);
  for (let i = 0; i < rows.length; i += 50)
    await env.DB.batch(
      rows.slice(i, i + 50).map((c) =>
        env.DB.prepare(`INSERT OR IGNORE INTO outreach_items (batch_id, open_id, handle, nickname, followers, gmv, level) SELECT ?1,?2,?3,?4,?5,?6,?7 WHERE EXISTS (SELECT 1 FROM outreach_batches WHERE id=?1 AND status='draft')`).bind(
          id,
          c.creator_open_id,
          c.username.toLowerCase(),
          c.nickname ?? null,
          c.follower_count ?? null,
          c.gmv?.amount != null ? `IDR ${Math.round(amountIdr(c.gmv, rate) ?? 0).toLocaleString('en-US')}` : null,
          c.creator_profile?.creator_level ?? null,
        ),
      ),
    );
  return id!;
}

export interface InviteParams {
  // rate = 标准佣金，ads_rate = 广告佣金（Shop Ads，只算广告带来的订单，可不填）；单位 0.01%（1000 = 10%）
  products: Array<{ id: string; rate: number; ads_rate?: number }>;
  message: string;
  days: number;
  free_sample: boolean;
  sample_exempt: boolean;
}
import { sealBatch } from './outreach_history';

export interface DmParams {
  template: string;
  product_card?: string;
  invite_from?: number; // 配套私信：附上这个邀约批次里发给该达人的定向邀约卡片
}

/** 发送前检查：近 N 天系统已触达过的、和同商品已有邀约冲突的，标记跳过 */
export async function precheck(env: Env, batchId: number) {
  const b = await env.DB.prepare('SELECT * FROM outreach_batches WHERE id = ?').bind(batchId).first<any>();
  if (!b || b.status !== 'draft') throw new KolError('批次不存在');
  const days = Number((await getSetting(env, 'outreach_recent_days')) ?? 14) || 14;
  // 先把之前检查留下的跳过恢复成待发，重新判断
  await env.DB.prepare(`UPDATE outreach_items SET status = 'pending', reason = NULL WHERE batch_id = ?1 AND status = 'skipped' AND EXISTS (SELECT 1 FROM outreach_batches WHERE id=?1 AND status='draft')`).bind(batchId).run();
  await env.DB.prepare(
    `UPDATE outreach_items SET status = 'skipped', reason = ?2
      WHERE batch_id = ?1 AND status = 'pending' AND EXISTS (SELECT 1 FROM outreach_batches WHERE id=?1 AND status='draft') AND open_id IN (
        SELECT i.open_id FROM outreach_items i JOIN outreach_batches x ON x.id = i.batch_id
         WHERE i.batch_id != ?1 AND x.kind = ?3 AND x.shop_id = ?4 AND ((i.status='sent' AND i.sent_at>=?5) OR i.status IN ('sending','unknown','partial') OR (i.status='pending' AND x.status IN ('queued','running','paused'))))`,
  )
    .bind(batchId, `${days} 天内已${b.kind === 'dm' ? '私信' : '邀约'}过`, b.kind, b.shop_id, now() - days * 86400)
    .run();
  await skipRestricted(env,batchId);
  let conflicts = 0;
  if (b.kind === 'invite') {
    const p: InviteParams | null = b.params_json ? JSON.parse(b.params_json) : null;
    if (p?.products.length) {
      const ids = (await env.DB.prepare(`SELECT open_id FROM outreach_items WHERE batch_id = ? AND status = 'pending'`).bind(batchId).all<{ open_id: string }>()).results.map((r) => r.open_id);
      const ctx = await loadShopCtx(env, b.shop_id);
      const bad = new Map<string, string[]>();
      for (let i = 0; i < ids.length; i += 50) {
        const d = await ttsCall<any>(env, ctx, '/affiliate_seller/202605/target_collaborations/conflicts/check', {
          method: 'POST',
          body: { creator_open_id_list: ids.slice(i, i + 50), product_id_list: p.products.map((x) => x.id) },
        });
        for (const c of d?.conflict_items ?? []) bad.set(String(c.creator_open_id), [...(bad.get(String(c.creator_open_id)) ?? []), String(c.product_id)]);
      }
      for (const [oid, prods] of bad) {
        await env.DB.prepare(`UPDATE outreach_items SET status = 'skipped', reason = ? WHERE batch_id = ? AND open_id = ? AND status='pending' AND EXISTS (SELECT 1 FROM outreach_batches WHERE id=?2 AND status='draft')`)
          .bind(`已有这些商品的定向邀约：${prods.join(', ')}`, batchId, oid)
          .run();
        conflicts++;
      }
    }
  }
  return { conflicts };
}

export async function confirmBatch(env: Env, u: SessionUser, batchId: number, slot?: number) {
  const b = await env.DB.prepare('SELECT * FROM outreach_batches WHERE id = ?').bind(batchId).first<any>();
  if (!b || b.created_by !== u.id || !canOutreach(u) || !inShopScope(u.shop_scope, b.shop_id)) throw new KolError('只有发起人能确认');
  if (b.status !== 'draft') throw new KolError('这个批次已经确认过了');
  if (!b.params_json) throw new KolError('还没有填邀约内容 / 私信内容');
  await sealBatch(env,b);
  if (b.kind === 'invite') {
    const p: InviteParams = JSON.parse(b.params_json);
    if (!p.products.length) throw new KolError('请至少选一个商品并填佣金');
    if (!(await getSetting(env, 'kol_contact'))) throw new KolError('请管理员先在「系统设置」填写邀约联系方式（WhatsApp 或邮箱）');
  }
  const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM outreach_items WHERE batch_id = ? AND status = 'pending'`).bind(batchId).first<{ n: number }>();
  if (!n?.n) throw new KolError('没有要发送的达人');
  // 名额检查与确认在同一条 SQL 内完成。并发模板、不同批次进入发送队列时再次按店铺排重。
  const t = now();
  const day = Math.floor((t + 25200) / 86400) * 86400 - 25200;
  const cap = Number(await getSetting(env, 'outreach_auto_daily_cap')) || AUTO_CAP_DEFAULT;
  const recent = Number(await getSetting(env, 'outreach_recent_days')) || 14;
  const auto = slot == null ? 'AND auto_tpl IS NULL' : `AND EXISTS (SELECT 1 FROM outreach_templates a JOIN users u ON u.id=a.auto_by
         WHERE a.id=outreach_batches.auto_tpl AND a.auto_on=1 AND a.last_auto_at=?10 AND a.auto_by=?1 AND a.shop_id=?5
         AND a.params_json=?11 AND a.filters_json=?12 AND COALESCE(trim(a.dm_text),'')=COALESCE(outreach_batches.followup_dm,'')
         AND u.active=1 AND COALESCE(u.role_ext,u.role) IN ('admin','supervisor')
         AND (u.shop_scope='*' OR instr(','||replace(u.shop_scope,' ','')||',',','||a.shop_id||',')>0))
       AND NOT EXISTS (SELECT 1 FROM settings WHERE key='outreach_auto_paused' AND value='1')
       AND (SELECT COUNT(*) FROM outreach_batches x JOIN outreach_items i ON i.batch_id=x.id
         WHERE x.shop_id=?5 AND x.kind='invite' AND x.auto_tpl IS NOT NULL AND x.id!=?3 AND x.status!='draft'
         AND (x.created_at>=?13 OR i.sent_at>=?13 OR i.status IN ('sending','pending'))
         AND (i.status IN ('sent','unknown','sending') OR (i.status='pending' AND x.status IN ('queued','running','paused')))) + ?7 <= ?14`;
  // 在一笔事务内先经过版本触发器，再把本次确认的批次交给新队列。旧版只认 running。
  const confirm = () => env.DB.batch([env.DB.prepare(`UPDATE outreach_batches SET status='running', confirmed_by=?1, confirmed_at=?2
    WHERE id=?3 AND status='draft' AND params_json=?4 AND shop_id=?5 AND kind=?6
      AND (SELECT COUNT(*) FROM outreach_items WHERE batch_id=?3 AND status='pending')=?7
      AND NOT EXISTS (SELECT 1 FROM outreach_items i JOIN outreach_items j ON j.open_id=i.open_id
        JOIN outreach_batches x ON x.id=j.batch_id
        WHERE i.batch_id=?3 AND i.status='pending' AND x.id!=?3 AND x.shop_id=?5 AND x.kind=?6 AND (
          (x.status IN ('queued','running','paused') AND j.status='pending') OR j.status IN ('sending','unknown','partial')
          OR ((j.status='sent' OR (j.status='skipped' AND j.sent_parts>0)) AND (j.sent_at>=?8 OR (?9 AND EXISTS (
            SELECT 1 FROM json_each(x.params_json,'$.products') old JOIN json_each(?4,'$.products') cur
            ON json_extract(old.value,'$.id')=json_extract(cur.value,'$.id')))))))
      ${auto} AND filters_json IS ? AND followup_dm IS ? AND name=? AND auto_tpl IS ?`)
    .bind(u.id,t,batchId,b.params_json,b.shop_id,b.kind,n.n,t-recent*86400,b.kind==='invite'?1:0,
      ...(slot == null ? [] : [slot,b.params_json,b.filters_json,day,cap]), b.filters_json,b.followup_dm,b.name,b.auto_tpl),
    env.DB.prepare("UPDATE outreach_batches SET status='queued' WHERE id=? AND status='running' AND changes()=1").bind(batchId),
  ]);
  const [r, queued] = await confirm().catch(async error => {
    // 极窄窗口内，读草稿以后、提交以前恰好应用了 0081。只重试被触发器回滚的本地确认。
    if ('version_key' in b || !String(error).includes('outreach version changed')) throw error;
    await sealBatch(env,{...b,version_key:null,origin_kind:null,origin_tpl:null});
    return confirm();
  });
  if (!r.meta.changes || !queued.meta.changes) throw new KolError('批次已变化、存在重复触达或已到上限，请重新检查');
  await audit(env, { actor_type: 'user', actor_id: u.id, action: `kol.outreach.${b.kind}.confirm`, target: String(batchId), shop_id: b.shop_id, after: { count: n.n, params: JSON.parse(b.params_json) } });
  return n.n;
}

const render = (tpl: string, it: { handle: string; nickname: string | null }) => tpl.replace(/\{name\}/g, it.nickname || it.handle).replace(/\{handle\}/g, `@${it.handle}`);

/** 后台发送：确认后马上跑一段，之后每 10 分钟接着跑，直到发完 */
export async function runBatches(env: Env, budgetMs = 20_000) {
  const deadline = Date.now() + budgetMs;
  await recoverInterrupted(env);
  const batches = (await env.DB.prepare(`SELECT * FROM outreach_batches b WHERE status='queued'
    AND (EXISTS (SELECT 1 FROM outreach_items WHERE batch_id=b.id AND status='pending')
      OR NOT EXISTS (SELECT 1 FROM outreach_items WHERE batch_id=b.id AND status IN ('unknown','partial','sending')))
    ORDER BY id`).all<any>()).results;
  for (const b of batches) {
    if (Date.now() > deadline) return;
    if (b.auto_tpl && (await getSetting(env,'outreach_auto_paused'))==='1') continue;
    // 一家店授权出错时只停它自己的批次，另一家照常发；中断的收件人仍按原规则核实，不自动重发
    try {
      if (b.kind === 'invite') await runInvite(env, b, deadline);
      else await runDm(env, b, deadline);
      await finishBatch(env, b.id);
    } catch (e) {
      console.warn('[outreach]', b.id, b.shop_id, e instanceof TtsError ? e.code : 'failed');
    }
  }
}

export async function startFollowupDm(env: Env, b: {id:number}) {
  return finishBatch(env, b.id);
}

/** 定向邀约接口的商品项：标准佣金 target_commission_rate，广告佣金 shop_ads_commission_rate（没填就不传，广告订单按开放合作的广告佣金或本邀约的标准佣金） */
export const inviteProduct = (x: { id: string; rate: number; ads_rate?: number }) => ({
  id: x.id,
  target_commission_rate: x.rate,
  ...(x.ads_rate ? { shop_ads_commission_rate: x.ads_rate } : {}),
});

const INVITE_GAP_MS = 4000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 16024040 Resource Conflict：invitation 和 active edit lock 冲突，说明上一个邀约还在处理，不是数据问题，过几秒能发 */
export const isEditLock = (code: number) => code === 16024040;

async function runInvite(env: Env, b: any, deadline: number) {
  await skipRestricted(env,b.id);
  const p: InviteParams = JSON.parse(b.params_json);
  const contact = (await getSetting(env, 'kol_contact')) ?? '';
  const ctx = await loadShopCtx(env, b.shop_id);
  let locks = 0;
  let sentOnce = false;
  while (Date.now() < deadline) {
    // 连着建邀约太快 TikTok 会报 16024040（编辑锁冲突），每组之间隔几秒
    if (sentOnce) {
      if (Date.now() + INVITE_GAP_MS + 5000 > deadline) return;
      await sleep(INVITE_GAP_MS);
    }
    // 同一次邀约只放同一等级的达人（TikTok 按等级分配额）
    const group = await claim(env, b.id, 'invite');
    if (!group.length) return;
    const items = group.map(r => r.open_id);
    const body = {
      name: `MG-batch${b.id}-${now()}`.slice(0, 50),
      message: p.message || undefined,
      end_time: String(now() + Math.max(1, Math.min(180, p.days)) * 86400),
      products: p.products.map(inviteProduct),
      creator_user_open_ids: items,
      seller_contact_info: contact.includes('@') ? { email: contact } : { whatsapp: contact },
      // 兼容历史模板字段，执行时不允许免审跳过 TZ。
      free_sample_rule: { has_free_sample: p.free_sample, is_sample_approval_exempt: false },
    };
    try {
      sentOnce = true;
      const d = await ttsCall<any>(env, ctx, '/affiliate_seller/202508/target_collaborations', { method: 'POST', body, retries: 0 });
      locks = 0;
      const raw = d?.target_collaboration?.id;
      const id = (typeof raw==='string' || Number.isSafeInteger(raw)) && /^\d{6,30}$/.test(String(raw)) ? String(raw) : null;
      const invalid = new Set<string>((d?.invalid_open_id_list ?? []).map(String));
      const ok = group.filter(row => !invalid.has(row.open_id));
      await settle(env, b.id, ok, id ? 'sent' : 'unknown', null, id ?? undefined);
      await settle(env, b.id, group.filter(row => invalid.has(row.open_id)), 'failed', '达人 ID 无效');
      await audit(env, { actor_type: 'system', actor_id: b.confirmed_by, action: 'kol.outreach.invite.send', target: String(b.id),
        shop_id: b.shop_id, after: { target_collab_id: id, count: ok.length } });
    } catch (e) {
      const code = e instanceof TtsError ? e.code : 0;
      if ((e instanceof TtsError && e.isRateLimited) || isEditLock(code)) {
        await settle(env, b.id, group, 'pending');
        if (isEditLock(code) && ++locks < 3) continue;
        return;
      }
      if (uncertain(e)) {
        await settle(env, b.id, group, 'unknown');
        return;
      }
      const why =
        code === 16024049 || code === 16024019
          ? '这个等级本周邀约配额用完了，周日刷新'
          : code === 16024021
            ? '有达人超过粉丝数上限'
            : code === 16024016
              ? '有达人已绑定其他店铺'
              : code === 16024006
                ? '不能邀约自己的官方号'
                : String((e as Error).message).slice(0, 200);
      await settle(env, b.id, group, code === 16024049 || code === 16024019 ? 'skipped' : 'failed', why);
    }
  }
}

async function runDm(env: Env, b: any, deadline: number) {
  await skipRestricted(env,b.id);
  const p: DmParams = JSON.parse(b.params_json);
  // TikTok 私信接口每店每天 10,000 次调用，一条私信要 2 次（开会话 + 发送），默认 4,000 条，给收件箱同步留余量
  const cap = Math.min(4800, Number((await getSetting(env, 'outreach_dm_daily_cap')) ?? DM_CAP_DEFAULT) || DM_CAP_DEFAULT);
  const user = { id: b.confirmed_by } as SessionUser;
  while (Date.now() < deadline) {
    const [it] = await claim(env, b.id, 'dm', cap);
    if (!it) return;
    try {
      const conv = it.ref_id || await openConversation(env, b.shop_id, it.open_id);
      const send = async (part: 'text'|'product'|'card', value: string) => {
        if (it.sent_parts & parts[part]) return true;
        if (!await checkpoint(env, b.id, it, part, conv, it.sent_parts)) return false;
        const type = part === 'text' ? 'TEXT' : part === 'product' ? 'PRODUCT_CARD' : 'TARGET_COLLABORATION_CARD';
        await sendMessage(env, user, b.shop_id, conv, type, value);
        return checkpoint(env, b.id, it, part, conv, it.sent_parts | parts[part]);
      };
      if (!await send('text', render(p.template, it))) return;
      if (p.product_card && !await send('product', p.product_card)) return;
      if (p.invite_from && !(it.sent_parts & parts.card)) {
        const inv = await env.DB.prepare(`SELECT i.ref_id FROM outreach_items i JOIN outreach_batches x ON x.id=i.batch_id
          WHERE i.batch_id=? AND i.open_id=? AND i.status='sent' AND x.shop_id=? AND x.kind='invite'`)
          .bind(p.invite_from, it.open_id, b.shop_id).first<{ ref_id: string | null }>();
        if (!await send('card', inv?.ref_id ?? '')) return;
      }
      await settle(env,b.id,[it],'sent',null,conv);
    } catch (e) {
      if (e instanceof TtsError && e.isRateLimited) {
        await settle(env,b.id,[it],'pending');
        return;
      }
      const code = e instanceof TtsError ? e.code : 0;
      const limited = code === 16030100 || code === 16032001;
      const status = uncertain(e) ? 'unknown' : it.sent_parts ? 'partial' : limited ? 'skipped' : 'failed';
      await settle(env,b.id,[it],status,code ? `TikTok ${code}` : null);
    }
    if (Date.now() + 1200 >= deadline) return;
    await sleep(1200);
  }
}

async function hashText(t: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- 模板 ----------
export interface OutreachTemplate {
  id: number;
  shop_id: number;
  kind: 'invite' | 'dm';
  name: string;
  filters_json: string;
  params_json: string;
  max_creators: number;
  created_by: number;
}

export const TPL_COUNTS = [20, 50, 100, 200] as const;
const okCount = (n: number) => ((TPL_COUNTS as readonly number[]).includes(n) ? n : 50);

/** 存模板：店铺 + 筛选条件 + 内容 + 每次邀约几个 */
export async function saveTemplateRaw(env: Env, u: SessionUser, o: { shopId: number; kind: 'invite' | 'dm'; name: string; filters: Filters; params: InviteParams | DmParams; max: number; from?: string; dm?: string | null }) {
  if (!canOutreach(u)) throw new KolError('只有管理员、电商主管和 BD 能发起批量触达');
  if (o.kind === 'invite' && !(o.params as InviteParams).products.length) throw new KolError('请至少选一个商品并填佣金');
  const nm = o.name.trim().slice(0, 60);
  if (!nm) throw new KolError('模板名称不能为空');
  const r = await env.DB.prepare(
    `INSERT INTO outreach_templates (shop_id, kind, name, filters_json, params_json, max_creators, created_by, created_at, updated_at, dm_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(o.shopId, o.kind, nm, JSON.stringify(o.filters), JSON.stringify(o.params), okCount(o.max), u.id, now(), now(), o.dm?.trim().slice(0, 1000) || null)
    .run();
  const id = Number(r.meta.last_row_id);
  await audit(env, { actor_type: 'user', actor_id: u.id, action: 'kol.outreach.template.save', target: String(id), shop_id: o.shopId, after: { from: o.from ?? null, name: nm } });
  return id;
}

/** 从一个批次存成模板（批次必须已填好内容） */
export async function saveTemplate(env: Env, u: SessionUser, batchId: number, name: string, max: number) {
  const b = await env.DB.prepare('SELECT * FROM outreach_batches WHERE id = ?').bind(batchId).first<any>();
  if (!b || b.created_by !== u.id) throw new KolError('只能用自己的批次存模板');
  if (!b.params_json) throw new KolError('先填好并保存邀约内容 / 私信内容，再存模板');
  return saveTemplateRaw(env, u, { shopId: b.shop_id, kind: b.kind, name, filters: JSON.parse(b.filters_json || '{}'), params: JSON.parse(b.params_json), max, from: `batch:${batchId}` });
}

/**
 * 直接批量邀约（2026-12-15 机主定：选好商品和规则点一次就发，不用再挑达人）：
 * 按筛选条件顺序找达人（多找几倍，因为已邀约过的会被跳过）→ 建批次 → 发送前检查（同商品已有邀约、近期已触达的跳过）
 * → 只留前 want 个能发的 → 确认（点按钮的人就是确认人）。发送由调用方 runBatches 在后台排队。
 */
export async function autoInvite(
  env: Env,
  u: SessionUser,
  o: { shopId: number; filters: Filters; params: InviteParams; want: number; name?: string; deadlineMs: number; followupDm?: string | null; autoTpl?: number; slot?: number },
) {
  if (!canOutreach(u)) throw new KolError('只有管理员、电商主管和 BD 能发起批量触达');
  if (!o.params.products.length) throw new KolError('请至少选一个商品并填佣金');
  if (!(await getSetting(env, 'kol_contact'))) throw new KolError('请管理员先在「系统设置」填写邀约联系方式（WhatsApp 或邮箱）');
  const want = Math.max(1, Math.min(500, Math.round(o.want) || 50));
  const skip = await knownCreators(env, o.shopId, o.params.products.map((x) => x.id));
  const { creators, scanned } = await collectAll(env, o.shopId, o.filters, Math.min(want * 3, 400), o.deadlineMs, skip);
  if (!creators.length) throw new KolError(`按这些条件翻了 ${scanned} 个达人，没有新的（都已邀约过这些商品或近期触达过），放宽条件或换商品再试`);
  const id = await addToBatch(env, u, { shopId: o.shopId, kind: 'invite', filters: o.filters, creators });
  const d = new Date((now() + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const base = (o.name ?? '').replace(/(\s*\d{2}-\d{2} \d{2}:\d{2})+$/, '').trim();
  // 手动跑模板也要保留模板 ID；auto_tpl 只供自动邀约配额与暂停判断。
  const template='templateId' in o ? Number(o.templateId) : null;
  await env.DB.prepare("UPDATE outreach_batches SET name = ?, params_json = ?, auto_tpl = ?, followup_dm = ?, origin_kind=?,origin_tpl=? WHERE id = ? AND status='draft'")
    .bind(`${o.autoTpl ? '[自动] ' : ''}${base || '批量邀约'} ${d}`.slice(0, 80), JSON.stringify(o.params), o.autoTpl ?? null, o.followupDm?.trim() || null,
      o.autoTpl?'auto':template?'template':'direct',o.autoTpl??template,id)
    .run();
  const { conflicts } = await precheck(env, id); // 出错就抛出，批次停在草稿，不发
  const kept = await trimPending(env, id, want);
  if (!kept) throw new KolError(`按条件找到 ${creators.length} 个达人，都已经邀约过这些商品或近期触达过，换个条件或商品再试（批次 #${id} 留作草稿）`);
  const n = await confirmBatch(env, u, id, o.slot);
  return { batchId: id, found: creators.length, conflicts, skipped: creators.length - kept, sending: n };
}

/** 本系统里已邀约过这些商品、或近期（outreach_recent_days，默认 14 天）邀约过的达人 open_id */
export async function knownCreators(env: Env, shopId: number, productIds: string[]) {
  const days = Number((await getSetting(env, 'outreach_recent_days')) ?? 14) || 14;
  const like = productIds.slice(0, 20).map(() => `x.params_json LIKE ?`).join(' OR ') || '0';
  const rows = (
    await env.DB.prepare(
      `SELECT DISTINCT i.open_id FROM outreach_items i JOIN outreach_batches x ON x.id = i.batch_id
        WHERE x.shop_id = ? AND x.kind = 'invite' AND ((i.status='sent' AND (i.sent_at >= ? OR ${like})) OR (x.status IN ('queued','running','paused') AND i.status='pending') OR i.status IN ('sending','unknown'))`,
    )
      .bind(shopId, now() - days * 86400, ...productIds.slice(0, 20).map((p) => `%"id":"${p}"%`))
      .all<{ open_id: string }>()
  ).results;
  return new Set(rows.map((r) => r.open_id));
}

/** 批次里只留按顺序的前 want 个待发达人，多出来的删掉（下次用同样条件还能找到他们） */
export async function trimPending(env: Env, batchId: number, want: number) {
  await env.DB.prepare(
    `DELETE FROM outreach_items WHERE batch_id = ?1 AND status = 'pending' AND EXISTS (SELECT 1 FROM outreach_batches WHERE id=?1 AND status='draft') AND rowid NOT IN (SELECT rowid FROM outreach_items WHERE batch_id = ?1 AND status = 'pending' ORDER BY rowid LIMIT ?2)`,
  )
    .bind(batchId, want)
    .run();
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM outreach_items WHERE batch_id = ? AND status = 'pending'`).bind(batchId).first<{ n: number }>();
  return r?.n ?? 0;
}

// ---------- 全自动（2026-12-15 机主定） ----------
export const AUTO_CAP_DEFAULT = 500;
export const canAuto = (u: { role: string }) => ['admin', 'supervisor'].includes(u.role);
const nums = (s: string | null | undefined, lo: number, hi: number) =>
  [...new Set(String(s ?? '').split(/[,，\s]+/).map((x) => parseInt(x, 10)).filter((n) => Number.isInteger(n) && n >= lo && n <= hi))].sort((a, b) => a - b);
export const parseHours = (s: string | null | undefined) => nums(s, 0, 23);
export const parseDays = (s: string | null | undefined) => nums(s, 1, 7);

/** 这个模板此刻（雅加达 weekday 1–7、hour）该不该跑；同一小时只跑一次 */
export function autoDue(t: { auto_on: number; auto_hours: string | null; auto_days: string | null; last_auto_at: number | null }, weekday: number, hour: number, hourStart: number) {
  if (!t.auto_on) return false;
  if (!parseHours(t.auto_hours).includes(hour)) return false;
  const days = parseDays(t.auto_days);
  if (days.length && !days.includes(weekday)) return false;
  return !(t.last_auto_at && t.last_auto_at >= hourStart);
}

/** 今天（雅加达）这个店自动邀约已占用的名额：自动批次里已发 + 待发 */
export async function autoUsedToday(env: Env, shopId: number, dayStart: number) {
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM outreach_batches b JOIN outreach_items i ON i.batch_id = b.id WHERE b.shop_id = ? AND b.kind = 'invite' AND b.auto_tpl IS NOT NULL AND b.status!='draft' AND (b.created_at>=?2 OR i.sent_at>=?2 OR i.status IN ('sending','pending')) AND (i.status IN ('sent','unknown','sending') OR (i.status='pending' AND b.status IN ('queued','running','paused')))`,
  )
    .bind(shopId, dayStart)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

/** 每小时：跑到点的自动模板。打开自动开关的管理员 / 主管即确认人。 */
export async function runAutoInvites(env: Env, at = Date.now()) {
  if ((await getSetting(env, 'outreach_auto_paused')) === '1') return [];
  const jak = new Date(at + 7 * 3600_000);
  const hour = jak.getUTCHours();
  const weekday = ((jak.getUTCDay() + 6) % 7) + 1;
  const hourStart = Math.floor(at / 3600_000) * 3600;
  const dayStart = Math.floor((at / 1000 + 7 * 3600) / 86400) * 86400 - 7 * 3600;
  const cap = Number(await getSetting(env, 'outreach_auto_daily_cap')) || AUTO_CAP_DEFAULT;
  const tpls = (await env.DB.prepare(`SELECT * FROM outreach_templates WHERE auto_on = 1 AND kind = 'invite' ORDER BY id`).all<any>()).results;
  const report: string[] = [];
  const setMsg = (id: number, msg: string, off = false) =>
    env.DB.prepare(`UPDATE outreach_templates SET last_auto_msg = ?${off ? ', auto_on = 0' : ''} WHERE id = ? AND last_auto_at=?`).bind(msg.slice(0, 300), id, hourStart).run();
  for (const t of tpls) {
    if (!autoDue(t, weekday, hour, hourStart)) continue;
    const won = await env.DB.prepare(`UPDATE outreach_templates SET last_auto_at=?1,last_auto_msg=NULL
      WHERE id=?2 AND auto_on=1 AND (last_auto_at IS NULL OR last_auto_at<?1) AND auto_set_at IS ?3 AND updated_at=?4`)
      .bind(hourStart,t.id,t.auto_set_at,t.updated_at).run();
    if (!won.meta.changes) continue;
    // 保险：上一轮自动批次失败多于成功（且 ≥ 5 个）就关掉自动，等人看
    const last = await env.DB.prepare(
      `SELECT b.id, SUM(i.status = 'failed') AS f, SUM(i.status = 'sent') AS s FROM outreach_batches b JOIN outreach_items i ON i.batch_id = b.id WHERE b.auto_tpl = ? AND b.kind = 'invite' AND b.status = 'done' GROUP BY b.id ORDER BY b.id DESC LIMIT 1`,
    )
      .bind(t.id)
      .first<{ id: number; f: number; s: number }>();
    if (last && last.f >= 5 && last.f > last.s) {
      const m = `已自动关闭：上一轮 #${last.id} 失败 ${last.f} 个、成功 ${last.s} 个，请检查商品和佣金后重新打开`;
      await setMsg(t.id, m, true);
      report.push(`⚠️ 模板「${t.name}」${m}`);
      continue;
    }
    const by = await env.DB.prepare(`SELECT id, username, display_name, COALESCE(role_ext,role) AS role, shop_scope, lang FROM users WHERE id = ? AND active = 1`).bind(t.auto_by).first<SessionUser>();
    if (!by || !canAuto(by) || !inShopScope(by.shop_scope,t.shop_id)) {
      const m = '已自动关闭：打开自动的人已不是管理员 / 主管或已停用';
      await setMsg(t.id, m, true);
      report.push(`⚠️ 模板「${t.name}」${m}`);
      continue;
    }
    const left = cap - (await autoUsedToday(env, t.shop_id, dayStart));
    const want = Math.min(t.auto_count || t.max_creators, left);
    if (want <= 0) {
      await setMsg(t.id, `今天这个店的自动邀约已到上限 ${cap} 个，跳过`);
      report.push(`模板「${t.name}」：今天已到上限 ${cap} 个，跳过`);
      continue;
    }
    try {
      const r = await autoInvite(env, by, {
        shopId: t.shop_id,
        filters: JSON.parse(t.filters_json || '{}'),
        params: JSON.parse(t.params_json),
        want,
        name: t.name,
        deadlineMs: Date.now() + 150_000, // 定时任务不受页面请求时长限制，多翻几页找新人
        followupDm: t.dm_text,
        autoTpl: t.id, slot: hourStart,
      });
      await env.DB.prepare('UPDATE outreach_templates SET use_count = use_count + 1 WHERE id = ?').bind(t.id).run();
      const m = `批次 #${r.batchId}：发送 ${r.sending} 个（找了 ${r.found} 个，跳过 ${r.skipped} 个）${t.dm_text ? '，发完配套私信' : ''}`;
      await setMsg(t.id, m);
      report.push(`模板「${t.name}」${m}`);
    } catch (e) {
      const m = e instanceof KolError ? `没有发：${e.message}` : '运行中断，请先核实批次状态，勿重复发送';
      await setMsg(t.id, m);
      report.push(`模板「${t.name}」${m}`);
    }
  }
  if (report.length && (await getSetting(env, 'outreach_auto_notify')) !== '0')
    await alert(env, `outreach_auto:${hourStart}`, `批量邀约自动运行（雅加达 ${hour}:00）\n${report.join('\n')}\n详情：/kol/outreach/templates`);
  return report;
}
