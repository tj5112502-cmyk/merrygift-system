// 达人联盟的 TikTok 侧调用：达人广场搜索、档案补全、每周邀约配额、定向邀约
// 会动店铺的操作（定向邀约）只在用户在页面上确认后调用，且不自动重试，避免重复发出
import type { Env, SessionUser } from '../env';
import { now, toMinor } from '../env';
import { audit, getSetting } from '../lib/db';
import { loadShopCtx, TtsError, ttsCall } from '../lib/tts';
import { bindAccount, invitationIdentity } from './identity';
import { toIdrMinor, usdIdr } from '../lib/fx';
import { event, getCollab, KolError } from './service';

export interface MarketCreator {
  username: string;
  nickname?: string;
  creator_open_id?: string;
  avatar?: { url?: string };
  follower_count?: number;
  gmv?: { currency?: string; amount?: string };
  video_gmv?: { currency?: string; amount?: string };
  live_gmv?: { currency?: string; amount?: string };
  units_sold_range?: { formatted_range?: string };
  avg_ec_video_view_count?: number;
  avg_ec_live_uv?: number;
  category_ids?: string[];
  top_follower_demographics?: unknown;
  creator_profile?: { creator_level?: number; pps_score?: string; creator_bind_mcn_name?: string; has_collaborated?: boolean };
}

export interface MarketFilters {
  keyword?: string;
  follower_ge?: number;
  follower_le?: number;
  gmv_ranges?: string[];
  category_id?: string;
}

export async function searchMarketplace(env: Env, shopId: number, f: MarketFilters, pageToken?: string, searchKey?: string) {
  const ctx = await loadShopCtx(env, shopId);
  const body: Record<string, unknown> = {};
  if (searchKey) body.search_key = searchKey;
  if (f.keyword) body.keyword = f.keyword;
  if (f.follower_ge || f.follower_le) body.follower_demographics = { count_range: { count_ge: f.follower_ge ?? 0, count_le: f.follower_le ?? -1 } };
  if (f.gmv_ranges?.length) body.gmv_ranges = f.gmv_ranges;
  if (f.category_id) body.category = [{ parent_category_id: f.category_id }];
  const data = await ttsCall<{ creators?: MarketCreator[]; next_page_token?: string; search_key?: string }>(env, ctx, '/affiliate_seller/202608/marketplace_creators/search', {
    method: 'POST',
    query: { page_size: 20, page_token: pageToken },
    body,
  });
  return { creators: data.creators ?? [], next: data.next_page_token, searchKey: data.search_key };
}

// 把达人广场的一条结果写进达人档案（只更新数据字段，不动来源和负责人）
export async function saveMarketProfile(env: Env, creatorId: number, m: MarketCreator, shopId: number) {
  if (m.creator_open_id) await bindAccount(env,creatorId,shopId,m.creator_open_id,m.username);
  const p = m.creator_profile ?? {};
  // 达人广场给的是美元，存成印尼盾，和我们自己的订单数据同一个币种
  const fx = await usdIdr(env);
  const cur = m.gmv?.currency ?? m.video_gmv?.currency ?? null;
  const idr = (o?: { currency?: string; amount?: string }) => toIdrMinor(toMinor(o?.amount), o?.currency ?? cur, fx);
  await env.DB.prepare(
    `UPDATE creators SET nickname = COALESCE(?, nickname), avatar_url = ?, follower_count = ?,
        gmv_minor = ?, video_gmv_minor = ?, live_gmv_minor = ?, gmv_currency = ?, units_sold_range = ?, avg_video_views = ?, avg_live_uv = ?,
        category_ids = ?, demographics = ?, creator_level = ?, pps_score = ?, mcn_name = ?, has_collaborated = ?, profile_synced_at = ?, updated_at = ?
      WHERE id = ?`,
  )
    .bind(
      m.nickname ?? null,
      m.avatar?.url ?? null,
      m.follower_count ?? null,
      idr(m.gmv),
      idr(m.video_gmv),
      idr(m.live_gmv),
      cur ? 'IDR' : null,
      m.units_sold_range?.formatted_range ?? null,
      m.avg_ec_video_view_count ?? null,
      m.avg_ec_live_uv ?? null,
      m.category_ids ? JSON.stringify(m.category_ids) : null,
      m.top_follower_demographics ? JSON.stringify(m.top_follower_demographics) : null,
      p.creator_level ?? null,
      p.pps_score ?? null,
      p.creator_bind_mcn_name ?? null,
      p.has_collaborated === undefined ? null : p.has_collaborated ? 1 : 0,
      now(),
      now(),
      creatorId,
    )
    .run();
}

