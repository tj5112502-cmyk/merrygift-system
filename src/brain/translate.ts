// 标题翻译：把商品名、自营视频 / 直播标题翻成中文缓存起来，页面在中文界面下显示在原文下面。
// 只翻公开内容（商品名、视频标题），数据等级 general；每小时最多翻一批，出错就停，不反复重试。
import type { Env } from '../env';
import { now } from '../env';
import { runTask } from './brain';

const BATCH = 40;
const CJK = /[一-鿿]/;

const SOURCES = `SELECT title AS t FROM products UNION SELECT title FROM own_videos UNION SELECT title FROM own_lives`;

export async function translatePending(env: Env, limit = 120) {
  const rows = (
    await env.DB.prepare(
      `SELECT t FROM (${SOURCES}) WHERE t IS NOT NULL AND TRIM(t) != '' AND NOT EXISTS (SELECT 1 FROM translations x WHERE x.src = t AND x.lang = 'zh') LIMIT ?`,
    )
      .bind(limit)
      .all<{ t: string }>()
  ).results.map((r) => r.t);
  let done = 0;
  // 已经是中文的不用翻
  const zh = rows.filter((t) => CJK.test(t));
  if (zh.length) await env.DB.batch(zh.map((t) => env.DB.prepare(`INSERT OR IGNORE INTO translations (src, lang, text, at) VALUES (?, 'zh', ?, ?)`).bind(t, t, now())));
  const todo = rows.filter((t) => !CJK.test(t));
  for (let i = 0; i < todo.length; i += BATCH) {
    const items = todo.slice(i, i + BATCH);
    const r = await runTask(env, {
      userId: null,
      task: 'translate',
      dataClass: 'general',
      json: true,
      maxTokens: 4000,
      system:
        '你是电商翻译。把 TikTok Shop 印尼店铺的商品名、短视频标题、直播标题（印尼语或英语，可能带话题标签和表情）翻译成简洁自然的简体中文。品牌名（MerryGift、Maiden Anna 等）、香水编号和容量（如 21、30 mL）保持原样；话题标签翻成中文意思，不带 #；表情去掉。只输出 JSON：{"zh": [与输入同顺序、同数量的译文]}。',
      prompt: JSON.stringify({ items }),
    });
    if (!r.ok || !r.text) return { done, error: r.error ?? 'empty' };
    let out: unknown;
    try {
      out = JSON.parse(r.text.replace(/^```(?:json)?\s*|\s*```$/g, '')).zh;
    } catch {
      return { done, error: 'bad json' };
    }
    if (!Array.isArray(out) || out.length !== items.length) return { done, error: 'length mismatch' };
    const t = now();
    await env.DB.batch(
      items.map((src, k) => env.DB.prepare(`INSERT OR REPLACE INTO translations (src, lang, text, at) VALUES (?, 'zh', ?, ?)`).bind(src, String(out[k] ?? '').slice(0, 500), t)),
    );
    done += items.length;
  }
  return { done, left: rows.length === limit };
}

/** 取一批原文的中文译文；返回渲染函数：中文界面且有不同于原文的译文时给出一行灰字 */
export async function zhLines(env: Env, lang: string, texts: Array<string | null | undefined>) {
  const uniq = [...new Set(texts.filter((x): x is string => !!x && !CJK.test(x)))];
  const map = new Map<string, string>();
  if (lang === 'zh' && uniq.length)
    for (let i = 0; i < uniq.length; i += 90) {
      const part = uniq.slice(i, i + 90);
      const rs = (await env.DB.prepare(`SELECT src, text FROM translations WHERE lang = 'zh' AND src IN (${part.map(() => '?').join(',')})`).bind(...part).all<{ src: string; text: string }>()).results;
      for (const r of rs) map.set(r.src, r.text);
    }
  return (src: string | null | undefined, esc: (s: string) => string) => {
    const z = src ? map.get(src) : undefined;
    return z && z !== src ? `<div class="muted" style="font-size:12px">${esc(z)}</div>` : '';
  };
}
