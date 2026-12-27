// 达人评分、批量打分与脚本预审的展示权限。
import type { SessionUser } from '../../env';
import { issueCount, type CheckResult } from '../../kol/precheck';
import { DIMENSIONS, scoreCreator, type ScoreDetail } from '../../kol/scoring';
import { KolError, getCollab } from '../../kol/service';
import { reportTheme } from '../appearance';
import type { Lang } from '../i18n';
import { k } from '../kol_i18n';
import { esc, ts } from '../layout';
import { back, canView, type KolRouter } from './context';

// ---------- AI 打分展示 ----------
const recColor: Record<string, string> = { recommend: 'var(--ok-bg)', consider: 'var(--heat-bg)', skip: 'var(--bad-bg)' };

export function scorePill(L: Lang, sc: { total: number | null; detail: ScoreDetail } | undefined) {
  if (!sc) return '';
  const rec = sc.detail?.recommendation ?? '';
  return `<span class="pill" style="background:${recColor[rec] ?? 'var(--track)'}" title="${esc(L === 'id' ? sc.detail?.summary_id ?? '' : sc.detail?.summary_zh ?? '')}">${sc.total ?? '—'}${rec ? ` · ${esc(k(L, ('rec_' + rec) as any))}` : ''}</span>`;
}

export function scoreCard(L: Lang, sc: { total: number | null; detail: ScoreDetail; created_at: number } | undefined, action: string) {
  const d = sc?.detail;
  const rows = d
    ? DIMENSIONS.map((dim) => {
        const x = d.scores?.[dim];
        return `<tr><td>${k(L, ('dim_' + dim) as any)} <span class="muted">${k(L, 'weight')} ${d.weights?.[dim] ?? ''}</span></td><td><b>${x?.score ?? '—'}</b></td><td>${esc(L === 'id' ? x?.reason_id ?? x?.reason_zh ?? '' : x?.reason_zh ?? '')}</td></tr>`;
      }).join('')
    : '';
  return `<div class="card"><h2>${k(L, 'ai_score')} ${sc ? scorePill(L, sc) : ''}</h2>${
    d ? `<p>${esc(L === 'id' ? d.summary_id ?? '' : d.summary_zh ?? '')}</p><table>${rows}</table><p class="muted">${ts(sc!.created_at)}</p>` : ''
  }<form method="post" action="${action}"><button class="ghost">${k(L, sc ? 'rescore' : 'ai_score')}</button></form></div>`;
}

// ---------- KOL-13 脚本 AI 初审：只给审批人看（管理员、电商主管、品牌经理），BD 看不到 ----------
export const seesPrecheck = (u: SessionUser) => ['admin', 'supervisor', 'brand_manager'].includes(u.role);

