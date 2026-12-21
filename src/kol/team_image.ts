import type {Env,SessionUser} from '../env';
import {positive,denied,teamAccess,viewerArgs} from './team_access';

export const imageLimit=3*1024*1024;
// 浏览器先缩图并重编码为 JPEG。服务器仍核对实际段长、像素、帧和结束标记。
// 禁止 SVG、动画、尾随内容和超大尺寸。不保留原文件名，移除 APP 元数据和注释。
export function cleanTeamJpeg(data:Uint8Array) {
  if(data.length>imageLimit||data[0]!==255||data[1]!==216)throw denied();
  const out=new Uint8Array(data.length);
  let written=0,p=2,frame=false,scan=false,tables=false,huffman=false;
  const copy=(from:number,to:number)=>{out.set(data.subarray(from,to),written);written+=to-from;};
  copy(0,2);
  while(p<data.length){
    const start=p;
    if(data[p++]!==255)throw denied();
    const marker=data[p++];
    if(marker===217){
      if(!frame||!scan||!tables||!huffman||p!==data.length)throw denied();
      copy(start,p);
      return out.slice(0,written);
    }
    if(p+2>data.length)throw denied();
    const n=data[p]*256+data[p+1],end=p+n;
    if(n<2||end>data.length)throw denied();
    if((marker>=224&&marker<=239)||marker===254){p=end;continue;}
    if(marker===192||marker===194){
      if(frame||n<11||data[p+2]!==8)throw denied();
      const h=data[p+3]*256+data[p+4],w=data[p+5]*256+data[p+6],components=data[p+7];
      if(!h||!w||h>2048||w>2048||![1,3].includes(components)||n!==8+3*components)throw denied();
      frame=true;
    }else if(marker===219&&n>=67)tables=true;
    else if(marker===196&&n>=19)huffman=true;
    else if(marker===218){
      if(!frame||!tables||!huffman||n<8||n!==6+data[p+2]*2)throw denied();
      scan=true;
    }else if(!(marker===221&&n===4))throw denied();
    copy(start,end);
    p=end;
    if(marker===218){
      while(p<data.length){
        if(data[p]!==255){p++;continue;}
        const next=data[p+1];
        if(next!==0&&(next<208||next>215))break;
        p+=2;
      }
      if(p===end||p>=data.length)throw denied();
      copy(end,p);
    }
  }
  throw denied();
}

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
