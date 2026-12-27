// 达人直播排期与验收（规格书 KOL-17 / KOL-18）
// 排期：直播合作的每一场交付填开播 / 下播时间、播的商品、价格机制；开播前确认样品到货、商品已加车。
// 提醒（Lark）：开播前一天还没确认样品 / 加车；开播前 2 小时还没加车；下播 1 小时后还没登记实际时长。
// 验收：接口拿不到直播时长（规格书：直播间明细待开发），由 BD 登记；系统给出联盟直播订单和定向合作里的直播场数作为佐证。
import { systemName } from '../lib/system_name';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { canOperate } from './rules';
import { audit, inShopScope } from '../lib/db';
import { loadShopCtx, ttsCall } from '../lib/tts';
import { alert } from '../ops/alerts';
import { event, KolError, type Collab } from './service';

export interface LiveSlot {
  id: number;
  collab_id: number;
  seq: number;
  status: string;
  publish_url: string | null;
  live_start: number | null;
  live_end: number | null;
  live_products: string | null;
  price_note: string | null;
  sample_ok_at: number | null;
  sample_ok_by: number | null;
  cart_ok_at: number | null;
  cart_ok_by: number | null;
  actual_minutes: number | null;
  actual_note: string | null;
  actual_start:number|null;
  actual_end:number|null;
  room_id:string|null;
  live_proof:string|null;
  live_revision:string|null;
  live_recorded_by:number|null;
  live_required:number|null;
  live_checked_by:number|null;
  live_change:number|null;
  live_remedy:'makeup'|'deduct'|null;
  makeup_for:number|null;
}

export async function liveSlots(env: Env, collabId: number) {
  return (await env.DB.prepare(`SELECT * FROM kol_deliverables WHERE collab_id = ? AND kind = 'live' ORDER BY seq`).bind(collabId).all<LiveSlot>()).results;
}

export async function scheduleSlot(env: Env, user: SessionUser, c: Collab, slotId: number, f: { date: string; from: string; to: string; products: string[]; price_note: string }) {
  checkAccess(user,c);
  const s = await env.DB.prepare(`SELECT * FROM kol_deliverables WHERE id = ? AND collab_id = ? AND kind = 'live'`).bind(slotId, c.id).first<LiveSlot>();
  if (!s) throw new KolError('找不到这一场');
  if (s.actual_start) throw new KolError(disputed);
  if (s.status !== 'pending') throw new KolError('这一场已经登记发布，不能再改排期');
  const st = wibInput(f.date+'T'+f.from);
  let en = wibInput(f.date+'T'+f.to);
  if (st == null || en == null) throw new KolError('请填开播日期和时间');
  if (en <= st) en += 86400; // 跨午夜
  if (en - st > 12 * 3600) throw new KolError('一场最长 12 小时');
  const allowed: string[] = (c.products ? JSON.parse(c.products) : []).map((p: { product_id: string }) => String(p.product_id));
  const products = f.products.filter((p) => allowed.includes(p));
  if (allowed.length && !products.length) throw new KolError('请核对直播商品');
  const t = now();
  // 改了时间就重新提醒
  const update=await env.DB.prepare(`UPDATE kol_deliverables SET live_start = ?, live_end = ?, live_products = ?, price_note = ?, reminded = CASE WHEN live_start IS ? THEN reminded ELSE 0 END,
    cart_ok_at=CASE WHEN live_products=? THEN cart_ok_at END,cart_ok_by=CASE WHEN live_products=? THEN cart_ok_by END,
    updated_at = ? WHERE id = ? AND status='pending' AND actual_start IS NULL AND live_start IS ? AND live_products IS ? AND price_note IS ?
    AND EXISTS(SELECT 1 FROM kol_collabs WHERE id=? AND stage=? AND bd_user_id IS ?)`)
    .bind(st, en, JSON.stringify(products), f.price_note.trim().slice(0, 300) || null, st, JSON.stringify(products),JSON.stringify(products),t, s.id,s.live_start,s.live_products,s.price_note,c.id,c.stage,c.bd_user_id)
    .run();
  if (!update.meta.changes) throw new KolError(disputed);
  await env.DB.prepare('UPDATE kol_collabs SET live_date = (SELECT MIN(date(live_start + 25200, \'unixepoch\')) FROM kol_deliverables WHERE collab_id = ? AND live_start IS NOT NULL), updated_at = ? WHERE id = ?')
    .bind(c.id, t, c.id)
    .run();
  const when = new Date((st + 7 * 3600) * 1000).toISOString().slice(0, 16).replace('T', ' ');
  await event(env, c.id, user.id, 'live', `第 ${s.seq} 场直播排期：${when}（${Math.round((en - st) / 60)} 分钟）`);
  await audit(env, { actor_type: 'user', actor_id: user.id, action: 'kol.live.schedule', target: String(s.id), shop_id: c.shop_id, after: { st, en, products, price_note: f.price_note } });
}

