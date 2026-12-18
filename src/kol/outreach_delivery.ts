// 网络写操作前在 D1 独占领取。中断或不确定的结果只交给人核实，绝不靠过期时间重发。
import { now, type Env, type SessionUser } from '../env';
import { audit, inShopScope } from '../lib/db';
import { TtsError } from '../lib/tts';
import { KolError } from './service';

export const parts = { open: 0, invite: 0, text: 1, product: 2, card: 4 };
type Part = keyof typeof parts;
export interface Delivery {
  open_id: string; handle: string; nickname: string | null; sent_parts: number; ref_id: string | null;
  attempt: string; part: Part; status: string;
}

export async function recoverInterrupted(env: Env) {
  await env.DB.prepare(`UPDATE outreach_items SET status='unknown', reason=NULL
    WHERE status='sending' AND claimed_at < ?`).bind(now() - 16 * 60).run();
}

// 已确认的队列可能跨天或中途暂停。每次领取、发送私信的下一步时复核当前店铺与确认人的有效权限。
const authorized=`EXISTS(SELECT 1 FROM users u JOIN shops s ON s.id=b.shop_id AND s.status='active'
  WHERE u.id=b.confirmed_by AND u.active=1
  AND (u.shop_scope='*' OR instr(','||replace(u.shop_scope,' ','')||',',','||b.shop_id||',')>0)
  AND (COALESCE(u.role_ext,u.role) IN ('supervisor','admin')
    OR (b.auto_tpl IS NULL AND COALESCE(u.role_ext,u.role)='bd')))
  AND (b.auto_tpl IS NULL OR NOT EXISTS (SELECT 1 FROM settings WHERE key='outreach_auto_paused' AND value='1'))`;

// 确认时预留名额，出队时扣除当天实际发送、结果未知及其他在途申请，保证降额和跨日补发不超限。
const inviteLimit=`(SELECT CASE WHEN a.auto_tpl IS NULL THEN 50 ELSE
  MAX(0,MIN(50,COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE key='outreach_auto_daily_cap'),500)
    -(SELECT COUNT(*) FROM outreach_items i JOIN outreach_batches x ON x.id=i.batch_id
      WHERE x.shop_id=a.shop_id AND x.kind='invite' AND x.auto_tpl IS NOT NULL
        AND (i.status='sending' OR (i.status IN ('sent','unknown') AND (i.sent_at>=?6 OR i.claimed_at>=?6))))))
  END FROM outreach_batches a WHERE a.id=?1)`;

// 一个批次同时只跑一组；用 UPDATE RETURNING 的实际领取结果发，不使用旧 SELECT 的结果。
export async function claim(env: Env, batchId: number, kind: 'invite' | 'dm', cap = 0) {
  const t = now();
  const day = Math.floor((t + 25200) / 86400) * 86400 - 25200;
  const group = kind === 'invite'
    ? `AND level IS (SELECT level FROM outreach_items WHERE batch_id=?1 AND status='pending' ORDER BY rowid LIMIT 1)` : '';
  const quota = kind === 'dm' ? `AND (sent_parts>0 OR
    (SELECT COUNT(*) FROM outreach_items i JOIN outreach_batches x ON x.id=i.batch_id
     WHERE x.kind='dm' AND x.shop_id=b.shop_id AND
       (((i.status='sent' OR (i.status='skipped' AND i.sent_parts>0)) AND i.sent_at>=?6) OR (i.status IN ('sending','unknown','partial','pending') AND i.claimed_at>=?6 AND (i.status!='pending' OR i.sent_parts>0)))) < ?7)` : '';
  const rows = await env.DB.prepare(`UPDATE outreach_items SET status='sending', attempt=?2, claimed_at=?3, part=?4, reason=NULL
    WHERE batch_id=?1 AND status='pending'
    AND EXISTS (SELECT 1 FROM outreach_batches b WHERE b.id=?1 AND b.status='running' AND b.kind=?5
      AND NOT EXISTS (SELECT 1 FROM outreach_items WHERE batch_id=?1 AND status='sending')
      AND ${authorized} ${quota})
    AND rowid IN (SELECT rowid FROM outreach_items WHERE batch_id=?1 AND status='pending' ${group}
       ORDER BY rowid LIMIT ${kind === 'invite' ? inviteLimit : 1})
    RETURNING open_id, handle, nickname, sent_parts, ref_id, attempt, part, status`)
    .bind(batchId, crypto.randomUUID(), t, kind === 'dm' ? 'open' : 'invite', kind, day, ...(kind === 'dm' ? [cap] : []))
    .all<Delivery>();
  return rows.results;
}

export async function checkpoint(env: Env, batch: number, row: Delivery, part: Part, ref: string | null, mask: number) {
  const r = await env.DB.prepare(`UPDATE outreach_items SET part=?, ref_id=?, sent_parts=?, claimed_at=?
    WHERE batch_id=? AND open_id=? AND attempt=? AND status='sending'
      AND EXISTS (SELECT 1 FROM outreach_batches b WHERE id=? AND status='running' AND ${authorized})`)
    .bind(part, ref, mask, now(), batch, row.open_id, row.attempt, batch).run();
  if (!r.meta.changes) return false;
  Object.assign(row, { part, ref_id: ref, sent_parts: mask });
  return true;
}

export async function settle(env: Env, batch: number, rows: Delivery[], status: 'pending'|'sent'|'failed'|'skipped'|'unknown'|'partial',
  reason: string | null = null, ref?: string) {
  if (!rows.length) return;
  await env.DB.batch(rows.map(row => env.DB.prepare(`UPDATE outreach_items SET status=?, reason=?, ref_id=?, sent_parts=?, sent_at=?
    WHERE batch_id=? AND open_id=? AND attempt=? AND status='sending'`)
    .bind(status, reason, ref ?? row.ref_id, row.sent_parts, status === 'pending' ? null : now(), batch, row.open_id, row.attempt)));
}

