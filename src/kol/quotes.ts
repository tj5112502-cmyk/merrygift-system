// KOL-05：从 Lark 报价表导入税前报价
// 只写报价，不动合同字段；只写到还在谈判前后阶段的合作（合同送审后报价决定审批层级，不能再被表格覆盖）
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit } from '../lib/db';
import { canOperate } from './rules';
import { fillContact, normEmail, normWa } from './contact';
import { createCollab, event, importAsNegotiating, importKocApproved, KolError, normHandle, upsertCreator } from './service';

export const IMPORT_STAGES = ['draft', 'list_review', 'negotiating'];

export type Mapping = {
  mode: 'quote' | 'koc'; // quote：达人报价表；koc：KOC 表（没有价格，看 APPROVAL）
  headerRow: number;
  handleCol: number;
  quoteCol: number;
  noteCol: number | null;
  bdCol: number | null;
  linkCol: number | null;
  approvalCol: number | null;
  sampleCol: number | null;
  waCol?: number | null; // WhatsApp（可选，只补达人库里空着的）
  emailCol?: number | null;
};

export type PreviewRow = {
  row: number; // 表格里的行号（从 1 开始）
  handle: string | null;
  quote: number | null; // 最小单位
  rawQuote: string;
  note: string | null;
  // new：达人不在库，会建达人 + 合作；new_collab：达人在库但没有进行中的合作，会建合作；done_in_lark：Lark 里已有发布链接，是历史合作，不导入
  status: 'ok' | 'same' | 'change' | 'new' | 'new_collab' | 'done_in_lark' | 'locked' | 'bad_quote' | 'empty' | 'no_handle' | 'no_permission' | 'new_koc' | 'not_approved' | 'exists';
  sample?: string | null;
  bdName?: string | null;
  wa?: string | null;
  email?: string | null;
  collabId?: number;
  stage?: string;
  current?: number | null;
  shopName?: string;
};

// "5000000"、"Rp 5.000.000"、"5jt"、"1,5jt"、"800k"、"5 juta" → 最小单位（×100）
export function parseQuote(v: string): number | null {
  let s = v.toLowerCase().replace(/rp\.?|idr|\s/g, '');
  if (!s) return null;
  let mul = 1;
  if (/(jt|juta)$/.test(s)) {
    mul = 1_000_000;
    s = s.replace(/(jt|juta)$/, '');
  } else if (/(k|rb|ribu)$/.test(s)) {
    mul = 1_000;
    s = s.replace(/(k|rb|ribu)$/, '');
  }
  if (mul > 1) s = s.replace(',', '.');
  else s = s.replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * mul * 100);
}

/** 按表头猜列：账号列、报价列、备注列 */
export function guessMapping(header: string[]): Mapping {
  const find = (re: RegExp) => header.findIndex((h) => re.test(h.trim()));
  const opt = (i: number) => (i >= 0 ? i : null);
  const approvalCol = find(/^approval$|^确认合作$|^approve/i);
  const mode: Mapping['mode'] = approvalCol >= 0 && find(/最终|成交|final|deal|rate ?card|harga|价格|报价/i) < 0 ? 'koc' : 'quote';
  let handleCol = find(/达人id|creator ?id|^id$|username|handle|账号|akun/i);
  if (handleCol < 0) handleCol = find(/达人|tiktok/i);
  // 先找「最终成交价」，没有再找一般的报价 / 价格列
  let quoteCol = find(/最终|成交|final|deal/i);
  if (quoteCol < 0) quoteCol = find(/rate ?card|harga|fee|报价|价格|price|biaya|tarif|税前/i);
  return {
    mode,
    headerRow: 1,
    handleCol: Math.max(0, handleCol),
    quoteCol: quoteCol >= 0 ? quoteCol : Math.min(1, header.length - 1),
    noteCol: opt(find(mode === 'koc' ? /feedback|反馈|备注|note|catatan/i : /备注|note|catatan|keterangan/i)),
    bdCol: opt(find(/负责 ?bd|^bd$|^pic$|pic/i)),
    linkCol: opt(find(/上传链接|发布链接|post link|upload|link video|link posting/i)),
    approvalCol: opt(approvalCol),
    sampleCol: opt(find(/^sample|样品|寄样/i)),
    waCol: opt(find(/whats ?app|^wa$|^wa |no\.? ?wa|nomor wa|手机|电话|phone|^hp$|no\.? ?hp/i)),
    emailCol: opt(find(/e-?mail|邮箱/i)),
  };
}

