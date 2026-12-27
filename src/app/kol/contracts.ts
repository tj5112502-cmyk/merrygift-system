// 合同审核、商务确认、文件和合作变更。
import type { SessionUser } from '../../env';
import {
  confirmCommercial,
  confirmIntent,
  intentMissing,
  publishSlots,
  type TzAction,
} from '../../kol/commercial';
import { reconcileInvite } from '../../kol/contract_invite';
import {
  attachContract,
  contractStamp,
  recordSigning,
  staleContract,
  withdrawContract,
} from '../../kol/contract_rounds';
import { checkChange, reopenUnpaid } from '../../kol/reprice';
import { reviewNotice, runContractReview, type ReviewResult } from '../../kol/review';
import {
  DIRECT_CANCEL_STAGES,
  KolError,
  cancelCollab,
  getCollab,
  requestChange,
  saveContractFields,
  submitContract,
  type Collab,
} from '../../kol/service';
import { reportTheme } from '../appearance';
import { reviewProgress } from '../contract_history';
import { t as actionText } from '../i18n';
import { k } from '../kol_i18n';
import { esc, portraitCss, ts } from '../layout';
import { trMsg } from '../msg_i18n';
import { portrait } from '../portraits';
import { back, canView, loadForOp, type KolRouter } from './context';
import { parseIdr, parsePayRows, parsePayments, parseProducts } from './forms';

// 合同上传与主动复审共用流式审核，先发页面头部，结果就绪后跳回合作页。
function streamReview(c: any, ctx: { u: SessionUser; col: Collab }, inv: number | null, uploaded=false) {
  const path = `/kol/c/${ctx.col.id}`;
  const L = c.get('lang');
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter();
  const enc = new TextEncoder();
  const go = (msg: string, err: boolean) =>
    `<script>addEventListener("pageshow",function(){
       function done(){location.replace(${JSON.stringify(`${path}?m=${encodeURIComponent(uploaded?k(L,'reviewSaved')+trMsg(L,msg):msg)}${err ? '&err=1' : ''}#ai`)})}
       var v=document.activeViewTransition;if(v)v.finished.then(done,done);else done();
    },{once:true})</script></body></html>`;
  const work = (async () => {
    await w.write(enc.encode(reviewProgress(L)));
    const tick = setInterval(() => w.write(enc.encode(' ')).catch(() => {}), 15000);
    try {
      await runContractReview(c.env, ctx.u, ctx.col.id, inv);
      await w.write(enc.encode(go('AI 审核完成', false)));
    } catch (e) {
      await w.write(enc.encode(go(reviewNotice(e), true)));
    } finally {
      clearInterval(tick);
      await w.close().catch(() => {});
    }
  })();
  c.executionCtx.waitUntil(work);
  return new Response(readable, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

const MAX_FILE = 20 * 1024 * 1024;

export function registerContractReviews(kol: KolRouter) {
  kol.post('/c/:id/review', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    let ctx: { u: SessionUser; col: Collab };
    try {
      ctx = await loadForOp(c);
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
    const f = await c.req.parseBody();
    return streamReview(c, ctx, parseIdr(f.invoice_amount));
  });

  kol.get('/c/:id/review/:rid/print', async (c) => {
    const u = c.get('user')!;
    const col = await getCollab(c.env, Number(c.req.param('id'))).catch(() => null);
    if (!col || !canView(u, col)) return c.text('forbidden', 403);
    const r = await c.env.DB.prepare('SELECT * FROM kol_reviews WHERE id = ? AND collab_id = ?').bind(Number(c.req.param('rid')), col.id).first<any>();
    if (!r?.result) return c.notFound();
    const pr: ReviewResult = JSON.parse(r.result);
    const cr = await c.env.DB.prepare('SELECT handle FROM creators WHERE id = ?').bind(col.creator_id).first<{ handle: string }>();
    const sev: Record<string, string> = { high: '高 / Tinggi', medium: '中 / Sedang', low: '低 / Rendah' };
    const issues = [...(pr.issues ?? [])].sort((a, b) => ['high', 'medium', 'low'].indexOf(a.severity) - ['high', 'medium', 'low'].indexOf(b.severity));
    return c.html(`<!doctype html><html><head><meta charset="utf-8"><title>合同审核 · @${esc(cr?.handle)}</title>
