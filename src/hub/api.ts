import {fullCurve} from '../ops/video_archive';
// 中台内部 API（/v1/*）：其他模块用自己的密钥读取，只读为主
import { Hono } from 'hono';
import type { Env } from '../env';
import { sha256Hex } from '../lib/crypto';
import { inShopScope } from '../lib/db';
import { dueTracks, getTrack, recordSample } from '../kol/tracking';
import { dispatchMonitor } from './monitor_queue';

type Client = { id: number; name: string; scopes: string; shop_scope: string };
export const hubApi = new Hono<{ Bindings: Env; Variables: { client: Client } }>();

hubApi.use('*', async (c, next) => {
  const auth = c.req.header('authorization') ?? '';
  const key = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!key) return c.json({ error: 'missing api key' }, 401);
  const client = await c.env.DB.prepare('SELECT id, name, scopes, shop_scope FROM api_clients WHERE key_hash = ? AND active = 1')
    .bind(await sha256Hex(key))
    .first<Client>();
  if (!client) return c.json({ error: 'invalid api key' }, 401);
  // 专用密钥只能调自己的接口：没有 read 权限的密钥（track / monitor）不能读订单等数据
  const scopes = client.scopes.split(',').map((s) => s.trim());
  const path = new URL(c.req.url).pathname.replace(/^\/v1/, '');
  if (!scopes.includes('read') && !((scopes.includes('track') && path.startsWith('/tracks/')) || (scopes.includes('monitor') && path.startsWith('/monitor/'))))
    return c.json({ error: 'scope not allowed for this path' }, 403);
  c.set('client', client);
  await next();
});

function shopFilter(c: { get: (k: 'client') => Client }, shopId?: string) {
  const scope = c.get('client').shop_scope;
  if (shopId) {
    const id = Number(shopId);
    if (!inShopScope(scope, id)) throw new Error('shop not in scope');
    return { sql: ' AND shop_id = ?', args: [id] as unknown[] };
  }
  if (scope === '*') return { sql: '', args: [] as unknown[] };
  const ids = scope.split(',').map((x) => Number(x));
  return { sql: ` AND shop_id IN (${ids.map(() => '?').join(',')})`, args: ids as unknown[] };
}

hubApi.get('/shops', async (c) => {
  const r = await c.env.DB.prepare('SELECT id, name, region, status, tts_shop_id FROM shops').all();
  const scope = c.get('client').shop_scope;
  return c.json({ shops: r.results.filter((s: any) => inShopScope(scope, s.id)) });
});

hubApi.get('/orders', async (c) => {
  const f = shopFilter(c, c.req.query('shop_id'));
  const from = c.req.query('day_from') ?? '0000-00-00';
  const to = c.req.query('day_to') ?? '9999-99-99';
  const limit = Math.max(1, Math.min(500, Math.floor(Number(c.req.query('limit') ?? 100)) || 100));
  const r = await c.env.DB.prepare(`SELECT * FROM orders WHERE day >= ? AND day <= ?${f.sql} ORDER BY create_time DESC LIMIT ?`)
    .bind(from, to, ...f.args, limit)
    .all();
  return c.json({ orders: r.results });
});

hubApi.get('/orders/:shopId/:orderId', async (c) => {
  const shopId = Number(c.req.param('shopId'));
  if (!inShopScope(c.get('client').shop_scope, shopId)) return c.json({ error: 'forbidden' }, 403);
  const o = await c.env.DB.prepare('SELECT * FROM orders WHERE shop_id = ? AND order_id = ?').bind(shopId, c.req.param('orderId')).first();
  if (!o) return c.json({ error: 'not found' }, 404);
  const items = await c.env.DB.prepare('SELECT * FROM order_items WHERE shop_id = ? AND order_id = ?').bind(shopId, c.req.param('orderId')).all();
  return c.json({ order: o, items: items.results });
});

hubApi.get('/affiliate-orders', async (c) => {
  const f = shopFilter(c, c.req.query('shop_id'));
  const creator = c.req.query('creator');
  const limit = Math.max(1, Math.min(500, Math.floor(Number(c.req.query('limit') ?? 100)) || 100));
  const r = await c.env.DB.prepare(
    `SELECT * FROM affiliate_orders WHERE 1 = 1${f.sql}${creator ? ' AND creator_username = ?' : ''} ORDER BY create_time DESC LIMIT ?`,
  )
    .bind(...f.args, ...(creator ? [creator] : []), limit)
    .all();
  return c.json({ affiliate_orders: r.results });
});

hubApi.get('/shops/:shopId/daily', async (c) => {
  const shopId = Number(c.req.param('shopId'));
  if (!inShopScope(c.get('client').shop_scope, shopId)) return c.json({ error: 'forbidden' }, 403);
  const r = await c.env.DB.prepare(
    // gmv_minor 与 Seller Center 同口径（含取消单、不含平台补贴）；valid_* 为剔除未付款和取消后的数
    `SELECT day, currency, COUNT(*) AS orders, SUM(total_minor) AS gmv_minor,
            SUM(status = 'CANCELLED') AS cancelled_orders,
            SUM(status NOT IN ('UNPAID','CANCELLED')) AS valid_orders,
            SUM(CASE WHEN status NOT IN ('UNPAID','CANCELLED') THEN total_minor ELSE 0 END) AS valid_gmv_minor
       FROM orders WHERE shop_id = ? AND day >= ?
      GROUP BY day, currency ORDER BY day DESC`,
  )
    .bind(shopId, c.req.query('day_from') ?? '0000-00-00')
    .all();
  return c.json({ daily: r.results });
});

