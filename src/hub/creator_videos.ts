// 新发视频发现（2026-12-09）：哪些达人（和官号 / 矩阵号）发了带我方商品的视频，自动加入采集器并归类店铺 / 达人或自营 / 商品。
// 来源 1：数据分析接口 /analytics/202509/shop_videos/performance：AFFILIATE_ACCOUNTS → 达人，OFFICIAL_ACCOUNTS / MARKETING_ACCOUNTS → 自营；离线数据，约晚 1–2 天；
//   给的是「窗口内有数据的视频」（老视频也会出现），按天一窗一窗拉，按发布时间判断是不是新发。
// 来源 2：联盟订单（affiliate_orders，content_type=VIDEO）：出了单的视频更早发现，但没出单的发现不了。
// 每 2 小时跑一次（index.ts，雅加达奇数点，机主 2026-12-10 定）；发现后对上达人库 / 合作；默认自动加入采集器（setting creator_videos_autotrack=0 关）；
// Lark 每天 09 点那一轮汇总前 24 小时发现的（setting creator_videos_notify=0 关）。
import { systemName } from '../lib/system_name';
import type { Env } from '../env';
import { now, toMinor } from '../env';
import { getSetting } from '../lib/db';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { alert } from '../ops/alerts';
import { activeShops } from './sync';
import { automaticTarget, discoverable, deleteTrack, POST_FROM_ID, watchVideo, TrackConflict, type WatchTrack } from './video_watch';
import { refreshStats } from './video_stats';

const PATH = '/analytics/202509/shop_videos/performance';
const KEEP_DAYS = 30; // 只收发布 30 天内的视频（老视频不算「新发」）

/** TikTok 视频 ID 的高 32 位是发布时间（unix 秒）；接口没给发布时间时用它（已和数据分析接口的发布时间核对过） */
export const postFromId = (id: string) => (/^\d{18,20}$/.test(id) ? Number(BigInt(id) >> 32n) : null);

const jakDay = (t: number) => new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 10);
const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
/** 接口的 video_post_time 是雅加达时间 "YYYY-MM-DD HH:mm:ss" */
const wib = (s: unknown) => {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(String(s ?? ''));
  return m ? Math.floor(Date.parse(`${m[1]}T${m[2]}+07:00`) / 1000) : null;
};

export async function autotrackOn(env: Env) {
  return (await getSetting(env, 'creator_videos_autotrack')) !== '0';
}
const ACCOUNTS: Array<[string, 'kol' | 'own']> = [
  ['AFFILIATE_ACCOUNTS', 'kol'],
  ['OFFICIAL_ACCOUNTS', 'own'],
  ['MARKETING_ACCOUNTS', 'own'],
];
export async function notifyOn(env: Env) {
  return (await getSetting(env, 'creator_videos_notify')) !== '0';
}

