// 达人 AI 打分（KOL-03）：带货能力、品类和粉丝匹配、报价性价比、历史合作表现；权重在设置里调
// 打分用到报价和销售数据，属于敏感数据，只发给数据分析 AI（由 sensitive_providers 决定）
import { runTask } from '../brain/brain';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, getSetting } from '../lib/db';
import { getCollab, KolError } from './service';

export const DIMENSIONS = ['sales', 'fit', 'price', 'history'] as const;
export type Dim = (typeof DIMENSIONS)[number];
export const DEFAULT_WEIGHTS: Record<Dim, number> = { sales: 35, fit: 25, price: 20, history: 20 };

export async function getWeights(env: Env): Promise<Record<Dim, number>> {
  try {
    const w = JSON.parse((await getSetting(env, 'kol_score_weights')) ?? '{}');
    return { ...DEFAULT_WEIGHTS, ...Object.fromEntries(Object.entries(w).filter(([k, v]) => DIMENSIONS.includes(k as Dim) && Number(v) >= 0).map(([k, v]) => [k, Number(v)])) };
  } catch {
    return DEFAULT_WEIGHTS;
  }
}

const SYSTEM = `你是 MerryGift（印尼 TikTok Shop 香水品牌）的达人评估分析师。根据给到的达人数据、我们的历史合作数据和报价，给达人在四个维度各打 0–100 分并说明理由：
- sales 带货能力：近 30 天 GMV、短视频 / 直播 GMV、销量、带货视频播放、GPM、等级
- fit 品类和粉丝匹配：达人主要品类、粉丝性别年龄与我们目标人群的匹配
- price 报价性价比：报价相对其带货能力是否划算（没有报价时给 null）
- history 历史合作表现：和我们合作过的成交、寄样履约、我们给的配合度评价（our_ratings）和记录的问题（recorded_issues）；没合作过给 null
只依据给到的数据，数据缺失要在理由里说明，不要编造数字。
严格输出 JSON：
{"scores":{"sales":{"score":0-100,"reason_zh":"","reason_id":""},"fit":{...},"price":{"score":0-100 或 null,...},"history":{"score":0-100 或 null,...}},
 "recommendation":"recommend|consider|skip","summary_zh":"一句话结论","summary_id":"一句话结论（印尼语）"}`;

export interface ScoreDetail {
  scores: Record<Dim, { score: number | null; reason_zh?: string; reason_id?: string }>;
  recommendation?: 'recommend' | 'consider' | 'skip';
  summary_zh?: string;
  summary_id?: string;
  weights?: Record<Dim, number>;
}

export function weightedTotal(scores: ScoreDetail['scores'], w: Record<Dim, number>) {
  let sum = 0;
  let wsum = 0;
  for (const d of DIMENSIONS) {
    const s = scores?.[d]?.score;
    if (s == null || !Number.isFinite(Number(s))) continue;
    sum += Math.max(0, Math.min(100, Number(s))) * w[d];
    wsum += w[d];
  }
  return wsum ? Math.round(sum / wsum) : null;
}