hubApi.get('/sync-runs', async (c) => {
  const f = shopFilter(c);
  const r = await c.env.DB.prepare(`SELECT * FROM sync_runs WHERE 1 = 1${f.sql} ORDER BY id DESC LIMIT 50`).bind(...f.args).all();
  return c.json({ runs: r.results });
});

// ---------- DATA-03：视频监测插件领任务、回写采样（需要密钥带 track 权限） ----------
function canTrack(c: { get: (k: 'client') => Client }) {
  return c.get('client').scopes.split(',').map((s) => s.trim()).includes('track');
}
function scopeIds(scope: string): number[] | '*' {
  return scope === '*' ? '*' : scope.split(',').map((x) => Number(x)).filter((x) => x > 0);
}

hubApi.get('/tracks/due', async (c) => {
  if (!canTrack(c)) return c.json({ error: 'scope track required' }, 403);
  return c.json({ tracks: await dueTracks(c.env, scopeIds(c.get('client').shop_scope)), tick_minutes: 15 });
});

hubApi.post('/tracks/:id/samples', async (c) => {
  if (!canTrack(c)) return c.json({ error: 'scope track required' }, 403);
  const tr = await getTrack(c.env, Number(c.req.param('id')));
  if (!tr || (tr.shop_id != null && !inShopScope(c.get('client').shop_scope, tr.shop_id))) return c.json({ error: 'not found' }, 404);
  try {
    await recordSample(c.env, tr, await c.req.json().catch(() => ({})));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  return c.json({ ok: true });
});

// ---------- 视频监测采集器（Vultr）每轮开始前取最新清单：纯文本，一行一个视频链接（需要密钥带 monitor 权限） ----------
hubApi.get('/monitor/targets', async (c) => {
  if (!c.get('client').scopes.split(',').map((s) => s.trim()).includes('monitor')) return c.json({ error: 'scope monitor required' }, 403);
  const client = c.get('client');
  const list = await dispatchMonitor(c.env, client.id, scopeIds(client.shop_scope), c.req.header('X-DTK-Capacity'));
  return c.text(list.join('\n') + (list.length ? '\n' : ''), 200, { 'cache-control': 'no-store' });
});

// ---------- 视频监测汇总（read 权限）：每条视频一行、每天一行、原始 15 分钟记录 ----------
function videoScope(c: { get: (k: 'client') => Client }) {
  const scope = c.get('client').shop_scope;
  if (scope === '*') return { sql: '', args: [] as unknown[] };
  const ids = scope.split(',').map((x) => Number(x)).filter((x) => x > 0);
  return { sql: ` AND (shop_id IS NULL OR shop_id IN (${ids.map(() => '?').join(',')}))`, args: ids as unknown[] };
}

hubApi.get('/videos', async (c) => {
  const f = videoScope(c);
  const where: string[] = ['1 = 1'];
  const args: unknown[] = [];
  const q = c.req.query();
  if (q.kind === 'own' || q.kind === 'kol') {
    where.push('kind = ?');
    args.push(q.kind);
  }
  if (q.state === 'active' || q.state === 'ended') {
    where.push('state = ?');
    args.push(q.state);
  }
  if (q.updated_since && /^\d+$/.test(q.updated_since)) {
    where.push('updated_at >= ?');
    args.push(Number(q.updated_since));
  }
  const limit = Math.max(1, Math.min(1000, Math.floor(Number(q.limit ?? 200)) || 200));
  const r = await c.env.DB.prepare(`SELECT * FROM video_stats WHERE ${where.join(' AND ')}${f.sql} ORDER BY cycle_start DESC LIMIT ?`)
    .bind(...args, ...f.args, limit)
    .all();
  return c.json({ videos: r.results });
});

hubApi.get('/videos/:videoId{[0-9]+}', async (c) => {
  const f = videoScope(c);
  const v = await c.env.DB.prepare(`SELECT * FROM video_stats WHERE video_id = ?${f.sql}`).bind(c.req.param('videoId'), ...f.args).first();
  if (!v) return c.json({ error: 'not found' }, 404);
  const days = await c.env.DB.prepare('SELECT * FROM video_stat_days WHERE video_id = ? ORDER BY day').bind(c.req.param('videoId')).all();
  return c.json({ video: v, days: days.results });
});

hubApi.get('/videos/:videoId{[0-9]+}/samples', async (c) => {
  const f = videoScope(c);
  const v = await c.env.DB.prepare(`SELECT track_id FROM video_stats WHERE video_id = ?${f.sql}`).bind(c.req.param('videoId'), ...f.args).first<{ track_id: number }>();
  if (!v) return c.json({ error: 'not found' }, 404);
  const rows=await fullCurve(c.env,v.track_id).catch(()=>null);
  if(!rows)return c.json({error:'curve temporarily unavailable'},503);
  return c.json({ samples:rows.map(({at,observed,views,likes,comments,shares,status,origin})=>
    ({at,observed,plays:views,likes,comments,shares,status,origin})) });
});
