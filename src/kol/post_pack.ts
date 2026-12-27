import {now,jakartaDay,type Role,type SessionUser,type Env} from '../env';
import {sha256Hex} from '../lib/crypto';
import {inShopScope} from '../lib/db';
import {canOperate,canSeeKol,approverRoles} from './rules';
import {KolError,type Collab} from './service';
import {currentActor,asActor,external,confirmedProducts} from './content_exchange';
import {cleanJpeg,imageLimit} from './jpeg';
import {dayStamp} from './shipments';
import {assertExecution} from './contract_evidence';

type Vote={role:Role;by:number;at:number;approve:boolean;note:string};
export type PostPack={
  revision:string;cover:string;digest:string;slot:number;draft:number;product:string;
  caption:string;tags:string[];at:number;by:number;roles:Role[];votes:Vote[];
  state:'pending'|'returned'|'approved';due?:string;reason?:string;
};
export const needPack='请先核对本条终稿、封面、标题、标签和挂车商品';
const invalid='请核对标题、标签、商品和封面图片后确认';
const reject=()=>new KolError(needPack);
export const readPack=(r:{post_pack?:string|null})=>r.post_pack?JSON.parse(r.post_pack) as PostPack:null;
export function voter(p:PostPack,u:SessionUser) {
  if(p.state!=='pending'||p.by===u.id||p.votes.some(v=>v.by===u.id))return;
  return p.roles.find(r=>(u.role===r||u.role==='admin')&&!p.votes.some(v=>v.role===r));
}
const path=(deal:number,key:string)=>`kol/${deal}/cover-${key}.jpg`;
async function saveImage(env:Env,deal:number,cover:string,file:unknown){
  if(!(file instanceof File)||!file.size||file.size>imageLimit||file.type!=='image/jpeg')throw new KolError(invalid);
  try{
    const bytes=cleanJpeg(new Uint8Array(await file.arrayBuffer()));
    const digest=await sha256Hex(bytes.buffer);
    const saved=await env.RAW.put(path(deal,cover),bytes,{sha256:digest,onlyIf:{etagDoesNotMatch:'*'},
      httpMetadata:{contentType:'image/jpeg'}});
    if(!saved||saved.size!==bytes.length)throw reject();
    return digest;
  }catch{throw new KolError(invalid);}
}
export async function checkedCover(env:Env,deal:number,p:Pick<PostPack,'cover'|'digest'>){
  if(!/^[0-9a-f-]{36}$/.test(p.cover))throw reject();
  const file=await env.RAW.get(path(deal,p.cover));
  if(!file||file.size>imageLimit)throw reject();
  const data=await file.arrayBuffer();
  if(await sha256Hex(data)!==p.digest)throw reject();
  return data;
}

export async function showCover(env:Env,u:SessionUser,deal:number,key:string){
  if(!canSeeKol(u)||!Number.isSafeInteger(deal)||!/^[0-9a-f-]{36}$/.test(key))throw reject();
  const row=await env.DB.prepare(`SELECT c.shop_id,e.post_snapshot->>'digest' digest FROM kol_events e
    JOIN kol_collabs c ON c.id=e.collab_id WHERE e.collab_id=? AND e.cover_key=? AND e.kind='post_submit'
    AND ${currentActor} ${u.role==='bd'?'AND c.bd_user_id=?':''}`)
    .bind(deal,path(deal,key),...asActor(u),...(u.role==='bd'?[u.id]:[])).first<{shop_id:number;digest:string}>();
  if(!row||!inShopScope(u.shop_scope,row.shop_id))throw reject();
  return new Response(await checkedCover(env,deal,{cover:key,digest:row.digest}),{headers:{
    'Content-Type':'image/jpeg','Content-Disposition':'inline','Cache-Control':'private, no-store',
    'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer',
  }});
}

