import {careShop} from './care_query';
// KOL-05：从 Lark 报价表导入税前报价
// 只写报价，不动合同字段；只写到还在谈判前后阶段的合作（合同送审后报价决定审批层级，不能再被表格覆盖）
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { inShopScope } from '../lib/db';
import { sha256Hex } from '../lib/crypto';
import { normEmail, normWa } from './contact';
import { KolError, normHandle } from './service';

export const IMPORT_STAGES = ['draft', 'list_review', 'negotiating'];

export type QuoteScope = { shopId: number; kind: 'video'|'live'; projectId: number|null; sheet: string };
type Candidate = {
  id: number; stage: string; quote_minor: number|null; quote_note: string|null; updated_at: number;
  bd_user_id: number|null; project_id: number|null; is_koc: number;
};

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
  openCol?: number | null;
  emailCol?: number | null;
};

export type PreviewRow = {
  row: number; // 表格里的行号（从 1 开始）
  handle: string | null;
  quote: number | null; // 最小单位
  rawQuote: string;
  note: string | null;
  // new：达人不在库，会建达人 + 合作；new_collab：达人在库但没有进行中的合作，会建合作；done_in_lark：Lark 里已有发布链接，是历史合作，不导入
  key: string;
  openId: string|null;
  creatorId?: number;
  candidates: Candidate[];
  assignee: number|null;
  status: 'ambiguous'|'mismatch'|'other_project'|'imported'|'ok' | 'same' | 'change' | 'new' | 'new_collab' | 'done_in_lark' | 'locked' | 'bad_quote' | 'empty' | 'no_handle' | 'no_permission' | 'new_koc' | 'not_approved' | 'exists';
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
  if (!/^[0-9][0-9.,]*$/.test(s)) return null;
  if (mul > 1) s = s.replace(',', '.');
  else s = s.replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  const value = Math.round(n * mul * 100);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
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
    openCol: opt(find(/^(creator[ _]?)?open[ _]?id$/i)),
    emailCol: opt(find(/e-?mail|邮箱/i)),
  };
}

const changed = '导入内容或目标已变化，请重新预览';
const active = "stage NOT IN ('rejected','cancelled','closed')";
export const IMPORTABLE = ['ok','change','new','new_collab','new_koc','ambiguous'];
export const IMPORT_PAGE = 25;

function parseRow(r: string[], row: number, m: Mapping): PreviewRow | null {
  const get = (i?: number|null) => i == null ? '' : (r[i] ?? '').trim();
  const koc = m.mode === 'koc';
  const h = normHandle(get(m.handleCol));
  const rawQuote = get(koc ? m.approvalCol : m.quoteCol);
  if (!h && !rawQuote) return null;
  const handle = /^[a-z0-9._]{2,40}$/.test(h) ? h : null;
  const quote = koc ? null : parseQuote(rawQuote);
  const status = !handle ? 'no_handle'
    : koc && !/^(yes|y|ok|approved?|是|通过)$/i.test(rawQuote) ? 'not_approved'
    : !rawQuote ? 'empty'
    : !koc && !quote ? 'bad_quote'
    : /tiktok\.com/i.test(get(m.linkCol)) ? 'done_in_lark' : 'ok';
  return {
    row, handle, rawQuote, quote, status, openId: get(m.openCol) || null,
    note:get(m.noteCol) || null, bdName:get(m.bdCol) || null, sample:get(m.sampleCol) || null,
    wa:normWa(get(m.waCol)), email:normEmail(get(m.emailCol)), key:'', candidates:[], assignee:null,
  };
}

type Creator = {id:number; handle:string; open_id:string|null; owner_user_id:number|null};
type Match = Candidate & {creator_id:number};
const allowed = (u: SessionUser, scope: QuoteScope) => inShopScope(u.shop_scope,scope.shopId)
  && ['video','live'].includes(scope.kind) && !!scope.sheet
  && (scope.projectId == null || (Number.isSafeInteger(scope.projectId) && scope.projectId > 0));

