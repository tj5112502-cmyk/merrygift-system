import type { Env } from '../env';
import { sha256Hex } from '../lib/crypto';
import { KolError } from './service';

type Draft={id:number;created_by:number;shop_id:number;name:string;kind:string;origin_kind:string|null;
  origin_tpl:number|null;auto_tpl:number|null;params_json:string;filters_json:string|null;followup_dm:string|null};

// 版本由这次实际确认的规则和内容决定。不同批次使用同一版本可合并分析，活动名和发送时间仍各自保存。
export async function sealBatch(env:Env,b:Draft) {
  // 先随发送端发布。SELECT * 能看到 0081 的列时才写版本，保留原有草稿并发检查。
  if (!('version_key' in b)) return;
  const origin=b.auto_tpl!=null?'auto':b.origin_kind??'picked';
  const version=await sha256Hex(JSON.stringify([b.kind,b.filters_json,b.params_json,b.followup_dm]));
  const saved=await env.DB.prepare(`UPDATE outreach_batches SET version_key=?,planned_dm=followup_dm,
    origin_kind=?,origin_tpl=COALESCE(auto_tpl,origin_tpl) WHERE id=? AND created_by=? AND shop_id=?
    AND status='draft' AND kind=? AND name=? AND params_json=? AND filters_json IS ? AND followup_dm IS ?
    AND auto_tpl IS ? AND origin_tpl IS ? AND origin_kind IS ?`)
    .bind(version,origin,b.id,b.created_by,b.shop_id,b.kind,b.name,b.params_json,b.filters_json,b.followup_dm,
      b.auto_tpl,b.origin_tpl,b.origin_kind).run();
  if(saved.meta.changes!==1) throw new KolError('批次已变化，请重新确认');
  return version;
}
