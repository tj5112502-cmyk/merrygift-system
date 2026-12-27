import type {Env,SessionUser} from '../env';
import {positive,denied,teamAccess,viewerArgs} from './team_access';
import {cleanJpeg} from './jpeg';
export {imageLimit} from './jpeg';

export const cleanTeamJpeg=(data:Uint8Array)=>cleanJpeg(data,denied);

const safe=(key:string)=>/^kol\/team\/[0-9a-f-]{36}\.jpg$/.test(key);
export async function teamImage(env:Env,u:SessionUser,id:number){
  if(!positive(id))throw denied();
  const row=await env.DB.prepare(teamAccess('image')+` SELECT m.image_key,m.size FROM allowed t
    JOIN kol_team_messages m ON m.thread_id=t.id WHERE m.id=?4`)
    .bind(...viewerArgs(u),id).first<{image_key:string;size:number}>();
  if(!row||!safe(row.image_key))throw denied();
  const image=await env.RAW.get(row.image_key);
  if(!image||image.size!==row.size)throw denied();
  return new Response(image.body,{headers:{
    'Content-Type':'image/jpeg','Cache-Control':'private, no-store','Content-Disposition':'inline',
    'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer',
  }});
}