${reportTheme}<style>${portraitCss}body{font:13px/1.6 -apple-system,"PingFang SC","Noto Sans",sans-serif;max-width:900px;margin:30px auto;padding:0 20px;color:var(--text)}
table{width:100%;border-collapse:collapse}td,th{border:1px solid var(--hairline);padding:6px 8px;vertical-align:top;text-align:left}th{background:var(--track)}.m{color:var(--text-2)}
@media print{.np{display:none}}</style></head><body>
<p class="np"><button onclick="print()">打印 / 存为 PDF · Cetak / simpan PDF</button></p>
<h2>达人合同审核报告 · Laporan Tinjauan Kontrak Kreator</h2>
<p>达人 Kreator：${portrait(cr?.handle,col.shop_id,{creator:col.creator_id})}@${esc(cr?.handle)} · 合作 #${col.id} · ${ts(r.finished_at)} · ${esc(r.provider)}/${esc(r.model)}</p>
<p><b>${esc(pr.summary_zh)}</b><br>${esc(pr.summary_id)}</p>${(pr.notes ?? []).map((n) => `<p class="m">· ${esc(n)}</p>`).join('')}
<table><tr><th style="width:80px">级别 Tingkat</th><th>问题 Masalah</th><th>建议 Saran</th></tr>
${issues
    .map(
      (i) => `<tr><td>${esc(sev[i.severity] ?? i.severity)}<div class="m">${esc(i.category ?? '')}</div></td><td>${i.clause ? `<div class="m"><i>“${esc(i.clause)}”</i></div>` : ''}${esc(i.problem_zh)}<div class="m">${esc(i.problem_id)}</div></td>
<td>${esc(i.suggestion_zh)}<div class="m">${esc(i.suggestion_id)}</div></td></tr>`,
    )
    .join('')}</table></body></html>`);
  });
}

export function registerContracts(kol: KolRouter) {
  kol.post('/c/:id/tz',async c=>{
    const path=`/kol/c/${c.req.param('id')}#commercial`;
    try{
      const u=c.get('user')!,col=await getCollab(c.env,Number(c.req.param('id')));
      if(!canView(u,col))throw new KolError('没有权限');
      const f=await c.req.parseBody();
      await confirmCommercial(c.env,u,col,String(f.step) as TzAction,String(f.choice),String(f.revision??''),String(f.note??''));
      return back(c,f.step==='intent'&&f.choice==='return'?path.replace('#commercial','#proposal'):path,'已记录本次商务处理');
    }catch(e){return back(c,path,(e as Error).message,true)}
  });

  kol.post('/c/:id/fields', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      const f = await c.req.parseBody();
      if (f.revision!==await contractStamp(col)) throw new KolError(staleContract);
      const quote = parseIdr(f.quote);
      if (!quote) throw new KolError('税前报价格式不对，例如 5000000 或 5jt');
      const int = (v: unknown) => (v === undefined || v === '' ? null : Math.max(0, Math.round(Number(v))));
      const count=int(f.video_count)??1;
      const times=Array.from({length:Number.isSafeInteger(count)&&count>0&&count<=20?count:0},(_,i)=>String(f['publish_'+(i+1)]??'').trim());
      await saveContractFields(c.env, u, col, {
        sow:String(f.sow??''),slots:times.some(Boolean)?times:[],
        quote_minor: quote,
        quote_note: String(f.quote_note ?? '').trim() || null,
        script_rounds: int(f.script_rounds),
        draft_rounds: int(f.draft_rounds),
        need_ad_code: f.need_ad_code === '1',
        delivery_date: /^\d{4}-\d{2}-\d{2}$/.test(String(f.delivery_date ?? '')) ? String(f.delivery_date) : null,
        live_sessions: int(f.live_sessions),
        live_minutes: int(f.live_minutes),
        live_requirement: String(f.live_requirement ?? '').trim() || null,
        video_count: int(f.video_count),
        products: parseProducts(String(f.products ?? '')),
        payments: f.payments !== undefined ? parsePayments(String(f.payments ?? '')).map((p) => ({ ...p, due_mode: null, due_days: null, due_date: null })) : parsePayRows(f),
        project_id: f.project_id ? Number(f.project_id) : null,
        gross_minor: String(f.gross ?? '').trim() ? (parseIdr(f.gross) ?? (() => { throw new KolError('含税总额格式不对，例如 5550000 或 5.55jt'); })()) : null,
      });
      return back(c, path, '已保存');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  // 合同和发票一起传（也兼容只传一个）；传了合同就自动开始 AI 审核
  kol.post('/c/:id/upload', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      if (col.stage!=='negotiating' || col.is_koc) throw new KolError('只有谈判阶段可以上传合同和发票');
      if(intentMissing(col))throw new KolError(confirmIntent);
      const f = await c.req.parseBody();
      if (f.revision!==await contractStamp(col)) throw new KolError(staleContract);
      const files: Array<['contract' | 'invoice', File]> = [];
      for (const which of ['contract', 'invoice'] as const) {
        const v = f[which] ?? (f.which === which ? f.file : undefined);
        if (v instanceof File && v.size) files.push([which, v]);
      }
      if (!files.length) throw new KolError('请选择合同或发票文件');
      if (files.some(([,file])=>file.size>MAX_FILE)) throw new KolError('文件不能超过 20MB');
      const keys: {contract?:string; invoice?:string} = {};
      for (const [which, file] of files) {
        const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-80);
        const key = `kol/${col.id}/${which}-${crypto.randomUUID()}-${safe}`;
        await c.env.RAW.put(key, file.stream(), { httpMetadata: { contentType: file.type || 'application/octet-stream' } });
        keys[which] = key;
      }
      await attachContract(c.env,u,col,keys);
      if (col.contract_key) return streamReview(c, { u, col }, parseIdr(f.invoice_amount),true);
      return back(c, path, '已上传；传了合同后会自动开始 AI 审核');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.get('/c/:id/file/:which', async (c) => {
    const u = c.get('user')!;
    const col = await getCollab(c.env, Number(c.req.param('id'))).catch(() => null);
    if (!col || !canView(u, col)) return c.text('forbidden', 403);
    const version = c.req.query('version');
    const source = version ? await c.env.DB.prepare('SELECT contract_key,invoice_key,signed_key FROM kol_reviews WHERE id=? AND collab_id=? AND terms_json IS NOT NULL')
      .bind(Number(version)||0,col.id).first<{contract_key:string; invoice_key:string|null}>() : col;
    if (!source) return c.notFound();
    const key = c.req.param('which')==='signed' ? (version?(source as {signed_key?:string}).signed_key:null) : c.req.param('which') === 'invoice' ? source.invoice_key : source.contract_key;
    if (!key) return c.notFound();
    const obj = await c.env.RAW.get(key);
    if (!obj) return c.notFound();
    return new Response(obj.body, {
      headers: {
        'content-type': ['application/pdf','image/png','image/jpeg'].includes(obj.httpMetadata?.contentType??'') ? obj.httpMetadata!.contentType! : 'application/octet-stream',
        'x-content-type-options':'nosniff',
        'content-disposition': `inline; filename="${key.split('/').pop()?.replace(/[^\w.-]/g,'_')}"`,
        'cache-control': 'private, no-store',
      },
    });
  });

  for (const action of ['withdraw-contract','sign-contract'] as const) {
    kol.post(`/c/:id/${action}`,async c=>{
      const path=`/kol/c/${c.req.param('id')}`;
      try {
        const {u,col}=await loadForOp(c);
        const f=await c.req.parseBody();
        if (f.revision!==await contractStamp(col)) throw new KolError(staleContract);
        if (action==='withdraw-contract') await withdrawContract(c.env,u,col,String(f.reason??'').trim().slice(0,500));
        else await recordSigning(c.env,u,col,String(f.day??''),{file:f.signed,matches:f.matches==='1'});
        return back(c,path,action==='withdraw-contract'?'已撤回合同审批':'已登记签署日期');
      } catch(e) { return back(c,path,(e as Error).message,true); }
    });
  }

  kol.post('/c/:id/submit-contract', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      const f=await c.req.parseBody();
      if (f.revision!==await contractStamp(col)) throw new KolError(staleContract);
      await submitContract(c.env, u, col);
      return back(c, path, '已提交合同审批');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.post('/c/:id/invite-record', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      if (col.stage !== 'contracted') throw new KolError('合同审批通过后才能登记邀约');
      const f = await c.req.parseBody();
      const id = String(f.target_collab_id ?? '').trim();
      if (f.attempt && f.decision!=='sent' && f.decision!=='release') return back(c,path,actionText(c.get('lang'),'flow_conflict'),true);
      await reconcileInvite(c.env,u,col.id,String(f.attempt??''),id,String(f.reason??''),f.decision==='release');
      return back(c, path, '已登记');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.post('/c/:id/cancel', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      const f = await c.req.parseBody();
      if (DIRECT_CANCEL_STAGES.includes(col.stage)) {
        await cancelCollab(c.env, u, col, String(f.reason ?? ''));
        return back(c, path, '已取消');
      }
      await requestChange(c.env, u, col, { kind: 'cancel', reason: String(f.reason ?? '') });
      return back(c, path, '取消申请已提交，等审核人审批');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.post('/c/:id/change-check',async c=>{
    const path=`/kol/c/${c.req.param('id')}#journey`;
    try{
      const u=c.get('user')!,col=await getCollab(c.env,Number(c.req.param('id')));
      if(!canView(u,col))throw new KolError('没有权限');
      const f=await c.req.parseBody();
      await checkChange(c.env,u,col,Number(f.id),String(f.revision??''),String(f.choice??''),String(f.note??''));
      return back(c,path,'已记录本次商务处理');
    }catch(e){return back(c,path,(e as Error).message,true)}
  });

  kol.post('/c/:id/reopen/:payment',async c=>{
    const path=`/kol/c/${c.req.param('id')}`;
    try {
      const {u,col}=await loadForOp(c);
      const f=await c.req.parseBody();
      await reopenUnpaid(c.env,u,col,Number(c.req.param('payment')),Number(f.amount),f.verified==='on',String(f.reason??''));
      return back(c,path,'已撤销放行，付款前需重新审批');
    } catch(e) { return back(c,path,(e as Error).message,true); }
  });

  kol.post('/c/:id/change', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      const f = await c.req.parseBody();
      const kind = f.kind === 'delivery' ? 'delivery' : f.kind === 'cancel' ? 'cancel' : 'quote';
      if (f.kind==='repair') {
        await requestChange(c.env,u,col,{kind:'quote',quote_minor:Number(f.quote),gross_minor:Number(f.gross),
          repair_total:Number(f.total),reason:String(f.reason??'').slice(0,500)});
      } else await requestChange(c.env, u, col, { kind,slots:publishSlots(col.publish_plan).map((_,i)=>String(f['replan_'+i]??'')),gross_minor: kind==='quote'?parseIdr(f.gross):null, quote_minor: kind === 'quote' ? parseIdr(f.quote) : null, delivery_date: kind === 'delivery' ? String(f.delivery_date ?? '') : null, reason: String(f.reason ?? '') });
      return back(c, path, '变更申请已提交，等审核人审批');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });
}