/** 只读匹配。按店、形式、项目和身份限定，多个在办目标不默认选最新一条。 */
export async function previewImport(env: Env, u: SessionUser, rows: string[][], m: Mapping, scope: QuoteScope) {
  if (!allowed(u,scope) || !['admin','supervisor','brand_manager'].includes(u.role)
    || (m.mode==='koc' && scope.kind!=='video') || !Number.isSafeInteger(m.headerRow) || m.headerRow < 1) throw new KolError('没有权限');
  const out = rows.slice(m.headerRow).map((r,i) => parseRow(r,i+m.headerRow+1,m)).filter((x): x is PreviewRow => !!x);
  const koc = m.mode === 'koc';
  const handles = JSON.stringify([...new Set(out.map(x => x.handle).filter(Boolean))]);
  const opens = JSON.stringify([...new Set(out.map(x => x.openId).filter(Boolean))]);
  const source = await sha256Hex(JSON.stringify([scope.sheet,scope.shopId,scope.kind,scope.projectId,m.mode]));
  for (const p of out) if (p.status==='ok') p.key = `${source}:${p.handle}:${p.quote ?? 'koc'}`;
  const [shop,people,collabs,team,previous] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare(`SELECT name FROM shops WHERE id=? AND status='active' AND (? IS NULL OR EXISTS(
      SELECT 1 FROM kol_projects WHERE id=? AND status='active' AND (shop_id IS NULL OR shop_id=shops.id)))`)
      .bind(scope.shopId,scope.projectId,scope.projectId),
    env.DB.prepare(`SELECT id,handle,open_id,owner_user_id FROM creators WHERE handle IN (SELECT value FROM json_each(?))
      OR open_id IN (SELECT value FROM json_each(?))`).bind(handles,opens),
    env.DB.prepare(`SELECT id,creator_id,stage,quote_minor,quote_note,updated_at,bd_user_id,project_id,is_koc FROM kol_collabs
      WHERE shop_id=? AND kind=? AND ${active}
      AND creator_id IN (SELECT id FROM creators WHERE handle IN (SELECT value FROM json_each(?))) ORDER BY id`)
      .bind(scope.shopId,scope.kind,handles),
    env.DB.prepare(`SELECT id,username,display_name,shop_scope FROM users WHERE active=1 AND COALESCE(role_ext,role)='bd'`),
    env.DB.prepare(`SELECT quote_import_key FROM kol_events WHERE quote_import_key IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(out.map(p => p.key).filter(Boolean))),
  ]);
  if (!shop.results.length) throw new KolError('请选择有效的店铺和项目');
  const peopleByName = new Map((people.results as Creator[]).map(p => [p.handle,p]));
  const taken = new Set(previous.results.map(r => r.quote_import_key));
  const groups = new Map<number, Match[]>();
  for (const c of collabs.results as Match[]) {
    if (!groups.has(c.creator_id)) groups.set(c.creator_id,[]);
    groups.get(c.creator_id)!.push(c);
  }
  for (const p of out) {
    if (p.status !== 'ok' || !p.handle) continue;
    p.shopName = String(shop.results[0].name || scope.shopId);
    const cr = peopleByName.get(p.handle);
    if (p.openId && ((cr?.open_id && cr.open_id!==p.openId)
      || people.results.some(x => x.open_id===p.openId && x.handle!==p.handle))) {
      p.status = 'mismatch';
      continue;
    }
    if (taken.has(p.key)) { p.status='imported'; continue; }
    p.creatorId = cr?.id;
    const name = p.bdName?.toLowerCase();
    const matching = team.results.filter(x => inShopScope(String(x.shop_scope),scope.shopId) &&
      (name ? [String(x.username).toLowerCase(),String(x.display_name).toLowerCase()].includes(name) : x.id===cr?.owner_user_id));
    if (matching.length === 1) p.assignee = Number(matching[0].id);
    const all = cr ? groups.get(cr.id) ?? [] : [];
    p.candidates = all.filter(c => c.project_id===scope.projectId && c.is_koc===Number(koc));
    if (!p.candidates.length) {
      p.status = all.length ? 'other_project' : koc ? 'new_koc' : cr ? 'new_collab' : 'new';
      continue;
    }
    if (p.candidates.length > 1) {
      p.status = koc ? 'exists' : p.candidates.some(c => IMPORT_STAGES.includes(c.stage) && c.quote_minor!==p.quote) ? 'ambiguous' : 'locked';
      continue;
    }
    const col = p.candidates[0];
    p.collabId = col.id; p.stage = col.stage; p.current = col.quote_minor;
    p.status = koc ? 'exists' : !IMPORT_STAGES.includes(col.stage) ? 'locked'
      : col.quote_minor===p.quote ? 'same' : col.quote_minor ? 'change' : 'ok';
  }
  return out;
}

// 服务端重新读取原表和库后比对，页面只回传摘要、勾选行号和歧义目标。
export const importStamp = (u: SessionUser, scope: QuoteScope, m: Mapping, pv: PreviewRow[]) =>
  sha256Hex(JSON.stringify([u.id,scope,m,pv]));

export async function applyImport(env: Env, u: SessionUser, preview: PreviewRow[], selected: Set<number>,
  source: string, scope: QuoteScope, targets: Map<number,number> = new Map()) {
  if (!['admin','supervisor'].includes(u.role) || !allowed(u,scope)) throw new KolError('没有权限导入报价');
  if (!selected.size || selected.size > IMPORT_PAGE) throw new KolError('请选择需要导入的行');
  const list = preview.filter(p => selected.has(p.row));
  if (list.length !== selected.size || list.some(p => !p.handle || !p.key || !IMPORTABLE.includes(p.status))) throw new KolError(changed);
  if (new Set(list.map(p => p.handle)).size !== list.length) throw new KolError('同一达人请只勾选一条报价');
  const t = now();
  const stmts: D1PreparedStatement[] = [];
  const contacts: number[] = [];
  let created = 0;
  const { shopId, kind, projectId } = scope;
  const mode = list[0].status==='new_koc' ? 'koc' : 'quote';
  const origin = await sha256Hex(JSON.stringify([scope.sheet,shopId,kind,projectId,mode]));
  for (const p of list) {
    const id = p.status==='ambiguous' ? targets.get(p.row) : p.collabId;
    const col = p.candidates.find(c => c.id===id);
    const koc = p.status==='new_koc';
    // Lark 报价是业务来源，不能代替短视频名单审批或后续两次 TZ 确认。
    const submitList=!col&&kind==='video';
    if (koc !== (mode==='koc') || (koc && kind!=='video') || p.key!==`${origin}:${p.handle}:${p.quote ?? 'koc'}`) throw new KolError(changed);
    const note = `${source} · #${p.row}`;
    if (p.status==='ambiguous' && !col) throw new KolError('请为多候选报价选择合作单');
    if (col && (!IMPORT_STAGES.includes(col.stage) || col.is_koc || col.quote_minor===p.quote)) throw new KolError(changed);
    if (!koc && !p.quote) throw new KolError(changed);
    // 所有写入在同一个 batch。必填外键用标量子查询定位，任何条件在确认瞬间改变则违反 NOT NULL，整页回滚。
    if (!p.creatorId) stmts.push(env.DB.prepare(`INSERT INTO creators(handle,source,open_id,owner_user_id,notes,created_at,updated_at)
      VALUES(?,'bd',?,?,?,?,?)`).bind(p.handle,p.openId,p.assignee,`Lark · ${note}`,t,t));
    const identity = `r.handle=? AND (? IS NULL OR r.id=?) AND (? IS NULL OR r.open_id IS NULL OR r.open_id=?)
      AND NOT EXISTS(SELECT 1 FROM creators x WHERE x.open_id=? AND x.id<>r.id)
      AND EXISTS(SELECT 1 FROM shops WHERE id=? AND status='active')
      AND (? IS NULL OR EXISTS(SELECT 1 FROM kol_projects WHERE id=? AND status='active' AND (shop_id IS NULL OR shop_id=?)))`;
    const args = [p.handle,p.creatorId??null,p.creatorId??null,p.openId,p.openId,p.openId,shopId,projectId,projectId,shopId];
    const staff=submitList?`AND EXISTS(SELECT 1 FROM users actor WHERE actor.id=? AND actor.active=1
        AND COALESCE(actor.role_ext,actor.role)=? AND actor.shop_scope=?)
      AND (? IS NULL OR EXISTS(SELECT 1 FROM users bd WHERE bd.id=? AND bd.active=1
        AND COALESCE(bd.role_ext,bd.role)='bd'
        AND ${careShop('bd','?')}))`:'';
    if (!col) {
      if (!['new','new_collab','new_koc'].includes(p.status)) throw new KolError(changed);
      stmts.push(env.DB.prepare(`INSERT INTO kol_collabs(shop_id,creator_id,kind,project_id,stage,bd_user_id,is_koc,script_rounds,draft_rounds,
          quote_minor,quote_note,created_at,updated_at,koc_mode)
        VALUES(?,(SELECT r.id FROM creators r WHERE ${identity} ${staff} AND NOT EXISTS(
          SELECT 1 FROM kol_collabs WHERE creator_id=r.id AND shop_id=? AND kind=? AND ${active})),?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(shopId,...args,...(submitList?[u.id,u.role,u.shop_scope,p.assignee,p.assignee,shopId]:[]),
          shopId,kind,kind,projectId,submitList?'list_review':'negotiating',p.assignee,Number(koc),koc?0:null,koc?0:null,
          p.quote,p.note,t,t,koc?'choose':null));
      created++;
    }
    const guard = col ? `AND c.id=? AND c.stage=? AND c.quote_minor IS ? AND c.quote_note IS ? AND c.updated_at=? AND c.bd_user_id IS ?
      AND (SELECT COUNT(*) FROM kol_collabs WHERE creator_id=r.id AND shop_id=c.shop_id AND kind=c.kind AND is_koc=c.is_koc
        AND project_id IS c.project_id AND ${active})=?` : '';
    const msg = koc ? `Lark KOC · ${note} · ${p.sample || ''} · ${p.note || ''}`
      : `Lark · ${note} · IDR ${(col?.quote_minor??0)/100} → ${p.quote!/100}`;
    stmts.push(env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text,quote_import_key)
      VALUES((SELECT c.id FROM kol_collabs c JOIN creators r ON c.creator_id=r.id WHERE ${identity}
        AND c.shop_id=? AND c.kind=? AND c.is_koc=? AND c.project_id IS ? AND ${active} ${guard}),?,?,'quote',?,?)`)
      .bind(...args,shopId,kind,Number(koc),projectId,...(col ? [col.id,col.stage,col.quote_minor,col.quote_note,col.updated_at,col.bd_user_id,p.candidates.length] : []),t,u.id,msg,p.key));
    if (col) stmts.push(env.DB.prepare(`UPDATE kol_collabs SET quote_minor=?,quote_note=COALESCE(?,quote_note),updated_at=? WHERE id=?`)
      .bind(p.quote,p.note,t,col.id));
    if(submitList)stmts.push(env.DB.prepare(`INSERT INTO kol_approvals(collab_id,step,role,created_at)
      SELECT collab_id,'list','supervisor',? FROM kol_events WHERE quote_import_key=?`).bind(t,p.key));
    // 一页可能有多位达人。通过本行来源键核对刚建的唯一名单审批，未建成则整批回滚。
    if(submitList&&!koc)stmts.push(env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
      SELECT CASE WHEN changes()=1 AND COUNT(a.id)=1 THEN MAX(a.collab_id) END,?,?,'proposal_note',
        json_object('approval_id',MAX(a.id),'note',?)
      FROM kol_approvals a WHERE a.step='list' AND a.status='pending' AND a.role='supervisor'
        AND a.collab_id=(SELECT collab_id FROM kol_events WHERE quote_import_key=?)`)
      .bind(t,u.id,`Lark · ${source.slice(0,470)} · #${p.row}`,p.key));
    if (koc) stmts.push(env.DB.prepare(`INSERT INTO kol_deliverables(collab_id,seq,kind,created_at,updated_at)
      SELECT collab_id,1,'video',?,? FROM kol_events WHERE quote_import_key=?`).bind(t,t,p.key));
    if (p.wa || p.email) {
      contacts.push(stmts.length);
      stmts.push(env.DB.prepare(`UPDATE creators SET whatsapp=COALESCE(whatsapp,?),email=COALESCE(email,?),contact_updated_at=?,contact_updated_by=?
        WHERE handle=? AND ((whatsapp IS NULL AND ? IS NOT NULL) OR (email IS NULL AND ? IS NOT NULL))`)
        .bind(p.wa,p.email,t,u.id,p.handle,p.wa,p.email));
    }
    stmts.push(env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,shop_id,target,before_json,after_json)
      SELECT ?,'user',?,'kol.quote.import',?,collab_id,?,? FROM kol_events WHERE quote_import_key=?`)
      .bind(t,String(u.id),shopId,JSON.stringify({quote_minor:col?.quote_minor??null}),JSON.stringify({
        source,row:p.row,quote_minor:p.quote,kind,koc,projectId,created:!col,contactProvided:!!(p.wa || p.email),
      }),p.key));
  }
  try {
    const results = await env.DB.batch(stmts);
    return {created,updated:list.length-created,contacts:contacts.filter(i => results[i].meta.changes).length};
  } catch {
    throw new KolError('本页未写入，请重新预览后再试');
  }
}
