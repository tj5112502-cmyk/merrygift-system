// 原片上传、链接、归档、读取和删除。
import { now, type Env, type SessionUser } from '../../env';
import { agree, archiveDecision, resolveIssue, verifyOriginal } from '../../kol/closure';
import { canOperate } from '../../kol/rules';
import { KolError, event, getCollab } from '../../kol/service';
import { audit } from '../../lib/db';
import { assetTools, canDeleteAsset } from '../asset_library';
import { analysisText } from '../asset_analysis';
import { BIG_UPLOAD_JS, takeStaged } from '../bigupload';
import { ensureFootage } from '../footage';
import type { Lang } from '../i18n';
import { archiveFile } from '../kol_closure';
import { k } from '../kol_i18n';
import { jt, pendingOriginalSql } from '../kol_journey';
import { assetPage } from '../kol_lists';
import { esc, page, ts } from '../layout';
import { portrait } from '../portraits';
import { back, canView, flashOf, loadForOp, userNames, type KolRouter } from './context';
import { menuFor, subnav } from './navigation';

// ---------- KOL-16 素材库 ----------
const ASSET_MAX = 100 * 1024 * 1024; // Workers 单次请求体上限
const fmtSize = (n: number | null) => (n == null ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

function assetRows(L: Lang, u: SessionUser, list: any[], names: Map<number, string>, withCollab: boolean) {
  return list
    .map(
      (a) => `<tr><td>${a.kind === 'file' ? `📹 <a href="/kol/assets/${a.id}">${esc(a.name)}</a>` : `🔗 <a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.name)}</a>`}
${a.note ? `<div class="muted">${esc(a.note)}</div>` : ''}</td>
${withCollab ? `<td><a href="/kol/c/${a.collab_id}">${portrait(a.handle,a.shop_id)}@${esc(a.handle ?? '')}</a></td>` : ''}<td class="muted">${fmtSize(a.size)}</td><td class="muted">${esc(names.get(a.uploaded_by) ?? '')} · ${ts(a.created_at)}</td>
<td>${assetTools(L,u,{...a,source:'kol'})}</td></tr>`,
    )
    .join('');
}

export async function assetsCard(env: Env, L: Lang, u: SessionUser, col: any) {
  const list = (await env.DB.prepare(`SELECT a.*,CASE WHEN ${pendingOriginalSql} THEN 1 ELSE 0 END awaiting
    FROM kol_assets a WHERE a.collab_id=? ORDER BY a.id DESC`).bind(col.id).all<any>()).results;
  const names = await userNames(env);
  const canOp = canOperate(u, col.bd_user_id);
  const saved=`/kol/c/${col.id}?m=${encodeURIComponent(jt(L,'rawSaved'))}#originals`;
  const forms = canOp
    ? `<div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:10px">
<form id="assetUp" class="inline"><label>${k(L, 'asset_upload')}<input type="file" name="file" accept="video/*,image/*" required></label><label>${k(L, 'asset_note')}<input name="note"></label><button>${k(L, 'asset_upload')}</button></form>
<form method="post" action="/kol/c/${col.id}/assets/link" class="inline"><label>${k(L, 'asset_link')}<input name="url" type="url" required placeholder="https://"></label><label>${k(L, 'asset_note')}<input name="note"></label><button class="ghost">${k(L, 'asset_add_link')}</button></form></div>
<p id="assetMsg" class="muted" role="status" aria-live="polite"></p>${BIG_UPLOAD_JS}
<script>(function(){var f=document.getElementById('assetUp');f.addEventListener('submit',function(e){e.preventDefault();var file=f.file.files[0];if(!file)return;
var b=f.querySelector('button');b.disabled=true;document.getElementById('assetMsg').textContent='${k(L, 'uploading')}';
bigPut(file,'/kol/c/${col.id}/assets?name='+encodeURIComponent(file.name)+'&note='+encodeURIComponent(f.note.value),'kol',function(x){document.getElementById('assetMsg').textContent='${k(L, 'uploading')} '+x})
.then(function(j){
  if(!j.ok){document.getElementById('assetMsg').textContent=j.error;b.disabled=false;return}
  var saved=${JSON.stringify(saved)};
  try{history.replaceState(history.state,'',saved)}catch(e){location.replace(saved);return}
  location.reload()
})
.catch(function(err){document.getElementById('assetMsg').textContent=String(err);b.disabled=false})})})()</script>`
    : '';
  return {pendingFiles:list.filter(a=>a.awaiting).length,html:`<div class="card"><h2>${k(L, 'assets')}</h2><p class="muted">${k(L, 'assets_hint')}</p>
${list.length ? `<table>${assetRows(L, u, list, names, false)}</table>` : `<p class="muted">${k(L, 'none')}</p>`}${list.map(a=>archiveFile(L,u,col,a)).join('')}${forms}</div>`};
}

