// 管理员历史档案。只新增，不能借导入更改已有合作、付款、授权或视频归属。
import { now, type Env, type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { sha256Hex } from '../lib/crypto';
import { BASE_DAYS, collectUrlOf, videoIdOf } from '../hub/video_watch';
import { normHandle } from './service';

export type HistoryRow = {
  row: number; handle: string; open_id?: string; bd?: string; external_id?: string;
  kind?: 'video'|'koc'|'live'; purpose?: 'seeding'|'sales'; sow?: string; note?: string;
  price?: number|null; status:'accepted'|'rejected'; publish_url?: string|null;
  published_day?: string|null; confirm_day: string;
};
export type HistoryPage = {shop_id:number; project_id?:number|null; batch:string; rows:HistoryRow[]};
type Match = {id:number;handle:string;open_id:string|null};
type Deal = {id:number; creator_id:number; kind:string; is_koc:number; project_id:number|null; created_at:number;
  publish_url:string|null; quote_note:string|null; history_key:string|null};
type Track = {id:number; kind:string|null;source:string;collab_id:number|null;shop_id:number|null;video_id:string;account:string|null};
type Result = 'ready'|'invalid'|'identity'|'exists'|'conflict'|'duplicate'|'bd'|'added';
type Item = {r:HistoryRow; handle:string; key:string; kind:string; koc:boolean; creator:number|null; bd:number|null; vid:string|null;
  track:number|null; conf:number; pub:number|null; amount:number|null; result:Result; collab?:number};
const day = (s:string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return 0;
  const time = Date.parse(s+'T12:00:00+07:00');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10)===s ? time/1000 : 0;
};

