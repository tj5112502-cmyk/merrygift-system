import type {Env,SessionUser} from '../env';
import {inShopScope} from '../lib/db';
import {canSeeKol} from './rules';
import {KolError} from './service';

// 唯一登录名由机主指定。角色或显示名相同都不能代签。D1 写入时仍核实账号和当前范围。
export const tzLogin='tobiah';
export const tzDenied='仅限 TZ 本人使用已启用且有该店权限的账号确认';
export const isTZ=(u:SessionUser)=>u.username===tzLogin&&canSeeKol(u);
export const tzAccount=`EXISTS(SELECT 1 FROM users tz WHERE tz.id=? AND tz.username='${tzLogin}' COLLATE BINARY
 AND tz.active=1 AND COALESCE(tz.role_ext,tz.role)=? AND tz.shop_scope=?
 AND EXISTS(SELECT 1 FROM shops WHERE id=? AND status='active'))`;
export function tzArgs(u:SessionUser,shop:number){
  if(!isTZ(u)||!inShopScope(u.shop_scope,shop))throw new KolError(tzDenied);
  return [u.id,u.role,u.shop_scope,shop];
}
export async function requireTZ(env:Env,u:SessionUser,shop:number){
  if(!await env.DB.prepare(`SELECT 1 WHERE ${tzAccount}`).bind(...tzArgs(u,shop)).first())throw new KolError(tzDenied);
}
