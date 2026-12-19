// 合同 AI 审核（KOL-06）+ 要点提取（KOL-07）
// 合同、发票原文 → 文字 → DeepSeek（合同审核是数据分级的特例，可以发 DeepSeek）
// 输出：问题清单（高/中/低三级，中文 + 印尼语）+ 合同要点（报价、付款节点、修改轮次、广告授权码、交付日期、直播要求）
import { extractText, getDocumentProxy } from 'unpdf';
import { strFromU8, unzipSync } from 'fflate';
import { runTask } from '../brain/brain';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, getSetting } from '../lib/db';
import { event, getCollab, KolError } from './service';

const MAX_CHARS = 60_000; // 合同正文上限，超出截断并提示

// PDF / Word 转文字；图片或扫描件读不出文字时返回空串
export async function fileToText(bytes: Uint8Array, name: string): Promise<string> {
  const lower = name.toLowerCase();
  if (bytes[0] === 0x25 && bytes[1] === 0x50) {
    const pdf = await getDocumentProxy(bytes);
    const { text } = await extractText(pdf, { mergePages: true });
    return String(text).replace(/[ \t]+\n/g, '\n').trim();
  }
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && (lower.endsWith('.docx') || lower.endsWith('.doc') || true)) {
    const z = unzipSync(bytes, { filter: (f) => f.name === 'word/document.xml' });
    const xml = z['word/document.xml'];
    if (!xml) return '';
    const doc = strFromU8(xml);
    const paras = doc.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? [];
    return paras
      .map((p) =>
        p
          .replace(/<w:tab\/>/g, '\t')
          .replace(/<w:br\/>/g, '\n')
          .replace(/<[^>]+>/g, '')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&apos;/g, "'"),
      )
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return '';
}

export async function r2Text(env: Env, key: string | null) {
  if (!key) return '';
  const obj = await env.RAW.get(key);
  if (!obj) return '';
  return fileToText(new Uint8Array(await obj.arrayBuffer()), key);
}

export const DEFAULT_RULES = `1. 甲乙双方名称、达人 TikTok 账号、品牌和商品名称是否与我方信息一致。
2. 合作费用（税前报价、含税总额）、付款比例、付款节点和每笔的付款时间是否与系统记录一致；金额只和发票核对，不自行计算税费。
3. 尾款必须在视频发布后支付；如合同写成发布前支付全款或尾款，列为高风险。
4. 交付内容：视频条数或直播场次、时长、发布日期、挂车商品是否写清。
5. 修改轮次（脚本、初稿）是否写明；没写明列为中风险。
6. 广告授权码（Spark Ads / 授权码）是否约定提供、提供期限。
7. 视频保留时长、不得删除或隐藏的期限，素材使用权（我方能否二次剪辑、投放）及期限。
8. 违约责任：达人未按期发布、内容不合格、删除视频时的退款或赔偿是否对我方有利。
9. 排他条款、竞品限制、保密条款是否合理。
10. 签字、日期、身份信息、银行账户户名是否与达人本人一致（只判断是否一致，不要在输出里复述账号号码）。`;

const SYSTEM = `你是 MerryGift 的达人合作合同审核员，熟悉印尼语合同。对照「标准模板」和「审核规则」检查达人返回的合同和发票，找出信息错误和对我方不利的条款风险。
只依据给到的文字判断，看不清或缺失的写明「无法确认」。不要在输出里复述银行账号、身份证号、手机号。
输出严格的 JSON，结构如下（不要输出 JSON 以外的内容）：
{
  "summary_zh": "一句话结论（中文）",
  "summary_id": "一句话结论（印尼语）",
  "issues": [
    {"severity": "high|medium|low", "category": "信息错误|条款风险|金额与发票|缺失条款",
     "clause": "合同原文中相关的一句（不超过 40 字，可省略）",
     "problem_zh": "问题说明（中文）", "problem_id": "问题说明（印尼语）",
     "suggestion_zh": "修改建议（中文）", "suggestion_id": "修改建议（印尼语）"}
  ],
  "fields": {
    "quote_idr": 合同写的合作费用（税前，整数，单位印尼盾，没有写 null）,
    "invoice_amount_idr": 发票金额（整数，没有发票 null）,
    "payments": [{"label": "节点名称", "percent": 比例数字, "trigger": "signing|script_approved|draft_approved|published"}],
    "script_rounds": 脚本修改轮次（整数或 null）,
    "draft_rounds": 初稿修改轮次（整数或 null）,
    "need_ad_code": 是否要求提供广告授权码（true/false）,
    "delivery_date": "交付或发布日期 YYYY-MM-DD 或 null",
    "live_sessions": 直播场次（整数或 null）,
    "live_minutes": 每场时长分钟（整数或 null）,
    "live_requirement": "其他直播要求或 null"
  }
}
severity：high = 会造成金额损失或合同无法执行，必须改；medium = 对我方不利或约定不清，建议改；low = 格式、错别字等小问题。`;

