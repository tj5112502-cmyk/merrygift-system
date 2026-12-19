// 临时预览不接生产流量，没有定时入口。只回传固定枚举和 HTTP 状态。
import { getSetting } from '../src/lib/db';
import { sendLark } from '../src/ops/alerts';
import { approved, http, text } from './drill-guard.mjs';
let used = false;

export default {
  async fetch(req, env) {
    const deny = () => new Response(null, {status:404});
    const answer = state => Response.json({state, http}, {headers: {'cache-control':'no-store'}});
    const method = req.method;
    const ping = method === 'GET' && new URL(req.url).pathname === '/preflight';
    const test = method === 'POST' && new URL(req.url).pathname === '/test';
    if (used || !(ping || test) || Date.now() >= Number('__END_TIME__')) return deny();
    const input = req.headers.get('X-MerryGift-Drill') || '';
    if (!/^[a-f0-9]{64}$/.test(input)) return deny();
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    const digest = Array.from(new Uint8Array(bytes), v => v.toString(16).padStart(2, '0')).join('');
    if (digest !== (ping ? '__CHECK_HASH__' : '__POST_HASH__') || used) return deny();
    if (test) used = true;
    try {
      if (!env.DB || !env.MASTER_KEY) return answer('missing-binding');
      if (ping) return answer(approved(await getSetting(env, 'lark_webhook')) ? 'ready' : 'invalid-config');
      const ok = await sendLark(env, text);
      return answer(ok ? 'accepted' : 'not-confirmed');
    } catch {
      return answer(ping ? 'configuration-unavailable' : 'not-confirmed');
    }
  }
};