// 三项和挂车商品一起确认，核对人不得兼任提交人或代签两票。每次审核都核对本版封面原件。
export async function reviewPack(env:Env,u:SessionUser,c:Collab,slot:number,f:Record<string,unknown>){
  if(!external(c)||!inShopScope(u.shop_scope,c.shop_id)||!canSeeKol(u)||c.stage!=='content'||!Number.isSafeInteger(slot)
    ||slot<1||f.confirm!=='1')throw reject();
  const id=typeof f.draft==='string'&&/^[1-9]\d{0,14}$/.test(f.draft)?Number(f.draft):0;
  const submit=f.action==='submit',ok=f.action==='approve',t=now();
  if(!id||(!submit&&!ok&&f.action!=='return'))throw reject();
  if(submit&&!canOperate(u,c.bd_user_id))throw reject();
  await assertExecution(env,c);
  const valid=`d.id=? AND d.collab_id=? AND d.status='pending' AND d.kind='video'
    AND EXISTS(SELECT 1 FROM kol_versions v JOIN kol_versions s ON s.id=v.parent_script
      JOIN kol_versions b ON b.id=v.brief_ref AND s.brief_ref=b.id
      WHERE v.id=? AND v.collab_id=d.collab_id AND s.collab_id=v.collab_id AND b.collab_id=v.collab_id
        AND v.delivery_seq=d.seq AND s.delivery_seq=d.seq AND v.kind='draft' AND s.kind='script' AND b.kind='brief'
        AND v.status='approved' AND s.status='approved' AND v.exchange IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM kol_versions n WHERE n.collab_id=d.collab_id AND
          (n.kind='brief' AND n.id>b.id OR n.delivery_seq=d.seq AND n.kind IN ('script','draft') AND n.id>v.id)))
    AND EXISTS(SELECT 1 FROM kol_collabs c WHERE c.id=d.collab_id AND c.content_flow=1 AND c.shop_id=?
      AND c.stage='content' AND c.bd_user_id IS ? AND c.quote_minor IS ? AND c.products IS ? AND ${currentActor})`;
  const args=[slot,c.id,id,c.shop_id,c.bd_user_id,c.quote_minor,c.products,...asActor(u)];
  const row=await env.DB.prepare(`SELECT d.post_pack FROM kol_deliverables d WHERE ${valid}`)
    .bind(...args).first<{post_pack:string|null}>();
  if(!row)throw reject();
  const prior=readPack(row),note=typeof f.note==='string'?f.note.trim():'';
  if(f.revision!==(prior?.revision??'')||note.length>500)throw reject();
  let pack:PostPack;
  if(submit){
    const caption=typeof f.caption==='string'?f.caption.trim():'';
    const tags=typeof f.tags==='string'?f.tags.trim().split(/\s+/u):[];
    const product=typeof f.product==='string'?f.product:'';
    if(!caption||caption.length>500||!tags.length||tags.length>30||!tags.every(x=>/^#[\p{L}\p{M}\p{N}_]{1,80}$/u.test(x))
      ||new Set(tags.map(x=>x.toLowerCase())).size!==tags.length||!confirmedProducts(c.products).includes(product)
      ||(prior&&!note))throw new KolError(invalid);
    const cover=crypto.randomUUID();
    const digest=await saveImage(env,c.id,cover,f.cover);
    pack={revision:crypto.randomUUID(),cover,digest,slot,draft:id,product,caption,tags,at:t,by:u.id,
      roles:approverRoles('draft',c.quote_minor),votes:[],state:'pending',reason:note};
  }else{
    const role=prior&&voter(prior,u);
    if(!prior||!role||prior.draft!==id||prior.slot!==slot||(!note&&(!ok||u.role==='admin')))throw reject();
    const due=typeof f.due==='string'?f.due:'';
    if(!ok&&(dayStamp(due)<=0||due<jakartaDay(t)!))throw new KolError('退稿请注明下次提交日期');
    if(ok){
      if(!['art','caption','tags','product'].every(k=>f['checked_'+k]==='1'))throw reject();
      await checkedCover(env,c.id,prior);
    }
    const votes=[...prior.votes,{role,by:u.id,at:t,approve:ok,note}];
    pack={...prior,revision:crypto.randomUUID(),votes,state:!ok?'returned':votes.length===prior.roles.length?'approved':'pending',
      due:ok?undefined:due};
  }
  const data=JSON.stringify(pack);
  try{
    await env.DB.batch([
      env.DB.prepare(`UPDATE kol_deliverables AS d SET post_pack=?,updated_at=? WHERE ${valid} AND d.post_pack IS ?`)
        .bind(data,t,...args,row.post_pack),
      env.DB.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text,post_snapshot,cover_key)
        VALUES(CASE WHEN changes()=1 THEN ? END,?,?,?,?,?,?)`)
        .bind(c.id,t,u.id,submit?'post_submit':'post_vote',`#${slot} · ${pack.state}`,data,submit?path(c.id,pack.cover):null),
      env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
        VALUES(?,'user',?,'kol.post.review',?,?,?)`)
        .bind(t,String(u.id),String(c.id),c.shop_id,JSON.stringify({slot,draft:id,action:f.action,revision:pack.revision})),
    ]);
  }catch{throw reject();}
}
