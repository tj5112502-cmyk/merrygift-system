// 付款台账随 0068 启用。归档视图到 0078 才有，之前也要在同一事务核对付款与结案。
import type { Env } from '../env';
import { KolError } from './service';

export type Agreement={raw:number;rights:string[];note:string;key:string};
export type ArchiveRow={id:number;archive_key:string|null;agreement:string|null;originals:number;covered:number;raw_waived:number;rights_waived:number;
  disputed:number;unsettled:number;changing:number;proof:number};
export const archiveState=(env:Env,id:number)=>env.DB.prepare('SELECT * FROM kol_close_state WHERE id=?').bind(id).first<ArchiveRow>();
export const stale='归档条件或合作进度已变化，请刷新核对';

export async function commitClosure(env:Env,sql:D1PreparedStatement[]) {
  try { await env.DB.batch(sql); }
  catch(e) {
    if (/NOT NULL constraint failed: kol_events.collab_id|UNIQUE constraint failed: (kol_assets|index 'kol_archive_waiver')|closure unresolved|verified original/i.test(String(e))) throw new KolError(stale);
    throw e;
  }
}

export type CloseNeed={reason:'refresh'|'issue'|'settlement'|'change'|'file'|'rights'|'balance'|'publish'|'payment'|'code'|'rating';text:string;missingFiles?:number};

export function archiveNeeds(v:ArchiveRow|null,lang:'zh'|'en'|'id'):CloseNeed[] {
  if (!v) return [{reason:'refresh',text:stale}];
  const out:CloseNeed[]=[],at=lang==='zh'?0:lang==='en'?1:2;
  const a:Agreement|null=v.agreement && JSON.parse(v.agreement);
  if (v.disputed) out.push({reason:'issue',text:['重大问题待处理','Major issue unresolved','Masalah penting belum selesai'][at]});
  if (v.unsettled) out.push({reason:'settlement',text:['结算调整待复核','Adjustment awaiting review','Penyesuaian menunggu verifikasi'][at]});
  if (v.changing) out.push({reason:'change',text:['变更待审批','Pending amendment','Perubahan menunggu persetujuan'][at]});
  if (a && a.raw>v.originals && !v.raw_waived) out.push({reason:'file',missingFiles:a.raw-v.originals,text:['约定原片未齐','Missing agreed originals','Berkas asli belum lengkap'][at]});
  if (a?.rights.length && v.covered<Math.max(a.raw,1) && !v.proof && !v.rights_waived) out.push({reason:'rights',text:['授权证明待核实','Verify evidence of rights','Verifikasi bukti izin'][at]});
  return out;
}

export function archiveBlockers(v:ArchiveRow|null,lang:'zh'|'en'|'id'='zh') {
  return archiveNeeds(v,lang).map(item=>item.text);
}