/** 逐行匹配达人和合作，算出会发生什么（不写库） */
export async function previewImport(env: Env, u: SessionUser, rows: string[][], m: Mapping): Promise<PreviewRow[]> {
  const out: PreviewRow[] = [];
  for (let i = m.headerRow; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const rawHandle = (r[m.handleCol] ?? '').trim();
    const rawQuote = (r[m.quoteCol] ?? '').trim();
    if (!rawHandle && !rawQuote) continue;
    const contact = { wa: m.waCol != null ? normWa(r[m.waCol]) : null, email: m.emailCol != null ? normEmail(r[m.emailCol]) : null };
    if (m.mode === 'koc') {
      const h1 = rawHandle ? normHandle(rawHandle) : '';
      const kh = /^[a-z0-9._]{2,30}$/.test(h1) ? h1 : null;
      const approval = m.approvalCol != null ? (r[m.approvalCol] ?? '').trim() : '';
      const kbase = {
        row: i + 1,
        handle: kh,
        rawQuote: approval,
        quote: null,
        note: m.noteCol != null ? (r[m.noteCol] ?? '').trim() || null : null,
        bdName: m.bdCol != null ? (r[m.bdCol] ?? '').trim() || null : null,
        sample: m.sampleCol != null ? (r[m.sampleCol] ?? '').trim() || null : null,
        ...contact,
      };
      if (!kh) {
        if (rawHandle) out.push({ ...kbase, status: 'no_handle' });
        continue;
      }
      if (!/^(yes|y|ok|approved?|是|通过)$/i.test(approval)) {
        out.push({ ...kbase, status: 'not_approved' });
        continue;
      }
      if (m.linkCol != null && /tiktok\.com/i.test(r[m.linkCol] ?? '')) {
        out.push({ ...kbase, status: 'done_in_lark' });
        continue;
      }
      const kcr = await env.DB.prepare('SELECT id FROM creators WHERE handle = ?').bind(kh).first<{ id: number }>();
      const kcol = kcr
        ? await env.DB.prepare(`SELECT id, stage FROM kol_collabs WHERE creator_id = ? AND stage NOT IN ('rejected','cancelled','closed') ORDER BY id DESC LIMIT 1`).bind(kcr.id).first<{ id: number; stage: string }>()
        : null;
      if (kcol) out.push({ ...kbase, status: 'exists', collabId: kcol.id, stage: kcol.stage });
      else out.push({ ...kbase, status: 'new_koc' });
      continue;
    }
    const h0 = rawHandle ? normHandle(rawHandle) : '';
    const handle = /^[a-z0-9._]{2,30}$/.test(h0) ? h0 : null; // 不像 TikTok 账号的（第二行英文表头等）当作没有账号
    const note = m.noteCol != null ? (r[m.noteCol] ?? '').trim() || null : null;
    const bdName = m.bdCol != null ? (r[m.bdCol] ?? '').trim() || null : null;
    const published = m.linkCol != null && /tiktok\.com/i.test(r[m.linkCol] ?? '');
    const base = { row: i + 1, handle, rawQuote, note, bdName, quote: parseQuote(rawQuote), ...contact };
    if (!handle) {
      out.push({ ...base, status: 'no_handle' });
      continue;
    }
    if (!rawQuote) {
      out.push({ ...base, status: 'empty' });
      continue;
    }
    if (base.quote == null) {
      out.push({ ...base, status: 'bad_quote' });
      continue;
    }
    if (published) {
      out.push({ ...base, status: 'done_in_lark' });
      continue;
    }
    const cr = await env.DB.prepare('SELECT id FROM creators WHERE handle = ?').bind(handle).first<{ id: number }>();
    if (!cr) {
      out.push({ ...base, status: 'new' });
      continue;
    }
    const col = await env.DB.prepare(
      `SELECT c.id, c.stage, c.quote_minor, c.bd_user_id, c.shop_id, s.name AS shop_name FROM kol_collabs c JOIN shops s ON s.id = c.shop_id
       WHERE c.creator_id = ? AND c.stage NOT IN ('rejected','cancelled','closed') ORDER BY c.id DESC LIMIT 1`,
    )
      .bind(cr.id)
      .first<{ id: number; stage: string; quote_minor: number | null; bd_user_id: number | null; shop_id: number; shop_name: string }>();
    if (!col) {
      out.push({ ...base, status: 'new_collab' });
      continue;
    }
    const info = { collabId: col.id, stage: col.stage, current: col.quote_minor, shopName: col.shop_name };
    if (!IMPORT_STAGES.includes(col.stage)) out.push({ ...base, ...info, status: 'locked' });
    else if (!canOperate(u, col.bd_user_id)) out.push({ ...base, ...info, status: 'no_permission' });
    else if (col.quote_minor === base.quote) out.push({ ...base, ...info, status: 'same' });
    else out.push({ ...base, ...info, status: col.quote_minor ? 'change' : 'ok' });
  }
  return out;
}

