import type {Env,SessionUser} from '../env';
import {sha256Hex} from '../lib/crypto';
import {careShop} from './care_query';
import {accessRoom,activeViewer,denied,keyOf,positive,teamAccess,teamArgs,viewerArgs,viewerShop,type Room} from './team_access';
import {cleanTeamJpeg} from './team_image';

export const chatPage=30;
const title=(r:Room)=>({key:keyOf(r),kind:r.kind,ref:r.ref,shop:r.shop,shopId:r.shop_id,name:r.name,owner:r.owner});
export async function teamUnread(env:Env,u:SessionUser) {
  return await env.DB.prepare(teamAccess('list')+` SELECT MIN(100,COALESCE(SUM(unread),0)) n
    FROM (SELECT unread FROM allowed WHERE unread>0 LIMIT 100)`)
    .bind(...viewerArgs(u)).first<number>('n')??0;
}

export async function teamInbox(env:Env,u:SessionUser,page:number) {
  if(!positive(page)||page>1000000)throw denied();
  const result=await env.DB.batch([
    env.DB.prepare(teamAccess('list')+`, recent AS MATERIALIZED (
      SELECT t.*,(SELECT MAX(x.id) FROM kol_team_messages x WHERE x.thread_id=t.id) latest FROM allowed t
      ORDER BY latest DESC LIMIT ?4 OFFSET ?5)
      SELECT t.*,m.at,a.display_name author
      FROM recent t JOIN kol_team_messages m ON m.id=t.latest JOIN users a ON a.id=m.actor_id ORDER BY t.latest DESC`)
      .bind(...viewerArgs(u),chatPage+1,(page-1)*chatPage),
    env.DB.prepare(`WITH me AS (${activeViewer})
      SELECT sh.id shop_id,sh.name shop,'bd' kind,CAST(b.id AS TEXT) ref,b.display_name name,b.display_name owner
      FROM me w JOIN shops sh ON sh.status='active' AND ${viewerShop}
      JOIN users b ON b.active=1 AND COALESCE(b.role_ext,b.role)='bd' AND ${careShop('b','sh.id')}
      WHERE w.role<>'bd' OR w.uid=b.id ORDER BY sh.id,b.display_name,b.id`).bind(...viewerArgs(u)),
  ]);
  const list=result[0].results as (Room&{at:number;unread:number;author:string})[];
  return {rooms:list.slice(0,chatPage).map(r=>({...title(r),at:r.at,author:r.author,unread:r.unread})),
    more:list.length>chatPage,contacts:(result[1].results as Room[]).map(title)};
}

type ChatLine=Room&{mid:number|null;actor_id:number;author:string;body:string;at:number;photo:number;
  reply_id:number|null;quote:string|null;quoted:string|null;seen:number;readers:string};
export async function roomPage(env:Env,u:SessionUser,key:string,before=0) {
  const r=await accessRoom(env,u,key);
  if(before!==0&&!positive(before))throw denied();
  // 内容和每条已读名单随这次实际授权一起取。只展开当前页，引用限同一会话。
  const list=await env.DB.prepare(teamAccess('single')+`, current_page AS MATERIALIZED (
    SELECT m.id mid,m.actor_id,m.at,m.body,m.image_key IS NOT NULL photo,m.reply_id,m.thread_id
      FROM allowed t CROSS JOIN kol_team_messages m ON m.thread_id=t.id
      WHERE m.id<?7 ORDER BY m.id DESC LIMIT ${chatPage+1})
    SELECT p.*,b.display_name author,z.display_name quoted,substr(q.body,1,160) quote,
      EXISTS(SELECT 1 FROM kol_team_reads r WHERE r.message_id=p.mid AND r.user_id=?1) seen,
      COALESCE((SELECT json_group_array(json_object('name',v.display_name,'at',h.at))
        FROM kol_team_reads h JOIN users v ON v.id=h.user_id WHERE h.message_id=p.mid AND p.actor_id=?1),'[]') readers
    FROM current_page p JOIN users b ON b.id=p.actor_id
      LEFT JOIN kol_team_messages q ON q.id=p.reply_id AND q.thread_id=p.thread_id
      LEFT JOIN users z ON z.id=q.actor_id ORDER BY p.mid DESC`)
    .bind(...teamArgs(u,r),before||Number.MAX_SAFE_INTEGER).all<ChatLine>();
  const lines=list.results.slice(0,chatPage).reverse().map(x=>({
    id:x.mid,author:x.author,mine:x.actor_id===u.id,at:x.at,text:x.body,photo:!!x.photo,
    reply:x.reply_id?{id:x.reply_id,author:x.quoted,quote:x.quote}:null,read:!!x.seen,
    readers:JSON.parse(x.readers) as {name:string;at:number}[],
  }));
  return {room:title(r),lines,more:list.results.length>chatPage};
}

