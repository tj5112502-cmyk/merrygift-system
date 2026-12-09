// 商品图片同步（只读，2026-12-07）：商品详情接口 /product/202309/products/{id} 的主图（main_images）和 SKU 图（sales_attributes.sku_img）
// 复制进 R2：img/{k}.jpg 原图、img/{k}_t.jpg 300×300 缩略图，k = 图片 uri 的哈希（同一张图只存一份）。
// 商品 update_time 变了才重拉。Worker 每次运行的外部调用有上限：按调用数预算（budget）分批，每小时任务和每 15 分钟任务都跑一点，首次补完大约几小时。
import type { Env } from '../env';
import { now } from '../env';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { activeShops, finishRun, startRun } from './sync';

const MAX = 40;
const hashOf = async (uri: string) => {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(uri)));
  return [...d].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
};

interface Img { uri: string; urls: string[]; thumbs: string[]; w: number; h: number }
const imgOf = (x: any): Img | null =>
  x?.uri ? { uri: String(x.uri), urls: (x.urls ?? []).map(String), thumbs: (x.thumb_urls ?? []).map(String), w: Number(x.width) || 0, h: Number(x.height) || 0 } : null;

// 每次运行自己的计数和已见集合（不用模块变量：两轮同步同时跑会互相干扰）
interface Run { used: number; seen: Set<string> } // used = 外部调用数（fetch / R2 / 接口）
async function fetchFirst(run: Run, urls: string[]) {
  for (const u of urls) {
    run.used++;
    if (!/^https:\/\/[a-z0-9.-]+\.(ibyteimg|tiktokcdn|byteimg)\.com\//i.test(u)) continue; // 只拉 TikTok 图床
    try {
      const r = await fetch(u);
      if (r.ok && (r.headers.get('content-type') ?? '').startsWith('image/')) return r;
    } catch {}
  }
  return null;
}

/** 存一张图（已有就跳过），返回文件名 k */
async function store(env: Env, run: Run, img: Img) {
  const k = await hashOf(img.uri);
  if (run.seen.has(k)) return k; // 本次运行已确认存在的图（多个 SKU 共用一张图时不重复查）
  run.seen.add(k);
  run.used++;
  if (!(await env.RAW.head(`img/${k}.jpg`))) {
    run.used += 2;
    const o = await fetchFirst(run, img.urls);
    if (!o) return null;
    await env.RAW.put(`img/${k}.jpg`, o.body, { httpMetadata: { contentType: o.headers.get('content-type') ?? 'image/jpeg' } });
    const t = await fetchFirst(run, img.thumbs);
    if (t) await env.RAW.put(`img/${k}_t.jpg`, t.body, { httpMetadata: { contentType: t.headers.get('content-type') ?? 'image/jpeg' } });
  }
  return k;
}

export async function syncProductImages(env: Env, shopId: number, budget = 200, budgetMs = 60_000) {
  const deadline = Date.now() + budgetMs;
  const run: Run = { used: 0, seen: new Set() };
  const runId = await startRun(env, shopId, 'product_images', now(), now());
  let calls = 0, imgs = 0;
  try {
    const todo = (
      await env.DB.prepare(
        `SELECT product_id, IFNULL(update_time, 0) AS ut FROM products
          WHERE shop_id = ? AND images_at IS NOT IFNULL(update_time, 0)
          ORDER BY (status = 'ACTIVATE') DESC, IFNULL(status, '') = 'DELETED', update_time DESC LIMIT ?`,
        // 已删除的商品也拉图（2026-12-09）：订单、成本、商品流量里还有它们的历史数据，TikTok 详情接口仍然给图；排在最后，每个只拉一次
      ).bind(shopId, MAX).all<{ product_id: string; ut: number }>()
    ).results;
    if (!todo.length) {
      await finishRun(env, runId, 0, 0);
      return;
    }
    const ctx = await loadShopCtx(env, shopId);
    for (const p of todo) {
      if (Date.now() > deadline || run.used > budget) break;
      run.used++;
      let d: any;
      try {
        d = await ttsCall<any>(env, ctx, `/product/202309/products/${encodeURIComponent(p.product_id)}`);
        calls++;
      } catch (e) {
        calls++;
        // 商品已删 / 不在本店：记成已同步（空图），不再重试
        if (/28001007|12052700|not exist|not found/i.test(String(e))) {
          await env.DB.prepare('UPDATE products SET images_json = ?, images_at = ? WHERE shop_id = ? AND product_id = ?').bind('[]', p.ut, shopId, p.product_id).run();
          continue;
        }
        throw e;
      }
      const main: Array<{ k: string; w: number; h: number }> = [];
      for (const x of d?.main_images ?? []) {
        const img = imgOf(x);
        if (!img) continue;
        const k = await store(env, run, img);
        if (k) {
          main.push({ k, w: img.w, h: img.h });
          imgs++;
        }
      }
      const stmts: D1PreparedStatement[] = [
        env.DB.prepare('UPDATE products SET images_json = ?, images_at = ? WHERE shop_id = ? AND product_id = ?').bind(JSON.stringify(main), p.ut, shopId, p.product_id),
      ];
      for (const s of d?.skus ?? []) {
        const img = imgOf((s.sales_attributes ?? []).find((a: any) => a?.sku_img?.uri)?.sku_img);
        const k = img ? await store(env, run, img) : null;
        if (k) imgs++;
        stmts.push(env.DB.prepare('UPDATE product_skus SET image_k = ? WHERE shop_id = ? AND sku_id = ?').bind(k, shopId, String(s.id)));
      }
      await env.DB.batch(stmts);
    }
    await finishRun(env, runId, calls, imgs);
  } catch (e) {
    await finishRun(env, runId, calls, imgs, String(e));
  }
}

export async function syncAllProductImages(env: Env, budget = 200) {
  for (const s of await activeShops(env)) await syncProductImages(env, s.id, budget);
}