export interface ReviewResult {
  summary_zh?: string;
  summary_id?: string;
  issues?: Array<{
    severity: 'high' | 'medium' | 'low';
    category?: string;
    clause?: string;
    problem_zh?: string;
    problem_id?: string;
    suggestion_zh?: string;
    suggestion_id?: string;
  }>;
  fields?: {
    quote_idr?: number | null;
    invoice_amount_idr?: number | null;
    payments?: Array<{ label: string; percent: number; trigger: string }>;
    script_rounds?: number | null;
    draft_rounds?: number | null;
    need_ad_code?: boolean;
    delivery_date?: string | null;
    live_sessions?: number | null;
    live_minutes?: number | null;
    live_requirement?: string | null;
  };
  notes?: string[];
}

function parseJson(text: string): ReviewResult {
  const s = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  return JSON.parse(start >= 0 ? s.slice(start, end + 1) : s);
}

// 只将固定的本地提示写入审核记录、页面和重定向地址。历史错误也不直接展示。
const reviewUnavailable='暂时无法审核合同，请联系管理员后重试';
const localNotices=new Set([
  '请先上传达人返回的合同','上一次审核还在进行中，请稍后刷新',
  '合同读不出文字（可能是扫描件或图片）。请上传 Word 或可复制文字的 PDF',
  reviewUnavailable,
]);
export function reviewNotice(error:unknown) {
  const msg=error instanceof KolError?error.message:error;
  return typeof msg==='string' && localNotices.has(msg) ? msg : reviewUnavailable;
}

