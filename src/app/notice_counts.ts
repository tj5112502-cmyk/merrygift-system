import {canReadInbox,visibleUnread} from '../kol/inbox_sync';
import type {Env,SessionUser} from '../env';
import {canSeeKol} from '../kol/rules';
import {desk} from '../kol/workdesk';
import {inShopScope} from '../lib/db';
import {canSeeTickets} from './section_access';

export const ticketTodo = "t.status IN ('open', 'doing')";
export const ticketMine=(u:SessionUser,option?:string)=>option==='1'||(option==null&&u.role==='warehouse');

// 与工单页默认口径相同，仓库默认只看本人名下，未激活的店铺不参与。
export async function ticketStats(env:Env,u:SessionUser) {
  if(!canSeeTickets(u))return null;
  const shops=(await env.DB.prepare("SELECT id FROM shops WHERE status='active'").all<{id:number}>())
    .results.filter(s=>inShopScope(u.shop_scope,s.id)).map(s=>s.id);
  if(!shops.length)return {total:0,mine:0,late:0};
  const mine=ticketMine(u);
  const row=await env.DB.prepare(`SELECT COUNT(*) total,COUNT(*) FILTER(WHERE t.assignee=?) mine,
    COUNT(*) FILTER(WHERE t.assignee=? AND t.due_at<unixepoch()) late FROM tickets t WHERE ${ticketTodo}
    AND t.shop_id IN (SELECT value FROM json_each(?)) ${mine?'AND t.assignee=?':''}`)
    .bind(u.id,u.id,JSON.stringify(shops),...(mine?[u.id]:[])).first<{total:number;mine:number;late:number}>();
  return row??{total:0,mine:0,late:0};
}
export async function ticketCount(env:Env,u:SessionUser){
  return (await ticketStats(env,u))?.total??null;
}
export async function navCounts(env:Env,u:SessionUser,part?:string,inbox=false) {
  const [people,service,unread]=await Promise.all([
    canSeeKol(u)&&part!=='service'&&part!=='inbox'?desk(env,u,{count:true,filter:'priority'}).then(x=>x.total):null,
    part==='people'||part==='inbox'?null:ticketCount(env,u),
    inbox&&canReadInbox(u)?visibleUnread(env,u):null,
  ]);
  return {people,service,...(inbox?{inbox:unread}:{})};
}
