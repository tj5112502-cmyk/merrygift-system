import {esc} from '../app/escape';
// R2 已用空间（2026-12-07）：每小时接着上次的游标列一批对象（每次最多 MAX_LISTS 次 list，每次 1000 个），
// 按第一级目录汇总大小；列完一轮写 setting `r2_usage`，20 小时后再开始下一轮。list 是 Class A 操作，量很小。
import type { Env } from '../env';
import { numLocale } from '../lib/fmt';
import { now } from '../env';
import { getSetting, setSetting } from '../lib/db';

const MAX_LISTS = 100;
type Acc = Record<string, { n: number; bytes: number }>;
// R2 上传时间与 D1 fetched_at 相互独立。允许一轮日任务的时间差，额外留一天排空积压。
// 只统计数量，不保留对象名，不因扫描发现超龄对象就自动删除。
type Audit = { over182: number; other: number };
interface Scan { cursor?: string; acc: Acc; started: number; rawAudit?: Audit }
export interface Usage { at: number; total: number; n: number; by: Acc; rawAudit?: Audit }

export async function scanR2Usage(env: Env) {
  const last = JSON.parse((await getSetting(env, 'r2_usage')) ?? 'null') as Usage | null;
  let scan = JSON.parse((await getSetting(env, 'r2_usage_scan')) ?? 'null') as Scan | null;
  if (!scan) {
    if (last && now() - last.at < 20 * 3600) return;
    scan = { acc: {}, started: now(), rawAudit: {over182:0,other:0} };
  }
  // 跨小时恢复游标时也移除原型，不把已有的属性名当作前缀计数。
  scan.acc = Object.assign(Object.create(null),scan.acc);
  const cutoff = (scan.started-182*86400)*1000;
  for (let i = 0; i < MAX_LISTS; i++) {
    const r = await env.RAW.list({ cursor: scan.cursor, limit: 1000 });
    for (const o of r.objects) {
      const top = o.key.split('/')[0] || '(root)';
      const a = (scan.acc[top] ??= { n: 0, bytes: 0 });
      a.n++;
      a.bytes += o.size;
      if (scan.rawAudit && top==='raw') {
        if (!o.key.startsWith('raw/api/')) scan.rawAudit.other++;
        else if (o.uploaded.getTime()<cutoff) scan.rawAudit.over182++;
      }
    }
    if (!r.truncated) {
      const vals = Object.values(scan.acc);
      await setSetting(env, 'r2_usage', JSON.stringify({ at: now(), total: vals.reduce((s, x) => s + x.bytes, 0), n: vals.reduce((s, x) => s + x.n, 0), by: scan.acc, rawAudit: scan.rawAudit } satisfies Usage));
      await env.DB.prepare(`DELETE FROM settings WHERE key = 'r2_usage_scan'`).run();
      return;
    }
    scan.cursor = r.cursor;
  }
  await setSetting(env, 'r2_usage_scan', JSON.stringify(scan));
}

export async function readR2Usage(env: Env) {
  return JSON.parse((await getSetting(env, 'r2_usage')) ?? 'null') as Usage | null;
}

const LABEL: Record<string, [string, string, string]> = {
  media: ['自拍素材', 'Own footage', 'Footage sendiri'],
  assets: ['达人原片', 'Creator originals', 'Footage kreator'],
  cuts: ['成片', 'Finished cuts', 'Video jadi'],
  kb: ['知识库附件', 'Knowledge base files', 'Lampiran basis pengetahuan'],
  kol: ['合同 / 凭证', 'Contracts & proofs', 'Kontrak & bukti'],
  raw: ['TikTok 原始数据', 'TikTok raw data', 'Data mentah TikTok'],
  archive: ['长期归档', 'Cold archives', 'Arsip jangka panjang'],
  backup: ['数据库备份', 'Database backups', 'Cadangan database'],
};
const gb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${(b / 1024 ** 2).toFixed(1)} MB`);

/** 已用空间卡片（中文 / 英文 / 印尼文） */
export function usageCard(u: Usage | null, L: 'zh' | 'en' | 'id') {
  const i = L === 'en' ? 1 : L === 'id' ? 2 : 0;
  const T = {
    title: ['云存储已用空间（R2）', 'Cloud storage used (R2)', 'Penyimpanan cloud terpakai (R2)'][i],
    wait: ['正在统计，下一个整点后刷新页面再看。', 'Counting — check again after the next hour.', 'Sedang dihitung — cek lagi setelah jam berikutnya.'][i],
    free: ['每月前 10 GB 免费，超出每 GB 每月 0.015 美元；下载流量不收费。', 'First 10 GB/month free, then US$0.015 per GB-month; downloads are free.', '10 GB pertama gratis per bulan, lalu US$0.015 per GB-bulan; unduhan gratis.'][i],
    files: ['个文件', 'files', 'file'][i],
    at: ['统计于', 'Counted at', 'Dihitung'][i],
  };
  if (!u) return `<div class="card"><h2>${T.title}</h2><p class="muted">${T.wait}</p></div>`;
  const rows = Object.entries(u.by)
    .sort((a, b) => b[1].bytes - a[1].bytes)
    .map(([k, v]) => `<tr><td>${esc(Object.hasOwn(LABEL,k)?LABEL[k][i]:k)}</td><td class="muted">${esc(k)}/</td><td>${v.n.toLocaleString(numLocale())} ${T.files}</td><td><b>${gb(v.bytes)}</b></td></tr>`)
    .join('');
  const when = new Date((u.at + 7 * 3600) * 1000).toISOString().slice(0, 16).replace('T', ' ');
  return `<div class="card"><h2>${T.title}</h2><div class="kpi"><b>${gb(u.total)}</b> <span class="muted">· ${u.n.toLocaleString(numLocale())} ${T.files} · ${T.at} ${when} WIB</span></div>
<table>${rows}</table><p class="muted" style="font-size:12px">${T.free}</p></div>`;
}