export async function checkSlot(env: Env, user: SessionUser, c: Collab, slotId: number, what: 'sample' | 'cart', on: boolean) {
  checkAccess(user,c);
  const s = await env.DB.prepare(`SELECT * FROM kol_deliverables WHERE id = ? AND collab_id = ? AND kind = 'live'`).bind(slotId, c.id).first<LiveSlot>();
  if (!s) throw new KolError('找不到这一场');
  const col = what === 'sample' ? 'sample_ok' : 'cart_ok';
  const done=await env.DB.prepare(`UPDATE kol_deliverables SET ${col}_at = ?, ${col}_by = ?, updated_at = ? WHERE id = ?
    AND status='pending' AND actual_start IS NULL AND EXISTS(SELECT 1 FROM kol_collabs WHERE id=? AND stage=? AND bd_user_id IS ?)`)
    .bind(on ? now() : null, on ? user.id : null, now(), s.id,c.id,c.stage,c.bd_user_id).run();
  if (!done.meta.changes) throw new KolError(disputed);
  await event(env, c.id, user.id, 'live', `第 ${s.seq} 场：${what === 'sample' ? '样品已到' : '商品已加车'}${on ? '（已确认）' : '（取消确认）'}`);
}

const disputed='场次或凭据已变化，请刷新核对';
const badActual='请填写真实起止、场次 ID 和订单或凭据';
const checkShort='请由另一位主管确认补场，或关联已审批的扣款';
const checkAccess=(u:SessionUser,c:Collab)=>{
  if (!canOperate(u,c.bd_user_id) || !inShopScope(u.shop_scope,c.shop_id) || c.kind!=='live' ||
    !['contracted','invited','content'].includes(c.stage)) throw new KolError('没有权限');
};

