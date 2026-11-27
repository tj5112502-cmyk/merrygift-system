// KOL-13 脚本 AI 初审：BD 提交脚本后自动跑；对照这个合作最新一版 brief 的必提卖点、合同挂车商品，查违规和夸大说法。
// 只给审批人参考（BD 看不到）、不拦流程；AI 只列证据和问题，通过还是退回由审批人决定。中文、印尼语两版。
import type { Env } from '../env';
import { now } from '../env';
import { getSetting } from '../lib/db';
import { runTask } from '../brain/brain';
import { r2Text } from './review';

export const DEFAULT_SCRIPT_RULES = `1. 不得夸大功效或使用绝对化用语（如：最好、第一、100%、永久、根治、立刻见效）。
2. 不得提及或贬低竞品品牌，不得出现其他品牌的 logo 或名称。
3. 价格、优惠、赠品信息要和当期活动一致，不得承诺平台没有的优惠。
4. 不得出现医疗、治疗、药效类说法；香水类不得宣称“治疗失眠、抗菌”等功能。
5. 不得引导站外交易（WhatsApp、私下转账、其他平台链接）。
6. 不得出现低俗、歧视、危险行为等 TikTok 社区规范禁止的内容。`;

export type CheckResult = {
  selling_points: Array<{ point: string; covered: 'yes' | 'partial' | 'no'; evidence?: string; note_zh?: string; note_id?: string }>;
  products: Array<{ name: string; status: 'ok' | 'missing' | 'wrong'; evidence?: string; note_zh?: string; note_id?: string }>;
  violations: Array<{ level: 'high' | 'medium' | 'low'; quote: string; rule?: string; reason_zh: string; reason_id: string }>;
  summary_zh: string;
  summary_id: string;
  brief_missing?: boolean;
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n…（后面省略）` : s);

async function versionText(env: Env, v: { body: string | null; file_key: string | null; link: string | null }) {
  const parts = [v.body?.trim() ?? ''];
  if (v.file_key) parts.push(await r2Text(env, v.file_key).catch(() => ''));
  return parts.filter(Boolean).join('\n\n').trim();
}

/** 跑一次初审（同一版可以重跑，留最新结果）；返回检查记录 id */
export async function runScriptPrecheck(env: Env, versionId: number, userId: number | null) {
  const t = now();
  const v = await env.DB.prepare('SELECT * FROM kol_versions WHERE id = ?').bind(versionId).first<any>();
  if (!v || v.kind !== 'script') return null;
  const ins = await env.DB.prepare(`INSERT INTO kol_ai_checks (version_id, collab_id, kind, status, created_by, created_at, updated_at) VALUES (?, ?, 'script', 'running', ?, ?, ?)`)
    .bind(v.id, v.collab_id, userId, t, t)
    .run();
  const id = Number(ins.meta.last_row_id);
  const done = (status: string, o: { result?: unknown; provider?: string; model?: string; error?: string }) =>
    env.DB.prepare('UPDATE kol_ai_checks SET status = ?, result_json = ?, provider = ?, model = ?, error = ?, updated_at = ? WHERE id = ?')
      .bind(status, o.result ? JSON.stringify(o.result) : null, o.provider ?? null, o.model ?? null, o.error?.slice(0, 500) ?? null, now(), id)
      .run();
  try {
    const script = await versionText(env, v);
    if (!script) {
      await done('skipped', { error: v.link ? '脚本只给了外部链接，系统读不到内容；请把文字贴进来或上传 Word / PDF' : '脚本没有可读的文字' });
      return id;
    }
    const col = await env.DB.prepare('SELECT c.shop_id, c.products, c.kind, cr.handle FROM kol_collabs c JOIN creators cr ON cr.id = c.creator_id WHERE c.id = ?').bind(v.collab_id).first<any>();
    const brief = await env.DB.prepare(`SELECT * FROM kol_versions WHERE collab_id = ? AND kind = 'brief' ORDER BY version DESC LIMIT 1`).bind(v.collab_id).first<any>();
    const briefText = brief ? await versionText(env, brief) : '';
    let prods: Array<{ id: string; title: string }> = [];
    try {
      const list = JSON.parse(col?.products ?? '[]') as Array<{ product_id: string }>;
      for (const p of list.slice(0, 10)) {
        const r = await env.DB.prepare('SELECT title FROM products WHERE shop_id = ? AND product_id = ?').bind(col.shop_id, String(p.product_id)).first<{ title: string | null }>();
        prods.push({ id: String(p.product_id), title: r?.title ?? String(p.product_id) });
      }
    } catch {
      prods = [];
    }
    const rules = (await getSetting(env, 'kol_script_rules')) || DEFAULT_SCRIPT_RULES;
    const system = `你是 TikTok Shop 印尼站的达人内容审核助理，替电商主管做脚本「客观项」初审。只检查事实，不评价创意好坏，不决定通过或退回。
脚本通常是印尼语。逐条给出原文依据（直接引用脚本里的句子）。看不出来的写「无法判断」，不要猜。
只输出 JSON，结构：
{"selling_points":[{"point":"brief 里的必提卖点（原文，简短）","covered":"yes|partial|no","evidence":"脚本里对应的原句，没有就留空","note_zh":"中文说明","note_id":"印尼语说明"}],
 "products":[{"name":"挂车商品名","status":"ok|missing|wrong","evidence":"脚本里提到它的原句","note_zh":"","note_id":""}],
 "violations":[{"level":"high|medium|low","quote":"脚本原句","rule":"违反的规则编号","reason_zh":"中文原因","reason_id":"印尼语原因"}],
 "summary_zh":"两三句中文总结：哪些卖点漏了、商品对不对、有没有违规","summary_id":"同样内容的印尼语"}
规则：
- selling_points：从 brief 里提取所有「必须提到」的卖点（brief 写明的卖点、关键信息、必说内容），逐条判断脚本有没有讲到；意思讲到即可算 yes，只讲了一部分算 partial。
- products：合同挂车商品每个一条；脚本提到了别的商品（不在清单里）也列出来，status=wrong。
- violations：按下面的审核规则找，没有就给空数组；level：会被平台限流或下架的为 high，可能有风险的为 medium，措辞建议为 low。
审核规则：
${rules}`;
    const prompt = `【brief（最新一版）】
${briefText ? clip(briefText, 8000) : '（这个合作还没有 brief）'}

【合同挂车商品】
${prods.length ? prods.map((p) => `- ${p.title}（ID ${p.id}）`).join('\n') : '（合同里没写挂车商品）'}

【达人 @${col?.handle ?? '?'} 提交的脚本 v${v.version}】
${clip(script, 12000)}`;
    const r = await runTask(env, { userId, task: 'script_precheck', dataClass: 'general', system, prompt, json: true, maxTokens: 3000 });
    if (!r.ok || !r.text) {
      await done('error', { error: r.error ?? 'AI 没有返回内容' });
      return id;
    }
    let res: CheckResult;
    try {
      res = JSON.parse(r.text.replace(/^```(json)?|```$/g, '').trim());
    } catch {
      await done('error', { error: 'AI 返回的不是 JSON', provider: r.provider, model: r.model });
      return id;
    }
    res.selling_points = Array.isArray(res.selling_points) ? res.selling_points : [];
    res.products = Array.isArray(res.products) ? res.products : [];
    res.violations = Array.isArray(res.violations) ? res.violations : [];
    res.brief_missing = !briefText;
    await done('done', { result: res, provider: r.provider, model: r.model });
    return id;
  } catch (e) {
    await done('error', { error: String((e as Error).message ?? e) });
    return id;
  }
}

export async function latestCheck(env: Env, versionId: number) {
  return env.DB.prepare('SELECT * FROM kol_ai_checks WHERE version_id = ? ORDER BY id DESC LIMIT 1').bind(versionId).first<any>();
}

/** 问题数：漏掉 / 部分讲到的卖点 + 不对的商品 + 违规 */
export function issueCount(r: CheckResult) {
  return r.selling_points.filter((x) => x.covered !== 'yes').length + r.products.filter((x) => x.status !== 'ok').length + r.violations.length;
}