async function loadAsset(c: any) {
  const u = c.get('user')!;
  const a = await c.env.DB.prepare('SELECT * FROM kol_assets WHERE id = ?').bind(Number(c.req.param('aid'))).first();
  if (!a) return null;
  const col = await getCollab(c.env, a.collab_id).catch(() => null);
  if (!col || !canView(u, col)) return null;
  return { u, a, col };
}

export function registerAssets(kol: KolRouter) {
  kol.post('/c/:id/archive',async c=>{
    const id=Number(c.req.param('id')),path=`/kol/c/${id}`;
    try {
      const {u,col}=await loadForOp(c);
      const f=await c.req.parseBody(),key=String(f.key||''),reason=String(f.reason||'');
      switch(f.op) {
        case 'terms':
          await agree(c.env,u,col,{raw:Number(f.raw),rights:['edit','post','ads'].filter(x=>f[x]==='1'),note:reason,previous:key});
          break;
        case 'file':
          if (f.checked!=='1') throw new KolError('请核对原片数量、授权约定和处理依据');
          await verifyOriginal(c.env,u,col,Number(f.asset));break;
        case 'resolve': await resolveIssue(c.env,u,col,Number(f.issue),reason);break;
        default: await archiveDecision(c.env,u,col,{item:String(f.op||''),reason,key,proof:String(f.proof||'')});
      }
      return back(c,path+(f.op==='resolve'||f.op==='file'?'#recover':'#archive'),'已记录');
    } catch(e) { return back(c,path,(e as Error).message,true); }
  });

  // 直接把请求体流进 R2（不经 multipart，省内存）
  kol.put('/c/:id/assets', async (c) => {
    try {
      const { u, col } = await loadForOp(c);
      const staged = await takeStaged(c.env, u, c.req.query('staged'), 'kol').catch(() => {
        throw new KolError(k(c.get('lang'), 'asset_failed'));
      });
      const len = staged?.size ?? Number(c.req.header('content-length') ?? 0);
      if (!len) throw new KolError('请选择文件');
      if (!staged && len > ASSET_MAX) throw new KolError('文件超过 100MB，请重新选择（大文件会自动分片上传）');
      const name = (c.req.query('name') ?? 'file').slice(0, 200);
      // 同秒上传、同名或中文名清洗后相同，都不能覆盖另一份已登记的原片。
      const key = staged?.key ?? `assets/${col.creator_id}/${col.id}/${crypto.randomUUID()}`;
      const mime = staged?.mime ?? c.req.header('content-type') ?? 'application/octet-stream';
      if (!staged) {
        const saved = await c.env.RAW.put(key, c.req.raw.body!, { httpMetadata: { contentType: mime }, onlyIf: { etagDoesNotMatch: '*' } });
        if (!saved || saved.size !== len) throw new KolError(k(c.get('lang'), 'asset_failed'));
      }
      const ins = await c.env.DB.prepare('INSERT INTO kol_assets (collab_id, creator_id, kind, r2_key, name, size, mime, note, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(col.id, col.creator_id, 'file', key, name, len, mime, (c.req.query('note') ?? '').slice(0, 300) || null, u.id, now())
        .run();
      await ensureFootage(c.env, 'kol', Number(ins.meta.last_row_id)); // 进可追溯素材库：标记行 + 整段镜头
      await event(c.env, col.id, u.id, 'file', `上传素材：${name}`);
      await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.asset.upload', target: String(col.id), shop_id: col.shop_id, after: { key, size: len } });
      return c.json({ ok: true });
    } catch (e) {
      return c.json({ ok: false, error: (e as Error).message }, 400);
    }
  });

  kol.post('/c/:id/assets/link', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      const f = await c.req.parseBody();
      const url = String(f.url ?? '').trim();
      if (!/^https:\/\//i.test(url)) throw new KolError('请贴 https 开头的链接');
      let host = url;
      try {
        host = new URL(url).hostname;
      } catch {
        throw new KolError('链接格式不对');
      }
      await c.env.DB.prepare('INSERT INTO kol_assets (collab_id, creator_id, kind, url, name, note, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(col.id, col.creator_id, 'link', url, host, String(f.note ?? '').slice(0, 300) || null, u.id, now())
        .run();
      await event(c.env, col.id, u.id, 'file', `添加素材链接：${host}`);
      return back(c, path, '已添加');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.get('/assets/:aid{[0-9]+}', async (c) => {
    const x = await loadAsset(c);
    if (!x || x.a.kind !== 'file') return c.text('forbidden', 403);
    const obj = await c.env.RAW.get(x.a.r2_key);
    if (!obj) return c.notFound();
    return new Response(obj.body, {
      headers: {
        'Content-Type': x.a.mime ?? 'application/octet-stream',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(x.a.name)}`,
        'Content-Length': String(obj.size),
      },
    });
  });

  kol.post('/assets/:aid{[0-9]+}/delete', async (c) => {
    const x = await loadAsset(c);
    if (!x || !canDeleteAsset(x.u, x.a)) return back(c, '/kol/assets', '没有权限删除', true);
    // 先在 D1 的同一条语句中复核原片、授权和用料，再处理对象，防止先删文件后发现仍需留存。
    const deleted=await c.env.DB.prepare(`DELETE FROM kol_assets WHERE id=? AND collab_id=?
    AND NOT EXISTS(SELECT 1 FROM cut_assets WHERE source='kol' AND asset_id=?)
    AND NOT EXISTS(SELECT 1 FROM audit_log WHERE action='media.rights.grant' AND target=?)
    AND NOT EXISTS(SELECT 1 FROM kol_events WHERE collab_id=? AND kind='archive_file' AND json_extract(text,'$.asset')=?)
    AND NOT EXISTS(SELECT 1 FROM footage_analysis_jobs WHERE source='kol' AND asset_id=?)
    AND NOT EXISTS(SELECT 1 FROM footage_analysis_segments WHERE source='kol' AND asset_id=?)`)
      .bind(x.a.id,x.col.id,x.a.id,'kol:'+x.a.id,x.col.id,x.a.id,x.a.id,x.a.id).run();
    if (!deleted.meta.changes) {
      const analysed=await c.env.DB.prepare(`SELECT 1 FROM footage_analysis_jobs WHERE source='kol' AND asset_id=?
        UNION ALL SELECT 1 FROM footage_analysis_segments WHERE source='kol' AND asset_id=? LIMIT 1`).bind(x.a.id,x.a.id).first();
      return back(c,`/kol/c/${x.col.id}`,analysed?analysisText(c.get('lang'),'sourceProtected'):'授权或已使用的素材需保留存档',true);
    }
    if (x.a.r2_key) await c.env.RAW.delete(x.a.r2_key);
    await event(c.env, x.col.id, x.u.id, 'file', `删除素材：${x.a.name}`);
    await audit(c.env, { actor_type: 'user', actor_id: x.u.id, action: 'kol.asset.delete', target: String(x.col.id), shop_id: x.col.shop_id, before: { name: x.a.name, key: x.a.r2_key, url: x.a.url } });
    const ref = c.req.header('referer') ?? '';
    return back(c, ref.includes('/kol/c/') ? `/kol/c/${x.col.id}` : '/kol/assets', '已删除');
  });

  kol.get('/assets', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const [{list,text:q,n,bytes,nav},names]=await Promise.all([assetPage(c.env,u,L,c.req.query()),userNames(c.env)]);
    return c.html(
      page(
        u,
        L,
        '/kol',
        k(L, 'assets'),
        `${subnav(L, 'assets', menuFor(u))}<div class="card"><h2>${k(L, 'assets')}</h2><p class="muted">${k(L, 'assets_hint')}</p>
<form class="inline" style="margin-bottom:10px"><label>${k(L, 'handle')}<input name="q" value="${esc(q)}"></label><button class="ghost">${k(L,'search')}</button></form>
${list.length ? `<div class="tbl-scroll"><table>${assetRows(L, u, list, names, true)}</table></div><p class="muted">${n} · ${fmtSize(bytes)}</p>` : `<p class="muted">${k(L, 'none')}</p>`}${nav}</div>`,
        flashOf(c),
      ),
    );
  });
}