function wibInput(value:string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) throw new KolError(badActual);
  const t=Date.parse(value+':00+07:00')/1000;
  if (!Number.isSafeInteger(t) || new Date((t+25200)*1000).toISOString().slice(0,16)!==value) throw new KolError(badActual);
  return t;
}
async function saveBatch(env:Env,sql:D1PreparedStatement[]) {
  try { await env.DB.batch(sql); }
  catch (e) {
    if (/NOT NULL constraint failed: kol_events\.collab_id|UNIQUE constraint failed: kol_deliverables/i.test(String(e))) throw new KolError(disputed);
    throw e;
  }
}
type LiveForm={from:string;to:string;room:string;proof:string;note:string;revision:string};
export async function recordActual(env:Env,user:SessionUser,c:Collab,slotId:number,f:LiveForm) {
  checkAccess(user,c);
  const db=env.DB,t=now();
  const s=await db.prepare(`SELECT * FROM kol_deliverables WHERE id=? AND collab_id=? AND kind='live'`).bind(slotId,c.id).first<LiveSlot>();
  if (!s || !s.live_start || s.status!=='pending' || s.live_checked_by || (s.live_revision??'')!==f.revision) throw new KolError(disputed);
  const from=wibInput(f.from),to=wibInput(f.to),room=f.room.trim(),proof=f.proof.trim(),minutes=(to-from)/60;
  if (minutes<1 || minutes>720 || to>t || from<=0 || !/^\d{8,25}$/.test(room) ||
    proof.length>300 || (proof && !/^(?:https:\/\/[^/\s]+\S*|[A-Za-z0-9][\w./-]{3,99})$/.test(proof))) throw new KolError(badActual);
  const handle=await db.prepare('SELECT handle FROM creators WHERE id=?').bind(c.creator_id).first<string>('handle');
  const orders=handle && await liveOrders(env,c.shop_id,handle,{live_start:s.live_start,live_end:s.live_end,actual_start:from,actual_end:to,room_id:room});
  if (!proof && (!orders || !orders.orders)) throw new KolError(badActual);
  const required=s.live_required??c.live_minutes??0,note=f.note.trim().slice(0,300);
  const next=crypto.randomUUID();
  const fact={slot:s.id,seq:s.seq,room,from,to,minutes,proof:proof||null,orders:orders?orders.orders:0,note,required,
    products:JSON.parse(s.live_products||'[]'),price:s.price_note,revision:next};
  await saveBatch(env,[
    db.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
      VALUES((SELECT c.id FROM kol_collabs c JOIN kol_deliverables d ON d.collab_id=c.id
        WHERE c.id=? AND c.shop_id=? AND c.bd_user_id IS ? AND c.stage=? AND c.live_minutes IS ?
        AND d.id=? AND d.status='pending' AND d.live_revision IS ? AND d.live_checked_by IS NULL AND d.live_start=?
        AND d.live_products IS ? AND d.price_note IS ?
        AND NOT EXISTS(SELECT 1 FROM kol_deliverables x JOIN kol_collabs k ON x.collab_id=k.id
          WHERE x.id<>d.id AND k.creator_id=c.creator_id AND x.kind='live' AND x.actual_start<? AND x.actual_end>?)
        AND NOT EXISTS(SELECT 1 FROM affiliate_orders a WHERE a.shop_id=c.shop_id AND a.content_id=? AND a.content_type='LIVE'
          AND COALESCE(a.creator_username,'')<>'' AND LOWER(a.creator_username)<>LOWER(?))
      ),?,?,'live_evidence',?)`)
      .bind(c.id,c.shop_id,c.bd_user_id,c.stage,c.live_minutes,s.id,s.live_revision,s.live_start,s.live_products,s.price_note,to,from,room,handle,
        t,user.id,JSON.stringify(fact)),
    db.prepare(`UPDATE kol_deliverables SET actual_start=?,actual_end=?,actual_minutes=?,room_id=?,live_proof=?,actual_note=?,
      live_required=?,live_recorded_by=?,live_revision=?,updated_at=? WHERE id=?`)
      .bind(from,to,minutes,room,proof||null,note||null,required,user.id,next,t,s.id),
    db.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
      VALUES(?,'user',?,'kol.live.actual',?,?,?)`).bind(t,String(user.id),String(s.id),c.shop_id,JSON.stringify({from,to,room,minutes,required})),
  ]);
}

