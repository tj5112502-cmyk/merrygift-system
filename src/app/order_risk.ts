// 订单预警页 /orders/risk：疑似恶意下单记录（近 14 天）+ 现在的结果（签收 / 拒收 / 取消），用来看规则准不准；管理员 / 主管可改阈值
import type { Env } from '../env';
import { FATE_SQL } from './fulfillment';
import { DEFAULT_RULES, FLAG_NAME, riskRules, type RiskRules } from '../hub/order_risk';
import type { Lang } from './i18n';
import { esc, money, panelHead, ts } from './layout';

const T = {
  title: ['订单预警', 'Order alerts', 'Peringatan pesanan'],
  note: [
    '每小时检查新订单：同一买家（只用加密后的买家标识，不存个人信息）有拒收历史、24 小时内多单、取消后又下同一 SKU、近 30 天频繁取消、单笔同一 SKU 件数很多，就记下来并发 Lark。新售后单也会逐单发 Lark。',
    'New orders are checked hourly against the same buyer (hashed id only): past refusals, many orders in 24h, cancel-and-reorder, frequent cancels, large quantity. Hits are logged and sent to Lark; new after-sale requests are sent to Lark one by one.',
    'Pesanan baru dicek tiap jam berdasarkan pembeli yang sama (hanya id ter-hash). Yang terdeteksi dicatat dan dikirim ke Lark; pengajuan purna jual baru juga dikirim ke Lark.',
  ],
  order: ['订单', 'Order', 'Pesanan'],
  flags: ['命中', 'Flags', 'Tanda'],
  why: ['说明', 'Why', 'Alasan'],
  amount: ['金额', 'Amount', 'Jumlah'],
  now: ['现在', 'Now', 'Sekarang'],
  found: ['发现时间', 'Found', 'Ditemukan'],
  none: ['近 14 天没有疑似恶意下单', 'No suspicious orders in 14 days', 'Tidak ada pesanan mencurigakan 14 hari terakhir'],
  rules: ['预警规则', 'Rules', 'Aturan'],
  r_burst: ['24 小时内同一买家下单 ≥', 'Orders by same buyer in 24h ≥', 'Pesanan pembeli sama dalam 24 jam ≥'],
  r_refused: ['回看拒收天数', 'Refusal look-back days', 'Hari cek penolakan'],
  r_reorder: ['取消后多少小时内重下同 SKU', 'Reorder same SKU within hours', 'Pesan ulang SKU sama dalam jam'],
  r_cancels: ['近 30 天取消 ≥', 'Cancels in 30 days ≥', 'Batal 30 hari ≥'],
  r_bigqty: ['一单同一 SKU 件数 ≥', 'Same-SKU quantity in one order ≥', 'Jumlah SKU sama per pesanan ≥'],
  save: ['保存', 'Save', 'Simpan'],
  o_delivered: ['已签收', 'Delivered', 'Diterima'],
  o_rejected: ['拒收', 'Refused', 'Ditolak'],
  o_pre: ['发货前取消', 'Cancelled before ship', 'Batal sebelum kirim'],
  o_post: ['发货后取消', 'Cancelled after ship', 'Batal setelah kirim'],
  o_transit: ['运输中', 'In transit', 'Dalam perjalanan'],
  o_wait: ['待发货', 'To ship', 'Belum dikirim'],
  hit_rate: ['已有结果的里，拒收 + 取消占', 'Of resolved, refused + cancelled', 'Dari yang selesai, ditolak + batal'],
} satisfies Record<string, [string, string, string]>;
const tt = (L: Lang, k: keyof typeof T) => T[k][L === 'en' ? 1 : L === 'id' ? 2 : 0];
export const riskTitle = (L: Lang) => tt(L, 'title');

