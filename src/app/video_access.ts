import type {Env,SessionUser} from '../env';
import type {WatchTrack} from '../hub/video_watch';
import {inShopScope} from '../lib/db';
import {canSeeKol,seesAllCollabs} from '../kol/rules';

export type TrackRef=WatchTrack&{k_shop:number|null;bd_user_id:number|null;handle:string|null};
type LightTrack=Pick<TrackRef,'id'|'shop_id'|'kind'|'source'|'video_id'|'collab_id'|'cycle_start'|'cycle_days'|'started_at'|'paused'|'ended_at'|'k_shop'|'bd_user_id'|'handle'>;
export const creatorTrack=(t:LightTrack)=>!!t.collab_id||(t.kind??t.source)==='kol';
export const trackShop=(t:LightTrack)=>t.k_shop??t.shop_id;

export function visibleTrack(u:SessionUser,t:LightTrack){
  if(t.collab_id&&(!t.k_shop||t.shop_id!=null&&t.shop_id!==t.k_shop))return false;
  const shop=trackShop(t);
  if(shop!=null&&!inShopScope(u.shop_scope,shop))return false;
  return creatorTrack(t)?canSeeKol(u)&&(seesAllCollabs(u)||t.bd_user_id===u.id):u.role!=='warehouse';
}
const trackJoin=' LEFT JOIN kol_collabs k ON k.id=t.collab_id LEFT JOIN creators cr ON cr.id=k.creator_id';
const keys='k.shop_id k_shop,k.bd_user_id,cr.handle';

export function visibleTracks(env:Env,u:SessionUser,ids:string[],detail:true):Promise<TrackRef[]>;
export function visibleTracks(env:Env,u:SessionUser,ids:string[]):Promise<LightTrack[]>;
export async function visibleTracks(env:Env,u:SessionUser,ids:string[],detail=false){
  const fields=detail?'t.*':'t.id,t.shop_id,t.kind,t.source,t.video_id,t.collab_id,t.cycle_start,t.cycle_days,t.started_at,t.paused,t.ended_at';
  const rows=(await env.DB.prepare(`SELECT ${fields},${keys} FROM json_each(?) ids
      CROSS JOIN video_tracks t ON t.video_id=ids.value ${trackJoin} ORDER BY t.id`)
    .bind(JSON.stringify([...new Set(ids)])).all<TrackRef>()).results;
  return rows.filter(t=>visibleTrack(u,t));
}

export async function findTrack(env:Env,u:SessionUser,vid:string,shop?:number,own?:boolean) {
  const tracks=await visibleTracks(env,u,[vid],true);
  return tracks.find(t=>(shop==null||shop===trackShop(t))&&(own==null||own===!creatorTrack(t)));
}
