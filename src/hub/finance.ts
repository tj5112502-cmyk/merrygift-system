// TikTok 结算同步：结算单（印尼按天出）+ 每张结算单里按订单的交易明细
// 字段在不同接口版本里嵌套位置不同（202309 平铺，202501 放在 *_breakdown 里），所以按字段名在整个对象里找
import type { Env } from '../env';
import { jakartaDay, now, toMinor } from '../env';
import { loadShopCtx, ttsCall, TtsError } from '../lib/tts';
import { activeShops, finishRun, releaseLease, startRun, takeLease } from './sync';

const STATEMENTS_PATH = '/finance/202309/statements';
// 明细必须用 202501：平台 2026-12-17 起换了一套结算单号，202309 的明细接口只认旧单号，拿新单号去查会返回「成功但 0 笔」
const txPath = (id: string) => `/finance/202501/statements/${encodeURIComponent(id)}/statement_transactions`;

// 旧单号最后一天。平台换号时把近 45 天的旧结算单用新单号又发了一遍（同一笔钱、两个单号，旧号都以 7 开头）。
// 这天及以前以库里的旧单为准，重发的不收；两套单号里个别订单落在不同日期，所以按日期切开，不能逐张配对。
const OLD_LEDGER_LAST_DAY = '2026-12-16';
const REISSUED = `day <= '${OLD_LEDGER_LAST_DAY}' AND statement_id NOT LIKE '7%'
  AND EXISTS (SELECT 1 FROM fin_statements old WHERE old.shop_id = ?1 AND old.statement_id LIKE '7%' AND old.day <= '${OLD_LEDGER_LAST_DAY}')`;