async function buildFacts(env: Env, creatorId: number, collabId: number | null) {
  const cr = await env.DB.prepare('SELECT * FROM creators WHERE id = ?').bind(creatorId).first<any>();
  if (!cr) throw new KolError('达人不存在');
  const aff = await env.DB.prepare(
    `SELECT COUNT(DISTINCT order_id) AS orders, SUM(price_minor * IFNULL(quantity, 1)) AS gmv, SUM(IFNULL(act_paid_commission_minor, est_paid_commission_minor)) AS commission,
            MIN(day) AS first_day, MAX(day) AS last_day FROM affiliate_orders WHERE creator_username = ?`,
  )
    .bind(cr.handle)
    .first<any>();
  const collabs = await env.DB.prepare(
    `SELECT COUNT(*) AS n, SUM(stage = 'accepted') AS accepted, SUM(stage = 'cancelled') AS cancelled,
            SUM((SELECT SUM(amount_minor) FROM kol_payments p WHERE p.collab_id = k.id AND p.status = 'paid')) AS paid FROM kol_collabs k WHERE creator_id = ?`,
  )
    .bind(creatorId)
    .first<any>();
  const samples = await env.DB.prepare(
    `SELECT COUNT(*) AS n, SUM(status IN ('COMPLETED','OPS_COMPLETED')) AS done, SUM(status IN ('UNFULFILL_CANCELLED','OVERDUE_CANCELLED')) AS failed FROM kol_samples WHERE creator_id = ? OR creator_username = ?`,
  )
    .bind(creatorId, cr.handle)
    .first<any>();
  // 我们自己的评价：配合度 / 内容 / 准时（1–5），以及记录在案的问题
  const rt = await env.DB.prepare(
    `SELECT COUNT(*) AS n, AVG(cooperation) AS coop, AVG(quality) AS q, AVG(punctuality) AS p, SUM(rehire = 'no') AS no_rehire
       FROM kol_ratings r JOIN kol_collabs k ON k.id = r.collab_id WHERE k.creator_id = ?`,
  )
    .bind(creatorId)
    .first<any>();
  const issues = (
    await env.DB.prepare(`SELECT i.category, i.text FROM kol_issues i JOIN kol_collabs k ON k.id = i.collab_id WHERE k.creator_id = ? ORDER BY i.id DESC LIMIT 10`)
      .bind(creatorId)
      .all<{ category: string; text: string }>()
  ).results;
  const col = collabId ? await getCollab(env, collabId) : null;
  const idr = (m: number | null | undefined) => (m == null ? null : Math.round(m / 100));
  return {
    creator: {
      handle: cr.handle,
      followers: cr.follower_count,
      gmv_30d: cr.gmv_minor != null ? `${cr.gmv_currency ?? ''} ${(cr.gmv_minor / 100).toFixed(2)}` : '未公开',
      video_gmv_30d: cr.video_gmv_minor != null ? (cr.video_gmv_minor / 100).toFixed(2) : null,
      live_gmv_30d: cr.live_gmv_minor != null ? (cr.live_gmv_minor / 100).toFixed(2) : null,
      units_sold_range: cr.units_sold_range,
      avg_shoppable_video_views: cr.avg_video_views,
      avg_live_uv: cr.avg_live_uv,
      level: cr.creator_level,
      pps: cr.pps_score,
      mcn: cr.mcn_name,
      category_ids: cr.category_ids ? JSON.parse(cr.category_ids) : null,
      follower_demographics: cr.demographics ? JSON.parse(cr.demographics) : null,
      profile_synced: cr.profile_synced_at ? new Date(cr.profile_synced_at * 1000).toISOString().slice(0, 10) : '未同步',
    },
    our_history: {
      affiliate_orders: aff?.orders ?? 0,
      affiliate_gmv_idr: idr(aff?.gmv),
      commission_idr: idr(aff?.commission),
      period: aff?.first_day ? `${aff.first_day} ~ ${aff.last_day}` : null,
      past_collaborations: collabs?.n ?? 0,
      accepted: collabs?.accepted ?? 0,
      cancelled: collabs?.cancelled ?? 0,
      fees_paid_idr: idr(collabs?.paid),
      samples: samples?.n ?? 0,
      samples_completed: samples?.done ?? 0,
      samples_unfulfilled: samples?.failed ?? 0,
      our_ratings: rt?.n
        ? { count: rt.n, cooperation_avg: Number(rt.coop).toFixed(1), quality_avg: Number(rt.q).toFixed(1), punctuality_avg: Number(rt.p).toFixed(1), would_not_rehire: rt.no_rehire ?? 0 }
        : null,
      recorded_issues: issues.length ? issues : null,
    },
    this_deal: col ? { kind: col.kind === 'live' ? '直播' : '短视频', pre_tax_quote_idr: idr(col.quote_minor) } : null,
  };
}

export async function scoreCreator(env: Env, user: SessionUser, creatorId: number, collabId: number | null) {
  const facts = await buildFacts(env, creatorId, collabId);
  const target = (await getSetting(env, 'kol_target_profile')) || '印尼女性为主，18–34 岁，香水 / 美妆个护品类';
  const weights = await getWeights(env);
  const prompt = `【我们的目标人群和品类】\n${target}\n\n【数据】\n${JSON.stringify(facts, null, 1)}`;
  const res = await runTask(env, { userId: user.id, task: 'creator_scoring', dataClass: 'sensitive', system: SYSTEM, prompt, json: true, maxTokens: 1500 });
  if (!res.ok) throw new KolError(`AI 打分失败：${res.error}`);
  let detail: ScoreDetail;
  try {
    const t = (res.text ?? '').trim();
    detail = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
  } catch {
    throw new KolError('AI 返回的打分格式不对，请重试');
  }
  detail.weights = weights;
  const total = weightedTotal(detail.scores, weights);
  const r = await env.DB.prepare('INSERT INTO kol_scores (creator_id, collab_id, total, detail, provider, model, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(creatorId, collabId, total, JSON.stringify(detail), res.provider, res.model, user.id, now())
    .run();
  await audit(env, { actor_type: 'brain', actor_id: user.id, action: 'kol.score', target: String(creatorId), after: { total, collab_id: collabId } });
  return { id: r.meta.last_row_id as number, total, detail };
}

export async function latestScores(env: Env, creatorIds: number[]) {
  if (!creatorIds.length) return new Map<number, { total: number | null; detail: ScoreDetail; created_at: number }>();
  const rows = (
    await env.DB.prepare(
      `SELECT s.creator_id, s.total, s.detail, s.created_at FROM kol_scores s
        WHERE s.id IN (SELECT MAX(id) FROM kol_scores WHERE creator_id IN (${creatorIds.map(() => '?').join(',')}) GROUP BY creator_id)`,
    )
      .bind(...creatorIds)
      .all<any>()
  ).results;
  return new Map(rows.map((r) => [r.creator_id as number, { total: r.total, detail: JSON.parse(r.detail), created_at: r.created_at }]));
}
