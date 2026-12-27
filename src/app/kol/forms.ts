// 表单解析。印尼盾金额沿用最小单位，付款与寄样字段保持原格式。
import { TRIGGERS, type Trigger } from '../../kol/rules';
import { KolError, type DueMode } from '../../kol/service';

// "5000000"、"5.000.000"、"5jt"、"1,5jt"、"800k" → 最小单位（×100）
export function parseIdr(v: unknown): number | null {
  let s = String(v ?? '').trim().toLowerCase().replace(/\s/g, '');
  if (!s) return null;
  let mult = 1;
  if (s.endsWith('jt')) {
    mult = 1_000_000;
    s = s.slice(0, -2).replace(',', '.');
  } else if (s.endsWith('k') || s.endsWith('rb')) {
    mult = 1_000;
    s = s.replace(/(k|rb)$/, '').replace(',', '.');
  } else {
    s = s.replace(/[.,]/g, '');
  }
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * mult * 100);
}

export function parseProducts(text: string) {
  const out: Array<{ product_id: string; commission_bp: number }> = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const [id, pct] = line.split(/[\s,，]+/);
    if (!/^\d{6,25}$/.test(id ?? '')) throw new KolError(`商品 ID 不对：${line}`);
    const p = Number(String(pct ?? '').replace('%', ''));
    if (!(p > 0 && p <= 80)) throw new KolError(`佣金比例不对：${line}`);
    out.push({ product_id: id, commission_bp: Math.round(p * 100) });
  }
  return out;
}

export function parsePayments(text: string) {
  const out: Array<{ label: string; percent_bp: number; trigger: Trigger }> = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const parts = line.split(/\s+/);
    if (parts.length < 3) throw new KolError(`付款节点格式不对：${line}`);
    const trigger = parts.pop() as Trigger;
    const pct = Number(String(parts.pop()).replace('%', ''));
    const label = parts.join(' ');
    if (!TRIGGERS.includes(trigger)) throw new KolError(`触发条件只能是 ${TRIGGERS.join(' / ')}：${line}`);
    if (!(pct > 0 && pct <= 100)) throw new KolError(`比例不对：${line}`);
    out.push({ label, percent_bp: Math.round(pct * 100), trigger });
  }
  return out;
}

// 付款节点表格行：名称、比例、进入审批的时机、付款时间（固定日期 / 签约或发布后 N 天）
export function parsePayRows(f: Record<string, unknown>) {
  const out: Array<{ label: string; percent_bp: number; trigger: Trigger; due_mode: DueMode | null; due_days: number | null; due_date: string | null }> = [];
  for (let i = 0; i < 12; i++) {
    const label = String(f[`pay_label_${i}`] ?? '').trim();
    const pctRaw = String(f[`pay_pct_${i}`] ?? '').trim();
    if (!label && !pctRaw) continue;
    const pct = Number(pctRaw.replace('%', '').replace(',', '.'));
    if (!label) throw new KolError(`第 ${i + 1} 行付款节点没填名称`);
    if (!(pct > 0 && pct <= 100)) throw new KolError(`「${label}」的比例不对`);
    const trigger = String(f[`pay_trig_${i}`] ?? '') as Trigger;
    if (!TRIGGERS.includes(trigger)) throw new KolError(`「${label}」的审批时机不对`);
    const mode = String(f[`pay_due_${i}`] ?? '') as DueMode | '';
    const dv = String(f[`pay_dv_${i}`] ?? '').trim();
    let due_mode: DueMode | null = null, due_days: number | null = null, due_date: string | null = null;
    if (mode === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dv)) throw new KolError(`「${label}」的付款日期格式是 2026-12-20`);
      due_mode = 'date';
      due_date = dv;
    } else if (mode === 'signing' || mode === 'published' || mode === 'accepted') {
      const n = Number(dv);
      if (!/^\d{1,3}$/.test(dv) || !Number.isInteger(n) || n < 0 || n > 365) throw new KolError(`「${label}」请填几天（0–365）`);
      due_mode = mode;
      due_days = n;
    } else if (dv) throw new KolError(`「${label}」先选付款时间的方式`);
    out.push({ label, percent_bp: Math.round(pct * 100), trigger, due_mode, due_days, due_date });
  }
  return out;
}

// 寄样包裹与收货表单。
export function parcelInput(f:Record<string,unknown>) {
  return {lines:String(f.lines??''),sent:String(f.sent??''),freight:String(f.freight??'')};
}

export function receiptInput(f:Record<string,unknown>) {
  return {day:String(f.received??''),note:String(f.receipt??'')};
}
