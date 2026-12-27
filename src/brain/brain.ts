// AI 大脑骨架：任务 → 模型路由、数据分级拦截、调用日志与费用记录
// 默认直连各家接口；设置里同时填了 ai_gateway_id 和 ai_gateway_token 时改走 Cloudflare AI Gateway
import type { Env } from '../env';
import { now } from '../env';
import { audit, getSetting } from '../lib/db';

export type DataClass = 'general' | 'sensitive';

interface Route {
  task: string;
  provider: string;
  model: string;
  fallback_provider: string | null;
  fallback_model: string | null;
  allowed_data: string;
}

// 数据分级规则：合同报价、销售数据、达人资料 = sensitive，只能发给「数据分析 AI」。
// 数据分析 AI 由设置 sensitive_providers 决定（默认 Claude；2026-11-25 机主决定 Claude Key 到位前暂用 OpenAI）。
// 机主授权的定向例外：合同审核和达人素材分类可发 DeepSeek，不扩大其他敏感任务。
async function providerMayReceive(env: Env, task: string, provider: string, dataClass: DataClass): Promise<boolean> {
  if (dataClass === 'general') return true;
  if ((task === 'contract_review' || task === 'footage_classify') && provider === 'deepseek') return true;
  const allowed = ((await getSetting(env, 'sensitive_providers')) ?? 'anthropic').split(',').map((x) => x.trim());
  return allowed.includes(provider);
}

export interface BrainResult {
  ok: boolean;
  text?: string;
  provider?: string;
  model?: string;
  error?: string;
}

class ClassificationOutputError extends Error {
  constructor(readonly code: 'classification_output_truncated' | 'classification_output_empty') { super(code); }
}

export async function runTask(
  env: Env,
  opts: { userId: number | null; task: string; dataClass: DataClass; system?: string; prompt: string; json?: boolean; maxTokens?: number; images?: string[] },
): Promise<BrainResult> {
  const route = await env.DB.prepare('SELECT * FROM ai_routes WHERE task = ?').bind(opts.task).first<Route>();
  if (!route) return { ok: false, error: `未知任务：${opts.task}` };

  const candidates: Array<[string, string]> = [[route.provider, route.model]];
  // 机主指定用 DeepSeek 测试素材，不在缺密钥或失败时悄悄转发给其他模型。
  const deepseekFootage = opts.task === 'footage_classify' && route.provider === 'deepseek';
  if (!deepseekFootage && route.fallback_provider && route.fallback_model) candidates.push([route.fallback_provider, route.fallback_model]);

  const gatewayId = await getSetting(env, 'ai_gateway_id');
  const gatewayToken = await getSetting(env, 'ai_gateway_token');
  let lastErr = '';
  const errs: string[] = [];
  for (const [provider, model] of candidates) {
    if (!route.allowed_data.split(',').includes(opts.dataClass) || !(await providerMayReceive(env, opts.task, provider, opts.dataClass))) {
      await logCall(env, opts, provider, model, 'blocked', null, null, 0, '数据分级不允许发给该模型');
      lastErr = '数据分级不允许发给该模型';
      errs.push(`${provider}：${lastErr}`);
      continue;
    }
    const key = await getSetting(env, `ai_key.${provider}`);
    if (!key) {
      lastErr = `还没有配置 ${provider} 的 API Key`;
      errs.push(lastErr);
      await logCall(env, opts, provider, model, 'error', null, null, 0, lastErr);
      continue;
    }
    const started = Date.now();
    try {
      if (opts.images?.length && provider === 'deepseek' && model !== 'deepseek-flash') {
        throw new Error('当前 DeepSeek 模型未启用图片输入');
      }
      const r = await callModel({ provider, model, key, gatewayId, gatewayToken, accountId: env.CF_ACCOUNT_ID, mockBase: (env as any).AI_API_BASE as string | undefined, system: opts.system, prompt: opts.prompt, json: opts.json, maxTokens: opts.maxTokens, images: opts.images,
        disableThinking: opts.task === 'footage_classify' && provider === 'deepseek' && model === 'deepseek-flash' });
      const text = r.text;
      await logCall(env, opts, provider, model, 'ok', r.inTok, r.outTok, Date.now() - started);
      return { ok: true, text, provider, model };
    } catch (e) {
      // 上游异常可能引用合同片段。审核任务只记失败类型，保留服务商、模型和耗时便于定位。
      lastErr = e instanceof ClassificationOutputError ? e.code : opts.task==='contract_review' ? '合同审核服务调用失败' : opts.task==='footage_classify' ? '素材分类服务调用失败' : String(e);
      errs.push(`${provider}：${lastErr.replace(/^Error: /, '')}`);
      await logCall(env, opts, provider, model, 'error', null, null, Date.now() - started, lastErr);
    }
  }
  return { ok: false, error: errs.join('；') || lastErr };
}

