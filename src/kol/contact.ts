// 达人联系方式：WhatsApp 号码规整、邮箱校验、写入（只补空的 / 手动覆盖）
import type { Env } from '../env';
import { now } from '../env';

/** WhatsApp 号码 → 国家码开头的纯数字。08xx / 8xx 按印尼 62 补；认不出来返回 null */
export function normWa(v: unknown): string | null {
  const raw = String(v ?? '').trim();
  if (!raw) return null;
  const m = /wa\.me\/(\+?\d+)/i.exec(raw);
  let d = (m ? m[1] : raw).replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = `62${d.slice(1)}`;
  else if (d.startsWith('8')) d = `62${d}`;
  d = d.replace(/\D/g, '');
  return /^\d{9,15}$/.test(d) ? d : null;
}

export function normEmail(v: unknown): string | null {
  const s = String(v ?? '').trim().toLowerCase();
  return /^[^\s@]{1,64}@[^\s@]{1,255}\.[a-z]{2,}$/.test(s) ? s : null;
}

/** 展示用：62812… → +62 812-… */
export const waLink = (wa: string) => `https://wa.me/${wa}`;
export const waShow = (wa: string) => {
  if (!wa.startsWith('62')) return `+${wa}`;
  const r = wa.slice(2);
  return `+62 ${[r.slice(0, 3), r.slice(3, 7), r.slice(7)].filter(Boolean).join('-')}`;
};

/** 手动保存：三项都按表单写（空 = 清空） */
export async function saveContact(env: Env, userId: number, creatorId: number, c: { whatsapp: string | null; email: string | null; other: string | null }) {
  await env.DB.prepare('UPDATE creators SET whatsapp = ?, email = ?, contact_other = ?, contact_updated_at = ?, contact_updated_by = ?, updated_at = ? WHERE id = ?')
    .bind(c.whatsapp, c.email, c.other, now(), userId, now(), creatorId)
    .run();
}

/** 表格导入：只补空着的，不覆盖已有 */
export async function fillContact(env: Env, userId: number, handle: string, c: { whatsapp: string | null; email: string | null }) {
  if (!c.whatsapp && !c.email) return false;
  const r = await env.DB.prepare(
    `UPDATE creators SET whatsapp = COALESCE(whatsapp, ?), email = COALESCE(email, ?), contact_updated_at = ?, contact_updated_by = ?
      WHERE handle = ? AND ((whatsapp IS NULL AND ? IS NOT NULL) OR (email IS NULL AND ? IS NOT NULL))`,
  )
    .bind(c.whatsapp, c.email, now(), userId, handle, c.whatsapp, c.email)
    .run();
  return (r.meta.changes ?? 0) > 0;
}
