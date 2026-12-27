// 付款登记、补件、确认和凭证读取。
import type { SessionUser } from '../../env';
import { paymentStamp, resubmitPayment } from '../../kol/payment_ledger';
import { canOperate } from '../../kol/rules';
import { KolError, confirmPayment, getCollab, submitPaymentProof } from '../../kol/service';
import type { Lang } from '../i18n';
import { k } from '../kol_i18n';
import { esc, money } from '../layout';
import { back, canView, type KolRouter } from './context';

// ---------- 待我审批 ----------
export function paymentConfirmForm(L:Lang,u:SessionUser,p:any,currency=p.currency) {
  const ref=esc(p.transfer_ref??'—');
  return `<p>${k(L,'transfer_ref')} · ${ref}</p>`+
    (p.paid_by===u.id ? `<span class="muted">${k(L,'other_verifier')}</span>` :
    `<form method="post" class="inline" action="/kol/payments/${p.id}/confirm" data-review="#${p.id} · ${esc(p.label)} · ${esc(money(p.amount_minor,currency))}">
      <input type="hidden" name="stamp" value="${esc(paymentStamp(p))}">
      ${p.transfer_ref?'':`<label>${k(L,'transfer_ref')}<input name="transfer" maxlength="96"></label>`}
      <label>${k(L,'comment')}<input name="comment" maxlength="500"></label>
      <label><input type="checkbox" name="history_checked" value="1"> ${k(L,'history_checked')}</label>
      <button name="decision" value="approve">${k(L,'confirm_paid')}</button>
      <button class="ghost" name="decision" value="reject">${k(L,'reject')}</button></form>`);
}

export function registerPayments(kol: KolRouter) {
  kol.post('/payments/:id/resubmit',async c=>{
    const u=c.get('user')!;
    const id=Number(c.req.param('id'));
    const p=await c.env.DB.prepare('SELECT collab_id FROM kol_payments WHERE id=?').bind(id).first<{collab_id:number}>();
    if (!p) return c.notFound();
    const path=`/kol/c/${p.collab_id}`;
    try {
      const f=await c.req.parseBody();
      await resubmitPayment(c.env,u,id,Number(f.prior),String(f.note??''));
      return back(c,path,'付款申请已重新提交');
    } catch(e) { return back(c,path,(e as Error).message,true); }
  });

  kol.post('/payments/:id/paid', async (c) => {
    const u = c.get('user')!;
    const p = await c.env.DB.prepare('SELECT collab_id FROM kol_payments WHERE id = ?').bind(Number(c.req.param('id'))).first<{ collab_id: number }>();
    if (!p) return c.notFound();
    const path = `/kol/c/${p.collab_id}`;
    try {
      const col = await getCollab(c.env, p.collab_id);
      if (!canView(u, col) || !canOperate(u, col.bd_user_id)) throw new KolError('只有负责的 BD、电商主管和管理员能登记付款');
      const f = await c.req.parseBody();
      if (f.verified!=='1') throw new KolError('请先核对付款金额');
      await submitPaymentProof(c.env,u,Number(c.req.param('id')),{
        file:f.proof as File,stamp:String(f.stamp??''),transfer:String(f.transfer??''),
        paid_date:String(f.paid_date??''),payee_name:String(f.payee_name??''),note:String(f.note??''),
      });
      return back(c, path, '已上传凭证，等电商主管确认');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.post('/payments/:id/confirm', async (c) => {
    const u = c.get('user')!;
    const p = await c.env.DB.prepare('SELECT collab_id FROM kol_payments WHERE id = ?').bind(Number(c.req.param('id'))).first<{ collab_id: number }>();
    if (!p) return c.notFound();
    const f = await c.req.parseBody();
    const ref = c.req.header('referer') ?? '';
    const path = ref.includes('/kol/approvals') ? '/kol/approvals' : `/kol/c/${p.collab_id}`;
    try {
      const col = await getCollab(c.env, p.collab_id);
      if (!canView(u, col)) throw new KolError('没有权限');
      const ok = f.decision === 'approve';
      if (!ok && f.decision!=='reject') throw new KolError('请核对银行流水号');
      await confirmPayment(c.env,u,Number(c.req.param('id')),ok,String(f.comment??''),String(f.stamp??''),String(f.transfer??''),f.history_checked==='1');
      return back(c, path, ok ? '付款已确认' : '已退回凭证');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.get('/payments/:id/proof', async (c) => {
    const u = c.get('user')!;
    const p = await c.env.DB.prepare('SELECT collab_id, proof_key FROM kol_payments WHERE id = ?').bind(Number(c.req.param('id'))).first<{ collab_id: number; proof_key: string | null }>();
    if (!p?.proof_key) return c.notFound();
    const col = await getCollab(c.env, p.collab_id).catch(() => null);
    if (!col || !canView(u, col)) return c.text('forbidden', 403);
    const eid=c.req.query('event');
    const old=eid?await c.env.DB.prepare("SELECT proof_key FROM kol_events WHERE id=? AND collab_id=? AND payment_id=? AND kind='payment_proof'")
      .bind(Number(eid)||0,p.collab_id,Number(c.req.param('id'))).first<{proof_key:string|null}>():null;
    const key=eid?old?.proof_key:p.proof_key;
    if (!key) return c.notFound();
    const obj=await c.env.RAW.get(key);
    if (!obj) return c.notFound();
    const mime=obj.httpMetadata?.contentType??'';
    return new Response(obj.body,{headers:{'Content-Type':['application/pdf','image/png','image/jpeg'].includes(mime)?mime:'application/octet-stream',
      'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  });
}
