// 告警：推送到 Lark 群机器人（设置项 lark_webhook）。同一类告警 1 小时内只发一次。
import type { Env } from '../env';
import { now } from '../env';
import { getSetting, setSetting } from '../lib/db';

export async function alert(env: Env, dedupeKey: string, text: string) {
  try {
    const lastKey = `alert_last.${dedupeKey}`;
    const last = Number((await getSetting(env, lastKey)) ?? 0);
    if (now() - last < 3600) return;
    const hook = await getSetting(env, 'lark_webhook');
    if (!hook) {
      console.warn('[alert:no-webhook]', text);
      return;
    }
    const response = await fetch(hook, {
      signal: AbortSignal.timeout(10_000),
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ msg_type: 'text', content: { text } }),
    });
    const body = await response.json<{ code?: number; StatusCode?: number }>().catch(() => null);
    if (!response.ok || (body?.code ?? body?.StatusCode) !== 0) {
      console.error('[alert:failed]', response.status, body?.code ?? body?.StatusCode);
      return;
    }
    await setSetting(env, lastKey, String(now()));
  } catch {
    console.error('[alert:failed] 无法发送告警或记录发送状态');
  }
}
