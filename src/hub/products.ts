// 商品同步（只读）：每小时全量拉一次商品和 SKU（商品数量不多），没变就不写
import type { Env } from '../env';
import { now, toMinor } from '../env';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { activeShops, finishRun, startRun } from './sync';

const SEARCH = '/product/202502/products/search';

export function parseProduct(p: any) {
  const skus = (p.skus ?? []).map((s: any) => {
    const inv = (s.inventory ?? []).map((w: any) => ({ warehouse_id: String(w.warehouse_id ?? ''), quantity: Number(w.quantity ?? w.available_stock ?? 0) }));
    const attrs = (s.sales_attributes ?? []).map((a: any) => a.value_name ?? a.name).filter(Boolean);
    return {
      id: String(s.id),
      sellerSku: s.seller_sku ?? null,
      name: attrs.length ? attrs.join(' / ') : null,
      currency: s.price?.currency ?? null,
      list: toMinor(s.price?.tax_exclusive_price ?? s.price?.original_price),
      sale: toMinor(s.price?.sale_price ?? s.price?.tax_exclusive_price),
      stock: inv.reduce((t: number, w: { quantity: number }) => t + w.quantity, 0),
      stockJson: JSON.stringify(inv),
    };
  });
  return {
    id: String(p.id),
    title: p.title ?? null,
    status: p.status ?? null,
    audit: p.audit?.status ?? p.audit_status ?? null,
    createTime: Number(p.create_time) || null,
    updateTime: Number(p.update_time) || null,
    skus,
  };
}

export async function syncProducts(env: Env, shopId: number, budgetMs = 120_000) {
  const deadline = Date.now() + budgetMs;
  const runId = await startRun(env, shopId, 'products', now(), now());
  let pages = 0;
  let rows = 0;
  try {
    const ctx = await loadShopCtx(env, shopId);
    let token: string | undefined;
    do {
      const d = await ttsCall<any>(env, ctx, SEARCH, { method: 'POST', query: { page_size: 100, page_token: token }, body: {}, keepRaw: true });
      pages++;
      const stmts: D1PreparedStatement[] = [];
      for (const p of (d?.products ?? []).map(parseProduct)) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO products (shop_id, product_id, title, status, audit_status, create_time, update_time, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(shop_id, product_id) DO UPDATE SET title = excluded.title, status = excluded.status, audit_status = excluded.audit_status,
                update_time = excluded.update_time, synced_at = excluded.synced_at
             WHERE products.update_time IS NOT excluded.update_time OR products.status IS NOT excluded.status OR products.audit_status IS NOT excluded.audit_status`,
          ).bind(shopId, p.id, p.title, p.status, p.audit, p.createTime, p.updateTime, now()),
        );
        for (const s of p.skus)
          stmts.push(
            env.DB.prepare(
              `INSERT INTO product_skus (shop_id, sku_id, product_id, seller_sku, sku_name, currency, list_price_minor, sale_price_minor, stock, stock_json, synced_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(shop_id, sku_id) DO UPDATE SET seller_sku = excluded.seller_sku, sku_name = excluded.sku_name, currency = excluded.currency,
                  list_price_minor = excluded.list_price_minor, sale_price_minor = excluded.sale_price_minor, stock = excluded.stock, stock_json = excluded.stock_json,
                  synced_at = excluded.synced_at
               WHERE product_skus.stock_json IS NOT excluded.stock_json OR product_skus.sale_price_minor IS NOT excluded.sale_price_minor
                  OR product_skus.list_price_minor IS NOT excluded.list_price_minor OR product_skus.seller_sku IS NOT excluded.seller_sku
                  OR product_skus.sku_name IS NOT excluded.sku_name`,
            ).bind(shopId, s.id, p.id, s.sellerSku, s.name, s.currency, s.list, s.sale, s.stock, s.stockJson, now()),
          );
        rows++;
      }
      for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
      token = d?.next_page_token || undefined;
    } while (token && Date.now() < deadline);
    await finishRun(env, runId, pages, rows);
  } catch (e) {
    await finishRun(env, runId, pages, rows, String(e));
  }
}

/** 库存推送用：只更新已有规格的可售库存。available_quantity 与商品列表的 quantity 同口径 */
export async function refreshStock(env: Env, shopId: number, skuId: string) {
  if (!/^\d{6,25}$/.test(skuId)) return false;
  const d = await ttsCall<any>(env, await loadShopCtx(env, shopId), '/product/202309/inventory/search', { method: 'POST', body: { sku_ids: [skuId] } });
  const sku = (d?.inventory ?? []).flatMap((p: any) => p.skus ?? []).find((s: any) => String(s.id) === skuId);
  if (!Array.isArray(sku?.warehouse_inventory) || !sku.warehouse_inventory.length) return false;
  const inv = sku.warehouse_inventory.map((w: any) => ({ warehouse_id: String(w.warehouse_id ?? ''), quantity: Number(w.available_quantity ?? 0) }));
  if (inv.some((w: { quantity: number }) => !Number.isSafeInteger(w.quantity) || w.quantity < 0)) return false;
  const r = await env.DB.prepare('UPDATE product_skus SET stock=?,stock_json=?,synced_at=? WHERE shop_id=? AND sku_id=?')
    .bind(inv.reduce((t: number, w: { quantity: number }) => t + w.quantity, 0), JSON.stringify(inv), now(), shopId, skuId).run();
  return (r.meta.changes ?? 0) > 0;
}

export async function syncAllProducts(env: Env) {
  for (const s of await activeShops(env)) await syncProducts(env, s.id);
}
