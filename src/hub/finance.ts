// TikTok 结算同步：结算单（印尼按天出）+ 每张结算单里按订单的交易明细
// 字段在不同接口版本里嵌套位置不同（202309 平铺，202501 放在 *_breakdown 里），所以按字段名在整个对象里找
import type { Env } from '../env';
import { jakartaDay, now, toMinor } from '../env';
import { loadShopCtx, ttsCall, TtsError } from '../lib/tts';
import { activeShops, finishRun, releaseLease, startRun, takeLease } from './sync';

const STATEMENTS_PATH = '/finance/202309/statements';
const txPath = (id: string) => `/finance/202309/statements/${encodeURIComponent(id)}/statement_transactions`;

/** 在对象里（含嵌套）按名字找第一个出现的值 */
export function pick(o: any, ...names: string[]): any {
  if (!o || typeof o !== 'object') return undefined;
  for (const n of names) if (o[n] !== undefined && o[n] !== null && typeof o[n] !== 'object') return o[n];
  for (const v of Object.values(o)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const r = pick(v, ...names);
      if (r !== undefined) return r;
    }
  }
  return undefined;
}
const amt = (o: any, ...names: string[]) => toMinor(pick(o, ...names));

export function parseStatement(s: any) {
  const t = Number(pick(s, 'statement_time')) || 0;
  return {
    id: String(pick(s, 'id', 'statement_id')),
    time: t,
    day: jakartaDay(t) ?? '',
    currency: pick(s, 'currency') ?? null,
    settlement: amt(s, 'settlement_amount'),
    revenue: amt(s, 'revenue_amount'),
    fee: amt(s, 'fee_amount', 'fee_tax_amount'),
    shipping: amt(s, 'shipping_cost_amount', 'shipping_fee_amount'),
    adjustment: amt(s, 'adjustment_amount'),
    status: pick(s, 'payment_status') ?? null,
  };
}

/** 交易里所有金额字段（*_amount，含嵌套），键用字段名；同名字段出现在不同分组时加上分组名。只留数字，不留任何文字信息 */
export function amountsOf(x: any): Record<string, number> {
  const out: Record<string, number> = {};
  const walk = (o: any, parent: string) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return;
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, k);
      else if (/_amount$/.test(k) && v !== '' && v !== null && Number.isFinite(Number(v))) {
        const key = k in out ? `${parent}.${k}` : k;
        out[key] = toMinor(v as string | number) ?? 0;
      }
    }
  };
  walk(x, '');
  return out;
}

export function parseTransaction(x: any) {
  return {
    id: String(pick(x, 'id', 'transaction_id')),
    type: pick(x, 'type') ?? null,
    orderId: pick(x, 'order_id') != null ? String(pick(x, 'order_id')) : null,
    currency: pick(x, 'currency') ?? null,
    settlement: amt(x, 'settlement_amount'),
    revenue: amt(x, 'revenue_amount'),
    fee: amt(x, 'fee_amount', 'fee_tax_amount'),
    shipping: amt(x, 'shipping_cost_amount', 'shipping_fee_amount'),
    adjustment: amt(x, 'adjustment_amount'),
    platformCommission: amt(x, 'platform_commission_amount', 'referral_fee_amount'),
    affiliateCommission: amt(x, 'affiliate_commission_amount'),
    transactionFee: amt(x, 'transaction_fee_amount'),
    orderCreateTime: Number(pick(x, 'order_create_time')) || null,
    amounts: JSON.stringify(amountsOf(x)),
  };
}

