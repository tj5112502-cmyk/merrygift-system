// 订单预警（2026-12-19 机主要，Lark 提醒）：
// 1) 疑似恶意下单：新订单逐单按同一买家（buyer_hash）的历史判断，命中就记 order_risk 并发 Lark，发货前还来得及拦；
// 2) 售后单：新出现的退款 / 退货退款 / 取消申请，带原因、金额、商品，以及这个买家近 30 天第几次售后。
// 每小时在订单、售后同步之后跑（index.ts）。不存、不发买家个人信息，只用订单号和 buyer_hash。
import type { Env } from '../env';
import { now } from '../env';
import { FATE_SQL } from '../app/fulfillment';
import { getSetting, setSetting } from '../lib/db';
import { alert } from '../ops/alerts';
import { activeShops } from './sync';

export interface RiskRules {
  burst: number; // 同一买家 24 小时内下单数 ≥ 这个数
  refusedDays: number; // 回看多少天的拒收记录（有 ≥ 1 次拒收就报）
  reorderHours: number; // 同一买家取消后多少小时内又下同一 SKU
  cancels: number; // 同一买家近 30 天取消 ≥ 这个数
  bigQty: number; // 一单里同一 SKU 件数 ≥ 这个数
}
export const DEFAULT_RULES: RiskRules = { burst: 3, refusedDays: 180, reorderHours: 72, cancels: 3, bigQty: 5 };

export async function riskRules(env: Env): Promise<RiskRules> {
  try {
    return { ...DEFAULT_RULES, ...JSON.parse((await getSetting(env, 'order_risk_rules')) ?? '{}') };
  } catch {
    return DEFAULT_RULES;
  }
}

export const FLAG_NAME: Record<string, string> = {
  refused: '历史拒收',
  burst: '短时多单',
  reorder: '取消后重下',
  cancels: '频繁取消',
  bigqty: '单笔大量',
};

export interface RiskRow {
  order_id: string;
  buyer_hash: string;
  total_minor: number | null;
  is_cod: number | null;
  status: string | null;
  burst: number;
  refused: number;
  cancels: number;
  reorder: number;
  maxq: number | null;
  skus: string | null;
}

/** 按规则给一单打标；没命中返回空数组 */
export function flagsOf(r: RiskRow, rules: RiskRules) {
  const f: string[] = [];
  const parts: string[] = [];
  if (r.refused > 0) {
    f.push('refused');
    parts.push(`该买家近 ${rules.refusedDays} 天拒收过 ${r.refused} 单`);
  }
  if (r.burst >= rules.burst) {
    f.push('burst');
    parts.push(`24 小时内下了 ${r.burst} 单`);
  }
  if (r.reorder > 0) {
    f.push('reorder');
    parts.push(`${rules.reorderHours} 小时内取消过同一 SKU 又重下`);
  }
  if (r.cancels >= rules.cancels) {
    f.push('cancels');
    parts.push(`近 30 天取消 ${r.cancels} 单`);
  }
  if ((r.maxq ?? 0) >= rules.bigQty) {
    f.push('bigqty');
    parts.push(`同一 SKU 买了 ${r.maxq} 件`);
  }
  return { flags: f, detail: parts.join('；') };
}

const idr = (minor: number | null) => (minor == null ? '' : `Rp${Math.round(minor / 100).toLocaleString('en-US')}`);

