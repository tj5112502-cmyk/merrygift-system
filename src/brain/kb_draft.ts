// 知识库 AI 起草（只用公开的商品信息和知识库内容，数据等级 general）。结果只是草稿，编辑人核对后保存。
import type { Env } from '../env';
import { now } from '../env';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { runTask } from './brain';

export const PRODUCT_FIELDS = ['selling', 'notes', 'audience', 'usage', 'faq', 'donts'] as const;

export async function saveDraft(env: Env, userId: number, key: string, body: unknown) {
  await env.DB.prepare('INSERT OR REPLACE INTO kb_drafts (user_id, key, body, at) VALUES (?, ?, ?, ?)').bind(userId, key, JSON.stringify(body), now()).run();
}
/** 取出草稿后删掉（只用一次），超过 1 天的不要 */
export async function takeDraft(env: Env, userId: number, key: string): Promise<any | null> {
  const r = await env.DB.prepare('SELECT body, at FROM kb_drafts WHERE user_id = ? AND key = ?').bind(userId, key).first<{ body: string; at: number }>();
  if (!r) return null;
  await env.DB.prepare('DELETE FROM kb_drafts WHERE user_id = ? AND key = ?').bind(userId, key).run();
  if (now() - r.at > 86400) return null;
  try {
    return JSON.parse(r.body);
  } catch {
    return null;
  }
}

const parseJson = (t: string) => JSON.parse(t.replace(/^```(?:json)?\s*|\s*```$/g, ''));

/** 读商品详情（只读接口），让 AI 看标题、类目、属性、SKU、详情文字和详情图，写资料卡草稿 */
export async function draftProductCard(env: Env, userId: number, shopId: number, productId: string) {
  const ctx = await loadShopCtx(env, shopId);
  const p = await ttsCall<any>(env, ctx, `/product/202309/products/${encodeURIComponent(productId)}`, {});
  const descHtml = String(p?.description ?? '');
  const descText = descHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 4000);
  const descImgs = [...descHtml.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  const mainImgs = (p?.main_images ?? []).map((i: any) => i?.urls?.[0]).filter(Boolean);
  const images = [...descImgs.slice(0, 6), ...mainImgs.slice(0, 2)].filter((u) => /^https:\/\//.test(u)).slice(0, 8);
  const material = {
    title: p?.title,
    category: (p?.category_chains ?? []).map((c: any) => c.local_name).join(' > '),
    attributes: (p?.product_attributes ?? []).map((a: any) => `${a.name}: ${(a.values ?? []).map((v: any) => v.name).join(', ')}`),
    skus: (p?.skus ?? []).map((s: any) => ({ attrs: (s.sales_attributes ?? []).map((a: any) => `${a.name} ${a.value_name}`).join(' / '), price: s.price?.tax_exclusive_price ?? s.price?.sale_price })),
    description_text: descText,
  };
  const r = await runTask(env, {
    userId,
    task: 'kb_draft',
    dataClass: 'general',
    json: true,
    maxTokens: 3000,
    images,
    system: `你在给 TikTok Shop 印尼香水店写内部商品资料卡，给主播、剪辑和达人 BD 用。只根据给你的商品信息和图片写，图片里能看到的香调、成分、容量、卖点要写进去；看不出来的不要编，写「待补充」。
每个字段用简体中文写要点（每行一条，用「- 」开头），最后一行写「ID: 」加印尼语要点，方便印尼同事看。
字段：selling 卖点；notes 香调 / 成分（前中后调、留香）；audience 适合人群和场景；usage 用法（两层香水要写摇匀等）；faq 买家常问的问题和回答（3–5 条）；donts 直播和视频里不能说的话（夸大功效、绝对化用语、医疗功效、和竞品对比等，结合这个商品写）。
只输出 JSON：{"selling":"","notes":"","audience":"","usage":"","faq":"","donts":""}`,
    prompt: JSON.stringify(material),
  });
  if (!r.ok || !r.text) throw new Error(r.error ?? 'AI 没有返回内容');
  const out = parseJson(r.text);
  const draft: Record<string, string> = {};
  for (const k of PRODUCT_FIELDS) if (typeof out[k] === 'string' && out[k].trim()) draft[k] = out[k].trim().slice(0, 8000);
  return { draft, model: `${r.provider}/${r.model}`, images: images.length };
}

const SCRIPT_RULES: Record<string, string> = {
  live: '直播话术：分段写（开场留人、产品讲解、试香 / 演示、逼单、福利、互动问答），每段给出可以直接念的句子。',
  video: '短视频脚本：总长不超过 30 秒；如果用达人原声，原声不超过 10 秒。按镜头写（时间、画面、口播 / 字幕），前 3 秒要有钩子。',
  brief: '达人 brief：写清楚合作商品、核心卖点（最多 3 个）、必须出现的内容、不能说的话、视频结构建议、挂车和发布要求。',
  other: '按需求写成清楚的要点。',
};

/** 按知识库里的商品资料卡和用户的要求写话术 / 脚本草稿 */
export async function draftScript(env: Env, userId: number, o: { subtype: string; lang: 'id' | 'zh' | 'both'; ask: string; product?: { title: string | null; card: Record<string, string> | null } }) {
  const langRule = o.lang === 'id' ? '全文用印尼语（口语、自然，适合印尼观众）。' : o.lang === 'zh' ? '全文用简体中文。' : '先写印尼语版本（直接能用），再写一份对应的中文翻译。';
  const r = await runTask(env, {
    userId,
    task: 'kb_draft',
    dataClass: 'general',
    maxTokens: 3000,
    system: `你在给 TikTok Shop 印尼香水店写内部话术和脚本。${SCRIPT_RULES[o.subtype] ?? SCRIPT_RULES.other}${langRule}
只使用资料卡里的信息讲卖点，不要编造香调、功效、价格和活动；资料卡里「不能说」的内容一律不要出现。直接输出正文，不要解释。`,
    prompt: JSON.stringify({ requirement: o.ask || '（没有额外要求）', product: o.product ?? null }),
  });
  if (!r.ok || !r.text) throw new Error(r.error ?? 'AI 没有返回内容');
  return { body: r.text.trim().slice(0, 30000), model: `${r.provider}/${r.model}` };
}
