// 合作投入产出：花费、GMV、广告费、播放量、CPM
// GMV 口径同 Seller Center（订单买家实付、不含平台补贴、含取消单）。
// 有视频 ID 时只算这条视频带来的订单；否则算这个达人从合作开始到现在的订单。
import type { Env } from '../env';
import type { Collab } from './service';

export type Roi = {
  fee: number | null; // 达人费用：合同含税总额（没填含税时用税前报价）
  feeIsGross: boolean; // fee 是不是含税
  samples: number; // 样品成本（寄样单挂到本合作的 + 同达人同店未挂合作的；按 SKU 成本表）
  sampleUnits: number;
  sampleMissing: number; // 没填成本的样品件数
  shipping: number | null; // 寄样运费（手填）
  netGmv: number; // 净 GMV：扣掉取消单和已完成退款
  validOrders: number; // 有效订单（没取消）
  perOrder: number | null; // 每单成本 = 完整成本 ÷ 有效订单
  paid: number; // 已付
  ad: number | null; // 广告费
  commission: number; // 联盟佣金（预估）
  cost: number; // 完整成本 = 达人费（含税）+ 样品 + 运费 + 广告费 + 佣金
  gmv: number;
  orders: number;
  scope: 'video' | 'creator'; // GMV 按这条视频 / 按达人合作期
  views: number | null;
  viewsSource: 'track' | 'manual' | null;
  roi: number | null; // GMV / 完整成本
  netRoi: number | null; // 净 GMV / 完整成本
  cpm: number | null; // (达人费 + 广告费) / 播放 × 1000
  since: number;
};

