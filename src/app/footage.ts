// 可追溯素材库一期（2026-12-07，机主需求「混剪素材管理系统」）：
// 素材文件标记（来源、形态、达人 / 拍摄人、香型 / 通用、使用授权、缩略图）→ 可用镜头（默认整段，另可标几秒）→ 成片按镜头登记用料（人工勾选，可补录纠错）
// → 双向追溯（成片 ↔ 镜头 ↔ 文件）。登记靠人工，系统用待办提醒（成片没登记用料、素材没标记完、审核通过没回填发布链接）。
// 发布记录多条、观察周期数据、高表现排行是二期 / 三期。
import { authorizeFootage,grantIsActive,mayGrant,readGrants,rightsBatch,rightsGuard,RightsError,type Grants } from '../kol/rights';
import type { Hono } from 'hono';
import { numLocale } from '../lib/fmt';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, getSetting, inShopScope, setSetting } from '../lib/db';
import type { Lang } from './i18n';
import { esc, ts } from './layout';
import { assetsNav } from './video_nav';

const F = {
  clips: ['镜头检索', 'Clip search', 'Cari klip'],
  file: ['素材文件', 'Footage file', 'File materi'],
  origin: ['素材来源', 'Origin', 'Asal'],
  o_brand: ['品牌自拍', 'Brand-shot', 'Rekaman brand'],
  o_creator: ['达人提供', 'From creator', 'Dari kreator'],
  form: ['文件形态', 'File form', 'Bentuk file'],
  f_full: ['完整视频', 'Full video', 'Video penuh'],
  f_clip: ['已剪片段', 'Pre-cut clip', 'Potongan'],
  f_unknown: ['未知', 'Unknown', 'Tidak diketahui'],
  person: ['达人账号 / 拍摄人', 'Creator / shooter', 'Kreator / perekam'],
  scents: ['香型', 'Scent', 'Aroma'],
  generic: ['通用素材', 'Generic', 'Umum'],
  grantKeep: ['授权或已使用的素材需保留存档','Keep licensed or used footage on file','Simpan arsip materi berizin atau terpakai'],
  grantStart: ['授权开始','Valid from','Mulai berlaku'],
  grantShop: ['适用店铺','Shop','Toko'],
  grantAccounts: ['账号（逗号分隔）','Accounts, comma separated','Akun, pisahkan dengan koma'],
  grantReason: ['依据或变更原因','Reason or basis','Alasan atau dasar'],
  grantProof: ['凭据链接或存档号','Proof URL or archive ID','Tautan bukti atau ID arsip'],
  grantOk: ['可用','Available','Tersedia'],
  grantWait: ['暂停新增使用','New uses on hold','Penggunaan baru ditunda'],
  grantConfirm: ['已核对，保存授权','Confirm and save rights','Konfirmasi dan simpan izin'],
  grantHint: ['主管或管理员核对后生效。有效期含首尾日（WIB），只适用于本店。发布及投放请填写具体账号，凭据用存档号或无临时参数的 HTTPS 链接。','A supervisor or admin confirms each grant for this shop. Dates include both days (WIB). List posting and ad accounts. Use an archive ID or HTTPS URL without query parameters.','Supervisor atau admin mengonfirmasi izin untuk toko ini. Termasuk hari awal dan akhir (WIB). Isi akun posting dan iklan. Gunakan ID arsip atau URL HTTPS tanpa parameter.'],
  rights: ['使用授权', 'Usage rights', 'Hak pakai'],
  r_edit: ['可二次剪辑', 'Re-edit', 'Boleh diedit'],
  r_post: ['可在品牌账号发布', 'Post on brand accounts', 'Posting di akun brand'],
  r_ads: ['可用于广告投放', 'Use in ads', 'Untuk iklan'],
  s_yes: ['已授权', 'Granted', 'Diizinkan'],
  s_no: ['未授权', 'Not granted', 'Tidak'],
  s_tbd: ['待确认', 'To confirm', 'Belum pasti'],
  exp: ['到期日', 'Expires', 'Berakhir'],
  proof: ['凭证链接', 'Proof link', 'Link bukti'],
  full_url: ['完整视频链接（选填）', 'Full video link (optional)', 'Link video penuh (opsional)'],
  shot_date: ['拍摄日期', 'Shot date', 'Tanggal rekam'],
  date_from: ['拍摄日期从', 'Shot from', 'Direkam dari'],
  date_to: ['到', 'to', 'sampai'],
  tags_page: ['标签选项管理', 'Tag options', 'Opsi tag'],
  add_tag: ['加标签', 'Add tag', 'Tambah tag'],
  add_group: ['新建分组', 'New group', 'Grup baru'],
  group: ['分组', 'Group', 'Grup'],
  removed_note: ['删掉的标签只是不再出现在选项里；已经打过这个标签的镜头保留不变（显示在「其他」里）。', 'Removing a tag only hides it from the options; clips already tagged keep it (shown under "Other").', 'Tag yang dihapus hanya hilang dari opsi; klip lama tetap.'],
  dup_tag: ['这个标签已经有了', 'That tag already exists', 'Tag sudah ada'],
  i18n_note: ['标签存中文，英文 / 印尼文只影响显示，改翻译不影响已打的标签。', 'Tags are stored in Chinese; English / Indonesian only change how they display, so editing a translation never affects tagged clips.', 'Tag disimpan dalam bahasa Mandarin; terjemahan Inggris / Indonesia hanya untuk tampilan dan tidak mengubah klip yang sudah ditandai.'],
  edit_i18n: ['改英文 / 印尼文', 'Edit English / Indonesian', 'Ubah Inggris / Indonesia'],
  no_i18n: ['缺翻译', 'No translation', 'Belum diterjemahkan'],
  full_pos: ['在完整视频中的位置（选填）', 'Position in full video (optional)', 'Posisi di video penuh (opsional)'],
  mark_done: ['标记完成', 'Tagging done', 'Tag selesai'],
  untagged: ['待标记', 'Not tagged', 'Belum di-tag'],
  save: ['保存', 'Save', 'Simpan'],
  saved: ['已保存', 'Saved', 'Tersimpan'],
  clip_list: ['可用镜头', 'Usable clips', 'Klip'],
  full_clip: ['整段', 'Whole file', 'Utuh'],
  start: ['开始（秒）', 'Start (s)', 'Mulai (dtk)'],
  end: ['结束（秒）', 'End (s)', 'Selesai (dtk)'],
  set_in: ['当前画面设为开始', 'Set start here', 'Set mulai di sini'],
  set_out: ['当前画面设为结束', 'Set end here', 'Set selesai di sini'],
  add_clip: ['保存为新镜头', 'Save as new clip', 'Simpan klip baru'],
  tags: ['镜头标签', 'Clip tags', 'Tag klip'],
  tags_more: ['其他标签（逗号分隔）', 'More tags (comma-separated)', 'Tag lain (pisah koma)'],
  clip_scent: ['镜头香型（空 = 跟文件）', 'Clip scent (blank = same as file)', 'Aroma klip (kosong = ikut file)'],
  quote: ['口播原句（选填）', 'Spoken line (optional)', 'Kalimat ucapan (opsional)'],
  preview: ['预览', 'Preview', 'Pratinjau'],
  del: ['删除', 'Delete', 'Hapus'],
  bad_range: ['开始要早于结束，且不能超出文件时长（{d} 秒）', 'Start must be before end and within the file length ({d} s)', 'Mulai harus sebelum selesai dan dalam durasi file ({d} dtk)'],
  no_dur: ['还没读到文件时长，先在上面播放一下再标镜头', 'File length not known yet — play the video above first', 'Durasi belum terbaca — putar video dulu'],
  used_in: ['用过的成片', 'Used in cuts', 'Dipakai di video'],
  none: ['还没有。', 'Nothing yet.', 'Belum ada.'],
  uses: ['{n} 条成片', '{n} cuts', '{n} video'],
  all: ['全部', 'All', 'Semua'],
  search: ['搜索（文件名 / 口播 / 标签）', 'Search (name / line / tag)', 'Cari (nama / ucapan / tag)'],
  rights_ok: ['授权', 'Rights', 'Hak'],
  any: ['不限', 'Any', 'Semua'],
  ads_ok: ['可投广告', 'OK for ads', 'Boleh iklan'],
  post_ok: ['可品牌号发布', 'OK to post', 'Boleh posting'],
  edit_ok: ['可二剪', 'OK to re-edit', 'Boleh edit'],
  results: ['{n} 个镜头', '{n} clips', '{n} klip'],
  detail: ['详情', 'Details', 'Detail'],
  up_hint: ['选好香型（或通用）和至少一个镜头标签，上传后自动算标记完成；需要只用其中几秒的，上传后在详情页标镜头。', 'Pick scent (or generic) and at least one clip tag and the file is marked as tagged; mark shorter clips on the detail page after upload.', 'Pilih aroma (atau umum) dan minimal satu tag; tandai klip pendek di halaman detail.'],
  tag_admin: ['镜头标签选项（每行「组名：标签、标签」，组员上传和标镜头时只能从这里勾选）', 'Clip tag options (one group per line: "Group: tag, tag")', 'Opsi tag klip'],
  scent_admin: ['香型清单（每行一个；空着就从商品标题自动整理）', 'Scent list (one per line; blank = from product titles)', 'Daftar aroma (satu per baris)'],
  todo_cut: ['{n} 条成片还没登记用料', '{n} cuts have no clips registered', '{n} video belum mencatat klip'],
  todo_tag: ['{n} 个素材还没标记完', '{n} footage files not tagged yet', '{n} materi belum di-tag'],
  todo_pub: ['{n} 条成片审核通过 3 天以上还没回填发布链接', '{n} approved cuts have no post link after 3 days', '{n} video disetujui belum ada link posting'],
  reg_clips: ['登记用料（勾选这条成片实际用到的镜头，可随时补录、纠错）', 'Register clips used (tick the clips actually used; can be corrected later)', 'Catat klip yang dipakai'],
  reg_save: ['保存用料', 'Save clips', 'Simpan klip'],
  no_clips: ['未登记用料', 'No clips registered', 'Klip belum dicatat'],
  filter: ['筛选镜头…', 'Filter clips…', 'Saring klip…'],
  file_info: ['所属文件', 'Source file', 'File sumber'],
  cut: ['成片', 'Cut', 'Video'],
  status: ['状态', 'Status', 'Status'],
  published: ['发布', 'Post', 'Posting'],
  open: ['打开', 'Open', 'Buka'],
  no_perm: ['没有权限', 'No permission', 'Tidak ada izin'],
  not_found: ['找不到', 'Not found', 'Tidak ditemukan'],
  clip_of: ['第 {a}–{b} 秒', '{a}–{b} s', '{a}–{b} dtk'],
} as const;
type FK = keyof typeof F;
export const ft = (L: Lang, k: FK, v: Record<string, string | number> = {}) =>
  (F[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string).replace(/\{(\w+)\}/g, (_, x) => String(v[x] ?? ''));

// 镜头标签：固定选项，分组显示，上传和标镜头时只勾选不手填（管理员 / 主管在 /own/tags 改，setting `clip_tags`）
// 三语（2026-12-08）：库里 clips.tags 只存中文原值（兼容旧数据），显示时按语言换成英文 / 印尼文。
// setting 每行「组名|英文|印尼文：标签|英文|印尼文、标签…」，英文 / 印尼文可省略（旧格式照常读）。
export const DEFAULT_TAG_GROUPS: Array<[string, string[]]> = [
  ['产品', ['瓶身特写', '礼盒开箱', '多瓶陈列', '包装细节']],
  ['动作', ['喷香动作', '闻香反应', '喷手腕 / 颈部', '香味对比']],
  ['人物', ['达人出镜', '手部特写', '无人物']],
  ['场景', ['居家', '户外', '通勤 / 办公', '约会 / 聚会']],
  ['口播与文字', ['印尼语口播', '字幕卖点', '价格机制', '真实评价']],
  ['用途', ['开头钩子', '卖点介绍', '结尾引导下单']],
];
/** 默认标签 / 分组的英文、印尼文 */
const DEFAULT_TAG_I18N: Record<string, [string, string]> = {
  产品: ['Product', 'Produk'],
  瓶身特写: ['Bottle close-up', 'Close-up botol'],
  礼盒开箱: ['Gift box unboxing', 'Unboxing gift box'],
  多瓶陈列: ['Multi-bottle display', 'Display banyak botol'],
  包装细节: ['Packaging details', 'Detail kemasan'],
  动作: ['Action', 'Aksi'],
  喷香动作: ['Spraying', 'Menyemprot parfum'],
  闻香反应: ['Smell reaction', 'Reaksi mencium wangi'],
  '喷手腕 / 颈部': ['Spray wrist / neck', 'Semprot pergelangan / leher'],
  香味对比: ['Scent comparison', 'Perbandingan aroma'],
  人物: ['People', 'Orang'],
  达人出镜: ['Creator on camera', 'Kreator tampil'],
  手部特写: ['Hand close-up', 'Close-up tangan'],
  无人物: ['No people', 'Tanpa orang'],
  场景: ['Setting', 'Lokasi'],
  居家: ['At home', 'Di rumah'],
  户外: ['Outdoor', 'Luar ruangan'],
  '通勤 / 办公': ['Commute / office', 'Perjalanan / kantor'],
  '约会 / 聚会': ['Date / party', 'Kencan / pesta'],
  口播与文字: ['Voice & text', 'Narasi & teks'],
  印尼语口播: ['Indonesian voiceover', 'Narasi bahasa Indonesia'],
  字幕卖点: ['Caption selling points', 'Keunggulan di teks'],
  价格机制: ['Price / promo', 'Harga / promo'],
  真实评价: ['Real review', 'Ulasan asli'],
  用途: ['Use', 'Fungsi'],
  开头钩子: ['Opening hook', 'Hook pembuka'],
  卖点介绍: ['Selling points', 'Penjelasan keunggulan'],
  结尾引导下单: ['Closing CTA', 'Ajakan beli di akhir'],
  其他: ['Other', 'Lainnya'],
};
/** 标签翻译表：中文原值 → [英文, 印尼文]。每个请求用 tagDict() 现读，不放模块变量（会在请求之间共享） */
export type TagI18n = Record<string, [string, string]>;
/** 标签 / 分组按语言显示（库里存中文原值）；i18n 不传就用默认翻译 */
export const tagLabel = (L: Lang, zh: string, i18n: TagI18n = DEFAULT_TAG_I18N) => {
  if (L === 'zh') return zh;
  const x = i18n[zh];
  return (x && x[L === 'en' ? 0 : 1]) || zh;
};
/** 逗号分隔的标签串按语言显示 */
export const tagsLabel = (L: Lang, s: string | null | undefined, i18n: TagI18n = DEFAULT_TAG_I18N) =>
  (s ?? '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => tagLabel(L, x, i18n)).join(L === 'zh' ? '、' : ', ');
const splitName = (x: string): [string, string, string] => {
  const [zh, en, id] = x.split('|').map((y) => y.trim());
  return [zh ?? '', en ?? '', id ?? ''];
};
/** 读 setting：分组标签 + 翻译 */
export async function tagDict(env: Env): Promise<{ groups: Array<[string, string[]]>; i18n: TagI18n }> {
  const raw = ((await getSetting(env, 'clip_tags')) ?? '').trim();
  const i18n: TagI18n = { ...DEFAULT_TAG_I18N };
  const out: Array<[string, string[]]> = [];
  for (const line of raw ? raw.split('\n') : []) {
    const m = line.match(/^\s*([^:：]+)[:：](.*)$/);
    if (!m) continue;
    const take = (x: string) => {
      const [zh, en, id] = splitName(x);
      if (zh && (en || id)) i18n[zh] = [en || i18n[zh]?.[0] || '', id || i18n[zh]?.[1] || ''];
      return zh;
    };
    const g = take(m[1]);
    const tags = m[2].split(/[、,，]/).map((x) => x.trim()).filter(Boolean).map(take).filter(Boolean);
    if (g && tags.length) out.push([g, tags]);
  }
  return { groups: out.length ? out : DEFAULT_TAG_GROUPS, i18n };
}
export async function tagGroups(env: Env): Promise<Array<[string, string[]]>> {
  return (await tagDict(env)).groups;
}
/** 写回 setting 用：中文|英文|印尼文（没有翻译就只写中文） */
const withI18n = (i18n: TagI18n, zh: string) => {
  const x = i18n[zh];
  return x && (x[0] || x[1]) ? `${zh}|${x[0]}|${x[1]}` : zh;
};
const flatTags = (g: Array<[string, string[]]>) => g.flatMap(([, t]) => t);
/** 分组勾选框（name 默认 tag）；cur 为已选（逗号分隔）；value 存中文原值，文字按语言显示 */
export const tagChecks = (groups: Array<[string, string[]]>, cur: string | null, name = 'tag', L: Lang = 'zh', i18n: TagI18n = DEFAULT_TAG_I18N) => {
  const have = (cur ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const legacy = have.filter((x) => !flatTags(groups).includes(x)); // 旧的自由标签：保留显示，可取消
  return `<div style="display:grid;grid-template-columns:auto 1fr;gap:4px 12px;font-size:13px;align-items:baseline">${[...groups, ...(legacy.length ? ([['其他', legacy]] as Array<[string, string[]]>) : [])]
    .map(
      ([g, tags]) =>
        `<span class="muted">${esc(tagLabel(L, g, i18n))}</span><div style="display:flex;flex-wrap:wrap;gap:2px 14px">${tags.map((t) => `<label style="display:inline;white-space:nowrap"><input type="checkbox" name="${name}" value="${esc(t)}" ${have.includes(t) ? 'checked' : ''}> ${esc(tagLabel(L, t, i18n))}</label>`).join('')}</div>`,
    )
    .join('')}</div>`;
};
const RIGHTS = [
  ['edit', 'r_edit'],
  ['post', 'r_post'],
  ['ads', 'r_ads'],
] as const;
type Rights=Grants;
const parseRights=readGrants;
const pillOf = (L: Lang, s: string, label: string) => `<span class="pill ${s === 'yes' ? 'ok' : s === 'no' ? 'bad' : ''}" title="${esc(ft(L, `s_${s}` as FK))}">${esc(label)}${s === 'yes' ? ' ✓' : s === 'no' ? ' ✕' : ' ?'}</span>`;
const rightsPills = (L: Lang, r: Rights) => RIGHTS.map(([k, lab]) => pillOf(L, grantIsActive(r[k],k)?'yes':r[k].s==='no'?'no':'tbd', ft(L, lab))).join(' ');
const sec1 = (n: number | null | undefined) => (n == null ? '?' : String(Math.round(n * 10) / 10));
const parseList = (j: string | null | undefined): string[] => {
  try {
    const a = JSON.parse(j ?? '[]');
    return Array.isArray(a) ? a.map(String) : [];
  } catch {
    return [];
  }
};

// ---------- 香型清单 ----------
/** setting `scent_list` 每行一个；空着就从在售商品标题里整理（「21 Neon Sweetheart」这类：两位编号 + 名字） */
export async function scentList(env: Env): Promise<string[]> {
  const s = (await getSetting(env, 'scent_list')) ?? '';
  const manual = s.split('\n').map((x) => x.trim()).filter(Boolean);
  if (manual.length) return manual;
  const rows = (await env.DB.prepare(`SELECT DISTINCT title FROM products WHERE title IS NOT NULL AND IFNULL(status, '') != 'DELETED' LIMIT 2000`).all<{ title: string }>()).results;
  const set = new Map<string, string>();
  for (const r of rows)
    for (const m of r.title.matchAll(/(?:^|[\s\-–|])(\d{2})\s+([A-Z][A-Za-z']+(?:\s+(?:in|of|the|de|[A-Z][A-Za-z']+)){0,3})(?=\s+\d|\s*(?:Parfum|Eau|EDP|Unisex|\||$))/g)) {
      if (/^m?l\b/i.test(m[2])) continue; // 「30 ML」这类是容量不是香型
      const name = `${m[1]} ${m[2].replace(/\s+(Eau|Parfum|EDP|Unisex)$/i, '')}`.trim();
      set.set(name.toLowerCase(), name);
    }
  return [...set.values()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

// ---------- 文件 ----------
export interface FileRow {
  source: 'own' | 'kol';
  asset_id: number;
  name: string;
  shop_id: number | null;
  mime: string | null;
  uploaded_by: number | null;
  created_at: number;
  origin: string;
  form: string;
  person: string | null;
  scents: string | null;
  generic: number;
  duration: number | null;
  thumb_key: string | null;
  rights_json: string | null;
  grant_version:string|null;
  full_url: string | null;
  full_pos: string | null;
  shot_date: string | null;
  tagged_at: number | null;
}

/** 文件 + 标记（没有标记行的补一行和整段镜头：合作页新传的达人原片、自拍素材新上传都走这里） */
export async function ensureFootage(env: Env, source: 'own' | 'kol', id: number, duration?: number | null) {
  const t = now();
  const has = await env.DB.prepare('SELECT 1 FROM footage_meta WHERE source = ? AND asset_id = ?').bind(source, id).first();
  if (has) return;
  let person: string | null = null;
  let d = duration ?? null;
  if (source === 'kol') person = (await env.DB.prepare('SELECT cr.handle FROM kol_assets a JOIN creators cr ON cr.id = a.creator_id WHERE a.id = ?').bind(id).first<{ handle: string }>())?.handle ?? null;
  else d ??= (await env.DB.prepare('SELECT duration FROM media_assets WHERE id = ?').bind(id).first<{ duration: number | null }>())?.duration ?? null;
  await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO footage_meta (source, asset_id, origin, form, person, duration, shot_date, updated_at) VALUES (?, ?, ?, ?, ?, ?, date(?, 'unixepoch', '+7 hours'), ?)`).bind(source, id, source === 'kol' ? 'creator' : 'brand', 'unknown', person, d, t, t),
    env.DB.prepare('INSERT INTO clips (source, asset_id, start_s, end_s, is_full, created_at, updated_at) VALUES (?, ?, 0, ?, 1, ?, ?)').bind(source, id, d, t, t),
  ]);
}

const mediaTeam=(u:SessionUser)=>['admin','supervisor','brand_manager','editor'].includes(u.role);
const mayReadCreatorFile=(u:SessionUser,bd:number|null)=>mediaTeam(u) || (u.role==='bd' && u.id===bd);
async function loadFile(env: Env, u: SessionUser, source: string, id: number): Promise<FileRow | null> {
  if (source !== 'own' && source !== 'kol') return null;
  const base =
    source === 'own'
      ? await env.DB.prepare('SELECT id, name, shop_id, mime, uploaded_by, created_at FROM media_assets WHERE id = ? AND deleted_at IS NULL').bind(id).first<any>()
      : await env.DB.prepare(`SELECT a.id, a.name, k.shop_id,k.bd_user_id, a.mime, a.uploaded_by, a.created_at FROM kol_assets a JOIN kol_collabs k ON k.id = a.collab_id WHERE a.id = ? AND a.kind = 'file'`).bind(id).first<any>();
  if (!base || (base.shop_id && !inShopScope(u.shop_scope, base.shop_id))) return null;
  if (source==='kol' && !mayReadCreatorFile(u,base.bd_user_id)) return null;
  await ensureFootage(env, source, id);
  const m = await env.DB.prepare('SELECT * FROM footage_meta WHERE source = ? AND asset_id = ?').bind(source, id).first<any>();
  return { ...m, source, asset_id: id, name: base.name, shop_id: base.shop_id, mime: base.mime, uploaded_by: base.uploaded_by, created_at: base.created_at };
}

const fileUrl = (s: string, id: number) => `/own/assets/${s}/${id}/file`;
const detailUrl = (s: string, id: number) => `/own/assets/${s}/${id}`;
const thumbUrl = (s: string, id: number) => `/own/assets/${s}/${id}/thumb`;
export const thumbImg = (s: string, id: number, has: unknown, size = 56) =>
  has
    ? `<img src="${thumbUrl(s, id)}" alt="" loading="lazy" style="width:${size}px;height:${size}px;object-fit:cover;border-radius:var(--r-chip);background:var(--track);flex:none">`
    : `<span style="display:inline-block;width:${size}px;height:${size}px;border-radius:var(--r-chip);background:var(--track);flex:none"></span>`;

// ---------- 镜头 ----------
interface ClipRow {
  id: number;
  source: 'own' | 'kol';
  asset_id: number;
  start_s: number;
  end_s: number | null;
  is_full: number;
  tags: string | null;
  scent: string | null;
  quote: string | null;
  fname: string;
  person: string | null;
  origin: string;
  form: string;
  scents: string | null;
  generic: number;
  thumb_key: string | null;
  rights_json: string | null;
  fdur: number | null;
  shot_date: string | null;
  shop_id: number | null;
  uses: number;
}
const CLIP_SQL = `SELECT c.id, c.source, c.asset_id, c.start_s, c.end_s, c.is_full, c.tags, c.scent, c.quote,
       COALESCE(ma.name, ka.name) AS fname, m.person, m.origin, m.form, m.scents, m.generic, m.thumb_key, m.rights_json, m.duration AS fdur, m.shot_date,
       COALESCE(ma.shop_id, kc.shop_id) AS shop_id,kc.bd_user_id,
       (SELECT COUNT(DISTINCT cc.cut_id) FROM cut_clips cc JOIN cuts x ON x.id = cc.cut_id WHERE cc.clip_id = c.id AND x.status != 'rejected') AS uses
  FROM clips c JOIN footage_meta m ON m.source = c.source AND m.asset_id = c.asset_id
  LEFT JOIN media_assets ma ON c.source = 'own' AND ma.id = c.asset_id AND ma.deleted_at IS NULL
  LEFT JOIN kol_assets ka ON c.source = 'kol' AND ka.id = c.asset_id
  LEFT JOIN kol_collabs kc ON kc.id = ka.collab_id
 WHERE c.deleted_at IS NULL AND (ma.id IS NOT NULL OR ka.id IS NOT NULL)`;

const clipEnd = (c: Pick<ClipRow, 'end_s' | 'fdur'>) => c.end_s ?? c.fdur;
const clipRange = (L: Lang, c: Pick<ClipRow, 'start_s' | 'end_s' | 'fdur' | 'is_full'>) =>
  c.is_full ? `${ft(L, 'full_clip')} · ${sec1(clipEnd(c))}s` : ft(L, 'clip_of', { a: sec1(c.start_s), b: sec1(clipEnd(c)) });
const clipScents = (c: Pick<ClipRow, 'scent' | 'scents' | 'generic'>) => (c.scent ? [c.scent] : parseList(c.scents));
const clipLabel = (L: Lang, c: ClipRow, ti: TagI18n = DEFAULT_TAG_I18N) =>
  `${c.person ? `@${c.person.replace(/^@/, '')} · ` : ''}${c.fname.slice(0, 50)} · ${clipRange(L, c)}${c.tags ? ` · ${tagsLabel(L, c.tags, ti)}` : ''}`;

async function scopedIds(env: Env, u: SessionUser) {
  return (await env.DB.prepare(`SELECT id FROM shops WHERE status = 'active'`).all<{ id: number }>()).results.map((s) => s.id).filter((id) => inShopScope(u.shop_scope, id));
}

/** 成片的用料登记控件（上传成片和成片详情页共用）；勾选结果放在隐藏字段 name="clips"（逗号分隔） */
export async function clipPicker(env: Env, u: SessionUser, L: Lang, selected: number[], formId: string) {
  const ti = L === 'zh' ? DEFAULT_TAG_I18N : (await tagDict(env)).i18n;
  const ids = await scopedIds(env, u);
  if (!ids.length) return '';
  const rows = (
    await env.DB.prepare(`${CLIP_SQL} AND (COALESCE(ma.shop_id, kc.shop_id) IS NULL OR COALESCE(ma.shop_id, kc.shop_id) IN (${ids.map(() => '?').join(',')})) ORDER BY c.id DESC LIMIT 600`)
      .bind(...ids)
      .all<ClipRow>()
  ).results;
  const sel = new Set(selected);
  const boxes = rows
    .map(
      (c) =>
        `<label class="cp" style="display:flex;gap:8px;align-items:center;font-size:13px;padding:3px 0"><input type="checkbox" value="${c.id}" ${sel.has(c.id) ? 'checked' : ''}>${thumbImg(c.source, c.asset_id, c.thumb_key, 32)}<span>${esc(clipLabel(L, c, ti))}${
          clipScents(c).length ? ` <span class="muted">${esc(clipScents(c).join(' / '))}</span>` : c.generic ? ` <span class="muted">${esc(ft(L, 'generic'))}</span>` : ''
        } <span class="muted">· ${esc(ft(L, 'uses', { n: c.uses }))}</span> <a href="/own/clips/${c.id}" target="_blank" class="muted" aria-label="${esc(ft(L, 'detail'))}">↗</a></span></label>`,
    )
    .join('');
  return `<div style="margin:8px 0"><input class="cpf" placeholder="${esc(ft(L, 'filter'))}" style="width:240px;margin:4px 0">
<div style="max-height:260px;overflow:auto;border:1px solid var(--hairline);border-radius:var(--r-thumb);padding:6px 10px">${boxes || `<span class="muted">${esc(ft(L, 'none'))}</span>`}</div>
<input type="hidden" name="clips" value="${selected.join(',')}"></div>
<script>(function(){var f=document.getElementById(${JSON.stringify(formId)});if(!f)return;var h=f.querySelector('[name=clips]'),q=f.querySelector('.cpf');
f.querySelectorAll('.cp input').forEach(function(x){x.addEventListener('change',function(){h.value=[].slice.call(f.querySelectorAll('.cp input:checked')).map(function(y){return y.value}).join(',')})});
q.addEventListener('input',function(){var s=q.value.toLowerCase();f.querySelectorAll('.cp').forEach(function(x){x.style.display=x.textContent.toLowerCase().indexOf(s)>=0?'flex':'none'})})})()</script>`;
}

/** 解析勾选的镜头 id，只保留存在且在权限范围内的 */
export async function validClips(env: Env, u: SessionUser, raw: string | undefined) {
  const want=[...new Set((raw||'').split(',').filter(Boolean).map(Number))];
  if (want.length>100 || want.some(i=>!Number.isSafeInteger(i) || i<1)) throw new RightsError(u);
  if (!want.length) return [] as Array<{ id: number; source: string; asset_id: number }>;
  const ids = await scopedIds(env, u);
  const rows = (await env.DB.prepare(`${CLIP_SQL} AND c.id IN (${want.map(() => '?').join(',')})`).bind(...want).all<ClipRow>()).results;
  if (rows.length!==want.length || rows.some(r=>r.shop_id && !ids.includes(r.shop_id))) throw new RightsError(u);
  return rows.map(r=>({id:r.id,source:r.source,asset_id:r.asset_id}));
}

/** 保存成片用料（替换），同步 cut_assets（按文件，给旧的同质化统计用） */
export function bindClips(env:Env,u:SessionUser,cut:number|string,shop:number,ids:number[]) {
  const key=typeof cut==='string'?'upload_token':'id';
  const wanted=JSON.stringify(ids);
  return [
    rightsGuard(env,u,{cut,shop,clips:ids,purpose:'edit'}),
    env.DB.prepare(`DELETE FROM cut_clips WHERE cut_id=(SELECT id FROM cuts WHERE ${key}=?)`).bind(cut),
    env.DB.prepare(`DELETE FROM cut_assets WHERE cut_id=(SELECT id FROM cuts WHERE ${key}=?)`).bind(cut),
    env.DB.prepare(`INSERT INTO cut_clips(cut_id,clip_id,added_by,added_at)
      SELECT x.id,cl.id,?,? FROM cuts x JOIN clips cl ON cl.id IN (SELECT value FROM json_each(?))
      WHERE x.${key}=? AND cl.deleted_at IS NULL`).bind(u.id,now(),wanted,cut),
    env.DB.prepare(`INSERT INTO cut_assets(cut_id,source,asset_id,grant_version)
      SELECT DISTINCT x.id,cl.source,cl.asset_id,m.grant_version FROM cuts x JOIN cut_clips cc ON cc.cut_id=x.id
      JOIN clips cl ON cl.id=cc.clip_id LEFT JOIN footage_meta m ON m.source=cl.source AND m.asset_id=cl.asset_id
      WHERE x.${key}=?`).bind(cut),
  ];
}

export async function saveCutClips(env:Env,u:SessionUser,cutId:number,clips:{id:number;source:string;asset_id:number}[]) {
  const cut=await env.DB.prepare('SELECT shop_id,editor_id,status FROM cuts WHERE id=?').bind(cutId).first<{shop_id:number;editor_id:number;status:string}>();
  if (!cut || !inShopScope(u.shop_scope,cut.shop_id) || (!mayGrant(u) && cut.editor_id!==u.id)) throw new RightsError(u);
  const before=(await env.DB.prepare('SELECT clip_id FROM cut_clips WHERE cut_id=?').bind(cutId).all<{clip_id:number}>()).results.map(c=>c.clip_id);
  const ids=clips.map(c=>c.id);
  // 成片已审后若含达人用料，剪辑不能靠先清空用料绕过发布授权。
  await rightsBatch(env,u,[
    env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,before_json,after_json)
      VALUES(?,'user',?,CASE WHEN ?=1 OR NOT EXISTS(
        SELECT 1 FROM cuts x JOIN cut_assets a ON a.cut_id=x.id LEFT JOIN footage_meta m ON m.source=a.source AND m.asset_id=a.asset_id
        WHERE x.id=? AND x.status IN ('approved','published') AND (a.source='kol' OR m.origin='creator')
        AND NOT EXISTS(SELECT 1 FROM clips cl WHERE cl.id IN (SELECT value FROM json_each(?)) AND cl.source=a.source AND cl.asset_id=a.asset_id)
      ) THEN 'media.cut.clips' END,?,?,?,?)`).bind(now(),u.id,Number(mayGrant(u)),cutId,JSON.stringify(ids),String(cutId),
        cut.shop_id,JSON.stringify(before),JSON.stringify(ids)),
    ...bindClips(env,u,cutId,cut.shop_id,ids),
  ]);
}


