import type {Env,SessionUser} from '../env';
import {canSeeKol} from '../kol/rules';
import {desk} from '../kol/workdesk';
import {inShopScope} from '../lib/db';
import {canSeeTickets} from './section_access';

export const ticketTodo = "t.status IN ('open', 'doing')";
export const ticketMine=(u:SessionUser,option?:string)=>option==='1'||(option==null&&u.role==='warehouse');

// 与工单页默认口径相同，仓库默认只看本人名下，未激活的店铺不参与。
export async function ticketCount(env:Env,u:SessionUser) {
  if(!canSeeTickets(u))return null;
  const shops=(await env.DB.prepare("SELECT id FROM shops WHERE status='active'").all<{id:number}>())
    .results.filter(s=>inShopScope(u.shop_scope,s.id)).map(s=>s.id);
  if(!shops.length)return 0;
  const mine=ticketMine(u);
  return await env.DB.prepare(`SELECT COUNT(*) n FROM tickets t WHERE ${ticketTodo}
     AND t.shop_id IN (SELECT value FROM json_each(?)) ${mine?'AND t.assignee=?':''}`)
    .bind(JSON.stringify(shops),...(mine?[u.id]:[])).first<number>('n')??0;
}
export async function navCounts(env:Env,u:SessionUser,part?:string) {
  const [people,service]=await Promise.all([
    canSeeKol(u)&&part!=='service'?desk(env,u,{count:true,filter:'priority'}).then(x=>x.total):null,
    part==='people'?null:ticketCount(env,u),
  ]);
  return {people,service};
}