export function precheckHtml(L: Lang, colId: number, v: { id: number }, chk: any) {
  const T = (zh: string, en: string, id: string) => (L === 'en' ? en : L === 'id' ? id : zh);
  const rerun = `<form method="post" action="/kol/c/${colId}/precheck/${v.id}" style="display:inline"><button class="ghost" style="font-size:12px;padding:2px 8px">${T('重新检查', 'Re-check', 'Cek ulang')}</button></form>`;
  const head = `<b>${T('AI 初审（仅供审批参考）', 'AI pre-check (for approvers)', 'Pra-cek AI (untuk penyetuju)')}</b>`;
  if (!chk) return `<div class="muted" style="font-size:13px">${head} · ${T('还没有结果', 'No result yet', 'Belum ada hasil')} ${rerun}</div>`;
  if (chk.status === 'running') return `<div class="muted" style="font-size:13px">${head} · ${T('检查中，稍后刷新', 'Running, refresh shortly', 'Sedang dicek')}</div>`;
  if (chk.status !== 'done') return `<div style="font-size:13px">${head} · <span class="bad">${esc(chk.error ?? chk.status)}</span> ${rerun}</div>`;
  const r = JSON.parse(chk.result_json) as CheckResult;
  const lang = L === 'id' ? 'id' : 'zh';
  const note = (x: any) => esc((lang === 'id' ? x.note_id ?? x.reason_id : x.note_zh ?? x.reason_zh) ?? '');
  const cov = { yes: ['ok', T('讲到', 'Covered', 'Ada')], partial: ['', T('部分', 'Partial', 'Sebagian')], no: ['bad', T('漏了', 'Missing', 'Tidak ada')] } as const;
  const pst = { ok: ['ok', T('正确', 'OK', 'Benar')], missing: ['bad', T('没提到', 'Missing', 'Tidak disebut')], wrong: ['bad', T('不在挂车清单', 'Not in cart list', 'Bukan produk keranjang')] } as const;
  const lvl = { high: ['bad', T('高', 'High', 'Tinggi')], medium: ['', T('中', 'Medium', 'Sedang')], low: ['', T('低', 'Low', 'Rendah')] } as const;
  const q = (s?: string) => (s ? `<div class="muted" style="font-size:12px">“${esc(s.slice(0, 200))}”</div>` : '');
  const sp = r.selling_points.length
    ? `<table>${r.selling_points.map((x) => `<tr><td style="width:90px"><span class="pill ${cov[x.covered]?.[0] ?? ''}">${esc(cov[x.covered]?.[1] ?? x.covered)}</span></td><td>${esc(x.point)}${q(x.evidence)}${note(x) ? `<div style="font-size:12px">${note(x)}</div>` : ''}</td></tr>`).join('')}</table>`
    : `<p class="muted">${r.brief_missing ? T('这个合作还没有 brief，卖点没法对照', 'No brief yet', 'Belum ada brief') : '—'}</p>`;
  const pr = r.products.length ? `<table>${r.products.map((x) => `<tr><td style="width:90px"><span class="pill ${pst[x.status]?.[0] ?? ''}">${esc(pst[x.status]?.[1] ?? x.status)}</span></td><td>${esc(x.name)}${q(x.evidence)}${note(x) ? `<div style="font-size:12px">${note(x)}</div>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">—</p>';
  const vi = r.violations.length
    ? `<table>${r.violations.map((x) => `<tr><td style="width:90px"><span class="pill ${lvl[x.level]?.[0] ?? ''}">${esc(lvl[x.level]?.[1] ?? x.level)}</span></td><td>${q(x.quote)}<div style="font-size:12px">${note(x)}${x.rule ? ` <span class="muted">（${esc(x.rule)}）</span>` : ''}</div></td></tr>`).join('')}</table>`
    : `<p class="muted">${T('没有发现', 'None found', 'Tidak ada')}</p>`;
  const n = issueCount(r);
  return `<details ${n ? 'open' : ''} style="font-size:13px;margin:4px 0 8px"><summary>${head} · <span class="pill ${n ? 'bad' : 'ok'}">${n ? T(`${n} 项要看`, `${n} to check`, `${n} perlu dicek`) : T('没发现问题', 'No issues', 'Tidak ada masalah')}</span> <span class="muted" style="font-size:12px">${esc(chk.provider ?? '')} · ${ts(chk.updated_at)}</span> ${rerun}</summary>
<p>${esc(lang === 'id' ? r.summary_id : r.summary_zh)}</p>
<h4 style="margin:8px 0 4px">${T('brief 必提卖点', 'Brief key points', 'Poin wajib brief')}</h4>${sp}
<h4 style="margin:8px 0 4px">${T('挂车商品', 'Cart products', 'Produk keranjang')}</h4>${pr}
<h4 style="margin:8px 0 4px">${T('违规和夸大说法', 'Violations / exaggeration', 'Pelanggaran / klaim berlebihan')}</h4>${vi}
<p class="muted" style="font-size:12px">${T('AI 只列证据和问题，通过还是退回由你决定。', 'AI lists evidence only; you decide.', 'AI hanya menunjukkan bukti; keputusan di Anda.')}</p></details>`;
}

export function registerScoring(kol: KolRouter) {
  // ---------- AI 打分 ----------
  kol.post('/creators/:id/score', async (c) => {
    const u = c.get('user')!;
    try {
      await scoreCreator(c.env, u, Number(c.req.param('id')), null);
      return back(c, '/kol/creators', '已处理');
    } catch (e) {
      return back(c, '/kol/creators', (e as Error).message, true);
    }
  });

  kol.post('/c/:id/score', async (c) => {
    const u = c.get('user')!;
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const col = await getCollab(c.env, Number(c.req.param('id')));
      if (!canView(u, col)) throw new KolError('没有这个合作的权限');
      await scoreCreator(c.env, u, col.creator_id, col.id);
      return back(c, path, '已处理');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  // 批量打分：逐个调用，边打边输出进度，避免超时
  kol.post('/score-batch', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    const f = await c.req.parseBody({ all: true });
    const ids = ([] as unknown[]).concat(f.ids ?? []).map(Number).filter(Boolean).slice(0, 20);
    const { readable, writable } = new TransformStream();
    const w = writable.getWriter();
    const enc = new TextEncoder();
    const work = (async () => {
      await w.write(enc.encode(`<!doctype html><html><head><meta charset="utf-8">${reportTheme}</head><body style="font:15px sans-serif;padding:40px"><p>${esc(k(L, 'scoring'))}</p>`));
      let ok = 0;
      let lastErr = '';
      for (const id of ids) {
        try {
          const r = await scoreCreator(c.env, u, id, null);
          ok++;
          await w.write(enc.encode(`<div>#${id} → ${r.total ?? '—'}</div>`));
        } catch (e) {
          lastErr = (e as Error).message;
          await w.write(enc.encode(`<div style="color:var(--bad)">#${id} ✗ ${esc(lastErr)}</div>`));
          if (/HTTP 4\d\d|Key|数据分级/.test(lastErr)) break; // 配置问题不再继续
        }
      }
      const msg = ok ? `已通过 ${ok} 个` : lastErr || '已处理';
      await w.write(enc.encode(`<script>setTimeout(()=>location.replace(${JSON.stringify(`/kol/creators?m=${encodeURIComponent(ok ? `已打分 ${ok} 个` : msg)}${ok ? '' : '&err=1'}`)}),1200)</script></body></html>`));
      await w.close().catch(() => {});
    })();
    c.executionCtx.waitUntil(work);
    return new Response(readable, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  });
}
