// 合作投入产出：花费、GMV、广告费、播放量、CPM
// GMV 口径同 Seller Center（订单买家实付、不含平台补贴、含取消单）。
// 有视频 ID 时只算这条视频带来的订单；否则算这个达人从合作开始到现在的订单。
import type { Env } from '../env';
import type { Collab } from './service';

export type Roi = {
  fee: number | null; // 达人费用（税前报价）
  paid: number; // 已付
  ad: number | null; // 广告费
  commission: number; // 联盟佣金（预估）
  cost: number; // 总花费 = 达人费 + 广告费 + 佣金
  gmv: number;
  orders: number;
  scope: 'video' | 'creator'; // GMV 按这条视频 / 按达人合作期
  views: number | null;
  viewsSource: 'track' | 'manual' | null;
  roi: number | null; // GMV / 总花费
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
  const ord = videoId
    ? await env.DB.prepare(`SELECT COUNT(*) AS n, IFNULL(SUM(total_minor), 0) AS g FROM orders WHERE shop_id = ? AND content_id IN (${inList})`).bind(c.shop_id, ...videoId).first<{ n: number; g: number }>()
    : await env.DB.prepare('SELECT COUNT(*) AS n, IFNULL(SUM(total_minor), 0) AS g FROM orders WHERE shop_id = ? AND LOWER(creator_username) = ? AND create_time >= ?')
        .bind(c.shop_id, handle, since)
        .first<{ n: number; g: number }>();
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

  const fee = c.quote_minor ?? null;
  const ad = c.ad_spend_minor ?? null;
  const commission = com?.x ?? 0;
  const cost = (fee ?? 0) + (ad ?? 0) + commission;
  const gmv = ord?.g ?? 0;
  const media = (fee ?? 0) + (ad ?? 0);
  return {
    fee,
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