export async function readTeam(env:Env,u:SessionUser,key:string,ids:number[]){
  if(!ids.length||ids.length>chatPage||!ids.every(positive)||new Set(ids).size!==ids.length)throw denied();
  const room=await accessRoom(env,u,key);
  if(!room.id)throw denied();
  const result=await env.DB.prepare(teamAccess('single')+`, selected AS MATERIALIZED (
      SELECT m.id FROM allowed t JOIN kol_team_messages m ON m.thread_id=t.id
      WHERE m.id IN (SELECT value FROM json_each(?7)) AND m.actor_id<>?1)
    INSERT INTO kol_team_reads(message_id,user_id,at)
    SELECT s.id,?1,unixepoch() FROM selected s WHERE (SELECT COUNT(*) FROM selected)=json_array_length(?7)
    AND NOT EXISTS(SELECT 1 FROM kol_team_reads h WHERE h.message_id=s.id AND h.user_id=?1)`)
    .bind(...teamArgs(u,room),JSON.stringify(ids)).run();
  return result.meta.changes;
}

export type TeamInput={key:string;nonce:string;text:string;reply:number|null;photo?:Uint8Array};
export async function sendTeam(env:Env,u:SessionUser,input:TeamInput) {
  const {key,nonce,reply}=input,body=input.text.trim();
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(nonce)
    ||body.includes('\0')||body.length>2000||(!body&&!input.photo)||(reply!==null&&!positive(reply)))throw denied();
  const room=await accessRoom(env,u,key);
  const args=teamArgs(u,room);
  const photo=input.photo?cleanTeamJpeg(input.photo):null;
  const digest=photo?await sha256Hex(photo.buffer):null;
  const existing=async()=>{
    const old=await env.DB.prepare(teamAccess('single')+` SELECT m.id,m.body,m.reply_id,m.image_hash
      FROM allowed t JOIN kol_team_messages m ON m.thread_id=t.id WHERE m.actor_id=?1 AND m.nonce=?7`)
      .bind(...args,nonce).first<{id:number;body:string;reply_id:number|null;image_hash:string|null}>();
    if(old&&(old.body!==body||old.reply_id!==reply||old.image_hash!==digest))throw denied();
    return old?.id;
  };
  const done=await existing();
  if(done)return done;
  const image=photo?`kol/team/${crypto.randomUUID()}.jpg`:null;
  if(photo&&image) {
    const saved=await env.RAW.put(image,photo,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'image/jpeg'}});
    if(!saved||saved.size!==photo.byteLength)throw denied();
  }
  try {
    const result=await env.DB.batch([
      env.DB.prepare(teamAccess('single')+` INSERT INTO kol_team_threads(shop_id,kind,ref,lead_anchor,created_by,created_at)
        SELECT shop_id,kind,ref,lead_anchor,?1,unixepoch() FROM allowed WHERE id IS NULL`).bind(...args),
      env.DB.prepare(teamAccess('single')+` INSERT INTO kol_team_messages(thread_id,actor_id,at,nonce,body,reply_id,image_key,size,image_hash)
        SELECT id,?1,unixepoch(),?7,?8,?9,?10,?11,?12 FROM allowed WHERE id IS NOT NULL RETURNING id`)
        .bind(...args,nonce,body,reply,image,photo?.byteLength??null,digest),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
        VALUES(CASE WHEN changes()=1 THEN unixepoch() END,'user',?,'kol.team.send',CAST(last_insert_rowid() AS TEXT),?,?)`)
        .bind(String(u.id),room.shop_id,JSON.stringify({kind:room.kind,image:!!image,reply:!!reply})),
    ]);
    return (result[1].results[0] as {id:number}).id;
  }catch{
    // 同一发送请求可能并发或在提交后丢失回执。只清除本次独占且确定没有被引用的对象。
    if(image){
      try{
        const used=await env.DB.prepare('SELECT 1 FROM kol_team_messages WHERE image_key=?').bind(image).first();
        if(!used)await env.RAW.delete(image);
      }catch{console.warn('[kol-team] object check pending');}
    }
    const prior=await existing();
    if(prior)return prior;
    throw denied();
  }
}