export async function runContractReview(env: Env, user: SessionUser, collabId: number, invoiceAmountMinor: number | null) {
  const c = await getCollab(env, collabId);
  if (!c.contract_key) throw new KolError('请先上传达人返回的合同');
  const running = await env.DB.prepare(`SELECT id FROM kol_reviews WHERE collab_id = ? AND status = 'running' AND created_at > ?`)
    .bind(c.id, now() - 300)
    .first();
  if (running) throw new KolError('上一次审核还在进行中，请稍后刷新');

  const r = await env.DB.prepare(
    `INSERT INTO kol_reviews (collab_id, contract_key, invoice_key, invoice_amount_minor, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(c.id, c.contract_key, c.invoice_key, invoiceAmountMinor, user.id, now())
    .run();
  const reviewId = r.meta.last_row_id as number;

  try {
    const notes: string[] = [];
    let contract = await r2Text(env, c.contract_key);
    if (!contract) throw new KolError('合同读不出文字（可能是扫描件或图片）。请上传 Word 或可复制文字的 PDF');
    if (contract.length > MAX_CHARS) {
      contract = contract.slice(0, MAX_CHARS);
      notes.push('合同过长，只审核了前 60000 字');
    }
    const invoice = await r2Text(env, c.invoice_key);
    if (c.invoice_key && !invoice) notes.push('发票是图片或扫描件，读不出文字，金额按手填值核对');

    const cr = await env.DB.prepare('SELECT handle, nickname FROM creators WHERE id = ?').bind(c.creator_id).first<{ handle: string; nickname: string | null }>();
    const shop = await env.DB.prepare('SELECT name FROM shops WHERE id = ?').bind(c.shop_id).first<{ name: string }>();
    const template = (await getSetting(env, 'kol_contract_template')) ?? '';
    const rules = (await getSetting(env, 'kol_review_rules')) || DEFAULT_RULES;
    const products: Array<{ product_id: string; commission_bp: number }> = c.products ? JSON.parse(c.products) : [];

    const payPlan = (await env.DB.prepare('SELECT label, percent_bp, amount_minor, due_mode, due_days, due_date FROM kol_payments WHERE collab_id = ? ORDER BY seq').bind(c.id).all<any>()).results
      .map((p) => `${p.label} ${p.percent_bp / 100}% Rp ${(p.amount_minor / 100).toLocaleString('en-US')}，${p.due_mode === 'date' ? `付款日 ${p.due_date}` : p.due_mode === 'signing' ? `签约后 ${p.due_days} 天` : p.due_mode === 'published' ? `首发后 ${p.due_days} 天` : p.due_mode === 'accepted' ? `全部验收后 ${p.due_days} 天` : '付款时间未填'}`)
      .join('；');
    const prompt = `【我方系统记录】
店铺：${shop?.name ?? ''}
达人账号：@${cr?.handle ?? ''}${cr?.nickname ? `（${cr.nickname}）` : ''}
合作形式：${c.kind === 'live' ? '直播' : '短视频'}
系统里的税前报价：${c.quote_minor ? `Rp ${(c.quote_minor / 100).toLocaleString('en-US')}` : '未填'}
系统里的合同含税总额（BD 填）：${(c as any).gross_minor ? `Rp ${((c as any).gross_minor / 100).toLocaleString('en-US')}` : '未填'}
系统里的付款节点：${payPlan || '未填'}
系统里的商品与佣金：${products.length ? products.map((p) => `${p.product_id} ${p.commission_bp / 100}%`).join('；') : '未填'}
${invoiceAmountMinor ? `BD 手填的发票金额：Rp ${(invoiceAmountMinor / 100).toLocaleString('en-US')}` : ''}

【审核规则】
${rules}

【标准模板】
${template ? template.slice(0, 30_000) : '（暂未上传标准模板，只按审核规则检查）'}

【达人返回的合同】
${contract}

【发票】
${invoice ? invoice.slice(0, 8_000) : c.invoice_key ? '（发票为图片，见手填金额）' : '（未上传发票）'}`;

    const res = await runTask(env, { userId: user.id, task: 'contract_review', dataClass: 'sensitive', system: SYSTEM, prompt, json: true, maxTokens: 6000 });
    if (!res.ok) throw new KolError(reviewUnavailable);
    const out = parseJson(res.text ?? '');
    out.notes = [...(out.notes ?? []), ...notes];
    if (!template) out.notes.push('还没有上传标准模板，这次只按审核规则检查');
    await env.DB.prepare(`UPDATE kol_reviews SET status = 'done', provider = ?, model = ?, result = ?, finished_at = ? WHERE id = ?`)
      .bind(res.provider, res.model, JSON.stringify(out), now(), reviewId)
      .run();
    const n = (sev: string) => (out.issues ?? []).filter((i) => i.severity === sev).length;
    await event(env, c.id, user.id, 'review', `AI 合同审核完成：高 ${n('high')} · 中 ${n('medium')} · 低 ${n('low')}`);
    await audit(env, { actor_type: 'brain', actor_id: user.id, action: 'kol.contract.review', target: String(c.id), shop_id: c.shop_id, after: { review_id: reviewId, provider: res.provider } });
    return reviewId;
  } catch (e) {
    await env.DB.prepare(`UPDATE kol_reviews SET status = 'error', error = ?, finished_at = ? WHERE id = ?`).bind(reviewNotice(e), now(), reviewId).run();
    throw new KolError(reviewNotice(e));
  }
}

export async function latestReview(env: Env, collabId: number) {
  const r = await env.DB.prepare(`SELECT r.* FROM kol_reviews r JOIN kol_collabs c ON c.id=r.collab_id
    WHERE r.collab_id=? AND r.terms_json IS NULL AND r.contract_key=c.contract_key AND r.invoice_key IS c.invoice_key ORDER BY r.id DESC LIMIT 1`).bind(collabId).first<any>();
  if (!r) return null;
  return { ...r, parsed: r.result ? (JSON.parse(r.result) as ReviewResult) : null };
}

// 管理员在设置页粘贴一段合同文字试审，检查模板和规则的效果（不写入任何合作）
export async function trialReview(env: Env, user: SessionUser, contract: string) {
  const template = (await getSetting(env, 'kol_contract_template')) ?? '';
  const rules = (await getSetting(env, 'kol_review_rules')) || DEFAULT_RULES;
  const prompt = `【审核规则】\n${rules}\n\n【标准模板】\n${template ? template.slice(0, 30_000) : '（暂未上传标准模板，只按审核规则检查）'}\n\n【达人返回的合同】\n${contract.slice(0, MAX_CHARS)}\n\n【发票】\n（未上传发票）`;
  const res = await runTask(env, { userId: user.id, task: 'contract_review', dataClass: 'sensitive', system: SYSTEM, prompt, json: true, maxTokens: 6000 });
  if (!res.ok) throw new KolError(reviewUnavailable);
  try { return { provider: res.provider, model: res.model, result: parseJson(res.text ?? '') }; }
  catch { throw new KolError(reviewUnavailable); }
}