/** 一个店：查水位线之后的新订单，逐单算风险指标（都走 idx_orders_buyer_time） */
export async function scanShopRisk(env: Env, shopId: number, since: number, rules: RiskRules) {
  const c = `o.shop_id = n.shop_id AND o.buyer_hash = n.buyer_hash`;
  const rows = (
    await env.DB.prepare(
      `SELECT n.order_id, n.buyer_hash, n.total_minor, n.is_cod, n.status, n.create_time, n.update_time,
              (SELECT COUNT(*) FROM orders o WHERE ${c} AND o.create_time BETWEEN n.create_time - 86400 AND n.create_time) AS burst,
              (SELECT COUNT(*) FROM orders o WHERE ${c} AND o.create_time BETWEEN n.create_time - ? AND n.create_time - 1 AND ${FATE_SQL.rejected}) AS refused,
              (SELECT COUNT(*) FROM orders o WHERE ${c} AND o.create_time BETWEEN n.create_time - 2592000 AND n.create_time - 1 AND IFNULL(o.status, '') = 'CANCELLED') AS cancels,
              (SELECT COUNT(*) FROM orders o CROSS JOIN order_items a ON a.shop_id = o.shop_id AND a.order_id = o.order_id
                 WHERE ${c} AND o.create_time BETWEEN n.create_time - ? AND n.create_time - 1 AND IFNULL(o.status, '') = 'CANCELLED'
                   AND EXISTS (SELECT 1 FROM order_items b WHERE b.shop_id = n.shop_id AND b.order_id = n.order_id AND b.sku_id = a.sku_id)) AS reorder,
              (SELECT MAX(k) FROM (SELECT COUNT(*) AS k FROM order_items i WHERE i.shop_id = n.shop_id AND i.order_id = n.order_id GROUP BY i.sku_id)) AS maxq, -- TikTok 一件一行
              (SELECT GROUP_CONCAT(DISTINCT IFNULL(i.sku_name, i.product_name)) FROM order_items i WHERE i.shop_id = n.shop_id AND i.order_id = n.order_id) AS skus
         FROM orders n
        WHERE n.shop_id = ? AND n.update_time > ? AND +n.create_time > ? AND n.order_type = 'sale' AND n.buyer_hash IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM order_risk r WHERE r.shop_id = n.shop_id AND r.order_id = n.order_id)
        ORDER BY n.update_time LIMIT 1000`,
    )
      .bind(rules.refusedDays * 86400, rules.reorderHours * 3600, shopId, since, now() - 2 * 86400)
      .all<RiskRow & { create_time: number; update_time: number }>()
  ).results;
  const hits: Array<RiskRow & { flags: string[]; detail: string }> = [];
  let maxT = since;
  for (const r of rows) {
    maxT = Math.max(maxT, r.update_time ?? 0);
    const { flags, detail } = flagsOf(r, rules);
    if (!flags.length) continue;
    const ins = await env.DB.prepare(`INSERT OR IGNORE INTO order_risk (shop_id, order_id, buyer_hash, flags, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(shopId, r.order_id, r.buyer_hash, flags.join(','), detail, now())
      .run();
    if (ins.meta.changes) hits.push({ ...r, flags, detail });
  }
  return { hits, maxT };
}

const AS_TYPE: Record<string, string> = { REFUND: '仅退款', RETURN_AND_REFUND: '退货退款', REPLACEMENT: '换货', REQUEST_CANCEL: '取消申请', CANCEL: '取消申请' };
export const asType = (kind: string, type: string | null) => (kind === 'cancel' ? '取消申请' : AS_TYPE[type ?? ''] ?? type ?? kind);

/** 一个店：近 2 天新建、还没提醒过的售后单 */
export async function newAfterSales(env: Env, shopId: number) {
  return (
    await env.DB.prepare(
      `SELECT a.kind, a.id, a.order_id, a.type, a.status, a.reason, a.role, a.refund_minor, a.create_time,
              (SELECT COUNT(*) FROM after_sales b JOIN orders ob ON ob.shop_id = b.shop_id AND ob.order_id = b.order_id
                 WHERE b.shop_id = a.shop_id AND ob.buyer_hash = o.buyer_hash AND b.create_time BETWEEN a.create_time - 2592000 AND a.create_time) AS buyer_n,
              (SELECT GROUP_CONCAT(DISTINCT IFNULL(i.sku_name, i.product_name)) FROM order_items i WHERE i.shop_id = a.shop_id AND i.order_id = a.order_id) AS skus,
              o.total_minor
         FROM after_sales a LEFT JOIN orders o ON o.shop_id = a.shop_id AND o.order_id = a.order_id
        WHERE a.shop_id = ? AND a.day >= ? AND a.create_time > ?
          AND NOT EXISTS (SELECT 1 FROM after_sale_alerted x WHERE x.shop_id = a.shop_id AND x.kind = a.kind AND x.id = a.id)
        ORDER BY a.create_time LIMIT 500`,
    )
      .bind(shopId, new Date((now() - 3 * 86400 + 7 * 3600) * 1000).toISOString().slice(0, 10), now() - 2 * 86400)
      .all<any>()
  ).results;
}

const cut = (s: string | null | undefined, n: number) => {
  const v = String(s ?? '').trim();
  return v.length > n ? `${v.slice(0, n)}…` : v;
};

/** 每小时：两类预警各发一条 Lark（没有就不发）；第一次跑只从 3 小时前开始，避免把历史全报一遍 */
export async function scanOrderAlerts(env: Env) {
  const t = now();
  const rules = await riskRules(env);
  const riskOn = (await getSetting(env, 'order_risk_notify')) !== '0';
  const asOn = (await getSetting(env, 'after_sale_notify')) !== '0';
  const riskLines: string[] = [];
  const asLines: string[] = [];
  let riskN = 0;
  let asN = 0;
  for (const shop of await activeShops(env)) {
    const k1 = `order_risk_at:${shop.id}`; // 水位线：订单 update_time（同步进来或状态变了都会更新）
    const since1 = Number((await getSetting(env, k1)) ?? 0) || t - 3 * 3600;
    const { hits, maxT } = await scanShopRisk(env, shop.id, since1, rules);
    await setSetting(env, k1, String(maxT));
    riskN += hits.length;
    for (const h of hits.slice(0, 15))
      riskLines.push(
        `· ${shop.name} ${h.order_id}｜${h.flags.map((f) => FLAG_NAME[f]).join('、')}｜${idr(h.total_minor)}${h.is_cod ? ' COD' : ''}｜${cut(h.skus, 40)}\n  ${h.detail}`,
      );

    // 第一次跑：把已有的近 2 天售后单标成已提醒，只报以后新出现的
    const first = (await getSetting(env, `after_sale_alert_init:${shop.id}`)) !== '1';
    const as = await newAfterSales(env, shop.id);
    for (let i = 0; i < as.length; i += 50)
      await env.DB.batch(as.slice(i, i + 50).map((a: any) => env.DB.prepare('INSERT OR IGNORE INTO after_sale_alerted (shop_id, kind, id, at) VALUES (?, ?, ?, ?)').bind(shop.id, a.kind, a.id, t)));
    if (first) {
      await setSetting(env, `after_sale_alert_init:${shop.id}`, '1');
      continue;
    }
    asN += as.length;
    for (const a of as.slice(0, 15))
      asLines.push(
        `· ${shop.name} ${a.order_id}｜${asType(a.kind, a.type)}｜${a.refund_minor != null ? `退 ${idr(a.refund_minor)}` : idr(a.total_minor)}｜${cut(a.skus, 40)}\n  原因：${cut(a.reason, 60) || '—'}${a.buyer_n >= 2 ? `｜⚠️ 该买家近 30 天第 ${a.buyer_n} 次售后` : ''}`,
      );
  }
  const hour = Math.floor(t / 3600);
  if (riskOn && riskN)
    await alert(
      env,
      `order_risk:${hour}`,
      `【订单预警】疑似恶意下单 ${riskN} 单（发货前请核对，必要时联系买家或拦截）\n${riskLines.join('\n')}${riskN > riskLines.length ? `\n… 共 ${riskN} 单` : ''}\n详情：工作台「订单与经营 → 订单预警」`,
    );
  if (asOn && asN)
    await alert(
      env,
      `after_sale_new:${hour}`,
      `【售后提醒】新售后单 ${asN} 张\n${asLines.join('\n')}${asN > asLines.length ? `\n… 共 ${asN} 张` : ''}\n处理：Seller Center 售后，或工作台「售后工单」`,
    );
  return { risk: riskN, afterSales: asN };
}