export async function historyPreview(env:Env,u:SessionUser,input:HistoryPage) {
  const {shop_id:shop,project_id:project=null,batch,rows}=input;
  if (u.role!=='admin' || !inShopScope(u.shop_scope,shop) || !Number.isSafeInteger(shop)
    || !/^[\w-]{3,40}$/.test(batch) || !Array.isArray(rows) || !rows.length || rows.length>30
    || rows.some(r=>!r || !Number.isSafeInteger(r.row) || r.row<=0) || new Set(rows.map(r=>r.row)).size!==rows.length) throw new Error('invalid');
  const handles = JSON.stringify(rows.map(r=>normHandle(String(r.handle??''))));
  const vids = JSON.stringify(rows.map(r=>videoIdOf(String(r.publish_url??''))).filter(Boolean));
  const [scope,users,creators,deals,tracks] = await env.DB.batch<Record<string,unknown>>([
    env.DB.prepare(`SELECT id FROM shops WHERE id=? AND status='active' AND (? IS NULL OR EXISTS (
      SELECT 1 FROM kol_projects WHERE id=? AND (shop_id IS NULL OR shop_id=shops.id)))`).bind(shop,project,project),
    env.DB.prepare("SELECT id,username,display_name,shop_scope FROM users WHERE active=1 AND COALESCE(role_ext,role)='bd'"),
    env.DB.prepare(`SELECT id,handle,open_id FROM creators WHERE handle IN (SELECT value FROM json_each(?))
      OR open_id IN (SELECT value FROM json_each(?))`).bind(handles,JSON.stringify(rows.map(r=>r.open_id).filter(Boolean))),
    env.DB.prepare(`SELECT id,creator_id,kind,is_koc,project_id,created_at,publish_url,quote_note,history_key FROM kol_collabs
      WHERE shop_id=? AND creator_id IN (SELECT id FROM creators WHERE handle IN (SELECT value FROM json_each(?))) ORDER BY id`).bind(shop,handles),
    env.DB.prepare(`SELECT id,COALESCE(account,creator_handle) account,video_id,shop_id,collab_id,kind,source FROM video_tracks
      WHERE video_id IN (SELECT value FROM json_each(?))`).bind(vids),
  ]);
  if (!scope.results.length) throw new Error('invalid');
  const tag = `[导入:${batch}]`;
  const people = creators.results as Match[];
  const items:Item[]=[];
  const seen = new Set<string>();
  for (const r of rows) {
    const handle = normHandle(String(r.handle??''));
    const creator = people.find(p=>p.handle===handle);
    const name = String(r.bd??'').trim().toLowerCase();
    const bd = users.results.filter(x => inShopScope(String(x.shop_scope),shop) &&
      [String(x.username).toLowerCase(),String(x.display_name).toLowerCase()].includes(name));
    const kind = r.kind==='live' ? 'live' : 'video';
    const koc = r.kind==='koc';
    const conf = day(r.confirm_day);
    const pub = r.published_day ? day(r.published_day) : null;
    const amount = r.price == null ? null : Math.round(r.price*100);
    const link = r.publish_url ? /^https:\/\/(?:www\.|m\.)?tiktok\.com\/@([\w.]+)\/video\/(\d{8,25})\/?(?:[?#].*)?$/i.exec(r.publish_url) : null;
    const vid = link?.[2] ?? null;
    const ref = String(r.external_id??'').trim();
    const key = await sha256Hex(JSON.stringify(vid ? ['video',vid] : ref ? ['document',shop,ref] :
      ['date',shop,project,handle,kind,koc,conf]));
    const item:Item = {r,handle,key,kind,koc,conf,pub,amount,creator:creator?.id??null,bd:bd.length===1?Number(bd[0].id):null,vid,track:null,result:'ready'};
    items.push(item);
    if (!/^[\w.]{2,40}$/.test(handle) || !conf || (r.published_day && !pub) || !['accepted','rejected'].includes(r.status)
      || !['video','koc','live'].includes(r.kind??'video') || (r.publish_url && (!vid || kind!=='video'))
      || (r.price!=null && (typeof r.price!=='number' || !Number.isSafeInteger(amount) || r.price<0 || (koc && r.price>0)))
      || (ref && !/^[\w./-]{1,100}$/.test(ref)) || (r.open_id && !/^[\w-]{1,128}$/.test(r.open_id))) {
      item.result='invalid'; continue;
    }
    if (seen.has(key)) { item.result='duplicate'; continue; }
    seen.add(key);
    if ((link && link[1].toLowerCase()!==handle) || (r.open_id && ((creator?.open_id && creator.open_id!==r.open_id)
      || people.some(x => x.open_id===r.open_id && x.handle!==handle) || rows.some(x=>x.open_id===r.open_id && normHandle(String(x.handle))!==handle)))) {
      item.result='identity'; continue;
    }
    const existing = (deals.results as Deal[]).find(c => c.history_key===key ||
      (vid && c.publish_url && videoIdOf(c.publish_url)===vid) ||
      (c.creator_id===creator?.id && c.kind===kind && c.is_koc===Number(koc) && c.project_id===project &&
        !c.history_key && c.created_at===conf && (c.quote_note?.startsWith(tag) || c.quote_note?.startsWith('[导入:'))));
    if (existing) { item.result='exists'; item.collab=existing.id; continue; }
    if (name && bd.length!==1) { item.result='bd'; continue; }
    if (vid) {
      const found = (tracks.results as Track[]).filter(x=>x.video_id===vid);
      const tr = found[0];
      if (found.length>1 || (tr && (tr.collab_id || (tr.shop_id && tr.shop_id!==shop) || (tr.kind??tr.source)!=='kol'
        || (tr.account && tr.account.toLowerCase()!==handle)))) { item.result='conflict'; continue; }
      item.track=tr?.id??null;
    }
  }
  const stamp = await sha256Hex(JSON.stringify([u.id,shop,project,batch,items]));
  return {items,stamp,shop,project,tag};
}

export async function importHistory(env:Env,u:SessionUser,input:HistoryPage,stamp:string,selected:number[]) {
  const state = await historyPreview(env,u,input);
  const {items,shop,project,tag}=state;
  const rows = items.filter(x=>selected.includes(x.r.row));
  if (!stamp || state.stamp!==stamp || !rows.length || rows.length!==selected.length || rows.some(x=>x.result!=='ready')) throw new Error('stale');
  const t=now();
  const statements:D1PreparedStatement[]=[];
  const positions:number[]=[];
  for (const x of rows) {
    const {handle,kind,koc,conf,pub,amount,bd,r,key,vid,track}=x;
    const url = collectUrlOf(handle,vid);
    if (!x.creator) statements.push(env.DB.prepare(`INSERT INTO creators(handle,open_id,source,owner_user_id,notes,enrich_pending,created_at,updated_at)
      VALUES(?,?,'existing',?,?,?,?,?) ON CONFLICT(handle) DO NOTHING`).bind(handle,r.open_id||null,bd,`${tag} #${r.row}`,t,t,t));
    // 必填 creator_id 在写入时复核。任何一行身份、店铺、项目或视频已被占用则整批回滚。
    statements.push(env.DB.prepare(`INSERT INTO kol_collabs(history_key,shop_id,project_id,creator_id,kind,is_koc,stage,bd_user_id,
        quote_minor,quote_note,purpose,delivery_date,publish_url,published_at,accepted_at,closed_at,created_at,updated_at)
      VALUES(?,?,?,(SELECT id FROM creators WHERE handle=? AND (? IS NULL OR id=?) AND (? IS NULL OR open_id IS NULL OR open_id=?)
        AND NOT EXISTS(SELECT 1 FROM creators p WHERE p.open_id=? AND p.handle<>?)
        AND EXISTS(SELECT 1 FROM shops WHERE id=? AND status='active')
        AND (? IS NULL OR EXISTS(SELECT 1 FROM kol_projects WHERE id=? AND (shop_id IS NULL OR shop_id=?)))
        AND NOT EXISTS(SELECT 1 FROM video_tracks WHERE video_id=? AND (id IS NOT ? OR collab_id IS NOT NULL
          OR (shop_id IS NOT NULL AND shop_id<>?) OR COALESCE(kind,source)<>'kol' OR lower(COALESCE(account,creator_handle,?))<>?))),
        ?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(key,shop,project,handle,x.creator,x.creator,r.open_id||null,r.open_id||null,r.open_id||null,handle,shop,project,project,shop,
        vid,track,shop,handle,handle,kind,Number(koc),r.status,bd,amount,`${tag} ${String(r.sow??'').slice(0,1500)}`,
        r.purpose==='sales'?'sales':'seeding',r.published_day||null,url,pub,r.status==='accepted'?pub??conf:null,r.status==='rejected'?conf:null,conf,t));
    const id = '(SELECT id FROM kol_collabs WHERE history_key=?)';
    statements.push(env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text) VALUES(${id},?,?,'import',?)`)
      .bind(key,t,u.id,`${tag} #${r.row} · ${r.confirm_day} · ${r.external_id??''}\n${String(r.note??'').slice(0,3000)}`));
    if (r.status==='accepted' && !koc) statements.push(env.DB.prepare(`INSERT INTO kol_approvals(collab_id,step,role,status,decided_by,comment,created_at,decided_at)
      VALUES(${id},'contract','supervisor','approved',?,?,?,?)`).bind(key,u.id,`${tag} 历史合作，按表格补记`,conf,conf));
    if (vid && r.status==='accepted') {
      if (track) statements.push(env.DB.prepare(`UPDATE video_tracks SET collab_id=${id},shop_id=?,account=COALESCE(account,?)
        WHERE id=? AND video_id=? AND collab_id IS NULL`).bind(key,shop,handle,track,vid));
      else statements.push(env.DB.prepare(`INSERT INTO video_tracks(shop_id,collab_id,source,url,video_id,creator_handle,started_at,track_until,
        created_by,created_at,kind,origin,account,collect_url,cycle_start,cycle_days,collect_once)
        VALUES(?,${id},'kol',?,?,?,?,?,?,?,'kol','import',?,?,?,?,1)`).bind(shop,key,url,vid,handle,t,t+BASE_DAYS*86400,u.id,t,handle,url,t,BASE_DAYS));
    }
    positions.push(statements.length);
    statements.push(env.DB.prepare(`SELECT id FROM kol_collabs WHERE history_key=?`).bind(key));
  }
  statements.push(env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,shop_id,target,after_json)
    VALUES(?,'user',?,'kol.history_import',?,?,?)`).bind(t,String(u.id),shop,input.batch,JSON.stringify({project,rows:rows.map(x=>x.r.row)})));
  const result=await env.DB.batch<{id:number}>(statements);
  rows.forEach((x,i)=>{ x.result='added'; x.collab=result[positions[i]].results[0].id; });
  return state;
}
