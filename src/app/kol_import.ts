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
import { videoIdOf, watchVideo } from '../hub/video_watch';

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
          const w = await watchVideo(env, { url: r.publish_url, kind: 'kol', origin: 'import', shopId, collabId, account: handle, userId: u.id });
          trackIds.push(w.id);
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