export async function resolveShort(env:Env,u:SessionUser,c:Collab,id:number,revision:string,action:string,change:number,reason:string) {
  checkAccess(u,c);
  if (!['supervisor','admin'].includes(u.role) || !revision || !['makeup','deduct'].includes(action)
    || !reason.trim() || (action==='deduct' && !Number.isSafeInteger(change))) throw new KolError(checkShort);
  const db=env.DB,t=now(),makeup=action==='makeup';
  const s=await db.prepare('SELECT * FROM kol_deliverables WHERE id=? AND collab_id=?').bind(id,c.id).first<LiveSlot>();
  if (!s || !s.actual_minutes || s.actual_minutes>=(s.live_required??0) || s.live_revision!==revision ||
    s.live_recorded_by===u.id || s.live_checked_by || s.status!=='pending') throw new KolError(checkShort);
  const short=s.live_required!-s.actual_minutes;
  // 扣款只引用一次已批准、确实降低报价的变更。本操作不再扣钱，也不会发起外部支付。
  const sql=[db.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text)
    VALUES((SELECT c.id FROM kol_collabs c JOIN kol_deliverables d ON c.id=d.collab_id
      WHERE c.id=? AND c.shop_id=? AND c.stage=? AND d.id=? AND d.status='pending' AND d.live_revision=?
        AND d.live_recorded_by<>? AND d.live_checked_by IS NULL AND d.actual_minutes<d.live_required
        AND NOT EXISTS(SELECT 1 FROM kol_changes ch WHERE ch.collab_id=c.id AND ch.status='pending')
        AND (?=1 OR EXISTS(SELECT 1 FROM kol_changes ch WHERE ch.id=? AND ch.collab_id=c.id AND ch.kind='quote'
          AND ch.status='approved' AND CAST(ch.old_value AS INTEGER)>ch.new_quote_minor AND ch.new_quote_minor=c.quote_minor
          AND ch.created_at>=d.actual_start))
      ),?,?,'live_resolution',?)`).bind(c.id,c.shop_id,c.stage,s.id,revision,u.id,Number(makeup),makeup?null:change,t,u.id,
        JSON.stringify({slot:s.id,short,action,change:makeup?null:change,reason:reason.trim().slice(0,300)})),
    db.prepare(`UPDATE kol_deliverables SET live_checked_by=?,live_remedy=?,live_change=?,live_revision=?,updated_at=? WHERE id=?`)
      .bind(u.id,action,makeup?null:change,crypto.randomUUID(),t,s.id)];
  if (makeup) sql.push(db.prepare(`INSERT INTO kol_deliverables(collab_id,seq,kind,makeup_for,live_required,live_products,price_note,created_at,updated_at)
    SELECT ?,MAX(seq)+1,'live',?,?,?,?,?,? FROM kol_deliverables WHERE collab_id=?`)
    .bind(c.id,s.id,short,s.live_products,s.price_note,t,t,c.id));
  await saveBatch(env,sql);
}

/** 订单仅匹配同店、同达人、同场次、实际起止区间。多 SKU 同单算一次，冲突场次排除。 */
export async function liveOrders(env:Env,shopId:number,handle:string,s:Pick<LiveSlot,'live_start'|'live_end'|'actual_start'|'actual_end'|'room_id'>) {
  if (!s.actual_start || !s.actual_end || !s.room_id) return null;
  return env.DB.prepare(`SELECT COUNT(*) AS orders,SUM(IFNULL(o.total_minor,0)) AS gmv,COUNT(DISTINCT a.content_id) AS rooms
    FROM (SELECT DISTINCT shop_id,order_id,content_id FROM affiliate_orders
      WHERE shop_id=? AND content_type='LIVE' AND content_id=? AND LOWER(creator_username)=LOWER(?)) a
    JOIN orders o ON o.shop_id=a.shop_id AND o.order_id=a.order_id
    WHERE o.order_type='sale' AND o.create_time>=? AND o.create_time<? AND (IFNULL(o.content_id,'')='' OR o.content_id=a.content_id)
      AND IFNULL(o.channel,'') NOT IN ('creator_video','own_live','own_video')
      AND NOT EXISTS(SELECT 1 FROM affiliate_orders x WHERE x.shop_id=o.shop_id AND x.order_id=o.order_id AND
        (x.content_type='VIDEO' OR (IFNULL(x.content_id,'')<>'' AND x.content_id<>a.content_id)))`)
    .bind(shopId,s.room_id,handle,s.actual_start,s.actual_end).first<{orders:number;gmv:number|null;rooms:number}>();
}

/** 验收佐证：定向合作里这个达人每个商品的直播场数（TikTok 统计，缓存 1 小时） */
export type LiveCount = { product_id: string; title: string; live: number; video: number };
export async function targetLiveCounts(env: Env, c: Collab, openId: string | null): Promise<LiveCount[] | null> {
  if (!c.target_collab_id || !openId) return null;
  const key = `tc_live:${c.target_collab_id}:${openId}`;
  const hit = await env.DB.prepare('SELECT body, at FROM api_cache WHERE key = ?').bind(key).first<{ body: string; at: number }>();
  if (hit && now() - hit.at < 3600) return JSON.parse(hit.body) as Array<{ product_id: string; title: string; live: number; video: number }>;
  try {
    const ctx = await loadShopCtx(env, c.shop_id);
    const d = await ttsCall<any>(env, ctx, '/affiliate_seller/202608/target_collaborations/creator_promotion_details/query', {
      method: 'POST',
      body: { creator_user_open_id: openId, invitation_group_id: c.target_collab_id },
    });
    const list = ((d?.data ?? d)?.product_details ?? []).map((p: any) => ({
      product_id: String(p.product_base_info?.product_id ?? ''),
      title: String(p.product_base_info?.title ?? ''),
      live: Number(p.live_count) || 0,
      video: Number(p.video_count) || 0,
    }));
    await env.DB.prepare('INSERT OR REPLACE INTO api_cache (key, body, at) VALUES (?, ?, ?)').bind(key, JSON.stringify(list), now()).run();
    return list;
  } catch {
    return hit ? JSON.parse(hit.body) : null;
  }
}

/** 每 10 分钟：开播前一天 / 前 2 小时 / 播后跟进提醒（每场每种只提醒一次） */
export async function liveReminders(env: Env) {
  const t = now();
  const rows = (
    await env.DB.prepare(
      `SELECT d.*, k.shop_id, k.bd_user_id, cr.handle, us.display_name AS bd FROM kol_deliverables d JOIN kol_collabs k ON k.id = d.collab_id JOIN creators cr ON cr.id = k.creator_id
         LEFT JOIN users us ON us.id = k.bd_user_id
        WHERE d.kind = 'live' AND d.status = 'pending' AND d.live_start IS NOT NULL AND k.stage NOT IN ('closed', 'cancelled', 'rejected')
          AND d.live_start BETWEEN ? AND ?`,
    )
      .bind(t - 2 * 86400, t + 86400)
      .all<LiveSlot & { reminded: number; shop_id: number; handle: string; bd: string | null }>()
  ).results;
  for (const d of rows) {
    const when = new Date((d.live_start! + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
    const who = `@${d.handle} 第 ${d.seq} 场（${when}，BD ${d.bd ?? '未分配'}，合作 #${d.collab_id}）`;
    let flag = 0;
    let text = '';
    if (!(d.reminded & 1) && d.live_start! - t <= 86400 && d.live_start! > t && (!d.sample_ok_at || !d.cart_ok_at)) {
      flag = 1;
      text = `明天开播，还没确认：${[!d.sample_ok_at ? '样品到货' : '', !d.cart_ok_at ? '商品已加车' : ''].filter(Boolean).join('、')} —— ${who}`;
    } else if (!(d.reminded & 2) && d.live_start! - t <= 7200 && d.live_start! > t && !d.cart_ok_at) {
      flag = 2;
      text = `2 小时内开播，商品还没确认加车 —— ${who}`;
    } else if (!(d.reminded & 4) && t > (d.live_end ?? d.live_start! + 4 * 3600) + 3600 && d.actual_minutes == null) {
      flag = 4;
      text = `直播已结束，请跟进：登记实际时长、贴直播链接 —— ${who}`;
    }
    if (!flag) continue;
    await alert(env, `kol-live-${d.id}-${flag}`, `【${systemName.zh} 达人直播】${text}`);
    await env.DB.prepare('UPDATE kol_deliverables SET reminded = reminded | ? WHERE id = ?').bind(flag, d.id).run();
  }
}