/** 同步一家店最近 lookbackDays 天的结算单；交易明细每张结算单只拉一次 */
export async function syncFinance(env: Env, shopId: number, lookbackDays = 7, budgetMs = 240_000) {
  const deadline = Date.now() + budgetMs;
  if ((await takeLease(env, shopId, 'finance', 1800)) === null) return;
  const to = now();
  const from = to - lookbackDays * 86400;
  const runId = await startRun(env, shopId, 'finance', from, to);
  let pages = 0;
  let rows = 0;
  try {
    const ctx = await loadShopCtx(env, shopId);
    // 1. 结算单列表
    let pageToken: string | undefined;
    do {
      const d = await ttsCall<any>(env, ctx, STATEMENTS_PATH, {
        query: { statement_time_ge: from, statement_time_lt: to, page_size: 50, sort_field: 'statement_time', sort_order: 'ASC', page_token: pageToken },
        keepRaw: true,
      });
      pages++;
      const list: any[] = d?.statements ?? d?.data?.statements ?? [];
      const stmts = list.map(parseStatement).filter((s) => s.id && s.time).map((s) =>
        env.DB.prepare(
          `INSERT INTO fin_statements (shop_id, statement_id, statement_time, day, currency, settlement_minor, revenue_minor, fee_minor, shipping_minor, adjustment_minor, payment_status, synced_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(shop_id, statement_id) DO UPDATE SET settlement_minor = excluded.settlement_minor, revenue_minor = excluded.revenue_minor,
              fee_minor = excluded.fee_minor, shipping_minor = excluded.shipping_minor, adjustment_minor = excluded.adjustment_minor,
              payment_status = excluded.payment_status, synced_at = excluded.synced_at
           WHERE fin_statements.payment_status IS NOT excluded.payment_status OR fin_statements.settlement_minor IS NOT excluded.settlement_minor`,
        ).bind(shopId, s.id, s.time, s.day, s.currency, s.settlement, s.revenue, s.fee, s.shipping, s.adjustment, s.status, now()),
      );
      if (stmts.length) await env.DB.batch(stmts);
      rows += stmts.length;
      pageToken = d?.next_page_token || undefined;
    } while (pageToken && Date.now() < deadline);

    // 2. 还没拉过明细的结算单
    const todo = (
      await env.DB.prepare('SELECT statement_id FROM fin_statements WHERE shop_id = ? AND tx_synced = 0 ORDER BY statement_time LIMIT 60').bind(shopId).all<{ statement_id: string }>()
    ).results;
    // 平台明确拒绝某一张时跳过它、记下错误，后面的照常拉；限流和平台故障仍然整轮停下
    let refused = '';
    const read = async (path: string, opts: Parameters<typeof ttsCall>[3]) => {
      try {
        return await ttsCall<any>(env, ctx, path, opts);
      } catch (e) {
        if (!(e instanceof TtsError) || e.isRateLimited || e.code <= 0 || (e.httpStatus ?? 0) >= 500) throw e;
        refused = `statement refused ${e.code}`;
        return null;
      }
    };
    for (const st of todo) {
      if (Date.now() > deadline) break;
      let tok: string | undefined;
      let done = false;
      while (Date.now() < deadline) {
        const d = await read(txPath(st.statement_id), {
          query: { page_size: 100, sort_field: 'order_create_time', sort_order: 'ASC', page_token: tok },
          keepRaw: true,
        });
        if (!d) break;
        pages++;
        const list: any[] = d?.statement_transactions ?? d?.transactions ?? [];
        const stmts = list.map(parseTransaction).filter((x) => x.id).map((x) =>
          env.DB.prepare(
            `INSERT INTO fin_transactions (shop_id, tx_id, statement_id, type, order_id, currency, settlement_minor, revenue_minor, fee_minor, shipping_minor, adjustment_minor,
                platform_commission_minor, affiliate_commission_minor, transaction_fee_minor, order_create_time, amounts_json, synced_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(shop_id, tx_id) DO UPDATE SET settlement_minor = excluded.settlement_minor, revenue_minor = excluded.revenue_minor,
                fee_minor = excluded.fee_minor, shipping_minor = excluded.shipping_minor, adjustment_minor = excluded.adjustment_minor,
                amounts_json = excluded.amounts_json, synced_at = excluded.synced_at
             WHERE fin_transactions.settlement_minor IS NOT excluded.settlement_minor OR fin_transactions.amounts_json IS NOT excluded.amounts_json`,
          ).bind(
            shopId, x.id, st.statement_id, x.type, x.orderId, x.currency, x.settlement, x.revenue, x.fee, x.shipping, x.adjustment,
            x.platformCommission, x.affiliateCommission, x.transactionFee, x.orderCreateTime, x.amounts, now(),
          ),
        );
        for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
        rows += stmts.length;
        tok = d?.next_page_token || undefined;
        if (!tok) {
          done = true;
          break;
        }
      }
      if (done) await env.DB.prepare('UPDATE fin_statements SET tx_synced = 1 WHERE shop_id = ? AND statement_id = ?').bind(shopId, st.statement_id).run();
    }
    // 列表仍有下一页，或尚有结算单未取完明细（含本轮 60 张上限），都不能算完整成功。
    const complete = !pageToken && !await env.DB.prepare(
      'SELECT 1 FROM fin_statements WHERE shop_id = ? AND tx_synced = 0 LIMIT 1',
    ).bind(shopId).first();
    await releaseLease(env, shopId, 'finance', complete ? to : null);
    await finishRun(env, runId, pages, rows, refused || undefined, complete);
  } catch (e) {
    // 常见：应用没开通 Finance 权限。只记在同步记录里，经营页会提示，不发告警刷屏
    await releaseLease(env, shopId, 'finance', null);
    await finishRun(env, runId, pages, rows, String(e));
  }
}

export async function syncAllFinance(env: Env, lookbackDays: number) {
  for (const s of await activeShops(env)) await syncFinance(env, s.id, lookbackDays);
}