/** 拉一个店若干天的达人视频，入库；返回新发现的条数 */
export async function syncCreatorVideos(env: Env, shopId: number, days: string[], deadline = Date.now() + 50_000) {
  const ctx = await loadShopCtx(env, shopId);
  const t = now();
  const minPost = t - KEEP_DAYS * 86400;
  let found = 0;
  for (const [accountType, kind] of ACCOUNTS)
  for (const day of days) {
    let token: string | undefined;
    let pages = 0;
    do {
      if (Date.now() > deadline) return found;
      const d = await ttsCall<any>(env, ctx, PATH, {
        query: { start_date_ge: day, end_date_lt: addDay(day, 1), currency: 'LOCAL', page_size: 100, sort_field: 'views', sort_order: 'DESC', account_type: accountType, page_token: token },
      });
      const stmts: D1PreparedStatement[] = [];
      for (const v of d?.videos ?? []) {
        const post = wib(v.video_post_time);
        if (!v.id || (post != null && post < minPost)) continue;
        const products = JSON.stringify((v.products ?? []).filter((p: any) => p?.id && p.id !== '0').map((p: any) => ({ id: String(p.id), name: p.name ?? null })));
        stmts.push(
          env.DB.prepare(
            `INSERT INTO creator_videos (shop_id, video_id, kind, account_type, username, title, post_time, products_json, views, gmv_minor, orders, source, first_seen, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'analytics', ?, ?)
             ON CONFLICT(shop_id, video_id) DO UPDATE SET kind = excluded.kind, account_type = excluded.account_type, username = COALESCE(excluded.username, username), title = COALESCE(excluded.title, title),
               post_time = COALESCE(excluded.post_time, post_time), products_json = excluded.products_json,
               views = MAX(IFNULL(views, 0), IFNULL(excluded.views, 0)), gmv_minor = MAX(IFNULL(gmv_minor, 0), IFNULL(excluded.gmv_minor, 0)),
               orders = MAX(IFNULL(orders, 0), IFNULL(excluded.orders, 0)), updated_at = excluded.updated_at`,
          ).bind(shopId, String(v.id), kind, accountType, v.username ? String(v.username).toLowerCase() : null, v.title ?? null, post, products, Number(v.views) || 0, toMinor(v.gmv?.amount) ?? 0, Number(v.sku_orders) || 0, t, t),
        );
      }
      if (stmts.length) {
        const before = (await env.DB.prepare('SELECT COUNT(*) AS n FROM creator_videos WHERE shop_id = ?').bind(shopId).first<{ n: number }>())?.n ?? 0;
        await env.DB.batch(stmts);
        const after = (await env.DB.prepare('SELECT COUNT(*) AS n FROM creator_videos WHERE shop_id = ?').bind(shopId).first<{ n: number }>())?.n ?? 0;
        found += after - before;
      }
      token = d?.next_page_token || undefined;
      pages++;
    } while (token && pages < 10);
  }
  return found;
}

// 首次发现、定时补录、写入前复核必须看同一组证据。只按同店和视频 ID 查，
// 不受发现窗口限制，避免漏掉更早订单中的其他账号。发现两个不同值即可拒绝。
export function videoAuthors(source:'batch'|'single'|'current'){
  const shop=source==='batch'?'b.shop_id':source==='current'?'v.shop_id':'?';
  const video=source==='batch'?'b.content_id':source==='current'?'v.video_id':'?';
  return `SELECT DISTINCT lower(ltrim(a.creator_username,'@')) account
    FROM affiliate_orders a INDEXED BY idx_aff_content
    WHERE a.content_id=${video} AND a.shop_id=${shop} AND upper(a.content_type)='VIDEO'
      AND NULLIF(a.creator_username,'') IS NOT NULL LIMIT 2`;
}

/** 联盟订单里带视频 ID、还没收录的 → 先记下（发布时间等数据分析接口补） */
export async function creatorVideosFromOrders(env: Env, sinceDays = 7) {
  const t = now();
  const r = await env.DB.prepare(
    `INSERT OR IGNORE INTO creator_videos (shop_id, video_id, username, post_time, products_json, source, first_seen, updated_at)
     SELECT b.shop_id, b.content_id,
       (SELECT MIN(account) FROM (${videoAuthors('batch')})
          HAVING COUNT(*)=1 AND length(MIN(account)) BETWEEN 1 AND 64 AND MIN(account) NOT GLOB '*[^a-z0-9._]*'),
       ${POST_FROM_ID('b.content_id')}, json_group_array(json_object('id', b.product_id)), 'order', ?, ?
       FROM affiliate_orders b JOIN orders o ON o.shop_id = b.shop_id AND o.order_id = b.order_id
      WHERE UPPER(IFNULL(b.content_type, '')) = 'VIDEO' AND b.content_id IS NOT NULL AND b.content_id <> '' AND b.content_id <> '0'
        AND o.create_time >= ? AND ${POST_FROM_ID('b.content_id')} >= ? GROUP BY b.shop_id, b.content_id
      HAVING NOT EXISTS(SELECT 1 FROM creator_videos v WHERE v.shop_id=b.shop_id AND v.video_id=b.content_id)`,
  )
    .bind(t, t, t - sinceDays * 86400, t - KEEP_DAYS * 86400)
    .run();
  return r.meta.changes ?? 0;
}