export function uncertain(error: unknown) {
  return !(error instanceof KolError) && (!(error instanceof TtsError) || !(error.code > 0) || (error.httpStatus ?? 0) >= 500);
}

// 配套批次、收件人和回链一次提交。只从数据库中的已确认父批次读取文案和名单。
export async function finishBatch(env: Env, id: number) {
  const t = now();
  const [, child, , , result] = await env.DB.batch([
    env.DB.prepare(`UPDATE outreach_batches SET status='done', finished_at=? WHERE id=? AND status='running'
       AND NOT EXISTS (SELECT 1 FROM outreach_items WHERE batch_id=? AND status IN ('pending','sending','unknown','partial'))`).bind(t,id,id),
    env.DB.prepare(`INSERT INTO outreach_batches (shop_id,kind,name,filters_json,params_json,status,created_by,created_at,confirmed_by,confirmed_at,auto_tpl,source_invite)
      SELECT shop_id,'dm',substr('配套私信 · #'||id||' '||name,1,80),COALESCE(filters_json,'{}'),
        json_object('template',followup_dm,'invite_from',id),'running',confirmed_by,?,confirmed_by,?,auto_tpl,id
      FROM outreach_batches b WHERE id=? AND kind='invite' AND status='done' AND confirmed_by IS NOT NULL
       AND followup_batch IS NULL AND length(trim(followup_dm))>0
       AND EXISTS (SELECT 1 FROM outreach_items WHERE batch_id=b.id AND status='sent')`).bind(t,t,id),
    env.DB.prepare(`INSERT INTO outreach_items (batch_id,open_id,handle,nickname,followers,gmv,level)
      SELECT d.id,i.open_id,i.handle,i.nickname,i.followers,i.gmv,i.level FROM outreach_items i
       JOIN outreach_batches d ON d.source_invite=i.batch_id JOIN outreach_batches b ON b.id=i.batch_id
      WHERE i.batch_id=? AND i.status='sent' AND b.followup_batch IS NULL`).bind(id),
    env.DB.prepare(`UPDATE outreach_batches SET followup_batch=COALESCE((SELECT id FROM outreach_batches WHERE source_invite=?),0)
       WHERE id=? AND kind='invite' AND status='done' AND confirmed_by IS NOT NULL AND followup_batch IS NULL AND length(trim(followup_dm))>0`).bind(id,id),
    env.DB.prepare('SELECT shop_id, confirmed_by, followup_batch FROM outreach_batches WHERE id=?').bind(id),
  ]);
  const parent = result.results[0] as {shop_id: number; confirmed_by: number; followup_batch: number | null} | undefined;
  if (parent && child.meta.changes) await audit(env, {actor_type:'system',actor_id:parent.confirmed_by,action:'kol.outreach.dm.followup',
    target:String(parent.followup_batch),shop_id:parent.shop_id,after:{invite_batch:id}});
  return parent?.followup_batch || null;
}

// 先在平台核实具体一步。带上本次领取码，防止旧页面覆盖后续结果。
export async function reconcile(env: Env, u: SessionUser, id: number, openId: string, token: string, action: string, ref: string) {
  const row = await env.DB.prepare(`SELECT i.*, b.shop_id,b.created_by,b.kind,b.status batch_status FROM outreach_items i JOIN outreach_batches b ON b.id=i.batch_id
    WHERE i.batch_id=? AND i.open_id=? AND i.attempt=? AND i.status IN ('unknown','partial') AND b.status IN ('running','cancelled')`)
    .bind(id,openId,token).first<Delivery & {shop_id:number;created_by:number;kind:string;batch_status:string}>();
  if (!row || !inShopScope(u.shop_scope, row.shop_id) || !(['admin','supervisor'].includes(u.role) || (u.role === 'bd' && row.created_by === u.id)))
    throw new KolError('无权操作');
  const cancelled=row.batch_status==='cancelled';
  if (cancelled && action==='retry') throw new KolError('请核对发送结果');
  if (!['sent','retry','stop'].includes(action) || (action==='sent' && (row.status==='partial' || row.part==='open')))
    throw new KolError('请核对发送结果');
  if (action==='sent' && row.kind==='invite' && !/^\d{6,30}$/.test(ref)) throw new KolError('邀约 ID 格式不对');
  const mask = row.sent_parts | (action==='sent' ? parts[row.part] : 0);
  // 停止的批次只校正事实，绝不恢复发送或创建配套私信。
  const status = action==='stop' ? 'skipped' : action==='sent' && (row.kind==='invite'||cancelled) ? 'sent' : 'pending';
  const r = await env.DB.prepare(`UPDATE outreach_items SET status=?, sent_parts=?, ref_id=?, sent_at=?, reason=NULL
    WHERE batch_id=? AND open_id=? AND attempt=? AND status=? AND EXISTS (SELECT 1 FROM outreach_batches WHERE id=? AND status=?)`)
    .bind(status,mask,status==='sent'&&row.kind==='invite'?ref:row.ref_id,status==='pending'?null:now(),
      id,openId,token,row.status,id,row.batch_status).run();
  if (!r.meta.changes) throw new KolError('请核对发送结果');
  await audit(env,{actor_type:'user',actor_id:u.id,action:'kol.outreach.reconcile',target:String(id),shop_id:row.shop_id,
    after:{openId,part:row.part,action,mask,cancelled}});
}