/** 清掉已经存进来的重发结算单，并把「标了已拉完、其实 0 笔明细」的结算单退回待拉。可重复执行 */
export async function repairStatements(env: Env, shopId: number) {
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM fin_transactions WHERE shop_id = ?1 AND statement_id IN (SELECT statement_id FROM fin_statements WHERE shop_id = ?1 AND ${REISSUED})`).bind(shopId),
    env.DB.prepare(`DELETE FROM fin_statements WHERE shop_id = ?1 AND ${REISSUED}`).bind(shopId),
    env.DB.prepare(
      `UPDATE fin_statements SET tx_synced = 0 WHERE shop_id = ?1 AND tx_synced = 1 AND day > '${OLD_LEDGER_LAST_DAY}'
          AND (IFNULL(settlement_minor, 0) != 0 OR IFNULL(revenue_minor, 0) != 0)
          AND NOT EXISTS (SELECT 1 FROM fin_transactions t WHERE t.shop_id = ?1 AND t.statement_id = fin_statements.statement_id)`,
    ).bind(shopId),
    // 202501 的明细不带币种（币种在结算单上），已经存成空的按所属结算单补上
    env.DB.prepare(
      `UPDATE fin_transactions SET currency = (SELECT s.currency FROM fin_statements s WHERE s.shop_id = ?1 AND s.statement_id = fin_transactions.statement_id)
        WHERE shop_id = ?1 AND currency IS NULL
          AND statement_id IN (SELECT statement_id FROM fin_statements WHERE shop_id = ?1 AND day > '${OLD_LEDGER_LAST_DAY}' AND currency IS NOT NULL)`,
    ).bind(shopId),
  ]);
}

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

/** 交易里所有金额字段（*_amount，以及 *_breakdown 里不带 _amount 的费用，含嵌套），键用字段名；同名字段出现在不同分组时加上分组名。
 *  只留数字，不留任何文字信息。202501 的费用合计叫 fee_tax_amount，统一存成 fee_amount，和旧明细能一起加总 */
export function amountsOf(x: any): Record<string, number> {
  const out: Record<string, number> = {};
  const walk = (o: any, parent: string, detail = false) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return;
    for (const [k0, v] of Object.entries(o)) {
      const k = !detail && k0 === 'fee_tax_amount' && !('fee_amount' in o) ? 'fee_amount' : k0;
      if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, k, detail || /_breakdown$/.test(k));
      else if ((detail || /_amount$/.test(k)) && typeof v !== 'boolean' && v !== '' && v !== null && Number.isFinite(Number(v))) {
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
    await repairStatements(env, shopId);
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
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12
            WHERE NOT (?4 <= '${OLD_LEDGER_LAST_DAY}' AND ?2 NOT LIKE '7%'
              AND EXISTS (SELECT 1 FROM fin_statements old WHERE old.shop_id = ?1 AND old.statement_id LIKE '7%' AND old.day <= '${OLD_LEDGER_LAST_DAY}'))
           ON CONFLICT(shop_id, statement_id) DO UPDATE SET
              -- 当天的结算单还在累计时金额会变，变了就要重拉明细
              tx_synced = CASE WHEN fin_statements.settlement_minor IS NOT excluded.settlement_minor OR fin_statements.revenue_minor IS NOT excluded.revenue_minor
                THEN 0 ELSE fin_statements.tx_synced END, settlement_minor = excluded.settlement_minor, revenue_minor = excluded.revenue_minor,
              fee_minor = excluded.fee_minor, shipping_minor = excluded.shipping_minor, adjustment_minor = excluded.adjustment_minor,
              payment_status = excluded.payment_status, synced_at = excluded.synced_at
           WHERE fin_statements.payment_status IS NOT excluded.payment_status OR fin_statements.settlement_minor IS NOT excluded.settlement_minor
              OR fin_statements.revenue_minor IS NOT excluded.revenue_minor`,
        ).bind(shopId, s.id, s.time, s.day, s.currency, s.settlement, s.revenue, s.fee, s.shipping, s.adjustment, s.status, now()),
      );
      if (stmts.length) await env.DB.batch(stmts);
      rows += stmts.length;
      pageToken = d?.next_page_token || undefined;
    } while (pageToken && Date.now() < deadline);

    // 2. 还没拉过明细的结算单。当天还在累计（ACCUMULATING）的先不拉，等平台出账后一次拉全
    const todo = (
      await env.DB.prepare(`SELECT statement_id, currency, (IFNULL(settlement_minor, 0) != 0 OR IFNULL(revenue_minor, 0) != 0) AS has_money FROM fin_statements
          WHERE shop_id = ? AND tx_synced = 0 AND payment_status IS NOT 'ACCUMULATING' ORDER BY statement_time LIMIT 60`).bind(shopId).all<{ statement_id: string; currency: string | null; has_money: number }>()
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
      let got = 0;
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
            shopId, x.id, st.statement_id, x.type, x.orderId, x.currency ?? d?.currency ?? st.currency, x.settlement, x.revenue, x.fee, x.shipping, x.adjustment,
            x.platformCommission, x.affiliateCommission, x.transactionFee, x.orderCreateTime, x.amounts, now(),
          ),
        );
        for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
        rows += stmts.length;
        got += stmts.length;
        tok = d?.next_page_token || undefined;
        if (!tok) {
          done = true;
          break;
        }
      }
      // 结算单有金额、接口却说 0 笔：不能当成拉完，否则回款会悄悄停在旧数上（2026-12-17 起就是这样停的）
      if (done && !got && st.has_money) {
        refused = 'statement returned no transactions';
        continue;
      }
      if (done) await env.DB.prepare('UPDATE fin_statements SET tx_synced = 1 WHERE shop_id = ? AND statement_id = ?').bind(shopId, st.statement_id).run();
    }
    // 列表仍有下一页，或尚有结算单未取完明细（含本轮 60 张上限），都不能算完整成功。
    const complete = !pageToken && !await env.DB.prepare(
      `SELECT 1 FROM fin_statements WHERE shop_id = ? AND tx_synced = 0 AND payment_status IS NOT 'ACCUMULATING' LIMIT 1`,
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
