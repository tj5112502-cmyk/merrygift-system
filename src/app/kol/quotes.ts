// 报价表预览和导入。
import { listProjects } from '../../kol/payplan';
import {
  IMPORTABLE,
  IMPORT_PAGE,
  IMPORT_STAGES,
  applyImport,
  guessMapping,
  importStamp,
  previewImport,
  type Mapping,
  type QuoteScope,
} from '../../kol/quotes';
import { seesAllCollabs } from '../../kol/rules';
import { KolError } from '../../kol/service';
import { LarkError, listTabs, quoteSheets, readTab, resolveSheet } from '../../lark/sheets';
import { k, stageName } from '../kol_i18n';
import { esc, money, page, pageOf as quotePage, pager as quotePager } from '../layout';
import { portrait } from '../portraits';
import { back, flashOf, visibleShops, type KolRouter } from './context';
import { menuFor, subnav } from './navigation';

function colLetter(i: number) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export function registerQuotes(kol: KolRouter) {
  // Lark 报价表：只读预览（主管 / 品牌经理 / 管理员）
  kol.get('/quotes', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const nav = subnav(L, 'collabs', menuFor(u));
    const wrap = (html: string) => c.html(page(u, L, '/kol', k(L, 'quotes'), `${nav}${html}`, flashOf(c)));
    if (!seesAllCollabs(u)) return wrap(`<div class="card">${esc(k(L, 'no_kol_access'))}</div>`);
    const sheets = await quoteSheets(c.env);
    if (!sheets.length) return wrap(`<div class="card">${esc(k(L, 'quotes_none'))}</div>`);
    const si = Math.min(Math.max(0, Number(c.req.query('s') ?? 0) || 0), sheets.length - 1);
    const sheetSel = sheets
      .map((s, i) => `<a class="pill${i === si ? ' on' : ''}" href="/kol/quotes?s=${i}">${esc(s.name)}</a>`)
      .join(' ');
    try {
      const { token, sheetId } = await resolveSheet(c.env, sheets[si].url);
      const tabs = await listTabs(c.env, token);
      if (!tabs.length) throw new LarkError('表格里没有工作表');
      const want = c.req.query('tab') ?? sheetId;
      const tab = tabs.find((t) => t.sheet_id === want) ?? tabs[0];
      const rows = await readTab(c.env, token, tab);
      const width = Math.max(0, ...rows.map((r) => r.length));
      const tabLinks = tabs
        .map((t) => `<a href="/kol/quotes?s=${si}&tab=${encodeURIComponent(t.sheet_id)}" ${t.sheet_id === tab.sheet_id ? 'style="font-weight:600"' : ''}>${esc(t.title)}</a>`)
        .join(' · ');
      // 列对应：表头行默认第 1 行，按表头猜账号 / 报价 / 备注列，可手动改
      const headerRow = Math.max(1, Number(c.req.query('hrow') ?? 1) || 1);
      const guess = guessMapping(rows[headerRow - 1] ?? []);
      const num = (q: string, d: number | null) => c.req.query(q) == null ? d : c.req.query(q) === '' ? null : Number(c.req.query(q));
      const m: Mapping = {
        mode: c.req.query('mode') === 'koc' ? 'koc' : c.req.query('mode') === 'quote' ? 'quote' : guess.mode,
        headerRow,
        handleCol: num('hc', guess.handleCol) ?? 0,
        quoteCol: num('qc', guess.quoteCol) ?? 1,
        noteCol: num('nc', guess.noteCol),
        bdCol: num('bc', guess.bdCol),
        linkCol: num('lc', guess.linkCol),
        approvalCol: num('ac', guess.approvalCol),
        sampleCol: num('spc', guess.sampleCol),
        waCol: num('wc', guess.waCol ?? null),
        openCol: num('oc', guess.openCol ?? null),
        emailCol: num('ec', guess.emailCol ?? null),
      };
      const shops = await visibleShops(c.env, u);
      const shopId = Number(c.req.query('shop') || shops[0]?.id);
      if (!shops.some(x => x.id === shopId)) return wrap(`<div class="card">${k(L,'no_kol_access')}</div>`);
      const projects = (await listProjects(c.env,true)).filter(p => p.shop_id===null || p.shop_id===shopId);
      const scope: QuoteScope = {
        shopId, kind: m.mode==='quote' && c.req.query('kind')==='live' ? 'live' : 'video',
        projectId: projects.find(x => x.id===Number(c.req.query('project')))?.id ?? null, sheet: JSON.stringify([token,tab.sheet_id]),
      };
      const scopeName = [shops.find(s => s.id===shopId)?.name, m.mode==='koc'?'KOC':k(L,scope.kind==='live'?'kind_live':'kind_video'),
        projects.find(x => x.id===scope.projectId)?.name || k(L,'q_no_project')].join(' · ');
      const head = rows[headerRow - 1] ?? [];
      const colOpts = (sel: number | null, allowNone = false) =>
        `${allowNone ? `<option value="">—</option>` : ''}${Array.from({ length: width }, (_, i) => `<option value="${i}" ${sel === i ? 'selected' : ''}>${colLetter(i)} · ${esc((head[i] ?? '').slice(0, 24))}</option>`).join('')}`;
      const mapForm = `<form class="inline" method="get" action="/kol/quotes"><input type="hidden" name="s" value="${si}"><input type="hidden" name="tab" value="${esc(tab.sheet_id)}">
<label>${k(L,'shop')}<select name="shop">${shops.map(x => `<option value="${x.id}" ${x.id===shopId?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label>
<label>${k(L,'kind')}<select name="kind"><option value="video">${k(L,'kind_video')}</option><option value="live" ${scope.kind==='live'?'selected':''}>${k(L,'kind_live')}</option></select></label>
<label>${k(L,'project')}<select name="project"><option value="">${k(L,'q_no_project')}</option>${projects.map(p => `<option value="${p.id}" ${p.id===scope.projectId?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label>
<label>${k(L, 'q_mode')}<select name="mode"><option value="quote" ${m.mode === 'quote' ? 'selected' : ''}>${k(L, 'q_mode_quote')}</option><option value="koc" ${m.mode === 'koc' ? 'selected' : ''}>${k(L, 'q_mode_koc')}</option></select></label>
<label>${k(L, 'q_header_row')}<input name="hrow" value="${headerRow}" size="3" inputmode="numeric"></label>
<label>${k(L, 'q_handle_col')}<select name="hc">${colOpts(m.handleCol)}</select></label>
${m.mode === 'koc' ? `<label>${k(L, 'q_approval_col')}<select name="ac">${colOpts(m.approvalCol, true)}</select></label><label>${k(L, 'q_sample_col')}<select name="spc">${colOpts(m.sampleCol, true)}</select></label>` : `<label>${k(L, 'q_quote_col')}<select name="qc">${colOpts(m.quoteCol)}</select></label>`}
<label>${k(L, 'q_note_col')}<select name="nc">${colOpts(m.noteCol, true)}</select></label>
<label>${k(L, 'q_bd_col')}<select name="bc">${colOpts(m.bdCol, true)}</select></label><label>${k(L, 'q_link_col')}<select name="lc">${colOpts(m.linkCol, true)}</select></label>
<label>Open ID<select name="oc">${colOpts(m.openCol ?? null,true)}</select></label>
<label>WhatsApp<select name="wc">${colOpts(m.waCol ?? null, true)}</select></label><label>${k(L, 'ct_email')}<select name="ec">${colOpts(m.emailCol ?? null, true)}</select></label><button class="ghost">${k(L, 'q_preview')}</button></form>`;
      const pv = await previewImport(c.env, u, rows, m, scope);
      const stamp = await importStamp(u,scope,m,pv);
      const shown = pv.filter(p => !['empty','no_handle','not_approved'].includes(p.status));
      const pg = quotePage(c.req.query(),shown.length,IMPORT_PAGE);
      const slice = shown.slice(pg.offset,pg.offset+pg.per);
      const navPages = quotePager(L,shown.length,pg,n => '/kol/quotes?'+new URLSearchParams({...c.req.query(),pg:String(n)}));
      const counts = new Map<string, number>();
      for (const p of pv) counts.set(p.status, (counts.get(p.status) ?? 0) + 1);
      const canImport = slice.some((p) => IMPORTABLE.includes(p.status));
      const pvTable = pv.length
        ? `<form method="post" action="/kol/quotes/import"><input type="hidden" name="s" value="${si}"><input type="hidden" name="tab" value="${esc(tab.sheet_id)}">
<input type="hidden" name="hrow" value="${m.headerRow}"><input type="hidden" name="hc" value="${m.handleCol}"><input type="hidden" name="qc" value="${m.quoteCol}"><input type="hidden" name="nc" value="${m.noteCol ?? ''}">
<input type="hidden" name="bc" value="${m.bdCol ?? ''}"><input type="hidden" name="lc" value="${m.linkCol ?? ''}">
<input type="hidden" name="mode" value="${m.mode}"><input type="hidden" name="ac" value="${m.approvalCol ?? ''}"><input type="hidden" name="spc" value="${m.sampleCol ?? ''}">
<input type="hidden" name="stamp" value="${stamp}"><input type="hidden" name="pg" value="${pg.pg}">
<input type="hidden" name="shop" value="${shopId}"><input type="hidden" name="project" value="${scope.projectId ?? ''}">
<input type="hidden" name="kind" value="${scope.kind}"><input type="hidden" name="oc" value="${m.openCol ?? ''}">
<input type="hidden" name="wc" value="${m.waCol ?? ''}"><input type="hidden" name="ec" value="${m.emailCol ?? ''}">
<p>${[...counts].map(([st, n]) => `<span class="pill"${['ok', 'change', 'new', 'new_collab', 'new_koc'].includes(st) ? ' style="background:var(--ok-bg)"' : ''}>${k(L, ('qs_' + st) as any)} ${n}</span>`).join(' ')}</p>
<div style="overflow:auto;max-height:60vh"><table><tr><th></th><th>#</th><th>${k(L, 'handle')}</th><th>${m.mode === 'koc' ? 'APPROVAL' : k(L, 'quote')}</th><th>${k(L, 'q_current')}</th><th>${k(L, 'status')}</th></tr>
${slice
    .map((p) => {
      const can = IMPORTABLE.includes(p.status) && u.role!=='brand_manager';
      const choose = p.status==='ambiguous' ? `<select aria-label="${k(L,'qs_ambiguous')} #${p.row}" name="target_${p.row}">
      <option value="">${k(L,'qs_ambiguous')}</option>${p.candidates.map(x => `<option value="${x.id}" ${IMPORT_STAGES.includes(x.stage)&&x.quote_minor!==p.quote?'':'disabled'}>#${x.id} · ${esc(stageName(L,x.stage as any))} · ${money(x.quote_minor,'IDR')}</option>`).join('')}</select>` : '';
      return `<tr><td>${can ? `<input type="checkbox" name="row" value="${p.row}" aria-label="${k(L,'q_import')} #${p.row}">` : ''}</td><td class="muted">${p.row}</td>
<td>${p.handle ? (p.collabId ? `<a href="/kol/c/${p.collabId}">${portrait(p.handle)}@${esc(p.handle)}</a>` : `${portrait(p.handle)}@${esc(p.handle)}`) : '<span class="muted">—</span>'}<div class="muted">${esc(scopeName)}${p.stage ? ` · #${p.collabId} ${esc(stageName(L,p.stage as any))}` : ''}</div>${p.wa || p.email ? `<small>${k(L,'q_fill')} · ${[p.wa?'WhatsApp':'',p.email?k(L,'ct_email'):''].filter(Boolean).join(' / ')}</small>` : ''}</td>
<td>${m.mode === 'koc' ? `${esc(p.rawQuote)}${p.sample ? `<div class="muted" style="font-size:12px">${k(L, 'sample_items')}：${esc(p.sample.slice(0, 60))}</div>` : ''}` : p.quote != null ? money(p.quote, 'IDR') : `<span class="bad">${esc(p.rawQuote) || '—'}</span>`}${p.bdName ? `<div class="muted" style="font-size:12px">BD：${esc(p.bdName)}</div>` : ''}${p.note ? `<div class="muted" style="font-size:12px">${esc(p.note.slice(0, 80))}</div>` : ''}</td>
<td>${choose || (p.current != null ? money(p.current,'IDR') : '<span class="muted">—</span>')}</td><td${p.status === 'change' ? ' class="bad"' : can ? ' class="ok"' : ' class="muted"'}>${k(L, ('qs_' + p.status) as any)}</td></tr>`;
    })
    .join('')}</table></div>
<p class="muted">${k(L, 'q_hidden')}。${k(L, 'q_import_hint')}</p>${
          canImport && u.role !== 'brand_manager'
            ? `<p><button>${k(L, 'q_import')}</button> · ${esc(scopeName)}</p>`
            : ''
        }</form>`
        : `<p class="muted">${k(L, 'none')}</p>`;
      return wrap(`<div class="card"><p>${sheetSel}</p><p>${esc(k(L, 'quotes_tab'))}：${tabLinks}</p><p class="muted">${esc(tab.title)} · ${Math.max(0, rows.length - headerRow)} ${esc(k(L, 'quotes_rows'))}</p>${mapForm}</div>
<div class="card"><h2>${k(L, 'q_preview')}</h2><p>${esc(scopeName)} · ${k(L,'q_confirm_scope')}</p>${pvTable}${navPages}</div>`);
    } catch (e) {
      const msg = e instanceof LarkError ? e.message : `Lark 读取出错：${(e as Error).message}`;
      return wrap(`<div class="card"><p>${sheetSel}</p><p class="bad">${esc(msg)}</p></div>`);
    }
  });

  kol.post('/quotes/import', async (c) => {
    const u = c.get('user')!;
    const f = await c.req.parseBody({ all: true });
    const one = (k2: string) => String(Array.isArray(f[k2]) ? (f[k2] as any[])[0] : f[k2] ?? '');
    const qs = new URLSearchParams({ s: one('s'), tab: one('tab'), mode: one('mode'), hrow: one('hrow'), hc: one('hc'), qc: one('qc'), nc: one('nc'), bc: one('bc'), lc: one('lc'), ac: one('ac'), spc: one('spc'), wc: one('wc'), ec: one('ec'), oc:one('oc'), shop:one('shop'), project:one('project'), kind:one('kind'), pg:one('pg') });
    const path = `/kol/quotes?${qs}`;
    try {
      if (!seesAllCollabs(u) || u.role === 'brand_manager') throw new KolError('没有权限导入报价');
      const sheets = await quoteSheets(c.env);
      const sheet = sheets[Number(one('s')) || 0];
      if (!sheet) throw new KolError('报价表不存在');
      const { token } = await resolveSheet(c.env, sheet.url);
      const tab = (await listTabs(c.env, token)).find((t) => t.sheet_id === one('tab'));
      if (!tab) throw new KolError('工作表不存在');
      const rows = await readTab(c.env, token, tab);
      const opt = (k2: string) => (one(k2) === '' ? null : Number(one(k2)));
      const m: Mapping = {
        mode: one('mode') === 'koc' ? 'koc' : 'quote',
        headerRow: Math.max(1, Number(one('hrow')) || 1),
        handleCol: Number(one('hc')) || 0,
        quoteCol: Number(one('qc')) || 0,
        noteCol: opt('nc'),
        bdCol: opt('bc'),
        linkCol: opt('lc'),
        approvalCol: opt('ac'),
        sampleCol: opt('spc'),
        waCol: opt('wc'),
        openCol: opt('oc'),
        emailCol: opt('ec'),
      };
      const shopId = Number(one('shop'));
      if (!(await visibleShops(c.env, u)).some((x) => x.id === shopId)) throw new KolError('请选择店铺');
      const scope: QuoteScope = {
        shopId, kind: m.mode==='quote' && one('kind')==='live' ? 'live' : 'video',
        projectId: opt('project'), sheet: JSON.stringify([token,tab.sheet_id]),
      };
      const pv = await previewImport(c.env, u, rows, m, scope);
      if (one('stamp')!==await importStamp(u,scope,m,pv)) throw new KolError('导入内容或目标已变化，请重新预览');
      const sel = new Set((Array.isArray(f.row) ? f.row : f.row != null ? [f.row] : []).map((x) => Number(x)));
      const shown = pv.filter(p => !['empty','no_handle','not_approved'].includes(p.status));
      const pg = quotePage({pg:one('pg')},shown.length,IMPORT_PAGE);
      const targets = new Map([...sel].map(x => [x,Number(one('target_'+x))]));
      const r = await applyImport(c.env, u, shown.slice(pg.offset,pg.offset+pg.per), sel, `${sheet.name===sheet.url ? 'Lark' : sheet.name}/${tab.title}`, scope,targets);
      const L = c.get('lang');
      return back(c, path, `${k(L,'imported')} · ${k(L,'qs_new_collab')} ${r.created} · ${k(L,'quote')} ${r.updated} · ${k(L,'q_fill')} ${r.contacts}`);
    } catch (e) {
      return back(c, path, e instanceof LarkError || e instanceof KolError ? e.message : `导入出错：${(e as Error).message}`, true);
    }
  });
}
