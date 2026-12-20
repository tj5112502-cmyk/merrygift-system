import {beforeSamples} from '../ops/video_archive';
// TikTok 视频监测接入（用户需求 2026-11-27）：同步 Vultr 采集器的结果（/var/lib/dtk-trends/public/history.csv），不重新抓 TikTok、不用 Cookie。
// 源字段：url, slot_unix, observed_jakarta, plays, likes, comments, shares, status（采集器 collect.py 写出，UTF-8 BOM）。
// 规则：
// - 视频 ID 从 URL 的 /video/ 路径取，按字符串存；只收监测清单（monitor_targets，工作台随时加减；采集器每轮从 /v1/monitor/targets 取）里的视频。
// - 唯一键 = 视频 + 实际采集时间（observed 换算成 UTC 秒；源端精度就是秒）。slot_unix 只是计划时段，不当采集时间。
// - 同一键再次读到：完全一致算重复；计数或状态不一致记冲突（video_monitor_conflicts），不覆盖。
// - 保留真实的 0、空值和失败状态；相同计数但采集时间不同的都保留。
// - 每 15 分钟一轮，防重叠（同一时间只允许一轮在跑）；源不可用时记错误，下轮自动重试，已入库数据不动。
import type { Env } from '../env';
import { now } from '../env';
import { getSetting } from '../lib/db';
import { activeTargets } from './video_watch';
import { refreshRecentStats, refreshStats } from './video_stats';
import { stopCollectOnce } from './video_watch';

const LOCK_SECONDS = 600;

export interface MonitorRow {
  url: string;
  videoId: string;
  handle: string | null;
  slot: number | null;
  observed: string;
  at: number; // UTC 秒
  plays: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  status: string | null;
}

export const videoIdOf = (url: string) => url.match(/\/video\/(\d+)/)?.[1] ?? null;
const handleOf = (url: string) => url.match(/tiktok\.com\/@([\w.]+)/)?.[1]?.toLowerCase() ?? null;

