// 正式 KOL 的名单审核只有一位主管。一次审批只对应一条审批记录，不能按秒合并退回前后的两轮。
import {now,type Env,type SessionUser} from '../env';
import {inShopScope} from '../lib/db';
import {approverRoles,canOperate,type Stage} from './rules';
import {KolError,stepName,type Collab} from './service';

const stale='名单已处理或合作已变化，请刷新核对';
const role=approverRoles('list',null)[0];

function operator(user:SessionUser,c:Collab) {
  if (c.is_koc|| !inShopScope(user.shop_scope,c.shop_id)|| !canOperate(user,c.bd_user_id)) throw new KolError('没有权限');
}

// 必须紧接同一个 batch 里更新成功的唯一一行。未命中时不能留下新的意见、阶段事件或审计。
function record(env:Env,user:SessionUser,c:Collab,to:Stage,at:number,reason='') {
  return [
    env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
      SELECT ?,?,?,'stage',? WHERE changes()=1`)
      .bind(c.id,at,user.id,c.stage+' → '+to+(reason?'：'+reason:'')),
    env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,before_json,after_json)
      SELECT ?,'user',?,'kol.stage',?,?,?,? WHERE changes()=1`)
      .bind(at,String(user.id),String(c.id),c.shop_id,JSON.stringify({stage:c.stage}),JSON.stringify({stage:to})),
    env.DB.prepare('SELECT changes() AS moved'),
  ];
}

export const proposalLimit=500;
export type Proposal={round:number;note:string};

// 只关联本次名单审批。详情可能停留在上一次退回时，不能替下一轮提交。
export async function sendProposal(env:Env,user:SessionUser,c:Collab,proposal?:Proposal) {
  operator(user,c);
  const at=now(),db=env.DB;
  const note=proposal?.note.trim()??'';
  if(note.length>proposalLimit)throw new KolError('提报说明过长');
  const round=proposal?` AND COALESCE((SELECT MAX(a.id) FROM kol_approvals a
    WHERE a.collab_id=kol_collabs.id AND a.step='list'),0)=?`:'';
  const ready="id=? AND shop_id=? AND bd_user_id IS ? AND stage='draft' AND is_koc=0"+round;
  const args=[c.id,c.shop_id,c.bd_user_id,...(proposal?[proposal.round]:[])];
  const result=await db.batch<{moved:number}>([
    // 仅作废仍在草稿里的遗留待审，不碰任何已决意见或新一轮的待审。
    db.prepare(`UPDATE kol_approvals SET status='void' WHERE step='list' AND status='pending'
      AND collab_id IN (SELECT id FROM kol_collabs WHERE ${ready})`).bind(...args),
    db.prepare(`UPDATE kol_collabs SET stage='list_review',updated_at=? WHERE ${ready}`).bind(at,...args),
    db.prepare(`INSERT INTO kol_approvals(collab_id,step,role,created_at)
      SELECT ?,'list',?,? WHERE changes()=1`).bind(c.id,role,at),
    ...(note?[db.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
      SELECT a.collab_id,?,?,'proposal_note',json_object('approval_id',a.id,'note',?)
      FROM kol_approvals a WHERE changes()=1 AND a.collab_id=? AND a.step='list' AND a.status='pending'`)
      .bind(at,user.id,note,c.id)]:[]),
    ...record(env,user,c,'list_review',at),
  ]);
  return result.at(-1)?.results[0]?.moved===1;
}

export async function reviewProposal(env:Env,user:SessionUser,c:Collab,id:number,ok:boolean,comment:string):Promise<Stage> {
  if (!inShopScope(user.shop_scope,c.shop_id)|| (user.role!=='admin' && user.role!==role)) throw new KolError('没有权限');
  if (c.stage!=='list_review' || c.is_koc) throw new KolError(stale);
  if (!ok && !comment.trim()) throw new KolError('退回必须填写意见');
  const at=now(),db=env.DB,to=ok?'negotiating':'draft';
  const result=await db.batch<{moved:number}>([
    db.prepare(`UPDATE kol_approvals SET status=?,decided_by=?,comment=?,decided_at=?
      WHERE id=? AND step='list' AND status='pending' AND role=? AND collab_id=?
      AND id=(SELECT MAX(id) FROM kol_approvals WHERE collab_id=? AND step='list')
      AND EXISTS(SELECT 1 FROM kol_collabs WHERE id=? AND shop_id=? AND stage='list_review' AND is_koc=0)`)
      .bind(ok?'approved':'rejected',user.id,comment.trim()||null,at,id,role,c.id,c.id,c.id,c.shop_id),
    db.prepare('UPDATE kol_collabs SET stage=?,updated_at=? WHERE id=? AND changes()=1').bind(to,at,c.id),
    db.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
      SELECT ?,?,?,'approval',? WHERE changes()=1`)
      .bind(c.id,at,user.id,stepName('list')+(ok?'通过':'退回')+(comment.trim()?'：'+comment.trim():'')),
    db.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
      SELECT ?,'user',?,'kol.approve.list',?,?,? WHERE changes()=1`)
      .bind(at,String(user.id),String(c.id),c.shop_id,JSON.stringify({approve:ok,comment})),
    ...record(env,user,c,to,at,ok?'':comment.trim()),
    db.prepare("UPDATE kol_approvals SET status='void' WHERE changes()=1 AND collab_id=? AND status='pending' AND step='list'").bind(c.id),
  ]);
  if(result.at(-2)?.results[0]?.moved!==1)throw new KolError(stale);
  return to;
}

export async function cancelProposal(env:Env,user:SessionUser,c:Collab,reason:string) {
  if (!reason.trim()) throw new KolError('请填写取消原因');
  operator(user,c);
  const at=now(),db=env.DB;
  const result=await db.batch<{moved:number}>([
    db.prepare(`UPDATE kol_collabs SET stage='cancelled',updated_at=?
      WHERE id=? AND shop_id=? AND bd_user_id IS ? AND stage=? AND stage IN ('draft','list_review') AND is_koc=0`)
      .bind(at,c.id,c.shop_id,c.bd_user_id,c.stage),
    ...record(env,user,c,'cancelled',at,reason),
    db.prepare("UPDATE kol_approvals SET status='void' WHERE changes()=1 AND collab_id=? AND status='pending'").bind(c.id),
  ]);
  if(result.at(-2)?.results[0]?.moved!==1)throw new KolError(stale);
  c.stage='cancelled';
}
