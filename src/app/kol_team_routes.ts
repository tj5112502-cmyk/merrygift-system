import {Hono} from 'hono';
import {bodyLimit} from 'hono/body-limit';
import type {Env,SessionUser} from '../env';
import {canSeeKol} from '../kol/rules';
import {KolError} from '../kol/service';
import {readTeam,roomPage,sendTeam,teamInbox,teamUnread} from '../kol/team_chat';
import {teamImage,imageLimit} from '../kol/team_image';
import {teamJS} from './kol_team_client';
import {viewerKey} from './navigation';

export const team=new Hono<{Bindings:Env;Variables:{user:SessionUser|null}}>();
// 静态脚本不含会话、身份、数据或访问凭证。聊天 API 独立于平台私信与汇率中间件。
team.get('/ui.js',c=>c.body(teamJS,200,{'Content-Type':'text/javascript; charset=utf-8',
  'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff'}));
team.use('*',async(c,next)=>{
  const u=c.get('user');
  c.header('Cache-Control','private, no-store');
  c.header('Referrer-Policy','no-referrer');
  if(!u||!canSeeKol(u))return c.notFound();
  // 防止旧标签在浏览器已切换账号/角色后，误用新账号发送草稿或回执。权限仍由服务端逐笔核对。
  const viewer=c.req.header('x-mg-viewer');
  if((viewer!==undefined||c.req.method==='POST')&&viewer!==encodeURIComponent(viewerKey(u)))return c.notFound();
  if(c.req.method==='POST'&&(c.req.header('x-mg-team')!=='1'||
    !['same-origin','none'].includes(c.req.header('sec-fetch-site')??'same-origin')))return c.notFound();
  await next();
});
team.onError((e,c)=>{
  if(e instanceof KolError)return c.notFound();
  // 不把正文、图片键、账号或 SQL 异常写到日志中。
  return c.json({ok:false},500);
});
team.get('/unread',async c=>c.json({unread:await teamUnread(c.env,c.get('user')!)}));
team.get('/inbox',async c=>c.json(await teamInbox(c.env,c.get('user')!,Number(c.req.query('page')??1))));
team.get('/room',async c=>c.json(await roomPage(c.env,c.get('user')!,c.req.query('key')??'',Number(c.req.query('before')??0))));
team.get('/image/:id',async c=>teamImage(c.env,c.get('user')!,Number(c.req.param('id'))));
team.post('/read',bodyLimit({maxSize:4096}),async c=>{
  if(!c.req.header('content-type')?.startsWith('application/json'))return c.notFound();
  const f=await c.req.json().catch(()=>null);
  if(typeof f?.key!=='string'||!Array.isArray(f.ids))return c.notFound();
  return c.json({count:await readTeam(c.env,c.get('user')!,f.key,f.ids)});
});
team.post('/send',bodyLimit({maxSize:imageLimit+32768}),async c=>{
  const f=await c.req.parseBody({all:true}).catch(()=>null);
  if(!f||typeof f.key!=='string'||typeof f.nonce!=='string'||typeof f.text!=='string'||
    (f.reply!==undefined&&typeof f.reply!=='string'))return c.notFound();
  const file=f.photo;
  if(file!==undefined&&(!(file instanceof File)||file.type!=='image/jpeg'||!file.size||file.size>imageLimit))return c.notFound();
  const id=await sendTeam(c.env,c.get('user')!,{key:f.key,text:f.text,nonce:f.nonce,reply:f.reply?Number(f.reply):null,
    photo:file?new Uint8Array(await file.arrayBuffer()):undefined});
  return c.json({id});
});