// k = 合作，v = 平台视频。自动归属必须同店、同达人、短视频、有效时间且挂车商品有交集。
// 弱候选只显示在待认领列表，不能把未知商品或直播草稿当作已归属的合作。
export const possibleDeal=`v.kind='kol' AND IFNULL(v.account_type,'AFFILIATE_ACCOUNTS')='AFFILIATE_ACCOUNTS'
  AND k.creator_id=v.creator_id AND k.shop_id=v.shop_id AND k.kind='video'
  AND k.stage IN ('content','invited','published')
  AND NOT EXISTS(SELECT 1 FROM video_tracks z WHERE z.video_id=v.video_id AND
    (z.shop_id<>v.shop_id OR z.kind='own' OR z.source='own' OR z.collab_id<>k.id OR z.deliverable_id IS NOT NULL))`;
const verifiedDeal=()=>`${possibleDeal} AND v.username=(SELECT handle FROM creators WHERE id=k.creator_id)
  AND LENGTH(v.video_id) BETWEEN 8 AND 25 AND v.video_id NOT GLOB '*[^0-9]*'
  AND COALESCE(v.post_time,${POST_FROM_ID('v.video_id')}) BETWEEN COALESCE(k.invited_at,k.created_at) AND ?
  AND (k.delivery_date IS NULL OR date(COALESCE(v.post_time,${POST_FROM_ID('v.video_id')}),'unixepoch','+7 hours')<=k.delivery_date)
  AND EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(k.products) THEN k.products ELSE '[]' END) p
    JOIN json_each(CASE WHEN json_valid(v.products_json) THEN v.products_json ELSE '[]' END) j
    ON CAST(CASE WHEN p.type='object' THEN json_extract(p.value,'$.product_id') END AS TEXT)
      =CAST(CASE WHEN j.type='object' THEN json_extract(j.value,'$.id') END AS TEXT))`;

export async function matchCreatorVideos(env: Env) {
  await env.DB.batch([
    env.DB.prepare(`UPDATE creator_videos SET creator_id=(SELECT id FROM creators c WHERE c.handle=creator_videos.username)
      WHERE kind='kol' AND creator_id IS NULL AND username IS NOT NULL`),
    // 已经人工认领的交付优先。旧数据多个监测指向不同合作时不选最新一条。
    env.DB.prepare(`UPDATE creator_videos AS v SET collab_id=(
      SELECT MIN(k.id) FROM video_tracks t JOIN kol_collabs k ON k.id=t.collab_id
      JOIN kol_deliverables d ON d.id=t.deliverable_id AND d.collab_id=k.id AND d.kind='video'
      WHERE t.video_id=v.video_id AND k.kind='video' AND (t.shop_id IS NULL OR t.shop_id=v.shop_id)
        AND k.shop_id=v.shop_id AND k.creator_id=v.creator_id AND k.stage NOT IN ('cancelled','rejected')
        AND d.status IN ('published','accepted') AND t.source<>'own' AND IFNULL(t.kind,'kol')='kol'
      HAVING COUNT(DISTINCT k.id)=1)
      WHERE v.kind='kol' AND v.collab_id IS NULL AND v.creator_id IS NOT NULL
        AND EXISTS(SELECT 1 FROM video_tracks t WHERE t.video_id=v.video_id AND t.deliverable_id IS NOT NULL)`),
    env.DB.prepare(`UPDATE creator_videos AS v SET collab_id=(
      SELECT MIN(k.id) FROM kol_collabs k WHERE ${verifiedDeal()} HAVING COUNT(*)=1)
      WHERE v.collab_id IS NULL AND v.creator_id IS NOT NULL AND v.kind='kol'`).bind(now()),
    env.DB.prepare(`UPDATE creator_videos AS v SET track_id=(
      SELECT MIN(t.id) FROM video_tracks t WHERE t.video_id=v.video_id AND t.shop_id=v.shop_id
        AND COALESCE(t.kind,CASE WHEN t.source='own' THEN 'own' ELSE 'kol' END)=v.kind
        AND (t.collab_id IS NULL OR t.collab_id=v.collab_id)
        AND (COALESCE(t.account,t.creator_handle) IS NULL OR LOWER(COALESCE(t.account,t.creator_handle))=v.username)
      HAVING COUNT(*)=1) WHERE v.track_id IS NULL`),
  ]);
}