async function logCall(
  env: Env,
  opts: { userId: number | null; task: string; dataClass: DataClass },
  provider: string,
  model: string,
  status: string,
  inTok: number | null,
  outTok: number | null,
  latency: number,
  error?: string,
) {
  await env.DB.prepare(
    `INSERT INTO ai_calls (at, user_id, task, provider, model, data_class, input_tokens, output_tokens, latency_ms, status, error)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(now(), opts.userId, opts.task, provider, model, opts.dataClass, inTok, outTok, latency, status, error ?? null)
    .run();
  await audit(env, { actor_type: 'brain', actor_id: opts.userId, action: `brain.call.${status}`, target: `${opts.task} → ${provider}/${model}` });
}

// 各家接口地址（OpenAI 兼容格式；Claude 用自己的 Messages 格式）
const DIRECT: Record<string, string> = {
  deepseek: 'https://api.deepseek.com/chat/completions',
  openai: 'https://api.openai.com/v1/chat/completions',
  'google-ai-studio': 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
};

async function callModel(o: {
  provider: string;
  model: string;
  key: string;
  gatewayId: string | null;
  gatewayToken: string | null;
  accountId: string;
  system?: string;
  prompt: string;
  json?: boolean;
  maxTokens?: number;
  images?: string[]; // 公开图片网址，或由已鉴权素材任务提交的有限大小内联图片
  disableThinking?: boolean; // 仅已授权的 DeepSeek Flash 素材分类，给结构化结果保留输出预算
  mockBase?: string; // 只在本地测试用：--var AI_API_BASE 指到假模型
}): Promise<{ text: string; inTok: number | null; outTok: number | null }> {
  const imgs = o.images ?? [];
  const viaGateway = !!(o.gatewayId && o.gatewayToken);
  const gw = (path: string) => `https://gateway.ai.cloudflare.com/v1/${o.accountId}/${o.gatewayId}/${path}`;
  const gwHeaders: Record<string, string> = viaGateway ? { 'cf-aig-authorization': `Bearer ${o.gatewayToken}` } : {};

  if (o.provider === 'anthropic') {
    const res = await fetch(viaGateway ? gw('anthropic/v1/messages') : 'https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': o.key, 'anthropic-version': '2023-06-01', ...gwHeaders },
      body: JSON.stringify({ model: o.model, max_tokens: o.maxTokens ?? 4096, system: o.system, messages: [{ role: 'user', content: imgs.length ? [...imgs.map((url) => ({ type: 'image', source: modelImageSource(url) })), { type: 'text', text: o.prompt }] : o.prompt }] }),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(errText(j, res.status));
    return { text: (j.content ?? []).map((c: any) => c.text ?? '').join(''), inTok: j.usage?.input_tokens ?? null, outTok: j.usage?.output_tokens ?? null };
  }

  const url = o.mockBase ? `${o.mockBase}/chat/completions` : viaGateway ? gw('compat/chat/completions') : DIRECT[o.provider];
  if (!url) throw new Error(`不支持的模型提供方：${o.provider}`);
  const body: Record<string, unknown> = {
    model: viaGateway ? `${o.provider}/${o.model}` : o.model,
    messages: [
      ...(o.system ? [{ role: 'system', content: o.system }] : []),
      { role: 'user', content: imgs.length ? [{ type: 'text', text: o.prompt }, ...imgs.map((url) => ({ type: 'image_url', image_url: { url, detail: 'high' } }))] : o.prompt },
    ],
  };
  if (o.json) body.response_format = { type: 'json_object' };
  if (o.maxTokens) body.max_tokens = o.maxTokens;
  if (o.disableThinking) body.thinking = { type: 'disabled' };
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${o.key}`, ...gwHeaders }, body: JSON.stringify(body) });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(errText(j, res.status));
  const text = j.choices?.[0]?.message?.content ?? '';
  if (o.disableThinking) {
    if (j.choices?.[0]?.finish_reason === 'length') throw new ClassificationOutputError('classification_output_truncated');
    if (typeof text !== 'string' || !text.trim()) throw new ClassificationOutputError('classification_output_empty');
  }
  return { text, inTok: j.usage?.prompt_tokens ?? null, outTok: j.usage?.completion_tokens ?? null };
}

export function modelImageSource(url: string) {
  if (!url.startsWith('data:')) return { type: 'url', url };
  const match = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
  if (!match || match[2].length > 4_000_000 || match[2].length % 4 !== 0) throw new Error('Invalid inline image');
  return { type: 'base64', media_type: match[1], data: match[2] };
}

function errText(j: any, status: number) {
  const m = j?.error?.message ?? (Array.isArray(j) ? j[0]?.error?.message : null) ?? j?.message;
  return `HTTP ${status}${m ? `：${String(m).slice(0, 200)}` : ''}`;
}