/** 成片详情：用到的镜头（可点开预览） */
export async function cutClipsHtml(env: Env, L: Lang, cutId: number) {
  const ti = L === 'zh' ? DEFAULT_TAG_I18N : (await tagDict(env)).i18n;
  const rows = (await env.DB.prepare(`${CLIP_SQL} AND c.id IN (SELECT clip_id FROM cut_clips WHERE cut_id = ?) ORDER BY c.source, c.asset_id, c.start_s`).bind(cutId).all<ClipRow>()).results;
  if (!rows.length) return '';
  return rows
    .map(
      (c) =>
        `<div style="display:flex;gap:10px;align-items:center;padding:6px 0;border-top:1px solid var(--hairline)">${thumbImg(c.source, c.asset_id, c.thumb_key, 44)}<div style="font-size:13px"><a href="/own/clips/${c.id}">${esc(clipRange(L, c))}</a>${c.tags ? ` · ${esc(tagsLabel(L, c.tags, ti))}` : ''}${
          clipScents(c).length ? ` · <span class="muted">${esc(clipScents(c).join(' / '))}</span>` : ''
        }<div class="muted">${esc(ft(L, c.origin === 'creator' ? 'o_creator' : 'o_brand'))}${c.person ? ` · @${esc(c.person.replace(/^@/, ''))}` : ''} · <a href="${detailUrl(c.source, c.asset_id)}">${esc(c.fname.slice(0, 60))}</a></div></div></div>`,
    )
    .join('');
}

