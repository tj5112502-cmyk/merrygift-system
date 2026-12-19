// 历史导入先预览再逐行确认；老的一次性清理和 9 月补账脚本保持独立。
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit } from '../lib/db';
export { registerKolImport } from './history_import';

/**
 * 清除合作（2026-12-08，机主要求清掉系统里原先的达人合作；历史导入的 [导入:*] 不动）。
 * 达人库、寄样、私信、视频采集保留：引用合作的可空字段置空，不可空的子记录（审批、时间线、付款、内容、素材等）随合作删除。
 * 子表靠 PRAGMA 找（引用 kol_collabs 的外键 + 名为 collab_id 的列），一个批次里执行，外键推迟到提交时检查，失败整批回滚。
 */
export function registerCollabPurge(app: Hono<any>) {
  app.post('/admin/import/purge-collabs', async (c) => {
    const u = c.get('user') as SessionUser | undefined;
    if (!u || u.role !== 'admin') return c.json({ error: 'admin only' }, 403);
    const body = (await c.req.json().catch(() => null)) as { dry?: boolean; confirm?: string } | null;
    const env = c.env as Env;
    const DB = env.DB;
    const KEEP = `IFNULL(quote_note, '') NOT LIKE '[导入:%'`;
    const ids = (await DB.prepare(`SELECT id FROM kol_collabs WHERE ${KEEP}`).all<{ id: number }>()).results.map((r) => r.id);
    const tables = (await DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'kol_collabs'`).all<{ name: string }>()).results.map((r) => r.name);
    const refs: Array<{ table: string; col: string; notnull: boolean }> = [];
    for (const t of tables) {
      const cols = (await DB.prepare(`PRAGMA table_info("${t}")`).all<{ name: string; notnull: number }>()).results;
      const fks = (await DB.prepare(`PRAGMA foreign_key_list("${t}")`).all<{ table: string; from: string }>()).results.filter((f) => f.table === 'kol_collabs').map((f) => f.from);
      for (const col of cols) if (fks.includes(col.name) || col.name === 'collab_id') refs.push({ table: t, col: col.name, notnull: !!col.notnull });
    }
    const sub = `SELECT id FROM kol_collabs WHERE ${KEEP}`;
    // 第二层：引用这些子表（会被删的）的外键，例如 video_tracks.deliverable_id → kol_deliverables
    const delTables = refs.filter((r) => r.notnull);
    const refs2: Array<{ table: string; col: string; notnull: boolean; parent: string; parentCol: string; parentKey: string }> = [];
    for (const t of tables) {
      const fks = (await DB.prepare(`PRAGMA foreign_key_list("${t}")`).all<{ table: string; from: string; to: string }>()).results;
      const cols = (await DB.prepare(`PRAGMA table_info("${t}")`).all<{ name: string; notnull: number }>()).results;
      for (const f of fks) {
        const p = delTables.find((d) => d.table === f.table);
        if (!p || refs.some((r) => r.table === t && r.notnull)) continue; // 本身也按合作删的表不用再处理
        refs2.push({ table: t, col: f.from, notnull: !!cols.find((x) => x.name === f.from)?.notnull, parent: p.table, parentCol: p.col, parentKey: f.to || 'id' });
      }
    }
    const counts: Record<string, number> = {};
    for (const r of refs) {
      const n = await DB.prepare(`SELECT COUNT(*) AS n FROM "${r.table}" WHERE "${r.col}" IN (${sub})`).first<{ n: number }>();
      if (n?.n) counts[`${r.table}.${r.col}${r.notnull ? '（删除）' : '（置空）'}`] = n.n;
    }
    const sub2 = (r: (typeof refs2)[number]) => `SELECT "${r.parentKey}" FROM "${r.parent}" WHERE "${r.parentCol}" IN (${sub})`;
    for (const r of refs2) {
      const n = await DB.prepare(`SELECT COUNT(*) AS n FROM "${r.table}" WHERE "${r.col}" IN (${sub2(r)})`).first<{ n: number }>();
      if (n?.n) counts[`${r.table}.${r.col}${r.notnull ? '（删除）' : '（置空）'}`] = n.n;
    }
    if (body?.dry || body?.confirm !== `DELETE ${ids.length}`) return c.json({ dry: true, collabs: ids.length, refs: counts, confirm_with: `DELETE ${ids.length}` });
    const stmts = [DB.prepare('PRAGMA defer_foreign_keys = on')];
    for (const r of refs2) stmts.push(r.notnull ? DB.prepare(`DELETE FROM "${r.table}" WHERE "${r.col}" IN (${sub2(r)})`) : DB.prepare(`UPDATE "${r.table}" SET "${r.col}" = NULL WHERE "${r.col}" IN (${sub2(r)})`));
    for (const r of refs) stmts.push(r.notnull ? DB.prepare(`DELETE FROM "${r.table}" WHERE "${r.col}" IN (${sub})`) : DB.prepare(`UPDATE "${r.table}" SET "${r.col}" = NULL WHERE "${r.col}" IN (${sub})`));
    stmts.push(DB.prepare(`DELETE FROM kol_collabs WHERE ${KEEP}`));
    await DB.batch(stmts);
    await audit(env, { actor_type: 'user', actor_id: u.id, action: 'kol.purge_collabs', target: `${ids.length} collabs`, before: { ids, refs: counts } });
    return c.json({ deleted: ids.length, refs: counts });
  });
}

/** 把还没有达人广场资料的达人放进补全队列（每 10 分钟补 5 个，碰到限流自动暂停） */
export function registerEnrichMissing(app: Hono<any>) {
  app.post('/admin/import/enrich-missing', async (c) => {
    const u = c.get('user') as SessionUser | undefined;
    if (!u || u.role !== 'admin') return c.json({ error: 'admin only' }, 403);
    const env = c.env as Env;
    const r = await env.DB.prepare('UPDATE creators SET enrich_pending = ? WHERE profile_synced_at IS NULL AND enrich_pending IS NULL').bind(now()).run();
    const q = await env.DB.prepare('SELECT COUNT(*) AS n FROM creators WHERE enrich_pending IS NOT NULL').first<{ n: number }>();
    await audit(env, { actor_type: 'user', actor_id: u.id, action: 'kol.enrich_queue', target: 'creators', after: { queued: r.meta.changes } });
    return c.json({ queued: r.meta.changes, in_queue: q?.n ?? 0 });
  });
}

/**
 * 9 月存档补付款（2026-12-08 机主定）：表格成交价是不含税价，含税 = 税前 ×（1 + 税率），税金标「估算未核对」；
 * 按表格两次打款日期补成已付清（两次各 50%，一次 100%，没写日期的也记已付、日期空）；全部归到一个项目。
 * 打款日期取导入时写进时间线的「打款 1 / 打款 2」。幂等：已有付款记录的合作跳过。
 */
export function registerSeptBackfill(app: Hono<any>) {
  app.post('/admin/import/backfill-payments', async (c) => {
    const u = c.get('user') as SessionUser | undefined;
    if (!u || u.role !== 'admin') return c.json({ error: 'admin only' }, 403);
    const b = (await c.req.json().catch(() => null)) as { batch?: string; rate_bp?: number; project?: string; dry?: boolean } | null;
    const batch = String(b?.batch ?? '');
    const rate = Number(b?.rate_bp);
    const pname = String(b?.project ?? '').trim();
    if (!/^[\w-]{3,40}$/.test(batch) || !(rate >= 0 && rate <= 5000) || !pname) return c.json({ error: 'batch, rate_bp(0-5000), project required' }, 400);
    const env = c.env as Env;
    const tag = `[导入:${batch}]`;
    const cols = (await env.DB.prepare(`SELECT id, stage, quote_minor, project_id FROM kol_collabs WHERE history_key IS NULL AND substr(quote_note,1,length(?))=?`).bind(tag,tag).all<any>()).results;
    const day = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
    const plan: Array<{ id: number; gross: number; pays: Array<{ label: string; pct: number; date: string | null }> }> = [];
    let skipped = 0;
    for (const col of cols) {
      if (col.stage !== 'accepted' || !col.quote_minor) continue;
      if ((await env.DB.prepare('SELECT 1 FROM kol_payments WHERE collab_id = ? LIMIT 1').bind(col.id).first())) {
        skipped++;
        continue;
      }
      const ev = await env.DB.prepare(`SELECT text FROM kol_events WHERE collab_id = ? AND kind = 'import' ORDER BY id LIMIT 1`).bind(col.id).first<{ text: string }>();
      const d1 = day(ev?.text.match(/打款 1：(\S+)/)?.[1]);
      const d2 = day(ev?.text.match(/打款 2：(\S+)/)?.[1]);
      const gross = Math.round((col.quote_minor * (10000 + rate)) / 10000);
      const pays = d1 && d2 ? [{ label: '头款', pct: 5000, date: d1 }, { label: '尾款', pct: 5000, date: d2 }] : [{ label: '全款', pct: 10000, date: d1 ?? d2 }];
      plan.push({ id: col.id, gross, pays });
    }
    const sum = plan.reduce((s, p) => s + p.gross, 0);
    if (b?.dry) return c.json({ dry: true, collabs: plan.length, skipped, gross_total: sum / 100, two_payments: plan.filter((p) => p.pays.length === 2).length, no_date: plan.filter((p) => p.pays.some((x) => !x.date)).length });
    const t = now();
    let pid = (await env.DB.prepare('SELECT id FROM kol_projects WHERE name = ?').bind(pname).first<{ id: number }>())?.id;
    if (!pid) pid = Number((await env.DB.prepare(`INSERT INTO kol_projects (name, status, note, created_by, created_at, updated_at) VALUES (?, 'closed', ?, ?, ?, ?)`).bind(pname, `${tag} 历史存档`, u.id, t, t).run()).meta.last_row_id);
    await env.DB.prepare(`UPDATE kol_collabs SET project_id = ? WHERE history_key IS NULL AND substr(quote_note,1,length(?))=? AND project_id IS NULL`).bind(pid, tag,tag).run();
    for (const p of plan) {
      const stmts = [env.DB.prepare('UPDATE kol_collabs SET gross_minor = ?, tax_unverified = 1, updated_at = ? WHERE id = ?').bind(p.gross, t, p.id)];
      let seq = 1;
      let left = p.gross;
      for (const x of p.pays) {
        const amt = seq === p.pays.length ? left : Math.round((p.gross * x.pct) / 10000);
        left -= amt;
        stmts.push(
          env.DB.prepare(
            `INSERT INTO kol_payments (collab_id, seq, label, percent_bp, amount_minor, trigger, status, paid_note, paid_at, paid_date, due_mode, due_date, confirmed_by, confirmed_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(p.id, seq, x.label, x.pct, amt, seq === 1 ? 'signing' : 'published', `${tag} 按表格补记，金额按比例估算`, t, x.date, x.date ? 'date' : null, x.date, u.id, t, t, t),
        );
        seq++;
      }
      await env.DB.batch(stmts);
    }
    await audit(env, { actor_type: 'user', actor_id: u.id, action: 'kol.backfill_payments', target: batch, after: { collabs: plan.length, rate_bp: rate, project: pname } });
    return c.json({ done: plan.length, skipped, gross_total: sum / 100, project_id: pid });
  });
}
