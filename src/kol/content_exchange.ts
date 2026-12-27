import {now,type SessionUser,type Env} from '../env';
import {inShopScope} from '../lib/db';
import {canOperate} from './rules';
import {KolError,type Collab} from './service';
import {careShop} from './care_query';

export const channels=['whatsapp','email','tiktok','lark','other'] as const;
type Channel=typeof channels[number];
export type Exchange={via:Channel;at:number;products?:string[];resolution?:string};
export type Feedback={via:Channel;at:number;by:number;reply:string|null};
export interface Handoff {
  via?:unknown; sent_at?:unknown; confirm?:unknown; resolution?:unknown;
  brief_id?:unknown; script_id?:unknown; reply?:unknown; response?:unknown;
}
export const requireExchange='请核对交接渠道、实际时间、本版依据和修改说明';
export const requireBrief='请先把 Brief 和带货商品发给达人并登记';
export const requireFeedback='请先登记这版修改意见已转达给达人';
export const external=(c:Pick<Collab,'kind'|'is_koc'|'content_flow'>)=>!!c.content_flow&&!c.is_koc&&c.kind==='video';

export function channelTime(f:Handoff,after:number) {
  const via=channels.find(x=>x===f.via),value=typeof f.sent_at==='string'?f.sent_at:'';
  const at=/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)?Date.parse(value+':00+07:00')/1000:NaN;
  if(f.confirm!=='1'||!via||!Number.isInteger(at)||at>now()||at<Math.floor(after/60)*60||
    new Date((at+25200)*1000).toISOString().slice(0,16)!==value)throw new KolError(requireExchange);
  return {via,at};
}
export function confirmedProducts(raw?:string|null):string[] {
  let list:unknown;
  try {list=JSON.parse(raw||'[]');} catch {return [];}
  return Array.isArray(list)&&list.length&&list.every(x=>typeof x?.product_id==='string'&&/^\d{6,25}$/.test(x.product_id))
    ?list.map(x=>x.product_id):[];
}
export function noteText(value:unknown) {
  if(typeof value!=='string'||!value.trim()||value.length>1000)throw new KolError(requireExchange);
  return value.trim();
}

// 操作在单条语句中复核当前执行人和角色。仅代录业务事实，不向平台或达人发送任何消息。
export const currentActor=`EXISTS(SELECT 1 FROM users actor JOIN shops sh ON sh.id=c.shop_id AND sh.status='active'
    WHERE actor.id=? AND actor.active=1 AND COALESCE(actor.role_ext,actor.role)=? AND actor.shop_scope=?
      AND ${careShop('actor','c.shop_id')})`;
export const asActor=(u:SessionUser)=>[u.id,u.role,u.shop_scope];

export async function sendFeedback(env:Env,u:SessionUser,c:Collab,version:number,f:Handoff) {
  if(!external(c)||!inShopScope(u.shop_scope,c.shop_id)||!canOperate(u,c.bd_user_id)||c.stage!=='content'||
     !Number.isSafeInteger(version)||version<1)throw new KolError('没有权限');
  const reply=f.response==='waiting'?null:noteText(f.reply);
  if(!['waiting','received'].includes(String(f.response))||typeof f.response!=='string'||
    (reply===null&&f.reply!=null&&String(f.reply).trim()))throw new KolError(requireExchange);
  const {via,at}=channelTime(f,0);
  const record:Feedback={via,at,reply,by:u.id};
  try{
    await env.DB.batch([
      env.DB.prepare(`UPDATE kol_versions AS v SET feedback=?
        WHERE v.id=? AND v.collab_id=? AND v.kind IN ('draft','script') AND v.status='rejected'
          AND v.feedback IS NULL AND v.exchange IS NOT NULL
          AND EXISTS(SELECT 1 FROM kol_approvals a WHERE a.collab_id=v.collab_id AND a.step=v.kind AND a.ref_id=v.id
            AND a.status='rejected' AND a.decided_at< ?+60)
          AND NOT EXISTS(SELECT 1 FROM kol_versions n WHERE n.collab_id=v.collab_id AND n.kind=v.kind
            AND n.delivery_seq=v.delivery_seq AND n.id>v.id)
          AND EXISTS(SELECT 1 FROM kol_collabs c JOIN kol_deliverables d ON d.collab_id=c.id
            WHERE c.id=v.collab_id AND c.content_flow=1 AND c.kind='video' AND c.is_koc=0 AND c.stage='content'
            AND d.seq=v.delivery_seq AND d.status='pending' AND c.shop_id=? AND c.bd_user_id IS ?
            AND ${currentActor})`)
        .bind(JSON.stringify(record),version,c.id,at,c.shop_id,c.bd_user_id,...asActor(u)),
      env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
        VALUES(CASE WHEN changes()=1 THEN ? END,unixepoch(),?,'content_feedback',?)`)
        .bind(c.id,u.id,String(version)),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
        VALUES(unixepoch(),'user',?,'kol.content.feedback',?,?,?)`)
        .bind(String(u.id),String(c.id),c.shop_id,JSON.stringify({version,via,at,replied:!!reply})),
    ]);
  }catch{throw new KolError(requireExchange);}
}
