// 历史达人合作导入（2026-12-08，9 月付款表）：管理员用，JSON 分批提交（每批 ≤ 30 行，避免一次请求查询过多）。
// - 达人不在库里就建档（来源 existing，排队从 TikTok 补粉丝等资料）
// - 合作直接落到 已验收（accepted）或 未通过（rejected）；不补审批过程，只补一条「合同审批通过」记录，让达人看板按确认月份记预算
// - 发布链接加入视频采集（origin=import）并挂到合作上，订单按视频归因到达人
// - 幂等：同一批次（batch）同一达人同一店已导入过的跳过
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit } from '../lib/db';
import { normHandle } from '../kol/service';
import { refreshStats } from '../hub/video_stats';
import { handleOf, videoIdOf, watchVideo } from '../hub/video_watch';

interface Row {
  row: number;
  handle: string;
  bd: string | null;
  purpose: 'seeding' | 'sales';
  sow: string;
  note: string;
  price: number | null; // IDR 元
  status: 'accepted' | 'rejected';
  publish_url: string | null;
  published_day: string | null; // YYYY-MM-DD
  confirm_day: string; // 合作确认（预算占用）日期
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const tsOf = (d: string) => Math.floor(Date.parse(`${d}T12:00:00+07:00`) / 1000); // 雅加达中午

const PAGE_JS = `
(function(){
  var f=document.getElementById('impF'),out=document.getElementById('impOut'),go=document.getElementById('impGo'),rows=null;
  function esc(s){return String(s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
  async function run(dry){
    var shop=+f.shop.value,batch=f.batch.value.trim(),res=[],n=0;
    for(var i=0;i<rows.length;i+=25){
      out.textContent=(dry?'预览中… ':'导入中… ')+i+' / '+rows.length;
      var r=await fetch('/admin/import/kol-history',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({shop_id:shop,batch:batch,dry:dry,rows:rows.slice(i,i+25)})});
      var j=await r.json(); if(j.error){out.textContent='出错：'+j.error;return}
      res=res.concat(j.results);n+=j.added;
    }
    var c={};res.forEach(function(x){c[x.result]=(c[x.result]||0)+1});
    out.innerHTML='<p><b>'+(dry?'预览':'导入完成')+'：</b>'+Object.keys(c).map(function(k){return esc(k)+' '+c[k]}).join(' · ')+'</p>'+
      '<table><tr><th>行</th><th>达人</th><th>结果</th></tr>'+res.map(function(x){return '<tr><td>'+x.row+'</td><td>@'+esc(x.handle)+'</td><td>'+esc(x.result)+(x.collab?' · <a href="/kol/c/'+x.collab+'">#'+x.collab+'</a>':'')+'</td></tr>'}).join('')+'</table>';
    go.hidden=!dry;
  }
  f.file.addEventListener('change',function(){var rd=new FileReader();rd.onload=function(){try{rows=JSON.parse(rd.result);if(!Array.isArray(rows))throw 0;out.textContent='读到 '+rows.length+' 行，点「预览」';}catch(e){rows=null;out.textContent='文件不是导入用的 JSON'}};rd.readAsText(f.file.files[0])});
  f.addEventListener('submit',function(e){e.preventDefault();if(rows)run(true)});
  go.addEventListener('click',function(){if(rows&&confirm('确认导入 '+rows.length+' 行？'))go.disabled=true,run(false)});
})();`;

export function registerKolImport(app: Hono<any>, render: (c: any, title: string, body: string) => Response | Promise<Response>) {
  // 导入页：选 JSON 文件 → 预览（不写入）→ 确认导入
  app.get('/admin/import/kol-history', async (c) => {
    const u = c.get('user') as SessionUser | undefined;
    if (!u || u.role !== 'admin') return c.text('admin only', 403);
    const shops = (await (c.env as Env).DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>()).results;
    const body = `<div class="card"><h2>历史达人合作导入</h2>
<p class="muted" style="font-size:13px">选整理好的 JSON 文件（每行一个合作），先预览，确认没问题再导入。同一批次名下已导入过的达人会跳过，可以重复执行。</p>
<form id="impF" class="fgrid"><label>店铺<select name="shop">${shops.map((s) => `<option value="${s.id}">${s.name.replace(/[<>&"]/g, '')}</option>`).join('')}</select></label>
<label>批次名<input name="batch" value="2026-09-payment" required></label>
<label>文件<input type="file" name="file" accept=".json,application/json" required></label>
<label>&nbsp;<button>预览</button></label></form>
<p><button id="impGo" hidden>确认导入</button></p><div id="impOut" class="muted" role="status" aria-live="polite"></div></div>
<script>${PAGE_JS}</script>`;
    return render(c, '历史达人合作导入', body);
  });
  app.post('/admin/import/kol-history', async (c) => {
    const u = c.get('user') as SessionUser | undefined;
    if (!u || u.role !== 'admin') return c.json({ error: 'admin only' }, 403);
    const body = (await c.req.json().catch(() => null)) as { shop_id?: number; batch?: string; dry?: boolean; rows?: Row[] } | null;
    const shopId = Number(body?.shop_id);
    const batch = String(body?.batch ?? '').trim();
    const rows = Array.isArray(body?.rows) ? body!.rows : [];
    if (!shopId || !/^[\w-]{3,40}$/.test(batch) || !rows.length || rows.length > 30) return c.json({ error: 'shop_id, batch, rows(1-30) required' }, 400);
    const env = c.env as Env;
    const shop = await env.DB.prepare('SELECT id FROM shops WHERE id = ?').bind(shopId).first();
    if (!shop) return c.json({ error: 'shop not found' }, 400);
    const users = new Map(
      (await env.DB.prepare(`SELECT id, username, display_name FROM users`).all<{ id: number; username: string; display_name: string | null }>()).results.flatMap((x) => [
        [x.username.toLowerCase(), x.id],
        [(x.display_name ?? '').toLowerCase(), x.id],
      ]),
    );
    const tag = `[导入:${batch}]`;
    const out: Array<{ row: number; handle: string; result: string; collab?: number }> = [];
    const trackIds: number[] = [];
    for (const r of rows) {
      const handle = normHandle(String(r.handle ?? ''));
      if (!handle) {
        out.push({ row: r.row, handle: '', result: 'no handle' });
        continue;
      }
      if (!DAY.test(r.confirm_day) || (r.published_day && !DAY.test(r.published_day)) || !['accepted', 'rejected'].includes(r.status)) {
        out.push({ row: r.row, handle, result: 'bad date/status' });
        continue;
      }
      if (r.publish_url && !videoIdOf(r.publish_url)) {
        out.push({ row: r.row, handle, result: 'bad publish url' });
        continue;
      }
      const bd = r.bd ? users.get(r.bd.toLowerCase()) ?? null : null;
      let creator = await env.DB.prepare('SELECT id FROM creators WHERE handle = ?').bind(handle).first<{ id: number }>();
      const dup = creator
        ? await env.DB.prepare(`SELECT id FROM kol_collabs WHERE creator_id = ? AND shop_id = ? AND quote_note LIKE ?`).bind(creator.id, shopId, `${tag}%`).first<{ id: number }>()
        : null;
      if (dup) {
        out.push({ row: r.row, handle, result: 'exists', collab: dup.id });
        continue;
      }
      if (body!.dry) {
        out.push({ row: r.row, handle, result: creator ? 'would add (creator exists)' : 'would add (new creator)' });
        continue;
      }
      const t = now();
      if (!creator) {
        await env.DB.prepare(
          `INSERT INTO creators (handle, source, owner_user_id, notes, enrich_pending, created_at, updated_at) VALUES (?, 'existing', ?, ?, ?, ?, ?) ON CONFLICT(handle) DO NOTHING`,
        )
          .bind(handle, bd, `${tag} 第 ${r.row} 行`, t, t, t)
          .run();
        creator = await env.DB.prepare('SELECT id FROM creators WHERE handle = ?').bind(handle).first<{ id: number }>();
      }
      const conf = tsOf(r.confirm_day);
      const pub = r.published_day ? tsOf(r.published_day) : null;
      const ins = await env.DB.prepare(
        `INSERT INTO kol_collabs (shop_id, creator_id, kind, stage, bd_user_id, quote_minor, currency, quote_note, purpose, delivery_date, publish_url, published_at, accepted_at, closed_at, created_at, updated_at)
         VALUES (?, ?, 'video', ?, ?, ?, 'IDR', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          shopId,
          creator!.id,
          r.status,
          bd,
          r.price != null ? Math.round(r.price) * 100 : null,
          `${tag} ${String(r.sow ?? '').slice(0, 1500)}`,
          r.purpose === 'sales' ? 'sales' : 'seeding',
          r.published_day,
          r.publish_url,
          pub,
          r.status === 'accepted' ? pub ?? conf : null,
          r.status === 'rejected' ? conf : null,
          conf,
          t,
        )
        .run();
      const collabId = Number(ins.meta.last_row_id);
      // 时间线：导入说明（表格里的 IG、合同、打款日期、沟通记录等都在这里）
      await env.DB.prepare('INSERT INTO kol_events (collab_id, at, user_id, kind, text) VALUES (?, ?, ?, ?, ?)')
        .bind(collabId, conf, u.id, 'import', `${tag} 第 ${r.row} 行\n${String(r.note ?? '').slice(0, 3000)}`)
        .run();
      if (r.status === 'accepted') {
        // 合同审批通过 = 合作确认时间（达人看板按这个月份记预算占用）
        await env.DB.prepare(
          `INSERT INTO kol_approvals (collab_id, step, role, status, decided_by, comment, created_at, decided_at) VALUES (?, 'contract', 'supervisor', 'approved', ?, ?, ?, ?)`,
        )
          .bind(collabId, u.id, `${tag} 历史合作，按表格补记`, conf, conf)
          .run();
        if (r.publish_url) {
          const w = await watchVideo(env, { url: r.publish_url, kind: 'kol', origin: 'import', shopId, collabId, account: handleOf(r.publish_url) ?? handle, userId: u.id }); // 采集用视频链接里的账号（达人可能改过名）
          trackIds.push(w.id);
          await env.DB.prepare('UPDATE video_tracks SET collect_once = 1 WHERE id = ?').bind(w.id).run(); // 历史存档：采一次就停
        }
      }
      out.push({ row: r.row, handle, result: 'added', collab: collabId });
    }
    if (trackIds.length) await refreshStats(env, trackIds);
    const added = out.filter((x) => x.result === 'added').length;
    if (!body!.dry && added) await audit(env, { actor_type: 'user', actor_id: u.id, action: 'kol.history_import', target: batch, after: { shop: shopId, added, rows: rows.length } });
    return c.json({ added, results: out });
  });
}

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
    const cols = (await env.DB.prepare(`SELECT id, stage, quote_minor, project_id FROM kol_collabs WHERE quote_note LIKE ?`).bind(`${tag}%`).all<any>()).results;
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
    await env.DB.prepare(`UPDATE kol_collabs SET project_id = ? WHERE quote_note LIKE ? AND project_id IS NULL`).bind(pid, `${tag}%`).run();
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
