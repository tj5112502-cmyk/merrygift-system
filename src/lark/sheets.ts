// Lark 国际版 · 电子表格只读读取（企业自建应用，tenant_access_token）
// 只申请了 sheets:spreadsheet:readonly：应用只能读被人主动「添加文档应用」的表格，不写入任何内容。
import type { Env } from '../env';
import { getSetting } from '../lib/db';

const DEFAULT_BASE = 'https://open.larksuite.com/open-apis';
// 本地测试可以用 LARK_API_BASE 指到假 Lark
export const base = (env: Env) => ((env as any).LARK_API_BASE as string | undefined) || DEFAULT_BASE;

export class LarkError extends Error {}

let cached: { appId: string; token: string; exp: number } | null = null;

export async function tenantToken(env: Env): Promise<string> {
  const appId = await getSetting(env, 'lark_app_id');
  const secret = await getSetting(env, 'lark_app_secret');
  if (!appId || !secret) throw new LarkError('还没填 Lark App ID / App Secret（系统设置 → Lark 表格接入）');
  if (cached && cached.appId === appId && cached.exp > Date.now() + 60_000) return cached.token;
  const r = await fetch(`${base(env)}/auth/v3/tenant_access_token/internal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ app_id: appId, app_secret: secret }),
  });
  const j = (await r.json().catch(() => ({}))) as any;
  if (j.code !== 0 || !j.tenant_access_token) throw new LarkError(`Lark 取令牌失败：${j.msg ?? r.status}（检查 App ID / Secret，或应用还没通过管理员审核）`);
  cached = { appId, token: j.tenant_access_token, exp: Date.now() + (j.expire ?? 3600) * 1000 };
  return cached.token;
}

async function larkGet(env: Env, path: string): Promise<any> {
  const r = await fetch(`${base(env)}${path}`, { headers: { Authorization: `Bearer ${await tenantToken(env)}` } });
  const j = (await r.json().catch(() => ({}))) as any;
  if (j.code !== 0) {
    const hint =
      j.code === 1310214 || j.code === 91403 || j.code === 131006 || r.status === 403
        ? '（应用没有这张表的权限：在表格右上角「…」→「添加文档应用」里加上 MerryGift 工作台）'
        : j.code === 99991672 || j.code === 99991663
          ? '（权限未生效：等管理员审核通过应用版本）'
          : '';
    throw new LarkError(`Lark 读取失败：${j.msg ?? r.status} [${j.code ?? r.status}]${hint}`);
  }
  return j.data;
}

/** 从表格链接里取 spreadsheet token。支持 /sheets/<token> 和知识库 /wiki/<node>（需要 wiki:wiki:readonly） */
export async function resolveSheet(env: Env, url: string): Promise<{ token: string; sheetId?: string }> {
  const s = url.trim();
  const sid = s.match(/[?&]sheet=([A-Za-z0-9]+)/)?.[1];
  const m = s.match(/\/sheets\/([A-Za-z0-9]+)/);
  if (m) return { token: m[1], sheetId: sid };
  const w = s.match(/\/wiki\/([A-Za-z0-9]+)/);
  if (w) {
    const d = await larkGet(env, `/wiki/v2/spaces/get_node?token=${w[1]}&obj_type=wiki`);
    const node = d?.node;
    if (!node?.obj_token) throw new LarkError('知识库节点读不到（检查应用是否已加到这个文档）');
    if (node.obj_type !== 'sheet') throw new LarkError(`这个知识库页面是 ${node.obj_type}，不是电子表格`);
    return { token: node.obj_token, sheetId: sid };
  }
  if (/^[A-Za-z0-9]{10,}$/.test(s)) return { token: s, sheetId: sid };
  throw new LarkError('没认出表格链接，应形如 https://xxx.larksuite.com/sheets/XXXX 或 /wiki/XXXX');
}

export type QuoteSheet = { name: string; url: string };

/** 设置里的报价表清单：每行「名称|链接」；兼容旧的单个链接 */
export async function quoteSheets(env: Env): Promise<QuoteSheet[]> {
  const raw = (await getSetting(env, 'lark_quote_sheets')) ?? '';
  const list = raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.lastIndexOf('|');
      return i > 0 ? { name: l.slice(0, i).trim(), url: l.slice(i + 1).trim() } : { name: l, url: l };
    })
    .filter((x) => /^https?:\/\//.test(x.url));
  if (list.length) return list;
  const one = await getSetting(env, 'lark_quote_sheet');
  return one ? [{ name: '报价表', url: one }] : [];
}

export type SheetTab = { sheet_id: string; title: string; rows: number; cols: number };

export async function listTabs(env: Env, token: string): Promise<SheetTab[]> {
  const d = await larkGet(env, `/sheets/v3/spreadsheets/${token}/sheets/query`);
  return (d.sheets ?? []).map((s: any) => ({
    sheet_id: s.sheet_id,
    title: s.title,
    rows: s.grid_properties?.row_count ?? 0,
    cols: s.grid_properties?.column_count ?? 0,
  }));
}

function colName(n: number): string {
  let s = '';
  for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function cellText(v: unknown, withLinks = false): string {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map((x) => cellText(x, withLinks)).join('');
  if (typeof v === 'object') {
    const o = v as any;
    const text = String(o.text ?? o.link ?? o.name ?? o.value ?? '');
    // 超链接单元格显示的文字可能不是网址：需要链接时把网址也带上
    return withLinks && o.link && !text.includes(o.link) ? `${text} ${o.link}` : text;
  }
  return String(v);
}

/** 读一个工作表的前 maxRows 行（默认 1000），全部转成文字 */
export async function readTab(env: Env, token: string, tab: SheetTab, maxRows = 1000, withLinks = false): Promise<string[][]> {
  const rows = Math.min(tab.rows || maxRows, maxRows);
  const cols = Math.min(tab.cols || 26, 60);
  const range = encodeURIComponent(`${tab.sheet_id}!A1:${colName(cols - 1)}${rows}`);
  const d = await larkGet(env, `/sheets/v2/spreadsheets/${token}/values/${range}?valueRenderOption=ToString&dateTimeRenderOption=FormattedString`);
  const values: unknown[][] = d.valueRange?.values ?? [];
  const out = values.map((r) => (r ?? []).map((x) => cellText(x, withLinks)).map((x) => x.trim()));
  while (out.length && out[out.length - 1].every((x) => !x)) out.pop();
  return out;
}
