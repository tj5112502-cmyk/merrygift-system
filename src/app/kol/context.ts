// 请求上下文、店铺范围与合作读写权限。
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../../env';
import { canOperate, seesAllCollabs } from '../../kol/rules';
import { KolError, getCollab, type Collab } from '../../kol/service';
import { inShopScope } from '../../lib/db';
import type { Lang } from '../i18n';

type Vars = { user: SessionUser | null; lang: Lang };
export type KolEnv = { Bindings: Env; Variables: Vars };
export type KolRouter = Hono<KolEnv>;

// 跳回页面并带提示；路径里的 #锚点 放到最后，否则提示参数会被当成锚点的一部分
export const back = (c: any, path: string, msg: string, err = false) => {
  const [p, hash] = path.split('#');
  return c.redirect(`${p}${p.includes('?') ? '&' : '?'}m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}${hash ? `#${hash}` : ''}`);
};
export const flashOf = (c: any) => (c.req.query('m') ? { msg: c.req.query('m') as string, err: c.req.query('err') === '1' } : undefined);

export async function visibleShops(env: Env, u: SessionUser) {
  const r = await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>();
  return r.results.filter((s) => inShopScope(u.shop_scope, s.id));
}

export function canView(u: SessionUser, c: Collab) {
  if (!inShopScope(u.shop_scope, c.shop_id)) return false;
  return seesAllCollabs(u) || c.bd_user_id === u.id;
}

export async function userNames(env: Env) {
  const r = await env.DB.prepare('SELECT id, display_name FROM users').all<{ id: number; display_name: string }>();
  return new Map(r.results.map((x) => [x.id, x.display_name]));
}

export async function loadForOp(c: any) {
  const u = c.get('user')!;
  const col = await getCollab(c.env, Number(c.req.param('id')));
  if (!canView(u, col) || !canOperate(u, col.bd_user_id)) throw new KolError('没有权限操作这个合作');
  return { u, col };
}