// 用账号在达人广场里精确找到这个达人，补全档案
export async function enrichCreator(env: Env, shopId: number, creatorId: number) {
  const cr = await env.DB.prepare('SELECT handle FROM creators WHERE id = ?').bind(creatorId).first<{ handle: string }>();
  if (!cr) throw new KolError('达人不存在');
  const r = await searchMarketplace(env, shopId, { keyword: cr.handle });
  const hits = r.creators.filter((x) => x.username?.toLowerCase() === cr.handle);
  if (hits.length !== 1) return false;
  await saveMarketProfile(env, creatorId, hits[0], shopId);
  return true;
}

/** 补全档案；遇到 TikTok 频率限制不报错，排队等每小时任务补。返回 found / missing / queued */
export async function enrichOrQueue(env: Env, shopId: number, creatorId: number): Promise<'found' | 'missing' | 'queued'> {
  try {
    const ok = await enrichCreator(env, shopId, creatorId);
    await env.DB.prepare('UPDATE creators SET enrich_pending = NULL,enrich_shop=NULL WHERE id = ? AND enrich_pending IS NOT NULL AND (enrich_shop IS NULL OR enrich_shop=?)').bind(creatorId,shopId).run();
    return ok ? 'found' : 'missing';
  } catch (e) {
    if (e instanceof TtsError && e.isRateLimited) {
      await env.DB.prepare('UPDATE creators SET enrich_pending = COALESCE(enrich_pending, ?),enrich_shop=COALESCE(enrich_shop,?) WHERE id = ?').bind(now(),shopId,creatorId).run();
      return 'queued';
    }
    throw e;
  }
}