export async function riskPage(env: Env, L: Lang, shops: Array<{ id: number; name: string }>, canEdit: boolean) {
  const ids = shops.map((s) => s.id);
  if (!ids.length) return '';
  const rows = (
    await env.DB.prepare(
      `SELECT r.shop_id, r.order_id, r.flags, r.detail, r.created_at, o.total_minor, o.status, o.is_cod,
              ${FATE_SQL.delivered} AS delivered, ${FATE_SQL.rejected} AS rejected, ${FATE_SQL.preCancel} AS pre, ${FATE_SQL.postCancel} AS post, ${FATE_SQL.shipped} AS shipped
         FROM order_risk r LEFT JOIN orders o ON o.shop_id = r.shop_id AND o.order_id = r.order_id
        WHERE r.created_at > unixepoch() - 14 * 86400 AND r.shop_id IN (${ids.map(() => '?').join(',')})
        ORDER BY r.created_at DESC LIMIT 300`,
    )
      .bind(...ids)
      .all<any>()
  ).results;
  const shopName = new Map(shops.map((s) => [s.id, s.name]));
  const outcome = (r: any) =>
    r.delivered ? ['ok', 'o_delivered'] : r.rejected ? ['bad', 'o_rejected'] : r.pre ? ['bad', 'o_pre'] : r.post ? ['bad', 'o_post'] : r.shipped ? ['', 'o_transit'] : ['', 'o_wait'];
  const resolved = rows.filter((r) => r.delivered || r.rejected || r.pre || r.post);
  const badN = resolved.filter((r) => !r.delivered).length;
  const table = rows.length
    ? `<p class="muted f12">${esc(tt(L, 'hit_rate'))} ${resolved.length ? `${Math.round((badN / resolved.length) * 100)}%（${badN} / ${resolved.length}）` : '—'}</p>
<div style="overflow:auto"><table class="rpt"><thead><tr><th>${esc(tt(L, 'order'))}</th><th>${esc(tt(L, 'flags'))}</th><th>${esc(tt(L, 'why'))}</th><th>${esc(tt(L, 'amount'))}</th><th>${esc(tt(L, 'now'))}</th><th>${esc(tt(L, 'found'))}</th></tr></thead><tbody>${rows
        .map((r) => {
          const [cls, k] = outcome(r);
          return `<tr><td>${esc(shopName.get(r.shop_id) ?? '')}<div class="f12">${esc(r.order_id)}</div></td><td>${String(r.flags)
            .split(',')
            .map((f) => `<span class="pill">${esc(FLAG_NAME[f] ?? f)}</span>`)
            .join(' ')}</td><td class="f12">${esc(r.detail ?? '')}</td><td>${r.total_minor != null ? money(r.total_minor, 'IDR') : '—'}${r.is_cod ? ' <span class="muted f12">COD</span>' : ''}</td><td class="${cls}">${esc(tt(L, k as any))}</td><td class="f12">${ts(r.created_at)}</td></tr>`;
        })
        .join('')}</tbody></table></div>`
    : `<p class="muted">${esc(tt(L, 'none'))}</p>`;
  const r = await riskRules(env);
  const field = (k: keyof RiskRules, label: keyof typeof T) =>
    `<label>${esc(tt(L, label))}<input name="${k}" type="number" min="1" max="999" value="${r[k]}" style="width:80px"${canEdit ? '' : ' disabled'}></label>`;
  const rulesCard = `<div class="card">${panelHead(tt(L, 'rules'))}<form method="post" action="/orders/risk/rules" class="inline">${field('burst', 'r_burst')}${field('refusedDays', 'r_refused')}${field('reorderHours', 'r_reorder')}${field('cancels', 'r_cancels')}${field('bigQty', 'r_bigqty')}${canEdit ? `<button class="ghost">${esc(tt(L, 'save'))}</button>` : ''}</form></div>`;
  return `<div class="card">${panelHead(tt(L, 'title'), tt(L, 'note'))}${table}</div>${rulesCard}`;
}

export function parseRules(f: Record<string, unknown>): RiskRules {
  const n = (k: keyof RiskRules) => Math.max(1, Math.min(999, Math.round(Number(f[k])) || DEFAULT_RULES[k]));
  return { burst: n('burst'), refusedDays: n('refusedDays'), reorderHours: n('reorderHours'), cancels: n('cancels'), bigQty: n('bigQty') };
}