/** 写入勾选的行（服务端重新预览一遍，只认 ok / change / new / new_collab） */
export async function applyImport(env: Env, u: SessionUser, preview: PreviewRow[], selected: Set<number>, source: string, shopId: number) {
  if (u.role !== 'admin' && u.role !== 'supervisor') {
    if (preview.some((p) => selected.has(p.row) && (p.status === 'new' || p.status === 'new_collab' || p.status === 'new_koc'))) throw new KolError('只有电商主管和管理员能从报价表新建合作');
  }
  const users = (await env.DB.prepare(`SELECT id, display_name, username FROM users WHERE role = 'bd' AND active = 1`).all<{ id: number; display_name: string; username: string }>()).results;
  const bdOf = (name: string | null | undefined) => {
    if (!name) return null;
    const n = name.trim().toLowerCase();
    return users.find((x) => x.display_name.toLowerCase() === n || x.username.toLowerCase() === n)?.id ?? null;
  };
  let updated = 0;
  let created = 0;
  let remaining = 0;
  // 一次最多处理 20 秒，剩下的再点一次导入（预览会重新算，已导入的不会重复）
  const deadline = Date.now() + 20_000;
  for (const p of preview) {
    if (!selected.has(p.row) || !p.handle) continue;
    if (Date.now() > deadline) {
      if (['ok', 'change', 'new', 'new_collab', 'new_koc'].includes(p.status)) remaining++;
      continue;
    }
    if (p.status === 'new_koc') {
      const cr = await upsertCreator(env, u, { handle: p.handle, source: 'bd', notes: `来自 Lark KOC 表（${source}）${p.bdName ? `，负责 BD：${p.bdName}` : ''}` });
      const id = await createCollab(env, u, cr.id, shopId, 'video', true);
      await importKocApproved(env, u, id, bdOf(p.bdName), `${source} 第 ${p.row} 行`, [p.sample ? `样品：${p.sample}` : '', p.note ? `反馈：${p.note}` : ''].filter(Boolean).join('；'));
      created++;
      continue;
    }
    if (p.quote == null) continue;
    if (p.status === 'new' || p.status === 'new_collab') {
      const cr = await upsertCreator(env, u, { handle: p.handle, source: 'bd', notes: `来自 Lark 报价表（${source}）${p.bdName ? `，负责 BD：${p.bdName}` : ''}` });
      const id = await createCollab(env, u, cr.id, shopId, 'video');
      await importAsNegotiating(env, u, id, p.quote, p.note, bdOf(p.bdName), `${source} 第 ${p.row} 行`);
      created++;
      continue;
    }
    if ((p.status !== 'ok' && p.status !== 'change') || !p.collabId) continue;
    // 上次导入中断、合作还停在「名单准备」的：补完（写报价、分 BD、进谈判中）
    if (p.stage === 'draft') {
      await importAsNegotiating(env, u, p.collabId, p.quote, p.note, bdOf(p.bdName), `${source} 第 ${p.row} 行（补完上次中断的导入）`);
      created++;
      continue;
    }
    const r = await env.DB.prepare(`UPDATE kol_collabs SET quote_minor = ?, quote_note = COALESCE(?, quote_note), updated_at = ? WHERE id = ? AND stage IN (${IMPORT_STAGES.map(() => '?').join(',')})`)
      .bind(p.quote, p.note, now(), p.collabId, ...IMPORT_STAGES)
      .run();
    if (!r.meta.changes) continue;
    await event(env, p.collabId, u.id, 'quote', `从 Lark 报价表导入报价 ${p.quote / 100}（${source} 第 ${p.row} 行）${p.current ? `，原报价 ${p.current / 100}` : ''}`);
    await audit(env, { actor_type: 'user', actor_id: u.id, action: 'kol.quote.import', target: String(p.collabId), before: { quote_minor: p.current ?? null }, after: { quote_minor: p.quote, source, row: p.row } });
    updated++;
  }
  if (!updated && !created) throw new KolError('没有可导入的行');
  // 联系方式：表格里有的，补到达人库里空着的（不覆盖已有）
  let contacts = 0;
  for (const p of preview) if (p.handle && (p.wa || p.email) && Date.now() < deadline + 5_000) if (await fillContact(env, u.id, p.handle, { whatsapp: p.wa ?? null, email: p.email ?? null })) contacts++;
  return { updated, created, remaining, contacts };
}