// ---------- 待办提醒 ----------
export async function footageTodos(env: Env, u: SessionUser, L: Lang) {
  const ids = await scopedIds(env, u);
  if (!ids.length) return '';
  const ph = ids.map(() => '?').join(',');
  const lead = ['admin', 'supervisor'].includes(u.role);
  const mine = lead ? '' : 'AND c.editor_id = ?';
  const mineArg = lead ? [] : [u.id];
  const noClips = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM cuts c WHERE c.shop_id IN (${ph}) AND c.status != 'rejected' ${mine} AND NOT EXISTS (SELECT 1 FROM cut_clips cc WHERE cc.cut_id = c.id)`,
  ).bind(...ids, ...mineArg).first<{ n: number }>();
  const noPub = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM cuts c WHERE c.shop_id IN (${ph}) AND c.status = 'approved' AND c.video_id IS NULL AND c.reviewed_at < ? ${mine}`,
  ).bind(...ids, now() - 3 * 86400, ...mineArg).first<{ n: number }>();
  const untagged = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM footage_meta m
       LEFT JOIN media_assets ma ON m.source = 'own' AND ma.id = m.asset_id AND ma.deleted_at IS NULL
       LEFT JOIN kol_assets ka ON m.source = 'kol' AND ka.id = m.asset_id LEFT JOIN kol_collabs kc ON kc.id = ka.collab_id
      WHERE m.tagged_at IS NULL AND (ma.id IS NOT NULL OR ka.id IS NOT NULL) AND COALESCE(ma.shop_id, kc.shop_id) IN (${ph})
        ${lead ? '' : 'AND COALESCE(ma.uploaded_by, ka.uploaded_by) = ?'}`,
  ).bind(...ids, ...mineArg).first<{ n: number }>();
  const items = [
    noClips?.n ? `<a href="/own/cuts?todo=clips">${esc(ft(L, 'todo_cut', { n: noClips.n }))}</a>` : '',
    untagged?.n ? `<a href="/own/assets?todo=tag">${esc(ft(L, 'todo_tag', { n: untagged.n }))}</a>` : '',
    noPub?.n ? `<a href="/own/cuts?status=approved">${esc(ft(L, 'todo_pub', { n: noPub.n }))}</a>` : '',
  ].filter(Boolean);
  return items.length ? `<div class="card" style="border-color:var(--accent)"><b>待办</b> · ${items.join(' · ')}</div>` : '';
}

// ---------- 页面 ----------
type Deps = {
  render: (c: any, active: 'assets' | 'cuts', title: string, body: string) => Response | Promise<Response>;
  canEdit: (u: SessionUser) => boolean;
};

export function registerFootage(app: Hono<{ Bindings: Env; Variables: { user: SessionUser | null; lang: Lang } }>, deps: Deps) {
  const back = (c: any, path: string, msg: string, err = false) => c.redirect(`${path}${path.includes('?') ? '&' : '?'}m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);

  // 缩略图
  app.get('/assets/:src{own|kol}/:id{[0-9]+}/thumb', async (c) => {
    const f = await loadFile(c.env, c.get('user')!, c.req.param('src'), Number(c.req.param('id')));
    if (!f?.thumb_key) return c.notFound();
    const obj = await c.env.RAW.get(f.thumb_key);
    if (!obj) return c.notFound();
    return new Response(obj.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
  });
  // 浏览器播放时截的一帧 + 读到的时长（任何能看这个文件的人打开详情页都会补）
  app.put('/assets/:src{own|kol}/:id{[0-9]+}/probe', async (c) => {
    const u = c.get('user') as SessionUser;
    const src = c.req.param('src') as 'own' | 'kol';
    const id = Number(c.req.param('id'));
    const f = await loadFile(c.env, u, src, id);
    if (!f) return c.json({ ok: false }, 404);
    const d = Number(c.req.query('duration'));
    const t = now();
    if (Number.isFinite(d) && d > 0 && !f.duration) {
      await c.env.DB.batch([
        c.env.DB.prepare('UPDATE footage_meta SET duration = ?, updated_at = ? WHERE source = ? AND asset_id = ?').bind(d, t, src, id),
        c.env.DB.prepare('UPDATE clips SET end_s = ? WHERE source = ? AND asset_id = ? AND is_full = 1 AND end_s IS NULL').bind(d, src, id),
        ...(src === 'own' ? [c.env.DB.prepare('UPDATE media_assets SET duration = ? WHERE id = ? AND duration IS NULL').bind(d, id)] : []),
      ]);
    }
    const len = Number(c.req.header('content-length') ?? 0);
    if (!f.thumb_key && len > 0 && len < 400_000 && (c.req.header('content-type') ?? '').startsWith('image/')) {
      const key = `thumbs/${src}-${id}.jpg`;
      await c.env.RAW.put(key, c.req.raw.body!, { httpMetadata: { contentType: 'image/jpeg' } });
      await c.env.DB.prepare('UPDATE footage_meta SET thumb_key = ?, updated_at = ? WHERE source = ? AND asset_id = ?').bind(key, t, src, id).run();
    }
    return c.json({ ok: true });
  });

  // 文件详情：标记 + 镜头 + 用过的成片
  app.get('/assets/:src{own|kol}/:id{[0-9]+}', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const src = c.req.param('src') as 'own' | 'kol';
    const id = Number(c.req.param('id'));
    const f = await loadFile(c.env, u, src, id);
    if (!f) return deps.render(c, 'assets', ft(L, 'file'), `<div class="card">${esc(ft(L, 'not_found'))}</div>`);
    const edit = deps.canEdit(u);
    const scents = await scentList(c.env);
    const fs = parseList(f.scents);
    const r = parseRights(f.rights_json);
    const clips = (await c.env.DB.prepare(`${CLIP_SQL} AND c.source = ? AND c.asset_id = ? ORDER BY c.is_full DESC, c.start_s`).bind(src, id).all<ClipRow>()).results;
    const cuts = (
      await c.env.DB.prepare(
        `SELECT DISTINCT x.id, x.title, x.status, x.video_id,x.shop_id FROM cut_clips cc JOIN clips cl ON cl.id = cc.clip_id JOIN cuts x ON x.id = cc.cut_id
          WHERE cl.source = ? AND cl.asset_id = ? ORDER BY x.id DESC`,
      ).bind(src, id).all<{ id: number; title: string; status: string; video_id: string | null;shop_id:number }>()
    ).results.filter(x=>inShopScope(u.shop_scope,x.shop_id));
    const isVideo = (f.mime ?? '').startsWith('video/') || src === 'kol';
    const opt = (v: string, cur: string, label: string) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
    const dis = edit ? '' : 'disabled';
    const player = isVideo
      ? `<video id="fv" src="${fileUrl(src, id)}" controls preload="metadata" playsinline style="max-width:100%;width:360px;max-height:560px;background:#000;border-radius:var(--r-thumb)"></video>`
      : `<img src="${fileUrl(src, id)}" alt="" style="max-width:min(100%,360px);border-radius:var(--r-thumb)">`;
    const creatorSource=src==='kol'||f.origin==='creator';
    const grantEdit=mayGrant(u),read=grantEdit?'':'disabled';
    const past=creatorSource && grantEdit?(await c.env.DB.prepare(`SELECT at,actor_id,after_json FROM audit_log
      WHERE action='media.rights.grant' AND target=? AND shop_id=? ORDER BY id DESC LIMIT 20`).bind(src+':'+id,f.shop_id)
      .all<{at:number;actor_id:string;after_json:string}>()).results:[];
    const rightsForm=creatorSource?`<div class="card" id="rights"><h3>${esc(ft(L,'rights'))} · ${esc(ft(L,'grantShop'))} #${f.shop_id??'—'}</h3>
      <p class="muted">${esc(ft(L,'grantHint'))}</p><form method="post" action="${detailUrl(src,id)}/rights">
      <input type="hidden" name="version" value="${esc(f.grant_version||'')}">
      ${RIGHTS.map(([k,lab])=>{
        const x=r[k];
        return `<div class="inline">
          <label>${esc(ft(L,lab))}<select name="r_${k}" ${read}>${opt('tbd',x.s,ft(L,'s_tbd'))}${opt('yes',x.s,ft(L,'s_yes'))}${opt('no',x.s,ft(L,'s_no'))}</select></label>
          <label>${esc(ft(L,'grantStart'))}<input type="date" name="b_${k}" value="${esc(x.start||'')}" ${read}></label>
          <label>${esc(ft(L,'exp'))}<input type="date" name="e_${k}" value="${esc(x.exp||'')}" ${read}></label>
          ${k==='edit'?'':`<label>${esc(ft(L,'grantAccounts'))}<input name="a_${k}" value="${esc((x.accounts||[]).join(', '))}" ${read}></label>`}
          ${grantEdit?`<label>${esc(ft(L,'grantProof'))}<input name="p_${k}" value="${esc(x.proof??'')}" maxlength="500"></label>`:''}
          <span class="pill ${f.grant_version && grantIsActive(x,k)?'ok':'bad'}">${esc(ft(L,f.grant_version && grantIsActive(x,k)?'grantOk':'grantWait'))}</span>
        </div>`;
      }).join('')}
      ${grantEdit?`<label>${esc(ft(L,'grantReason'))}<input name="reason" required maxlength="300"></label><button>${esc(ft(L,'grantConfirm'))}</button>`:''}</form>
      ${past.map(row=>{
        const record=JSON.parse(row.after_json),g=readGrants(JSON.stringify(record.rights));
        return `<details><summary>${ts(row.at)} · #${esc(row.actor_id)} · ${esc(record.reason)}</summary>${RIGHTS.map(([k,lab])=>
          `<p>${esc(ft(L,lab))} · ${esc(ft(L,`s_${g[k].s}` as FK))} · ${esc(g[k].start||'—')} → ${esc(g[k].exp||'—')} · ${esc((g[k].accounts||[]).join(', '))} · ${esc(g[k].proof||'')}</p>`).join('')}</details>`;
      }).join('')}</div>`:'';
    const meta = `<form method="post" action="${detailUrl(src, id)}/meta" style="flex:1;min-width:min(100%,300px)">
<div class="inline" style="display:flex;flex-wrap:wrap;gap:10px">
<label>${esc(ft(L, 'origin'))}<select name="origin" ${creatorSource?'disabled':dis}>${opt('brand', f.origin, ft(L, 'o_brand'))}${opt('creator', f.origin, ft(L, 'o_creator'))}</select></label>
<label>${esc(ft(L, 'form'))}<select name="form" ${dis}>${opt('unknown', f.form, ft(L, 'f_unknown'))}${opt('clip', f.form, ft(L, 'f_clip'))}${opt('full', f.form, ft(L, 'f_full'))}</select></label>
<label>${esc(ft(L, 'person'))}<input name="person" value="${esc(f.person ?? '')}" ${dis} style="width:160px"></label>
<label>${esc(ft(L, 'shot_date'))}<input type="date" name="shot_date" value="${esc(f.shot_date ?? '')}" ${dis}></label></div>
<p style="margin:10px 0 4px">${esc(ft(L, 'scents'))}　<label style="display:inline"><input type="checkbox" name="generic" value="1" ${f.generic ? 'checked' : ''} ${dis}> ${esc(ft(L, 'generic'))}</label></p>
<div style="display:flex;flex-wrap:wrap;gap:4px 14px;font-size:13px">${[...new Set([...scents, ...fs])].map((s) => `<label style="display:inline"><input type="checkbox" name="scent" value="${esc(s)}" ${fs.includes(s) ? 'checked' : ''} ${dis}> ${esc(s)}</label>`).join('')}</div>
<div class="inline" style="display:flex;flex-wrap:wrap;gap:10px;margin-top:10px"><label>${esc(ft(L, 'full_url'))}<input name="full_url" value="${esc(f.full_url ?? '')}" ${dis} style="width:240px"></label><label>${esc(ft(L, 'full_pos'))}<input name="full_pos" value="${esc(f.full_pos ?? '')}" ${dis} style="width:160px"></label></div>
${edit ? `<p><label style="display:inline"><input type="checkbox" name="done" value="1" ${f.tagged_at ? 'checked' : ''}> ${esc(ft(L, 'mark_done'))}</label>　<button>${esc(ft(L, 'save'))}</button></p>` : ''}</form>`;
    const { groups, i18n: ti } = await tagDict(c.env);
    const tagBoxes = (cur: string | null, name: string) => tagChecks(groups, cur, name, L, ti);
    const scentSel = (cur: string | null) => `<select name="scent"><option value="">—</option>${[...new Set([...fs, ...scents])].map((s) => opt(s, cur ?? '', s)).join('')}</select>`;
    const clipRows = clips
      .map(
        (cl) => `<tr><td><button type="button" class="ghost" onclick="playClip(${cl.start_s},${clipEnd(cl) ?? 'null'})">▶ ${esc(clipRange(L, cl))}</button><div class="muted" style="font-size:12px">#${cl.id} · <a href="/own/clips/${cl.id}">${esc(ft(L, 'uses', { n: cl.uses }))}</a></div></td>
<td>${
          edit
            ? `<form method="post" action="/own/clips/${cl.id}" class="clipf">${cl.is_full ? '' : `<input name="start" value="${sec1(cl.start_s)}" style="width:64px" inputmode="decimal"> – <input name="end" value="${sec1(cl.end_s)}" style="width:64px" inputmode="decimal"><br>`}${tagBoxes(cl.tags, 'tag')}<div style="margin-top:4px">${esc(ft(L, 'clip_scent'))} ${scentSel(cl.scent)}</div><input name="quote" value="${esc(cl.quote ?? '')}" placeholder="${esc(ft(L, 'quote'))}" style="width:100%;margin-top:4px"><p style="margin:6px 0 0"><button class="ghost">${esc(ft(L, 'save'))}</button>${
                cl.is_full ? '' : ` <button class="ghost" formaction="/own/clips/${cl.id}/delete" data-q="${esc(`${ft(L, 'del')} #${cl.id}（${clipRange(L, cl)}）？`)}" onclick="return (window.mgAsk?window.mgAsk(event,this.dataset.q):confirm(this.dataset.q))">${esc(ft(L, 'del'))}</button>`
              }</p></form>`
            : `${esc(tagsLabel(L, cl.tags, ti))}${cl.scent ? ` · ${esc(cl.scent)}` : ''}${cl.quote ? `<div class="muted">“${esc(cl.quote)}”</div>` : ''}`
        }</td></tr>`,
      )
      .join('');
    const addForm =
      edit && isVideo
        ? `<h3 style="margin-top:18px">${esc(ft(L, 'add_clip'))}</h3><form method="post" action="${detailUrl(src, id)}/clips" id="addClip"><div class="inline" style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end">
<label>${esc(ft(L, 'start'))}<input name="start" id="cs" inputmode="decimal" required style="width:80px"></label><button type="button" class="ghost" onclick="document.getElementById('cs').value=document.getElementById('fv').currentTime.toFixed(1)">${esc(ft(L, 'set_in'))}</button>
<label>${esc(ft(L, 'end'))}<input name="end" id="ce" inputmode="decimal" required style="width:80px"></label><button type="button" class="ghost" onclick="document.getElementById('ce').value=document.getElementById('fv').currentTime.toFixed(1)">${esc(ft(L, 'set_out'))}</button>
<button type="button" class="ghost" onclick="playClip(+document.getElementById('cs').value,+document.getElementById('ce').value)">▶ ${esc(ft(L, 'preview'))}</button></div>
<div style="margin-top:8px">${esc(ft(L, 'tags'))}</div>${tagBoxes(null, 'tag')}<div style="margin-top:6px">${esc(ft(L, 'clip_scent'))} ${scentSel(null)}</div><input name="quote" placeholder="${esc(ft(L, 'quote'))}" style="width:100%;margin-top:6px"><p><button>${esc(ft(L, 'add_clip'))}</button></p></form>`
        : '';
    const usedIn = cuts.length
      ? cuts.map((x) => `<div><a href="/own/cuts/${x.id}">${esc(x.title)}</a> <span class="muted">${esc(x.status)}${x.video_id ? ' · TikTok' : ''}</span></div>`).join('')
      : `<span class="muted">${esc(ft(L, 'none'))}</span>`;
    const script = isVideo
      ? `<script>(function(){var v=document.getElementById('fv'),stopAt=null;
window.playClip=function(a,b){if(!(a>=0))a=0;v.currentTime=a;stopAt=(b>a)?b:null;v.play()};
v.addEventListener('timeupdate',function(){if(stopAt!==null&&v.currentTime>=stopAt){v.pause();stopAt=null}});
var need=${f.thumb_key ? 'false' : 'true'},needDur=${f.duration ? 'false' : 'true'};
v.addEventListener('loadedmetadata',function(){if(!need&&!needDur)return;var d=v.duration;
var send=function(blob){fetch('${detailUrl(src, id)}/probe?duration='+(d>0?d:''),{method:'PUT',body:blob||'',headers:blob?{'Content-Type':'image/jpeg'}:{}})};
if(!need){send(null);return}
var t=Math.min(1,(d||2)/2);var once=function(){v.removeEventListener('seeked',once);try{var w=320,h=Math.round(w*v.videoHeight/v.videoWidth)||320,cv=document.createElement('canvas');cv.width=w;cv.height=h;cv.getContext('2d').drawImage(v,0,0,w,h);cv.toBlob(function(b){send(b);v.currentTime=0},'image/jpeg',0.75)}catch(e){send(null)}};
v.addEventListener('seeked',once);v.currentTime=t});${clips.some((x) => x.id === Number(c.req.query('play'))) ? `var p=${JSON.stringify(clips.find((x) => x.id === Number(c.req.query('play'))))};v.addEventListener('loadedmetadata',function(){playClip(p.start_s,p.end_s||p.fdur)},{once:true});` : ''}})()</script>`
      : '';
    const body = `<p><a href="/own/assets">← ${esc(ft(L, 'file'))}</a> · <a href="/own/clips">${esc(ft(L, 'clips'))}</a></p>
<div class="card"><h2>${esc(f.name)} ${f.tagged_at ? `<span class="pill ok">${esc(ft(L, 'mark_done'))}</span>` : ''}</h2><p class="muted">${esc(ft(L, f.origin === 'creator' ? 'o_creator' : 'o_brand'))}${f.person ? ` · @${esc(f.person)}` : ''}${f.shot_date ? ` · ${esc(ft(L, 'shot_date'))} ${esc(f.shot_date)}` : ''} · ${sec1(f.duration)}s · ${ts(f.created_at)}</p>
<div style="display:flex;gap:24px;flex-wrap:wrap;align-items:flex-start"><div>${player}</div>${meta}</div></div>${rightsForm}
<div class="card"><h2>${esc(ft(L, 'clip_list'))}</h2><div style="overflow-x:auto"><table>${clipRows}</table></div>${addForm}</div>
<div class="card"><h3>${esc(ft(L, 'used_in'))}</h3>${usedIn}</div>${script}`;
    return deps.render(c, 'assets', f.name, body);
  });

  app.post('/assets/:src{own|kol}/:id{[0-9]+}/rights', async c=>{
    const u=c.get('user')!,L=c.get('lang'),source=c.req.param('src'),id=Number(c.req.param('id'));
    const path=detailUrl(source,id),f=await c.req.parseBody(),grants={} as Grants;
    for (const [k] of RIGHTS) grants[k]={s:String(f['r_'+k]||'tbd') as 'yes'|'no'|'tbd',
      start:String(f['b_'+k]||''),exp:String(f['e_'+k]||''),proof:String(f['p_'+k]||''),accounts:String(f['a_'+k]||'').split(/[,，]/)};
    try {
      await authorizeFootage(c.env,u,source,id,String(f.version||''),grants,String(f.reason||''));
      return back(c,path,ft(L,'saved'));
    } catch (err) {
      if (err instanceof RightsError) return back(c,path,err.message,true);
      throw err;
    }
  });

  app.post('/assets/:src{own|kol}/:id{[0-9]+}/meta', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const src = c.req.param('src') as 'own' | 'kol';
    const id = Number(c.req.param('id'));
    const path = detailUrl(src, id);
    const f = await loadFile(c.env, u, src, id);
    if (!f || !deps.canEdit(u)) return back(c, path, ft(L, 'no_perm'), true);
    const b = await c.req.parseBody({ all: true });
    const one = (k: string) => String(Array.isArray(b[k]) ? (b[k] as unknown[])[0] : (b[k] ?? '')).trim();
    const many = (k: string) => (Array.isArray(b[k]) ? (b[k] as unknown[]) : b[k] ? [b[k]] : []).map((x) => String(x).trim()).filter(Boolean);
    const after = {
      origin: src==='kol' || f.origin==='creator' || one('origin')==='creator' ? 'creator' : 'brand',
      form: ['full', 'clip', 'unknown'].includes(one('form')) ? one('form') : 'unknown',
      person: one('person').replace(/^@/, '').slice(0, 80) || null,
      scents: JSON.stringify(many('scent').slice(0, 20)),
      generic: one('generic') === '1' ? 1 : 0,
      full_url: /^https?:\/\//.test(one('full_url')) ? one('full_url').slice(0, 500) : null,
      full_pos: one('full_pos').slice(0, 100) || null,
      shot_date: /^\d{4}-\d{2}-\d{2}$/.test(one('shot_date')) ? one('shot_date') : f.shot_date,
    };
    const done = one('done') === '1';
    await c.env.DB.prepare(
      `UPDATE footage_meta SET origin = CASE WHEN origin='creator' THEN 'creator' ELSE ? END, form = ?, person = ?, scents = ?, generic = ?, full_url = ?, full_pos = ?, shot_date = ?,
         tagged_at = CASE WHEN ? THEN COALESCE(tagged_at, ?) ELSE NULL END, tagged_by = CASE WHEN ? THEN COALESCE(tagged_by, ?) ELSE NULL END, updated_at = ?
       WHERE source = ? AND asset_id = ?`,
    )
      .bind(after.origin, after.form, after.person, after.scents, after.generic, after.full_url, after.full_pos, after.shot_date, done ? 1 : 0, now(), done ? 1 : 0, u.id, now(), src, id)
      .run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'media.footage.meta', target: `${src}:${id}`, shop_id: f.shop_id ?? undefined, before: { ...f, rights_json: undefined }, after: { ...after, done } });
    return back(c, path, ft(L, 'saved'));
  });

  const clipFields = (b: Record<string, unknown>, allowed: string[], keep: string | null = null) => {
    const many = (k: string) => (Array.isArray(b[k]) ? (b[k] as unknown[]) : b[k] ? [b[k]] : []).map((x) => String(x).trim()).filter(Boolean);
    const ok = new Set([...allowed, ...(keep ?? '').split(',').map((x) => x.trim()).filter(Boolean)]);
    const tags = [...new Set(many('tag').filter((t) => ok.has(t)))].slice(0, 20).join(',') || null;
    return { tags, scent: String(b.scent ?? '').trim().slice(0, 80) || null, quote: String(b.quote ?? '').trim().slice(0, 500) || null };
  };
  const rangeOk = (s: number, e: number, d: number | null) => Number.isFinite(s) && Number.isFinite(e) && s >= 0 && e > s && (d == null || e <= d + 0.2);

  app.post('/assets/:src{own|kol}/:id{[0-9]+}/clips', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const src = c.req.param('src') as 'own' | 'kol';
    const id = Number(c.req.param('id'));
    const path = detailUrl(src, id);
    const f = await loadFile(c.env, u, src, id);
    if (!f || !deps.canEdit(u)) return back(c, path, ft(L, 'no_perm'), true);
    if (!f.duration) return back(c, path, ft(L, 'no_dur'), true);
    const b = await c.req.parseBody({ all: true });
    const s = Number(String(b.start ?? '').replace(',', '.'));
    const e = Number(String(b.end ?? '').replace(',', '.'));
    if (!rangeOk(s, e, f.duration)) return back(c, path, ft(L, 'bad_range', { d: sec1(f.duration) }), true);
    const x = clipFields(b, flatTags(await tagGroups(c.env)));
    const t = now();
    const r = await c.env.DB.prepare('INSERT INTO clips (source, asset_id, start_s, end_s, is_full, tags, scent, quote, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)')
      .bind(src, id, Math.round(s * 10) / 10, Math.round(Math.min(e, f.duration) * 10) / 10, x.tags, x.scent, x.quote, u.id, t, t)
      .run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'media.clip.create', target: String(r.meta.last_row_id), after: { src, id, s, e, ...x } });
    return back(c, path, ft(L, 'saved'));
  });

  async function loadClip(c: any) {
    const u = c.get('user') as SessionUser;
    const cl = await c.env.DB.prepare(`${CLIP_SQL} AND c.id = ?`).bind(Number(c.req.param('id'))).first();
    if (!cl || (cl.shop_id && !inShopScope(u.shop_scope, cl.shop_id)) || (cl.source==='kol' && !mayReadCreatorFile(u,cl.bd_user_id))) return null;
    return cl as ClipRow;
  }

  app.post('/clips/:id{[0-9]+}', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const cl = await loadClip(c);
    if (!cl || !deps.canEdit(u)) return back(c, '/own/clips', ft(L, 'no_perm'), true);
    const path = detailUrl(cl.source, cl.asset_id);
    const b = await c.req.parseBody({ all: true });
    const x = clipFields(b, flatTags(await tagGroups(c.env)), cl.tags);
    let s = cl.start_s, e = cl.end_s;
    if (!cl.is_full) {
      s = Number(String(b.start ?? '').replace(',', '.'));
      e = Number(String(b.end ?? '').replace(',', '.'));
      if (!rangeOk(s, e as number, cl.fdur)) return back(c, path, ft(L, 'bad_range', { d: sec1(cl.fdur) }), true);
    }
    await c.env.DB.prepare('UPDATE clips SET start_s = ?, end_s = ?, tags = ?, scent = ?, quote = ?, updated_at = ? WHERE id = ?').bind(s, e, x.tags, x.scent, x.quote, now(), cl.id).run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'media.clip.update', target: String(cl.id), before: cl, after: { s, e, ...x } });
    return back(c, path, ft(L, 'saved'));
  });

  app.post('/clips/:id{[0-9]+}/delete', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const cl = await loadClip(c);
    if (!cl || !deps.canEdit(u) || cl.is_full) return back(c, '/own/clips', ft(L, 'no_perm'), true);
    // 已被成片引用的镜头只做软删除，成片那边的追溯保留
    await c.env.DB.prepare('UPDATE clips SET deleted_at = ? WHERE id = ?').bind(now(), cl.id).run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'media.clip.delete', target: String(cl.id), before: cl });
    return back(c, detailUrl(cl.source, cl.asset_id), ft(L, 'saved'));
  });

  // 镜头详情：所属文件 + 授权 + 用过的成片和发布
  app.get('/clips/:id{[0-9]+}', async (c) => {
    const L = c.get('lang') as Lang;
    const cl = await loadClip(c);
    if (!cl) return deps.render(c, 'assets', ft(L, 'clips'), `<div class="card">${esc(ft(L, 'not_found'))}</div>`);
    const ti = L === 'zh' ? DEFAULT_TAG_I18N : (await tagDict(c.env)).i18n;
    const cuts = (
      await c.env.DB.prepare(
        `SELECT x.id, x.title, x.status, x.video_id, x.shop_id, us.display_name AS editor,
                (SELECT SUM(views) FROM own_video_days d WHERE d.shop_id = x.shop_id AND d.video_id = x.video_id) AS views,
                (SELECT SUM(gmv_minor) FROM own_video_days d WHERE d.shop_id = x.shop_id AND d.video_id = x.video_id) AS gmv
           FROM cut_clips cc JOIN cuts x ON x.id = cc.cut_id JOIN users us ON us.id = x.editor_id WHERE cc.clip_id = ? ORDER BY x.id DESC`,
      ).bind(cl.id).all<any>()
    ).results.filter(x=>inShopScope(c.get('user')!.shop_scope,x.shop_id));
    const r = parseRights(cl.rights_json);
    const rows = cuts
      .map(
        (x) =>
          `<tr><td><a href="/own/cuts/${x.id}">${esc(x.title)}</a></td><td>${esc(x.editor)}</td><td>${esc(x.status)}</td><td>${
            x.video_id
              ? `<a href="https://www.tiktok.com/video/${encodeURIComponent(x.video_id)}" target="_blank" rel="noopener">TikTok</a> · ${Number(x.views ?? 0).toLocaleString(numLocale())} · IDR ${Math.round((x.gmv ?? 0) / 100).toLocaleString(numLocale())}`
              : '—'
          }</td></tr>`,
      )
      .join('');
    const body = `<p><a href="/own/clips">← ${esc(ft(L, 'clips'))}</a></p>
<div class="card"><h2>#${cl.id} · ${esc(clipRange(L, cl))}</h2>
<div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap">${thumbImg(cl.source, cl.asset_id, cl.thumb_key, 96)}<div>
<p>${esc(ft(L, 'file_info'))}：<a href="${detailUrl(cl.source, cl.asset_id)}?play=${cl.id}">${esc(cl.fname)}</a> · ${esc(ft(L, cl.origin === 'creator' ? 'o_creator' : 'o_brand'))}${cl.person ? ` · @${esc(cl.person.replace(/^@/, ''))}` : ''} · ${esc(ft(L, `f_${cl.form}` as FK))}</p>
<p>${cl.tags ? esc(tagsLabel(L, cl.tags, ti)) : ''}${clipScents(cl).length ? ` · ${esc(clipScents(cl).join(' / '))}` : cl.generic ? ` · ${esc(ft(L, 'generic'))}` : ''}</p>
${cl.quote ? `<p class="muted">“${esc(cl.quote)}”</p>` : ''}<p>${esc(ft(L, 'rights'))}：${rightsPills(L, r)}${RIGHTS.map(([k]) => (r[k].exp ? ` <span class="muted">${esc(ft(L, 'exp'))} ${esc(r[k].exp)}</span>` : '')).join('')}</p>
<p><a href="${detailUrl(cl.source, cl.asset_id)}?play=${cl.id}">▶ ${esc(ft(L, 'preview'))}</a></p></div></div></div>
<div class="card"><h3>${esc(ft(L, 'used_in'))}（${cuts.length}）</h3>${cuts.length ? `<table><thead><tr><th>${esc(ft(L, 'cut'))}</th><th></th><th>${esc(ft(L, 'status'))}</th><th>${esc(ft(L, 'published'))}</th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="muted">${esc(ft(L, 'none'))}</p>`}</div>`;
    return deps.render(c, 'assets', `#${cl.id}`, body);
  });

  // 镜头检索：香型、达人、来源、形态、标签、授权组合筛选
  app.get('/clips', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const q = c.req.query();
    const ids = await scopedIds(c.env, u);
    const scents = await scentList(c.env);
    const { groups: tagG, i18n: ti } = await tagDict(c.env);
    const where: string[] = [];
    const args: unknown[] = [];
    if (!ids.length) where.push('COALESCE(ma.shop_id,kc.shop_id) IS NULL');
    if (!mediaTeam(u)) {
      if (u.role==='bd') {where.push("(c.source!='kol' OR kc.bd_user_id=?)");args.push(u.id);}
      else where.push("c.source!='kol'");
    }
    if (ids.length) {
      where.push(`(COALESCE(ma.shop_id, kc.shop_id) IS NULL OR COALESCE(ma.shop_id, kc.shop_id) IN (${ids.map(() => '?').join(',')}))`);
      args.push(...ids);
    }
    if (q.scent) {
      where.push(`(c.scent = ? OR (c.scent IS NULL AND (m.generic = 1 OR EXISTS (SELECT 1 FROM json_each(IFNULL(m.scents, '[]')) j WHERE j.value = ?))))`);
      args.push(q.scent, q.scent);
    }
    if (q.person) {
      where.push(`LOWER(IFNULL(m.person, '')) LIKE ?`);
      args.push(`%${q.person.toLowerCase().replace(/^@/, '')}%`);
    }
    if (q.origin === 'brand' || q.origin === 'creator') {
      where.push('m.origin = ?');
      args.push(q.origin);
    }
    if (['full', 'clip', 'unknown'].includes(q.form ?? '')) {
      where.push('m.form = ?');
      args.push(q.form);
    }
    if (q.tag) {
      where.push(`(',' || IFNULL(c.tags, '') || ',') LIKE ?`);
      args.push(`%,${q.tag},%`);
    }
    if (q.only === 'cut') where.push('c.is_full = 0');
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '')) (where.push('m.shot_date >= ?'), args.push(q.from));
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '')) (where.push('m.shot_date <= ?'), args.push(q.to));
    if (['edit', 'post', 'ads'].includes(q.rights ?? '')) where.push(`EXISTS(SELECT 1 FROM kol_usage_rights v WHERE v.source=m.source AND v.asset_id=m.asset_id AND v.purpose='${q.rights}' AND v.active=1)`);
    if (q.q) {
      // 关键词也能搜英文 / 印尼文标签名：命中的翻译换回中文原值一起查
      const kw = q.q.toLowerCase();
      const zhHits = tagG.flatMap(([, ts]) => ts).filter((t) => (ti[t] ?? []).some((x: string) => x && x.toLowerCase().includes(kw))).slice(0, 10);
      where.push(`(LOWER(COALESCE(ma.name, ka.name)) LIKE ? OR LOWER(IFNULL(c.quote, '')) LIKE ? OR LOWER(IFNULL(c.tags, '')) LIKE ?${zhHits.map(() => ` OR (',' || IFNULL(c.tags, '') || ',') LIKE ?`).join('')})`);
      const s = `%${kw}%`;
      args.push(s, s, s, ...zhHits.map((t) => `%,${t},%`));
    }
    const rows = (await c.env.DB.prepare(`${CLIP_SQL} ${where.map((w) => `AND ${w}`).join(' ')} ORDER BY c.id DESC LIMIT 300`).bind(...args).all<ClipRow>()).results;
    const opt = (v: string, cur: string | undefined, label: string) => `<option value="${esc(v)}" ${v === (cur ?? '') ? 'selected' : ''}>${esc(label)}</option>`;
    const form = `<div class="card"><form class="inline" style="display:flex;flex-wrap:wrap;gap:10px">
<label>${esc(ft(L, 'scents'))}<select name="scent">${opt('', q.scent, ft(L, 'any'))}${scents.map((s) => opt(s, q.scent, s)).join('')}</select></label>
<label>${esc(ft(L, 'tags'))}<select name="tag">${opt('', q.tag, ft(L, 'any'))}${tagG.map(([g, ts]) => `<optgroup label="${esc(tagLabel(L, g, ti))}">${ts.map((s) => opt(s, q.tag, tagLabel(L, s, ti))).join('')}</optgroup>`).join('')}</select></label>
<label>${esc(ft(L, 'person'))}<input name="person" value="${esc(q.person ?? '')}" placeholder="@" style="width:120px"></label>
<label>${esc(ft(L, 'origin'))}<select name="origin">${opt('', q.origin, ft(L, 'any'))}${opt('creator', q.origin, ft(L, 'o_creator'))}${opt('brand', q.origin, ft(L, 'o_brand'))}</select></label>
<label>${esc(ft(L, 'form'))}<select name="form">${opt('', q.form, ft(L, 'any'))}${opt('clip', q.form, ft(L, 'f_clip'))}${opt('full', q.form, ft(L, 'f_full'))}${opt('unknown', q.form, ft(L, 'f_unknown'))}</select></label>
<label>${esc(ft(L, 'rights_ok'))}<select name="rights">${opt('', q.rights, ft(L, 'any'))}${opt('ads', q.rights, ft(L, 'ads_ok'))}${opt('post', q.rights, ft(L, 'post_ok'))}${opt('edit', q.rights, ft(L, 'edit_ok'))}</select></label>
<label>${esc(ft(L, 'date_from'))}<input type="date" name="from" value="${esc(q.from ?? '')}"></label><label>${esc(ft(L, 'date_to'))}<input type="date" name="to" value="${esc(q.to ?? '')}"></label>
<label>${esc(ft(L, 'search'))}<input name="q" value="${esc(q.q ?? '')}" style="width:160px"></label><button class="ghost">OK</button></form></div>`;
    const list = rows
      .map(
        (cl) => `<tr><td><a href="${detailUrl(cl.source, cl.asset_id)}?play=${cl.id}">${thumbImg(cl.source, cl.asset_id, cl.thumb_key, 56)}</a></td>
<td><a href="/own/clips/${cl.id}">${esc(clipRange(L, cl))}</a>${cl.tags ? `<div style="font-size:13px">${esc(tagsLabel(L, cl.tags, ti))}</div>` : ''}${cl.quote ? `<div class="muted" style="font-size:12px">“${esc(cl.quote.slice(0, 80))}”</div>` : ''}</td>
<td style="font-size:13px">${esc(clipScents(cl).join(' / ') || (cl.generic ? ft(L, 'generic') : '—'))}</td>
<td style="font-size:13px">${esc(ft(L, cl.origin === 'creator' ? 'o_creator' : 'o_brand'))}${cl.person ? `<div class="muted">@${esc(cl.person.replace(/^@/, ''))}</div>` : ''}<div class="muted"><a href="${detailUrl(cl.source, cl.asset_id)}">${esc(cl.fname.slice(0, 40))}</a></div>${cl.shot_date ? `<div class="muted">${esc(cl.shot_date)}</div>` : ''}</td>
<td>${cl.origin === 'creator' ? rightsPills(L, parseRights(cl.rights_json)) : '—'}</td><td>${esc(ft(L, 'uses', { n: cl.uses }))}</td></tr>`,
      )
      .join('');
    const admin =
      u.role === 'admin' || u.role === 'supervisor'
        ? `<details class="card"><summary>${esc(ft(L, 'scent_admin'))}</summary><form method="post" action="/own/clips/scents"><textarea name="list" rows="8" style="width:100%">${esc(((await getSetting(c.env, 'scent_list')) ?? '') || scents.join('\n'))}</textarea><button>${esc(ft(L, 'save'))}</button></form></details>
<div class="card"><a href="/own/tags">${esc(ft(L, 'tags_page'))} →</a></div>`
        : '';
    const body = `${await footageTodos(c.env, u, L)}${form}<div class="card"><p class="muted">${esc(ft(L, 'results', { n: rows.length }))}</p>${
      rows.length ? `<div style="overflow-x:auto"><table><tbody>${list}</tbody></table></div>` : `<p class="muted">${esc(ft(L, 'none'))}</p>`
    }</div>${admin}`;
    return deps.render(c, 'assets', ft(L, 'clips'), `${assetsNav(L, 'clips', isLead(u))}${body}`);
  });

  // 标签选项管理（管理员 / 电商主管）：按组增删，改动写 setting `clip_tags`
  const isLead = (u: SessionUser) => u.role === 'admin' || u.role === 'supervisor';
  const saveGroups = async (env: Env, u: SessionUser, g: Array<[string, string[]]>, i18n: TagI18n, what: unknown) => {
    const w = (x: string) => withI18n(i18n, x);
    const list = g.filter(([, t]) => t.length).map(([n, t]) => `${w(n)}：${t.map(w).join('、')}`).join('\n');
    await setSetting(env, 'clip_tags', list);
    await audit(env, { actor_type: 'user', actor_id: u.id, action: 'media.clip_tags', target: 'clip_tags', after: { change: what, list } });
  };
  const clean = (x: unknown, max = 30) => String(x ?? '').trim().replace(/[:：、,，|]/g, ' ').replace(/\s+/g, ' ').slice(0, max);
  /** 记一条翻译（空的不覆盖原有翻译） */
  const setI18n = (i18n: TagI18n, zh: string, en: unknown, id: unknown) => {
    const e = clean(en, 40);
    const i = clean(id, 40);
    if (!e && !i) return;
    const old = i18n[zh] ?? ['', ''];
    i18n[zh] = [e || old[0], i || old[1]];
  };
  const trio = (L: Lang, i18n: TagI18n, zh: string) => {
    const x = i18n[zh];
    return x && (x[0] || x[1]) ? `<span class="muted" style="font-size:12px">${esc(x[0] || '—')} / ${esc(x[1] || '—')}</span>` : `<span class="bad" style="font-size:12px">${esc(ft(L, 'no_i18n'))}</span>`;
  };
  const i18nInputs = (L: Lang, pre = '', en = '', id = '', full = false) =>
    `<input name="${pre}en" value="${esc(en)}" maxlength="40" placeholder="English" aria-label="English" style="width:${full ? '100%' : '150px'}"><input name="${pre}id" value="${esc(id)}" maxlength="40" placeholder="Bahasa Indonesia" aria-label="Bahasa Indonesia" style="width:${full ? '100%' : '170px'}">`;

  app.get('/tags', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    if (!isLead(u)) return deps.render(c, 'assets', ft(L, 'tags_page'), `<div class="card">${esc(ft(L, 'no_perm'))}</div>`);
    const { groups, i18n } = await tagDict(c.env);
    const used = new Map(
      (await c.env.DB.prepare(`SELECT j.value AS t, COUNT(*) AS n FROM clips c, json_each('["' || REPLACE(IFNULL(c.tags, ''), ',', '","') || '"]') j WHERE c.deleted_at IS NULL AND c.tags IS NOT NULL GROUP BY j.value`).all<{ t: string; n: number }>()).results.map((r) => [r.t, r.n]),
    );
    const tr = (zh: string) => i18n[zh] ?? ['', ''];
    const body = `<div class="card"><h2>${esc(ft(L, 'tags_page'))}</h2><p class="muted" style="font-size:13px">${esc(ft(L, 'removed_note'))} ${esc(ft(L, 'i18n_note'))}</p>
<table><tbody>${groups
      .map(
        ([g, tags], gi) => `<tr><td style="white-space:nowrap;vertical-align:top"><b>${esc(g)}</b><br>${trio(L, i18n, g)}</td><td><div style="display:flex;flex-wrap:wrap;gap:6px 8px">${tags
          .map(
            (t, ti) =>
              `<form method="post" action="/own/tags/remove" style="display:inline" data-q="${esc(ft(L,'del'))} · ${esc(g)} / ${esc(t)} (${used.get(t)??0})? ${esc(ft(L,'removed_note'))}" onsubmit="return (window.mgAsk?window.mgAsk(event,this.dataset.q):confirm(this.dataset.q))"><input type="hidden" name="g" value="${gi}"><input type="hidden" name="t" value="${ti}"><span class="pill">${esc(t)} ${tr(t)[0] || tr(t)[1] ? `<span class="muted">${esc(tr(t)[0] || '—')} · ${esc(tr(t)[1] || '—')}</span>` : `<span class="bad">${esc(ft(L, 'no_i18n'))}</span>`} <span class="muted">${used.get(t) ?? 0}</span> <button class="ghost" style="padding:0 6px;min-height:0;border:0" title="${esc(ft(L, 'del'))}" aria-label="${esc(ft(L, 'del'))} ${esc(t)}" data-confirm-label="${esc(ft(L,'del'))}">✕</button></span></form>`,
          )
          .join('')}</div>
<details style="margin-top:8px"><summary style="font-size:13px">${esc(ft(L, 'add_tag'))} · ${esc(ft(L, 'edit_i18n'))}</summary>
<form method="post" action="/own/tags/add" class="inline" style="margin-top:8px"><input type="hidden" name="g" value="${gi}"><input name="t" required maxlength="30" placeholder="${esc(ft(L, 'add_tag'))}（中文）" aria-label="${esc(ft(L, 'add_tag'))}" style="width:150px">${i18nInputs(L)}<button class="ghost">+</button></form>
<form method="post" action="/own/tags/i18n" style="margin-top:10px"><input type="hidden" name="g" value="${gi}">
<div style="display:grid;grid-template-columns:minmax(90px,max-content) minmax(0,220px) minmax(0,220px);align-items:center;gap:6px 10px;font-size:13px"><b>${esc(g)}</b>${i18nInputs(L, 'g', tr(g)[0], tr(g)[1], true)}${tags.map((t, ti) => `<span>${esc(t)}</span>${i18nInputs(L, `t${ti}_`, tr(t)[0], tr(t)[1], true)}`).join('')}</div>
<p style="margin:8px 0 0"><button>${esc(ft(L, 'save'))}</button></p></form></details></td></tr>`,
      )
      .join('')}</tbody></table>
<form method="post" action="/own/tags/group" class="inline" style="margin-top:14px;flex-wrap:wrap"><label>${esc(ft(L, 'add_group'))}<input name="g" required maxlength="20" placeholder="中文" style="width:120px"></label>${i18nInputs(L, 'g')}<label>${esc(ft(L, 'add_tag'))}<input name="t" required maxlength="30" placeholder="中文" style="width:140px"></label>${i18nInputs(L)}<button>${esc(ft(L, 'save'))}</button></form></div>`;
    return deps.render(c, 'assets', ft(L, 'tags_page'), `${assetsNav(L, 'tags', true)}${body}`);
  });
  app.post('/tags/add', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    if (!isLead(u)) return back(c, '/own/tags', ft(L, 'no_perm'), true);
    const b = await c.req.parseBody();
    const d = await tagDict(c.env);
    const groups = d.groups.map(([g, t]) => [g, [...t]] as [string, string[]]);
    const gi = Number(b.g);
    const t = clean(b.t);
    if (!groups[gi] || !t) return back(c, '/own/tags', ft(L, 'no_perm'), true);
    if (groups.some(([, ts]) => ts.includes(t))) return back(c, '/own/tags', ft(L, 'dup_tag'), true);
    groups[gi][1].push(t);
    setI18n(d.i18n, t, b.en, b.id);
    await saveGroups(c.env, u, groups, d.i18n, { add: t, group: groups[gi][0] });
    return back(c, '/own/tags', ft(L, 'saved'));
  });
  app.post('/tags/remove', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    if (!isLead(u)) return back(c, '/own/tags', ft(L, 'no_perm'), true);
    const b = await c.req.parseBody();
    const d = await tagDict(c.env);
    const groups = d.groups.map(([g, t]) => [g, [...t]] as [string, string[]]);
    const gi = Number(b.g);
    const ti = Number(b.t);
    const t = groups[gi]?.[1][ti];
    if (!t) return back(c, '/own/tags', ft(L, 'no_perm'), true);
    groups[gi][1].splice(ti, 1);
    await saveGroups(c.env, u, groups, d.i18n, { remove: t, group: groups[gi][0] });
    return back(c, '/own/tags', ft(L, 'saved'));
  });
  app.post('/tags/group', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    if (!isLead(u)) return back(c, '/own/tags', ft(L, 'no_perm'), true);
    const b = await c.req.parseBody();
    const d = await tagDict(c.env);
    const groups = d.groups.map(([g, t]) => [g, [...t]] as [string, string[]]);
    const g = clean(b.g);
    const t = clean(b.t);
    if (!g || !t) return back(c, '/own/tags', ft(L, 'no_perm'), true);
    if (groups.some(([, ts]) => ts.includes(t))) return back(c, '/own/tags', ft(L, 'dup_tag'), true);
    const ex = groups.find(([n]) => n === g);
    if (ex) ex[1].push(t);
    else groups.push([g, [t]]);
    setI18n(d.i18n, g, b.gen, b.gid);
    setI18n(d.i18n, t, b.en, b.id);
    await saveGroups(c.env, u, groups, d.i18n, { add: t, group: g });
    return back(c, '/own/tags', ft(L, 'saved'));
  });
  // 改一组的英文 / 印尼文（中文原值不变，已打的标签不受影响）
  app.post('/tags/i18n', async (c) => {
    const u = c.get('user')!;
    const L = c.get('lang');
    if (!isLead(u)) return back(c, '/own/tags', ft(L, 'no_perm'), true);
    const b = await c.req.parseBody();
    const d = await tagDict(c.env);
    const groups = d.groups;
    const gi = Number(b.g);
    const grp = groups[gi];
    if (!grp) return back(c, '/own/tags', ft(L, 'no_perm'), true);
    const put = (zh: string, en: unknown, id: unknown) => {
      d.i18n[zh] = [clean(en, 40), clean(id, 40)];
    };
    put(grp[0], b.gen, b.gid);
    grp[1].forEach((t, ti) => put(t, b[`t${ti}_en`], b[`t${ti}_id`]));
    await saveGroups(c.env, u, groups, d.i18n, { i18n: grp[0] });
    return back(c, '/own/tags', ft(L, 'saved'));
  });

  app.post('/clips/scents', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (!(u.role === 'admin' || u.role === 'supervisor')) return back(c, '/own/clips', ft(L, 'no_perm'), true);
    const b = await c.req.parseBody();
    const list = String(b.list ?? '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 200).join('\n');
    await setSetting(c.env, 'scent_list', list);
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'media.scents', target: 'scent_list', after: list });
    return back(c, '/own/clips', ft(L, 'saved'));
  });
}
