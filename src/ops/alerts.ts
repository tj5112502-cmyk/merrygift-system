// 告警：推送到 Lark 群机器人（设置项 lark_webhook）。同一类告警 1 小时内只发一次。
import type { Env } from '../env';
import { now } from '../env';
import { getSetting, setSetting } from '../lib/db';

export async function alert(env: Env, dedupeKey: string, text: string) {
  try {
    const lastKey = `alert_last.${dedupeKey}`;
    const last = Number((await getSetting(env, lastKey)) ?? 0);
    if (now() - last < 3600) return;
    await setSetting(env, lastKey, String(now()));
    const hook = await getSetting(env, 'lark_webhook');
    if (!hook) {
      console.warn('[alert:no-webhook]', text);
      return;
    }
    await fetch(hook, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ msg_type: 'text', content: { text } }),
    });
  } catch (e) {
    console.error('[alert:failed]', e);
  }
}