/** 每小时：慢慢补排队的达人（间隔 2 秒，又碰到频率限制就停，下小时再来） */
export async function processEnrichQueue(env: Env, max = 30) {
  const shop = await env.DB.prepare(`SELECT id FROM shops WHERE status = 'active' ORDER BY id LIMIT 1`).first<{ id: number }>();
  if (!shop) return;
  const ids = (await env.DB.prepare('SELECT id,enrich_shop FROM creators WHERE enrich_pending IS NOT NULL ORDER BY enrich_pending LIMIT ?').bind(max).all<{ id: number;enrich_shop:number|null }>()).results;
  for (const {id,enrich_shop} of ids) {
    try {
      if ((await enrichOrQueue(env, enrich_shop??shop.id, id)) === 'queued') return;
    } catch {
      await env.DB.prepare('UPDATE creators SET enrich_pending = NULL,enrich_shop=NULL WHERE id = ?').bind(id).run();
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

export interface Quota {
  unlimited: boolean;
  sum: number;
  used: number;
  left: number;
  maxFollower: number | null;
}

export async function getQuota(env: Env, shopId: number): Promise<Quota> {
  const ctx = await loadShopCtx(env, shopId);
  const d = await ttsCall<{ data?: any }>(env, ctx, '/affiliate_seller/202607/creator_outreach/quota');
  const q = d.data ?? {};
  const sum = Number(q.quota_sum ?? 0);
  const used = Number(q.quota_use ?? 0);
  return { unlimited: !!q.unlimited, sum, used, left: Math.max(0, sum - used), maxFollower: q.reached_max_follower_cnt ? Number(q.reached_max_follower_cnt) : null };
}

// 邀约结束时间：交付日期后 30 天；没有交付日期就 60 天后
export function inviteEndTime(deliveryDate: string | null) {
  const base = deliveryDate ? Math.floor(Date.parse(`${deliveryDate}T23:59:59+07:00`) / 1000) : now();
  return Math.max(base, now()) + (deliveryDate ? 30 : 60) * 86400;
}

/** 发出定向邀约（KOL-09）：佣金和商品从合同带出；先查配额，配额不足直接报错，不重试 */
export async function sendTargetInvite(env: Env, user: SessionUser, collabId: number, message: string) {
  const c = await getCollab(env, collabId);
  if (c.stage !== 'contracted') throw new KolError('合同审批通过后才能发邀约');
  const cr = await invitationIdentity(env,c.creator_id,c.shop_id);
  const products: Array<{ product_id: string; commission_bp: number }> = c.products ? JSON.parse(c.products) : [];
  if (!products.length) throw new KolError('合同要点里还没有填合作商品和佣金');
  const contact = await getSetting(env, 'kol_contact');
  if (!contact) throw new KolError('请管理员先在「系统设置」填写邀约联系方式（WhatsApp 或邮箱）');

  const quota = await getQuota(env, c.shop_id);
  if (!quota.unlimited && quota.left <= 0) throw new KolError(`本周邀约配额已用完（${quota.used}/${quota.sum}），下周再发`);

  const ctx = await loadShopCtx(env, c.shop_id);
  const contactInfo = contact.includes('@') ? { email: contact } : { whatsapp: contact };
  const body = {
    name: `MG-${cr.handle}-${c.id}`.slice(0, 50),
    message: message || undefined,
    end_time: String(inviteEndTime(c.delivery_date)),
    products: products.map((p) => ({ id: p.product_id, target_commission_rate: p.commission_bp })),
    creator_user_open_ids: [cr.open_id],
    seller_contact_info: contactInfo,
    // 已签约的达人：免审直接发样
    free_sample_rule: { has_free_sample: true, is_sample_approval_exempt: true },
  };
  const data = await ttsCall<any>(env, ctx, '/affiliate_seller/202508/target_collaborations', { method: 'POST', body, retries: 0 });
  const conflicts = data.target_collaboration_conflicts ?? [];
  const id = data.target_collaboration?.id;
  if (!id) {
    const why = [
      conflicts.length ? `商品冲突 ${conflicts.map((x: any) => x.product_id).join(',')}` : '',
      data.invalid_product_id_list?.length ? `无效商品 ${data.invalid_product_id_list.join(',')}` : '',
      data.invalid_open_id_list?.length ? '达人 ID 无效' : '',
    ]
      .filter(Boolean)
      .join('；');
    throw new KolError(`TikTok 没有创建邀约${why ? `：${why}` : ''}`);
  }
  await env.DB.prepare(`UPDATE kol_collabs SET target_collab_id = ?, invited_at = ?, stage = 'invited', updated_at = ? WHERE id = ?`)
    .bind(String(id), now(), now(), c.id)
    .run();
  await event(env, c.id, user.id, 'stage', `contracted → invited：定向邀约 ${id}${conflicts.length ? `（${conflicts.length} 个商品冲突）` : ''}`);
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.invite.send', target: String(c.id), shop_id: c.shop_id, after: { target_collab_id: id, products } });
  return { id: String(id), conflicts: conflicts.length };
}

// 达人广场达人详情（近 30 天表现、粉丝画像、品类分布）
export async function getMarketCreator(env: Env, shopId: number, openId: string) {
  const ctx = await loadShopCtx(env, shopId);
  const d = await ttsCall<{ creator?: any }>(env, ctx, `/affiliate_seller/202608/marketplace_creators/${encodeURIComponent(openId)}`);
  return d.creator ?? null;
}