/** 补发布时间（按视频 ID），删掉超过 30 天的；撤回自动加入时已经发布超过 7 天的采集（2026-12-09 第一轮误加的老视频） */
export async function fixPostTimes(env: Env) {
  const t = now();
  await env.DB.batch([
    env.DB.prepare(`UPDATE creator_videos SET post_time = ${POST_FROM_ID('video_id')} WHERE post_time IS NULL`),
    env.DB.prepare(`DELETE FROM creator_videos WHERE post_time IS NOT NULL AND post_time < ? AND track_id IS NULL AND collab_id IS NULL`).bind(t - KEEP_DAYS * 86400),
  ]);
  const wrong = (
    await env.DB.prepare(
      `SELECT tr.* FROM video_tracks tr JOIN creator_videos v ON v.track_id = tr.id
        WHERE tr.origin = 'auto' AND tr.created_by IS NULL AND tr.collab_id IS NULL AND tr.deliverable_id IS NULL AND v.collab_id IS NULL AND v.post_time IS NOT NULL AND tr.created_at > v.post_time + 8 * 86400`,
    ).all<WatchTrack>()
  ).results;
  let removed=0;
  for (const tr of wrong) {
    try { await deleteTrack(env,tr); }
    catch (e) { if (e instanceof TrackConflict) continue; throw e; }
    removed++;
    await env.DB.prepare('UPDATE creator_videos SET track_id = NULL WHERE track_id = ?').bind(tr.id).run();
  }
  // 撤回后这些老视频也不再算「新发」
  await env.DB.prepare(`DELETE FROM creator_videos WHERE post_time IS NOT NULL AND post_time < ? AND track_id IS NULL AND collab_id IS NULL`).bind(t - KEEP_DAYS * 86400).run();
  return removed;
}

type Discovered={ shop_id: number; video_id: string; kind: string; username: string | null; collab_id: number | null; products_json: string | null };
function firstProduct(row:Discovered) {
  let pid: string | null = null;
  try {
    const value=JSON.parse(row.products_json ?? '[]')[0]?.id;
    if(typeof value==='string'||typeof value==='number') pid=String(value);
  } catch {}
  return pid;
}

// 插入及回指始终相邻并在同一事务内执行。已有任务只由 matchCreatorVideos 按原规则关联。
function autoPair(env:Env,row:Discovered) {
  if(!row.username) return [];
  const pid=firstProduct(row);
  return [
    automaticTarget(env,{shop:row.shop_id,video:row.video_id,account:row.username,
      kind:row.kind==='own'?'own':'kol',deal:row.kind==='own'?null:row.collab_id,product:pid,actor:null}),
    env.DB.prepare(`UPDATE creator_videos SET track_id=(SELECT id FROM video_tracks WHERE video_id=?)
      WHERE changes()=1 AND shop_id=? AND video_id=? AND track_id IS NULL AND username=? AND kind=? AND collab_id IS ?`)
      .bind(row.video_id,row.shop_id,row.video_id,row.username,row.kind,row.collab_id),
  ];
}

/** 把一条达人视频加入采集器（达人类型、自动来源，店铺 / 合作 / 商品带上） */
export async function trackCreatorVideo(env: Env, row: Discovered, userId: number | null) {
  if (!row.username || !/^[\w.]{1,64}$/.test(row.username) || !/^\d{8,25}$/.test(row.video_id)) return null;
  if (userId!==null && row.kind==='kol' && row.collab_id) {
    const valid=await env.DB.prepare(`SELECT 1 FROM creator_videos v JOIN kol_collabs k ON k.id=v.collab_id
      WHERE v.shop_id=? AND v.video_id=? AND v.collab_id=? AND k.shop_id=v.shop_id AND k.kind='video'
        AND k.creator_id=v.creator_id AND k.stage NOT IN ('cancelled','draft','list_review','rejected')`)
      .bind(row.shop_id,row.video_id,row.collab_id).first();
    if (!valid) return null;
  }
  if(userId===null) {
    const [created]=await env.DB.batch(autoPair(env,row));
    if(!created.meta.changes) return null;
    const id=Number(created.meta.last_row_id);
    await refreshStats(env,[id]);
    return id;
  }
  const pid=firstProduct(row);
  const w = await watchVideo(env, {
    url: `https://www.tiktok.com/@${row.username}/video/${row.video_id}`,
    kind: row.kind === 'own' ? 'own' : 'kol',
    origin: userId ? 'manual' : 'auto',
    shopId: row.shop_id,
    collabId: row.kind === 'own' ? null : row.collab_id,
    account: row.username,
    userId,
  });
  // 店铺、商品链接归类（已在清单里的只补空缺，不覆盖人工选的）
  await env.DB.prepare(
    `UPDATE video_tracks SET shop_id = COALESCE(shop_id, ?), product_id = COALESCE(product_id, (SELECT product_id FROM products WHERE shop_id = ? AND product_id = ?)) WHERE id = ?`,
  )
    .bind(row.shop_id, row.shop_id, pid, w.id)
    .run();
  await env.DB.prepare('UPDATE creator_videos SET track_id = ? WHERE shop_id = ? AND video_id = ?').bind(w.id, row.shop_id, row.video_id).run();
  return w.id;
}

