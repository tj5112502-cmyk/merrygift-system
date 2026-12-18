import type { Env } from '../env';
import { sha256Hex, toHex } from '../lib/crypto';
import { KolError } from './service';

export type ProofCheck = {sql:string; args:(number|string)[]; incomplete:boolean};

// 一次操作只建一份只读索引。全库比对有原件的旧付款和被换下的旧版本，
// 允许原节点补件。无原件、无已知指纹的历史实付在所属合作单上单独核账。
export async function compareLegacy(env:Env,collab:number,except:number,bytes:number,digest:string,
  conflict:string,ledger=true):Promise<ProofCheck> {
  const query=`SELECT proof_key FROM kol_payments WHERE id<>?
    AND (proof_key IS NOT NULL OR (status='paid' AND collab_id=?))
    ${ledger?`AND proof_digest IS NULL
      UNION SELECT proof_key FROM kol_events WHERE payment_id IS NOT ? AND proof_key IS NOT NULL AND proof_digest IS NULL`:''}`;
  const args=ledger?[except,collab,except]:[except,collab];
  const rows=await env.DB.prepare(query).bind(...args).all<{proof_key:string|null}>();
  const keys=new Set(rows.results.map(r=>r.proof_key));
  // 在外部取证后，由写事务再次验证每个旧引用都在这次核对范围内。新凭证另有摘要和流水约束。
  const check:ProofCheck={
    sql:` AND NOT EXISTS (${query} EXCEPT SELECT value FROM json_each(?))`,
    args:[...args,JSON.stringify([...keys])],incomplete:keys.delete(null),
  };
  const bucket=env.RAW;
  const verify=async (key:string,meta?:R2Object|null) => {
    if (meta===null || meta?.size===0) {check.incomplete=true;return;}
    if (meta && meta.size!==bytes) return;
    const known=meta?.checksums?.sha256;
    if (known) {
      if (toHex(known)===digest) throw new KolError(conflict);
      return;
    }
    const obj=await bucket.get(key);
    if (!obj || !obj.size) {check.incomplete=true;return;}
    if (obj.size!==bytes) {await obj.body?.cancel();return;}
    if (await sha256Hex(await obj.arrayBuffer())===digest) throw new KolError(conflict);
  };
  try {
    // 旧原件较多时一次列出一页元数据。只读取长度相同且 R2 未提供摘要的文件，逐个释放。
    const listed=new Set([...keys].filter(k=>k?.startsWith('kol/')));
    if (listed.size>24 && bucket.list) {
      let cursor:string|undefined;
      do {
        const page=await bucket.list({prefix:'kol/',cursor});
        for (const meta of page.objects) {
          if (listed.delete(meta.key)) { keys.delete(meta.key);await verify(meta.key,meta); }
        }
        cursor=page.truncated?page.cursor:undefined;
      } while(cursor && listed.size);
      if (listed.size) check.incomplete=true;
      for (const k of listed) keys.delete(k);
    }
    for (const key of keys) {
      if (!key) {check.incomplete=true;continue;}
      await verify(key,bucket.head?await bucket.head(key):undefined);
    }
  } catch (e) {
    if (e instanceof KolError) throw e;
    throw new KolError('历史凭证读取失败，请稍后重新核账');
  }
  return check;
}

export function requireHistoryReview(check:ProofCheck,note:string,verified:boolean) {
  if (check.incomplete && (!verified || !note.trim()))
    throw new KolError('历史凭证不完整，请另核银行流水，勾选已核账并填写核账依据');
}