/** 简单 CSV 解析（支持引号、引号内逗号和换行、"" 转义），去掉 UTF-8 BOM */
export function parseCsv(text: string): string[][] {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(f);
      f = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(f);
      rows.push(row);
      row = [];
      f = '';
    } else f += ch;
  }
  if (f !== '' || row.length) {
    row.push(f);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

/** 带时区的时间 → UTC 秒；没有时区的按雅加达（字段名就是 observed_jakarta） */
export function observedToUtc(v: string): number | null {
  const s = v.trim();
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?/.test(s)) return null;
  const iso = s.replace(' ', 'T');
  const hasTz = /([+-]\d{2}:?\d{2}|Z)$/.test(iso);
  const ms = Date.parse(hasTz ? iso : `${iso}+07:00`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

const count = (v: string | undefined): number | null | 'bad' => {
  const s = (v ?? '').trim();
  if (s === '') return null;
  if (!/^\d+$/.test(s)) return 'bad';
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : 'bad';
};

/** CSV → 记录；返回解析失败的行数。表头必须完全是采集器的 8 列 */
export function parseHistory(text: string): { rows: MonitorRow[]; invalid: number; total: number } {
  const all = parseCsv(text);
  if (!all.length) throw new Error('CSV 是空的');
  const head = all[0].map((h) => h.trim());
  const want = ['url', 'slot_unix', 'observed_jakarta', 'plays', 'likes', 'comments', 'shares', 'status'];
  if (want.some((w, i) => head[i] !== w)) throw new Error(`表头不对：${head.join(',')}`);
  const rows: MonitorRow[] = [];
  let invalid = 0;
  for (const r of all.slice(1)) {
    const url = (r[0] ?? '').trim();
    const videoId = videoIdOf(url);
    const at = observedToUtc(r[2] ?? '');
    const c = [count(r[3]), count(r[4]), count(r[5]), count(r[6])];
    const slot = (r[1] ?? '').trim() === '' ? null : Number(r[1]);
    if (!videoId || at == null || c.includes('bad') || (slot != null && !Number.isFinite(slot))) {
      invalid++;
      continue;
    }
    rows.push({
      url,
      videoId,
      handle: handleOf(url),
      slot,
      observed: (r[2] ?? '').trim(),
      at,
      plays: c[0] as number | null,
      likes: c[1] as number | null,
      comments: c[2] as number | null,
      shares: c[3] as number | null,
      status: (r[7] ?? '').trim() || null,
    });
  }
  return { rows, invalid, total: all.length - 1 };
}

/** 采集器现在要采的视频（周期内、没停）；规则在 video_watch.ts */
export const targets = activeTargets;

/** 库里所有追踪：video_id → 追踪 id（一个视频一条；历史行也收，便于补齐周期内晚到的数据） */
async function trackMap(env: Env) {
  const rows = (await env.DB.prepare(`SELECT MIN(id) AS id, video_id FROM video_tracks WHERE video_id IS NOT NULL GROUP BY video_id`).all<{ id: number; video_id: string }>()).results;
  return new Map(rows.map((r) => [r.video_id, r.id]));
}

const sameNum = (a: number | null, b: number | null) => (a ?? null) === (b ?? null);

export interface IngestResult {
  runId: number;
  rowsRead: number;
  rowsTarget: number;
  inserted: number;
  duplicates: number;
  conflicts: number;
  invalid: number;
  skipped?: boolean;
}

/** 开一轮：同一时间只允许一轮（10 分钟内有 running 的就跳过）；超过 10 分钟的 running 视为中断 */
async function openRun(env: Env, trigger: string, source: string): Promise<number | null> {
  const t = now();
  await env.DB.prepare(`UPDATE video_monitor_runs SET status = 'error', error = 'interrupted', finished_at = ? WHERE status = 'running' AND started_at < ?`).bind(t, t - LOCK_SECONDS).run();
  const r = await env.DB.prepare(
    `INSERT INTO video_monitor_runs (trigger, started_at, status, source) SELECT ?, ?, 'running', ? WHERE NOT EXISTS (SELECT 1 FROM video_monitor_runs WHERE status = 'running')`,
  )
    .bind(trigger, t, source)
    .run();
  return r.meta.changes ? Number(r.meta.last_row_id) : null;
}

/** 入库一份完整的 CSV 文本 */
export async function ingest(env: Env, text: string, trigger: string, source: string): Promise<IngestResult> {
  const runId = await openRun(env, trigger, source);
  if (runId == null) {
    await env.DB.prepare(`INSERT INTO video_monitor_runs (trigger, started_at, finished_at, status, source, error) VALUES (?, ?, ?, 'skipped', ?, '上一轮还在运行')`).bind(trigger, now(), now(), source).run();
    return { runId: 0, rowsRead: 0, rowsTarget: 0, inserted: 0, duplicates: 0, conflicts: 0, invalid: 0, skipped: true };
  }
  const res: IngestResult = { runId, rowsRead: 0, rowsTarget: 0, inserted: 0, duplicates: 0, conflicts: 0, invalid: 0 };
  try {
    const list = await targets(env);
    const parsed = parseHistory(text);
    res.rowsRead = parsed.total;
    res.invalid = parsed.invalid;
    const trackOf = await trackMap(env);
    const rows = parsed.rows.filter((r) => trackOf.has(r.videoId));
    res.rowsTarget = rows.length;
    const wanted = new Set(trackOf.keys());
    // 省读量：采集器按采集时间排序、只在末尾追加。上一轮同一来源读过的那段如果逐字节相同（SHA-256），这段每行都已比对过，直接记重复，只逐条比对新增的尾部
    const sha = await sha256(text);
    let skip = 0;
    if (trigger !== 'upload') {
      const prev = await env.DB.prepare(`SELECT bytes, content_sha FROM video_monitor_runs WHERE status = 'ok' AND source = ? AND content_sha IS NOT NULL AND id != ? ORDER BY id DESC LIMIT 1`)
        .bind(source, runId)
        .first<{ bytes: number; content_sha: string }>();
      if (prev && prev.bytes <= text.length && text[prev.bytes - 1] === '\n' && (await sha256(text.slice(0, prev.bytes))) === prev.content_sha)
        skip = parseHistory(text.slice(0, prev.bytes)).rows.filter((r) => wanted.has(r.videoId)).length;
    }
    res.duplicates += skip;
    const tail = rows.slice(skip);
    const since = tail.reduce((m, r) => Math.min(m, r.at), Number.MAX_SAFE_INTEGER);
    // 已入库的键（只取监测视频），用来判断新增 / 重复 / 冲突
    const existing = new Map<string, { plays: number | null; likes: number | null; comments: number | null; shares: number | null; status: string | null }>();
    const needed=new Map<number,Set<number>>();
    for(const r of tail){
      const id=trackOf.get(r.videoId)!;
      if(!needed.has(id))needed.set(id,new Set());
      needed.get(id)!.add(r.at);
    }
    await beforeSamples(env,needed,r=>existing.set(`${r.track_id}|${r.at}`,
      {plays:r.views,likes:r.likes,comments:r.comments,shares:r.shares,status:r.status}));
    const ids = [...needed.keys()];
    for (let i = 0; tail.length && i < ids.length; i += 50) {
      const part = ids.slice(i, i + 50);
      const rs = (
        await env.DB.prepare(`SELECT track_id, at, views, likes, comments, shares, status FROM video_samples WHERE track_id IN (${part.map(() => '?').join(',')}) AND at >= ?`)
          .bind(...part, since)
          .all<{ track_id: number; at: number; views: number | null; likes: number | null; comments: number | null; shares: number | null; status: string | null }>()
      ).results;
      for (const r of rs) existing.set(`${r.track_id}|${r.at}`, { plays: r.views, likes: r.likes, comments: r.comments, shares: r.shares, status: r.status });
    }
    const stmts: D1PreparedStatement[] = [];
    const seenInFile = new Map<string, MonitorRow>();
    const t = now();
    for (const r of tail) {
      const tid = trackOf.get(r.videoId)!;
      const key = `${tid}|${r.at}`;
      const inc = { plays: r.plays, likes: r.likes, comments: r.comments, shares: r.shares, status: r.status };
      const ex = existing.get(key) ?? (seenInFile.has(key) ? (({ plays, likes, comments, shares, status }) => ({ plays, likes, comments, shares, status }))(seenInFile.get(key)!) : undefined);
      if (ex) {
        const same = sameNum(ex.plays, inc.plays) && sameNum(ex.likes, inc.likes) && sameNum(ex.comments, inc.comments) && sameNum(ex.shares, inc.shares) && (ex.status ?? null) === (inc.status ?? null);
        if (same) res.duplicates++;
        else {
          res.conflicts++;
          stmts.push(
            env.DB.prepare(
              `INSERT INTO video_monitor_conflicts (track_id, at, existing_json, incoming_json, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(track_id, at, incoming_json) DO UPDATE SET last_seen = excluded.last_seen, times = times + 1`,
            ).bind(tid, r.at, JSON.stringify(ex), JSON.stringify({ ...inc, observed: r.observed, slot: r.slot }), t, t),
          );
        }
        continue;
      }
      seenInFile.set(key, r);
      res.inserted++;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO video_samples (track_id, at, views, likes, comments, shares, saves, observed, status, slot_unix, origin) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'monitor')
           ON CONFLICT(track_id, at) DO NOTHING`,
        ).bind(tid, r.at, r.plays, r.likes, r.comments, r.shares, r.observed, r.status, r.slot),
      );
    }
    for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
    // 每条追踪的最近采集时间 / 最近错误
    const touched = [...new Set([...seenInFile.keys()].map((k) => Number(k.split('|')[0])))];
    for (let i = 0; i < touched.length; i += 50) {
      const part = touched.slice(i, i + 50);
      await env.DB.prepare(
        `UPDATE video_tracks SET last_sample_at = (SELECT MAX(at) FROM video_samples s WHERE s.track_id = video_tracks.id),
           last_error = (SELECT CASE WHEN s.status IS NULL OR s.status IN ('ok') THEN NULL ELSE s.status END FROM video_samples s WHERE s.track_id = video_tracks.id ORDER BY s.at DESC LIMIT 1)
         WHERE id IN (${part.map(() => '?').join(',')})`,
      )
        .bind(...part)
        .run();
    }
    // 汇总表（每条视频一行 + 每天一行）：上传历史文件时全量重算日汇总，定时同步只算最近 3 天
    await refreshStats(env, touched, trigger === 'upload' ? '0000-00-00' : undefined);
    if (!(await env.DB.prepare('SELECT 1 FROM video_stats LIMIT 1').first())) await refreshRecentStats(env); // 首次：全量回填
    await stopCollectOnce(env); // 只采一次的：拿到数据就从清单里撤下
    const verify = await verifyAgainst(env, rows, list, trackOf);
    await env.DB.prepare(
      `UPDATE video_monitor_runs SET finished_at = ?, status = 'ok', bytes = ?, rows_read = ?, rows_target = ?, inserted = ?, duplicates = ?, conflicts = ?, invalid = ?, verify_json = ?, content_sha = ? WHERE id = ?`,
    )
      .bind(now(), text.length, res.rowsRead, res.rowsTarget, res.inserted, res.duplicates, res.conflicts, res.invalid, JSON.stringify(verify), sha, runId)
      .run();
    return res;
  } catch (e) {
    await env.DB.prepare(`UPDATE video_monitor_runs SET finished_at = ?, status = 'error', error = ?, rows_read = ?, invalid = ? WHERE id = ?`)
      .bind(now(), String((e as Error).message ?? e).slice(0, 500), res.rowsRead, res.invalid, runId)
      .run();
    throw e;
  }
}

export interface VerifyItem {
  video_id: string;
  url: string;
  src: { at: number; plays: number | null; likes: number | null; comments: number | null; shares: number | null } | null;
  db: { at: number; plays: number | null; likes: number | null; comments: number | null; shares: number | null } | null;
  match: boolean;
  first: number | null;
  count: number;
}

/** 公开页补采有独立来源，不参加 CSV 逐条核对。源端（这份 CSV）最新有效记录 vs 库里最新有效记录（有效 = status ok 且四项都有值） */
async function verifyAgainst(env: Env, rows: MonitorRow[], list: string[], trackOf: Map<string, number>): Promise<VerifyItem[]> {
  const srcLatest = new Map<string, MonitorRow>();
  for (const r of rows) {
    if (r.status !== 'ok' || r.plays == null || r.likes == null || r.comments == null || r.shares == null) continue;
    const cur = srcLatest.get(r.videoId);
    if (!cur || r.at > cur.at) srcLatest.set(r.videoId, r);
  }
  const ids = list.map((u) => trackOf.get(videoIdOf(u)!)).filter((x): x is number => x != null);
  const dbLatest = new Map<number, { at: number; plays: number; likes: number; comments: number; shares: number }>();
  const agg = new Map<number, { first: number | null; n: number }>();
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50);
    const q = part.map(() => '?').join(',');
    const l = (
      await env.DB.prepare(
        `SELECT track_id, at, views AS plays, likes, comments, shares FROM (
           SELECT *, ROW_NUMBER() OVER (PARTITION BY track_id ORDER BY at DESC) AS rn FROM video_samples
           WHERE track_id IN (${q}) AND origin IS NOT 'public' AND status = 'ok' AND views IS NOT NULL AND likes IS NOT NULL AND comments IS NOT NULL AND shares IS NOT NULL) WHERE rn = 1`,
      )
        .bind(...part)
        .all<any>()
    ).results;
    for (const x of l) dbLatest.set(x.track_id, { at: x.at, plays: x.plays, likes: x.likes, comments: x.comments, shares: x.shares });
    const g = (await env.DB.prepare(`SELECT track_id, MIN(at) AS first, SUM(COALESCE(bucket_n,1)) AS n FROM video_samples WHERE track_id IN (${q}) GROUP BY track_id`).bind(...part).all<any>()).results;
    for (const x of g) agg.set(x.track_id, { first: x.first, n: x.n });
  }
  return list.map((url) => {
    const vid = videoIdOf(url)!;
    const tid = trackOf.get(vid);
    const src = srcLatest.get(vid);
    const s = src ? { at: src.at, plays: src.plays, likes: src.likes, comments: src.comments, shares: src.shares } : null;
    const db = tid != null ? dbLatest.get(tid) ?? null : null;
    return {
      video_id: vid,
      url,
      src: s,
      db,
      match: !!s && !!db && s.at === db.at && s.plays === db.plays && s.likes === db.likes && s.comments === db.comments && s.shares === db.shares,
      first: tid != null ? agg.get(tid)?.first ?? null : null,
      count: tid != null ? agg.get(tid)?.n ?? 0 : 0,
    };
  });
}

/** 从配置的源地址拉最新完整版本（Cloudflare Tunnel + Access 服务令牌；不开放端口、不放 SSH 私钥） */
export async function pullSource(env: Env, trigger: 'cron' | 'manual') {
  const url = await getSetting(env, 'monitor_source_url');
  if (!url) return null; // 还没接通源
  const id = await getSetting(env, 'monitor_access_id');
  const secret = await getSetting(env, 'monitor_access_secret');
  const headers: Record<string, string> = { 'cache-control': 'no-cache' };
  if (id && secret) {
    headers['CF-Access-Client-Id'] = id;
    headers['CF-Access-Client-Secret'] = secret;
  }
  let text: string;
  try {
    // Cloudflare 默认会在边缘缓存 .csv：每次带不同的查询参数绕过缓存，保证读到采集器最新发布的文件
    const fresh = `${url}${url.includes('?') ? '&' : '?'}_=${Date.now()}`;
    const r = await fetch(fresh, { headers, signal: AbortSignal.timeout(30_000), cf: { cacheTtl: 0, cacheEverything: false } } as RequestInit);
    if (!r.ok) throw new Error(`源端返回 HTTP ${r.status}`);
    const ct = r.headers.get('content-type') ?? '';
    if (ct.includes('text/html')) throw new Error('源端返回的是网页（可能是 Access 登录页，检查服务令牌）');
    text = await r.text();
    // 采集器用临时文件 + rename 发布，读到的是完整文件；再保险：必须以换行结束
    if (!/\n$/.test(text)) throw new Error('源文件不完整（没有以换行结束），下轮再读');
  } catch (e) {
    await env.DB.prepare(`INSERT INTO video_monitor_runs (trigger, started_at, finished_at, status, source, error) VALUES (?, ?, ?, 'error', ?, ?)`)
      .bind(trigger, now(), now(), url, String((e as Error).message ?? e).slice(0, 500))
      .run();
    return null;
  }
  return ingest(env, text, trigger, url).catch(() => null);
}

async function sha256(t: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

