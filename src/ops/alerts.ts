// 告警：推送到 Lark 群机器人（设置项 lark_webhook）。同一类告警 1 小时内只发一次。
import type { Env } from '../env';
import { now } from '../env';
import { getSetting, setSetting } from '../lib/db';

// 备份任务不写 settings，由独立巡检补报。普通业务告警仍由 alert 做一小时去重。
export async function sendLark(env: Env, text: string, signal?: AbortSignal) {
  const hook = await getSetting(env, 'lark_webhook');
  if (!hook) return false;
  const res = await fetch(hook, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ msg_type: 'text', content: { text } }),
  });
  if (!res.ok) return false;
  const body = await res.json<{ code?: number; StatusCode?: number }>();
  return (body.code ?? body.StatusCode) === 0;
}

export async function alert(env: Env, dedupeKey: string, text: string) {
  try {
    const lastKey = `alert_last.${dedupeKey}`;
    const last = Number((await getSetting(env, lastKey)) ?? 0);
    if (now() - last < 3600) return;
    await setSetting(env, lastKey, String(now()));
    if (!(await sendLark(env, text))) console.warn('[alert:undelivered]', dedupeKey);
  } catch {
    console.error('[alert:failed]', dedupeKey);
  }
}
