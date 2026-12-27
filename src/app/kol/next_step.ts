// 根据合作阶段和当前用户显示下一步操作。
import { intentMissing } from '../../kol/commercial';
import type { Collab } from '../../kol/service';
import { contractWord } from '../contract_inspection';
import { roleNames, type Lang } from '../i18n';
import { tzWord } from '../kol_commercial';
import { k, stepLabel } from '../kol_i18n';
import { esc } from '../layout';

// 合作的下一步：做什么、该谁做（who：approver 等审批 / payer 等主管登记付款 / bd 负责人自己做）
type Next = { text: string; who: 'approver' | 'payer' | 'bd' } | null;

export function nextStep(L: Lang, col: Collab, approvals: any[], payments: any[], versions: any[]): Next {
  const pend = approvals.filter((a) => a.status === 'pending');
  const roleTxt = (roles: string[]) => [...new Set(roles)].map((r) => roleNames[r]?.[L] ?? r).join(' + ');
  if (pend.length) {
    const steps = [...new Set(pend.map((a) => stepLabel(L, a.step)))].join('、');
    return { text: `${k(L, 'ns_wait')} ${roleTxt(pend.map((a) => col.is_koc&&['list','sample'].includes(a.step)?'TZ':a.role))} ${k(L, 'ns_approve')}：${steps}`, who: 'approver' };
  }
  const live = !['draft', 'list_review', 'cancelled', 'rejected'].includes(col.stage);
  const proofPay = payments.find((p) => p.status === 'proof_submitted');
  if (proofPay && live) return { text: `${k(L, 'ns_confirm_paid')}：${proofPay.label}`, who: 'payer' };
  const returnedPay = payments.find(p=>p.status==='waiting' && approvals.find(a=>a.step==='payment' && a.ref_id===p.id)?.status==='rejected');
  if (returnedPay && live) return {text:`${k(L,'payment_resubmit')} · ${returnedPay.label}`,who:'bd'};
  const approvedPay = payments.find((p) => p.status === 'approved');
  if (approvedPay && live) return { text: `${k(L, 'ns_upload_proof')}：${approvedPay.label}${approvedPay.reject_note ? `（${k(L, 'proof_returned')}）` : ''}`, who: 'bd' };
  if (col.contract_nonce && !col.contract_signed_at && ['contracted','invited','content','published','accepted'].includes(col.stage)) return {text:k(L,'contract_sign'),who:'bd'};
  const paidHead = !payments.some((p) => p.trigger === 'signing' && p.status !== 'paid' && !p.final_hold);
  const latest = (kind: string) => versions.find((v) => v.kind === kind);
  const bd = (key: string) => ({ text: k(L, key as any), who: 'bd' as const });
  switch (col.stage) {
    case 'draft':
      return bd('ns_submit_list');
    case 'negotiating':
      if(intentMissing(col)||col.tz_state==='pending')return {text:tzWord(L,intentMissing(col)?'intent':'terms'),who:'approver'};
      return bd(!col.contract_key ? 'ns_upload_contract' : !col.quote_minor ? 'ns_fill_fields' : 'ns_submit_contract');
    case 'contracted':
      if(col.kind==='video'&&!paidHead)return {text:contractWord(L,'wait'),who:'approver'};
      return bd('ns_invite');
    case 'invited':
    case 'content':
      if (col.is_koc) {
        const gate=(col as any)._kocGate;
        if (gate) return bd(('kc_'+gate) as any);
        const last=approvals.find(a=>a.step==='sample' && a.status!=='void');
        if (last?.status==='rejected' && col.koc_mode!=='waived') return bd('kc_return');
        return bd(col.koc_mode==='choose'?'kc_choose':'ns_publish');
      }
      if (!latest('brief')) return bd('ns_brief');
      if (col.kind === 'video' && !paidHead) return { text: k(L, 'head_unpaid'), who: 'approver' };
      if (col.kind === 'video' && col.script_rounds !== 0 && latest('script')?.status !== 'approved') return bd('ns_script');
      if (col.kind === 'video' && col.draft_rounds !== 0 && latest('draft')?.status !== 'approved') return bd('ns_draft');
      return bd('ns_publish');
    case 'published':
      return bd('request_publish_check');
    case 'accepted':
      return bd('ns_recover');
    default:
      return null;
  }
}

export function nextStepBanner(L: Lang, col: Collab, approvals: any[], payments: any[], versions: any[]) {
  const n = nextStep(L, col, approvals, payments, versions);
  if (!n) return '';
  const prefix = n.who === 'bd' ? `${k(L, 'ns_bd')}：` : '';
  return `<div class="card" style="border-color:var(--accent);padding:10px 14px"><b>${k(L, 'ns_next')}</b>：${esc(prefix + n.text)}</div>`;
}