export async function collabRoi(env: Env, c: Collab & { ad_spend_minor?: number | null; views_manual?: number | null; created_at?: number }): Promise<Roi> {
  const cr = await env.DB.prepare('SELECT handle FROM creators WHERE id = ?').bind(c.creator_id).first<{ handle: string }>();
  const handle = cr?.handle ?? '';
  // 一个合作可能有多条视频：GMV 按所有视频 ID 算，播放量加总
  const trs = (await env.DB.prepare('SELECT id, video_id FROM video_tracks WHERE collab_id = ?').bind(c.id).all<{ id: number; video_id: string | null }>()).results;
  const vids = trs.map((t) => t.video_id).filter(Boolean) as string[];
  const videoId = vids.length ? vids : null;
  const since = c.published_at ?? c.invited_at ?? c.created_at ?? 0;

  const inList = videoId ? videoId.map(() => '?').join(',') : '';
  // 有效 = 没取消；净 GMV = 有效订单实付 − 已完成退款
  const ORD = `COUNT(*) AS n, IFNULL(SUM(o.total_minor), 0) AS g, SUM(IFNULL(o.status, '') != 'CANCELLED') AS v,
    IFNULL(SUM(CASE WHEN IFNULL(o.status, '') != 'CANCELLED' THEN o.total_minor - IFNULL((SELECT SUM(IFNULL(a.refund_minor, 0)) FROM after_sales a WHERE a.shop_id = o.shop_id AND a.order_id = o.order_id AND a.kind = 'return' AND (a.status LIKE '%COMPLETE%' OR a.status LIKE '%SUCCESS%')), 0) END), 0) AS ng`;
  const ord = videoId
    ? await env.DB.prepare(`SELECT ${ORD} FROM orders o WHERE o.shop_id = ? AND o.order_type = 'sale' AND o.content_id IN (${inList})`).bind(c.shop_id, ...videoId).first<{ n: number; g: number; v: number; ng: number }>()
    : await env.DB.prepare(`SELECT ${ORD} FROM orders o WHERE o.shop_id = ? AND o.order_type = 'sale' AND LOWER(o.creator_username) = ? AND o.create_time >= ?`)
        .bind(c.shop_id, handle, since)
        .first<{ n: number; g: number; v: number; ng: number }>();
  // 样品：寄样单挂到本合作的；或同店同达人、没挂合作、合作开始前 30 天以后的
  const smp = await env.DB.prepare(
    `WITH so AS (SELECT DISTINCT s.order_id, s.sku_id FROM kol_samples s
                  WHERE s.shop_id = ?1 AND (s.collab_id = ?2 OR (s.collab_id IS NULL AND (s.creator_id = ?3 OR LOWER(IFNULL(s.creator_username, '')) = ?4) AND s.first_seen_at >= ?5)))
     SELECT COUNT(*) AS units, IFNULL(SUM(c.cost_minor), 0) AS cost, SUM(c.cost_minor IS NULL) AS missing
       FROM so LEFT JOIN order_items i ON i.shop_id = ?1 AND so.order_id IS NOT NULL AND i.order_id = so.order_id
       LEFT JOIN sku_costs c ON c.shop_id = ?1 AND c.sku_id = COALESCE(i.sku_id, so.sku_id)`,
  )
    .bind(c.shop_id, c.id, c.creator_id, handle, (c.created_at ?? 0) - 30 * 86400)
    .first<{ units: number; cost: number; missing: number }>();
  const com = videoId
    ? await env.DB.prepare(`SELECT IFNULL(SUM(COALESCE(act_paid_commission_minor, est_paid_commission_minor)), 0) AS x FROM affiliate_orders WHERE shop_id = ? AND content_id IN (${inList})`)
        .bind(c.shop_id, ...videoId)
        .first<{ x: number }>()
    : await env.DB.prepare('SELECT IFNULL(SUM(COALESCE(act_paid_commission_minor, est_paid_commission_minor)), 0) AS x FROM affiliate_orders WHERE shop_id = ? AND LOWER(creator_username) = ? AND create_time >= ?')
        .bind(c.shop_id, handle, since)
        .first<{ x: number }>();
  const paid = (await env.DB.prepare(`SELECT IFNULL(SUM(amount_minor), 0) AS x FROM kol_payments WHERE collab_id = ? AND status = 'paid'`).bind(c.id).first<{ x: number }>())?.x ?? 0;

  let views: number | null = null;
  let viewsSource: Roi['viewsSource'] = null;
  for (const tr of trs) {
    const s = await env.DB.prepare('SELECT views FROM video_samples WHERE track_id = ? AND views IS NOT NULL ORDER BY at DESC LIMIT 1').bind(tr.id).first<{ views: number }>();
    if (s) {
      views = (views ?? 0) + s.views;
      viewsSource = 'track';
    }
  }
  if (views == null && c.views_manual != null) {
    views = c.views_manual;
    viewsSource = 'manual';
  }

  const fee = c.gross_minor ?? c.quote_minor ?? null;
  const ad = c.ad_spend_minor ?? null;
  const commission = com?.x ?? 0;
  const samples = Math.round(Number(smp?.cost ?? 0));
  const shipping = c.shipping_minor ?? null;
  const cost = (fee ?? 0) + samples + (shipping ?? 0) + (ad ?? 0) + commission;
  const gmv = ord?.g ?? 0;
  const netGmv = Number(ord?.ng ?? 0);
  const validOrders = Number(ord?.v ?? 0);
  const media = (fee ?? 0) + (ad ?? 0);
  return {
    fee,
    feeIsGross: c.gross_minor != null,
    samples,
    sampleUnits: Number(smp?.units ?? 0),
    sampleMissing: Number(smp?.missing ?? 0),
    shipping,
    netGmv,
    validOrders,
    perOrder: validOrders > 0 && cost > 0 ? Math.round(cost / validOrders) : null,
    netRoi: cost > 0 ? netGmv / cost : null,
    paid,
    ad,
    commission,
    cost,
    gmv,
    orders: ord?.n ?? 0,
    scope: videoId ? 'video' : 'creator',
    views,
    viewsSource,
    roi: cost > 0 ? gmv / cost : null,
    cpm: views && views > 0 && media > 0 ? Math.round((media / views) * 1000) : null,
    since,
  };
}