// 每次选 100 条，同店已寄样优先。正常同步在时间预算内连续取批，不用 OFFSET 跳过排队中的新视频。
// 每批分段提交，开关及归属在每次插入时复核，遇中断时下轮从尚未入队的继续。
export async function collectDiscovered(env:Env, budgetMs=0) {
  if(!await autotrackOn(env)) return 0;
  const deadline=Date.now()+budgetMs;
  let tracked=0;
  do {
    const todo = (
      await env.DB.prepare(
        `SELECT shop_id, video_id, kind, username, collab_id, products_json FROM creator_videos v
          WHERE track_id IS NULL AND username IS NOT NULL AND post_time >= ? AND ${discoverable}
            AND NOT EXISTS(SELECT 1 FROM video_tracks t WHERE t.video_id=v.video_id)
            AND NOT EXISTS(SELECT 1 FROM video_tracks t WHERE t.url='https://www.tiktok.com/@'||lower(v.username)||'/video/'||v.video_id)
            AND length(video_id) BETWEEN 8 AND 25 AND video_id NOT GLOB '*[^0-9]*'
            AND length(username) BETWEEN 1 AND 64 AND username NOT GLOB '*[^a-zA-Z0-9._]*'
          ORDER BY (v.kind='kol' AND EXISTS(SELECT 1 FROM kol_samples s INDEXED BY idx_samples_creator WHERE s.creator_username=v.username
            AND s.shop_id=v.shop_id AND (s.dispatched_at IS NOT NULL OR s.shipped_seen_at IS NOT NULL
              OR s.status IN ('SHIPPED','CONTENT_PENDING','COMPLETED','OPS_COMPLETED')))) DESC,
            post_time DESC,first_seen,shop_id,video_id LIMIT 100`,
      )
        .bind(now() - 7 * 86400)
        .all<Discovered>()
    ).results;
    const created:number[]=[];
    try {
      for(let i=0;i<todo.length;i+=20) {
        const pairs=todo.slice(i,i+20).flatMap(row=>autoPair(env,row));
        const results=await env.DB.batch(pairs);
        for(let j=0;j<results.length;j+=2) {
          if(results[j].meta.changes) created.push(Number(results[j].meta.last_row_id));
        }
        if(budgetMs>0 && Date.now()>=deadline) break;
      }
    } finally {
      // 后面的分段失败也要为已提交的任务建汇总，否则它们下轮不再属于待入队清单。
      if(created.length) await refreshStats(env,created);
    }
    if(!created.length) break;
    tracked+=created.length;
    if(todo.length<100) break;
  } while(Date.now()<deadline);
  return tracked;
}

