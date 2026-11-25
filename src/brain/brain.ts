// AI 大脑骨架：任务 → 模型路由、数据分级拦截、调用日志与费用记录
// 所有模型调用都走 Cloudflare AI Gateway 的统一接口（OpenAI 兼容格式）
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

// 数据分级规则（已确认）：合同报价、销售数据、达人资料 = sensitive，
// 只能发给数据分析 AI（暂定 Claude）；特例：合同审核可发 DeepSeek。
function providerMayReceive(task: string, provider: string, dataClass: DataClass): boolean {
  if (dataClass === 'general') return true;
  if (provider === 'anthropic') return true;
  if (task === 'contract_review' && provider === 'deepseek') return true;
  return false;
}

export interface BrainResult {
  ok: boolean;
  text?: string;
  provider?: string;
  model?: string;
  error?: string;
}

export async function runTask(
  env: Env,
  opts: { userId: number | null; task: string; dataClass: DataClass; system?: string; prompt: string },
): Promise<BrainResult> {
  const route = await env.DB.prepare('SELECT * FROM ai_routes WHERE task = ?').bind(opts.task).first<Route>();
  if (!route) return { ok: false, error: `未知任务：${opts.task}` };

  const candidates: Array<[string, string]> = [[route.provider, route.model]];
  if (route.fallback_provider && route.fallback_model) candidates.push([route.fallback_provider, route.fallback_model]);

  const gatewayId = (await getSetting(env, 'ai_gateway_id')) ?? 'merrygift';
  let lastErr = '';
  for (const [provider, model] of candidates) {
    if (!route.allowed_data.split(',').includes(opts.dataClass) || !providerMayReceive(opts.task, provider, opts.dataClass)) {
      await logCall(env, opts, provider, model, 'blocked', null, null, 0, '数据分级不允许发给该模型');
      lastErr = '数据分级不允许发给该模型';
      continue;
    }
    const key = await getSetting(env, `ai_key.${provider}`);
    if (!key) {
      lastErr = `还没有配置 ${provider} 的 API Key`;
      await logCall(env, opts, provider, model, 'error', null, null, 0, lastErr);
      continue;
    }
    const started = Date.now();
    try {
      const res = await fetch(`https://gateway.ai.cloudflare.com/v1/${env.CF_ACCOUNT_ID}/${gatewayId}/compat/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: `${provider}/${model}`,
          messages: [...(opts.system ? [{ role: 'system', content: opts.system }] : []), { role: 'user', content: opts.prompt }],
        }),
      });
      const json: any = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`);
      const text = json.choices?.[0]?.message?.content ?? '';
      await logCall(env, opts, provider, model, 'ok', json.usage?.prompt_tokens ?? null, json.usage?.completion_tokens ?? null, Date.now() - started);
      return { ok: true, text, provider, model };
    } catch (e) {
      lastErr = String(e);
      await logCall(env, opts, provider, model, 'error', null, null, Date.now() - started, lastErr);
    }
  }
  return { ok: false, error: lastErr };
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
