// 店铺授权：生成授权链接 → TikTok 回调 → 换 token → 取店铺信息
import type { Env } from '../env';
import { now } from '../env';
import { randomToken } from '../lib/crypto';
import { audit } from '../lib/db';
import { exchangeAuthCode, loadApp, saveCredentials, ttsCall } from '../lib/tts';

export async function buildAuthorizeUrl(env: Env, appId: number, userId: number): Promise<string> {
  const app = await loadApp(env, appId);
  const state = randomToken(16);
  await env.DB.prepare('INSERT INTO oauth_states (state, app_id, user_id, expires_at) VALUES (?, ?, ?, ?)')
    .bind(state, appId, userId, now() + 1800)
    .run();
  const url = new URL(env.TTS_AUTHORIZE_BASE);
  url.searchParams.set('service_id', app.service_id);
  url.searchParams.set('state', state);
  return url.toString();
}

export async function handleCallback(env: Env, params: URLSearchParams): Promise<{ ok: boolean; message: string }> {
  const code = params.get('code') || params.get('auth_code');
  const state = params.get('state');
  if (!code || code === 'null') return { ok: false, message: `授权被拒绝或取消：${params.get('error') ?? '未知原因'}` };

  let appId: number | null = null;
  if (state) {
    const st = await env.DB.prepare('SELECT app_id, user_id, expires_at FROM oauth_states WHERE state = ?')
      .bind(state)
      .first<{ app_id: number; user_id: number; expires_at: number }>();
    if (st && st.expires_at > now()) appId = st.app_id;
    await env.DB.prepare('DELETE FROM oauth_states WHERE state = ?').bind(state).run();
  }
  // 从卖家中心直接授权时可能没有 state：只有一个未授权 App 时允许自动匹配
  if (appId === null) {
    const pending = await env.DB.prepare(`SELECT a.id FROM apps a LEFT JOIN shops s ON s.app_id = a.id WHERE s.id IS NULL OR s.status != 'active'`).all<{ id: number }>();
    if (pending.results.length === 1) appId = pending.results[0].id;
    else return { ok: false, message: '无法确定是哪个 App 的授权，请从工作台「店铺授权」页面重新发起。' };
  }

  const app = await loadApp(env, appId);
  const tok = await exchangeAuthCode(env, app, code);
  if (tok.user_type !== 0) return { ok: false, message: `授权账号类型不是卖家（user_type=${tok.user_type}）` };

  // 自用 App 只绑定一个店：取授权店铺列表的第一个
  const shopsData = await ttsCall<{ shops: Array<{ id: string; name: string; region: string; seller_type: string; cipher: string; code: string }> }>(
    env,
    { app, accessToken: tok.access_token, shopCipher: null },
    '/authorization/202309/shops',
    { withShopCipher: false },
  );
  const s = shopsData.shops?.[0];
  if (!s) return { ok: false, message: '授权成功，但没有读到店铺信息。' };

  const t = now();
  await env.DB.prepare(
    `INSERT INTO shops (app_id, tts_shop_id, shop_cipher, name, region, seller_type, shop_code, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
     ON CONFLICT(app_id) DO UPDATE SET tts_shop_id = excluded.tts_shop_id, shop_cipher = excluded.shop_cipher, name = excluded.name,
       region = excluded.region, seller_type = excluded.seller_type, shop_code = excluded.shop_code, status = 'active', updated_at = excluded.updated_at`,
  )
    .bind(appId, s.id, s.cipher, s.name, s.region, s.seller_type, s.code, t, t)
    .run();
  const shop = await env.DB.prepare('SELECT id FROM shops WHERE app_id = ?').bind(appId).first<{ id: number }>();
  await saveCredentials(env, shop!.id, tok);
  await audit(env, {
    actor_type: 'system',
    action: 'shop.authorized',
    shop_id: shop!.id,
    after: { shop: s.name, region: s.region, scopes: tok.granted_scopes },
  });
  return { ok: true, message: `店铺「${s.name}」授权成功，已开始同步。` };
}