/** 每 2 小时一次：拉今天和前 2 天、订单补充、对上合作、自动加入采集；notify=true 时发 Lark（汇总前 24 小时） */
export async function runCreatorVideos(env: Env, notify: boolean, appUrl = 'https://app.tobiahwork.com') {
  const t = now();
  const today = jakDay(t);
  const days = [today, addDay(today, -1), addDay(today, -2)];
  const deadline = Date.now() + 120_000;
  for (const s of await activeShops(env)) {
    try {
      await syncCreatorVideos(env, s.id, days, deadline);
    } catch (e) {
      console.warn('[creator_videos]', s.id, String(e));
    }
  }
  await creatorVideosFromOrders(env, 7);
  await fixPostTimes(env);
  await matchCreatorVideos(env);
  const tracked=await collectDiscovered(env,15_000);
  if (notify && (await notifyOn(env))) {
    const fresh = (
      await env.DB.prepare(
        `SELECT v.kind, v.username, v.collab_id, s.name AS shop FROM creator_videos v JOIN shops s ON s.id = v.shop_id WHERE v.first_seen >= ? AND v.post_time >= ?`,
      )
        .bind(t - 86400, t - 5 * 86400)
        .all<{ kind: string; username: string | null; collab_id: number | null; shop: string }>()
    ).results;
    if (fresh.length) {
      const kol = fresh.filter((x) => x.kind === 'kol');
      const byShop = new Map<string, number>();
      for (const x of fresh) byShop.set(x.shop, (byShop.get(x.shop) ?? 0) + 1);
      await alert(
        env,
        'creator-videos-daily',
        `【${systemName.zh} 新发视频】近 24 小时发现 ${fresh.length} 条\n达人 ${kol.length} 条（${new Set(kol.map((x) => x.username)).size} 位达人，其中合作达人 ${kol.filter((x) => x.collab_id).length} 条）· 自营 ${fresh.length - kol.length} 条\n${[...byShop].map(([k, n]) => `${k}：${n}`).join('；')}\n${appUrl}/videos/creators`,
      );
    }
  }
  return { tracked };
}

/**
 * 机主 2026-12-10 定：每天雅加达 11 点、17 点，告诉他 MerryGift（店铺 1）有没有新发布的达人视频，有就带链接发 Lark。
 * 「新」= 上次报告之后系统新发现的达人视频（creator_videos.first_seen），上次时间存 setting kol_video_report_at:{shop}（第一次往前看 24 小时）。
 * setting kol_video_report=0 关。
 */
export async function reportNewKolVideos(env: Env, shopId = 1, sinceOverride?: number) {
  if (sinceOverride == null && (await getSetting(env, 'kol_video_report')) === '0') return;
  const key = `kol_video_report_at:${shopId}`;
  const t = now();
  const since = sinceOverride ?? (Number(await getSetting(env, key)) || t - 86400);
  const rows = (
    await env.DB.prepare(
      `SELECT v.video_id, v.username, v.post_time, v.views, v.products_json, s.name AS shop
         FROM creator_videos v JOIN shops s ON s.id = v.shop_id
        WHERE v.shop_id = ? AND v.kind = 'kol' AND v.first_seen > ? AND v.first_seen <= ?
        ORDER BY COALESCE(v.post_time, ${POST_FROM_ID('v.video_id')}) DESC`,
    ).bind(shopId, since, t).all<{ video_id: string; username: string | null; post_time: number | null; views: number | null; products_json: string | null; shop: string }>()
  ).results;
  const shopName = rows[0]?.shop ?? (await env.DB.prepare('SELECT name FROM shops WHERE id = ?').bind(shopId).first<{ name: string }>())?.name ?? `#${shopId}`;
  const hm = (x: number) => new Date((x + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const head = `【${shopName}】新发布的达人视频（${hm(since)} 之后发现的）`;
  let text: string;
  if (!rows.length) text = `${head}：没有新的。`;
  else {
    const prodOf = (j: string | null) => {
      try {
        const p = JSON.parse(j ?? '[]')?.[0];
        return p?.name ? `｜${String(p.name).slice(0, 30)}` : '';
      } catch {
        return '';
      }
    };
    const lines = rows.slice(0, 40).map((r) => {
      const post = r.post_time ?? postFromId(r.video_id);
      return `• @${r.username ?? '?'}${post ? ` ${hm(post)} 发布` : ''}${prodOf(r.products_json)}\n  https://www.tiktok.com/@${r.username ?? ''}/video/${r.video_id}`;
    });
    text = `${head}：${rows.length} 条\n${lines.join('\n')}${rows.length > 40 ? `\n… 还有 ${rows.length - 40} 条，见 /videos/creators` : ''}`;
  }
  await alert(env, `kol_video_report:${shopId}:${Math.floor(t / 3600)}`, text);
  await env.DB.prepare(`INSERT INTO settings (key, value, encrypted, updated_at) VALUES (?, ?, 0, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(key, String(t), t).run();
}
