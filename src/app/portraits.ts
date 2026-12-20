import { AsyncLocalStorage } from 'node:async_hooks';
import { now, type Env, type SessionUser } from '../env';
import { hmacSha256Hex, timingSafeEqual } from '../lib/crypto';
import { inShopScope } from '../lib/db';
import { avatarHandle, avatarKey, avatarLife, avatarUrl } from '../kol/avatars';
import { canReadInbox } from '../kol/inbox_sync';
import { canSeeKol } from '../kol/rules';
import { esc } from './layout';

type Options={open?:string|null; creator?:number|null; sample?:string; url?:unknown; large?:boolean};
type Need={handle:string;shop:number;open:string|null;creator:number|null;sample:string|null};
type Bundle={nonce:string;items:Need[];index:Map<string,number>;user:SessionUser};
const requests=new AsyncLocalStorage<Bundle>();
const img=(src:string)=>`<img src="${esc(src)}" width="32" height="32" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">`;

// 仅由明确展示账号的模板注册。保留原来的可复制账号、链接和排序字段，不解析用户文本。
export function portrait(raw:unknown,shop=0,options:Options={}) {
  const handle=avatarHandle(raw);
  if(!handle) return '';
  const list=requests.getStore();
  const wrap=(image:string)=>`<span class="kol-face${options.large?' is-large':''}" aria-hidden="true" data-initial="${handle.slice(0,2).toUpperCase()}">${image}</span>`;
  if(!list||!Number.isSafeInteger(shop)||shop<0||shop&&!inShopScope(list.user.shop_scope,shop)) return wrap('');
  const photo=avatarUrl(options.url);
  if(photo) return wrap(img(photo.url));
  const val={handle,shop,open:options.open||null,creator:options.creator||null,sample:options.sample??null};
  const key=JSON.stringify(val);
  let id=list.index.get(key);
  if(id==null) {
    id=list.items.length;
    list.items.push(val);
    list.index.set(key,id);
  }
  return wrap(`<!--${list.nonce}:${id}-->`);
}

// 只允许本账号在短期内读取已展示过的图片。URL 不含平台 ID、会话或账号名。
const tag=(env:Env,user:SessionUser,path:string)=>hmacSha256Hex(env.MASTER_KEY,
  `kol-avatar:v1:${user.id}:${user.role}:${user.shop_scope}:${path}`);
export async function portraitResponse(env:Env,user:SessionUser|null,path:string,signature:string) {
  const missing=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
  const parts=/^([1-9]\d{0,9})-([0-9a-f]{32})-(\d{10})-(\d{10})$/.exec(path);
  if(!user||!canSeeKol(user)||!parts||!inShopScope(user.shop_scope,+parts[1])||+parts[4]<=now()||
    +parts[3]<now()-avatarLife||!timingSafeEqual(signature,await tag(env,user,path))) return missing();
  const obj=await env.RAW.get(avatarKey(+parts[1],parts[2]));
  const mime=obj?.httpMetadata?.contentType;
  if(!obj||!mime||!['image/jpeg','image/png','image/webp'].includes(mime))return missing();
  return new Response(obj.body,{headers:{'Content-Type':mime,'X-Content-Type-Options':'nosniff',
    'Cache-Control':'private, max-age=900','Vary':'Cookie','Cross-Origin-Resource-Policy':'same-origin',
    'Content-Security-Policy':"default-src 'none'; sandbox"}});
}
type Found={pos:number;store:number;image_key:string|null;stored_at:number|null;url:string|null;
  expires_at:number|null;profile:string|null;avatar:string|null};
async function resolve(env:Env,b:Bundle) {
  const user=b.user, at=now();
  const allowed=user.shop_scope==='*'?null:JSON.stringify(user.shop_scope.split(',').map(Number).filter(Number.isSafeInteger));
  // 只查询当前页面，登录者范围与目标店铺取交集。全局达人库只查现名，历史别名不挂新人的照片。
  const found=(await env.DB.prepare(`WITH wanted AS MATERIALIZED (
      SELECT j.key pos,j.value->>'handle' h,j.value->>'shop' shop,j.value->>'open' oid,
        j.value->>'creator' creator,j.value->>'sample' sample FROM json_each(?1) j
    ), former AS MATERIALIZED (
      SELECT j.value h FROM creators c,json_each(c.prior_handles) j WHERE c.prior_handles IS NOT NULL
    )
    SELECT w.pos,s.id store,a.image_key,a.stored_at,a.url,a.expires_at,
      CASE WHEN w.shop=0 OR ac.creator_id=c.id OR c.id=w.creator THEN c.avatar_url END profile,
      CASE WHEN ?3 AND w.shop=s.id AND (?4 OR c.owner_user_id IS NULL OR c.owner_user_id=?5)
        THEN (SELECT MAX(v.avatar) FROM kol_conversations v
          WHERE v.shop_id=s.id AND v.username=w.h
          HAVING COUNT(*)=1 AND (v.creator_id IS NULL OR v.creator_id=c.id)
            AND (v.scoped_open_id IS NULL OR COALESCE(w.oid,t.creator_open_id,ac.open_id,a.open_id,v.scoped_open_id)=v.scoped_open_id))
        END avatar
    FROM wanted w CROSS JOIN shops s
    LEFT JOIN creators c ON c.handle=w.h
    LEFT JOIN kol_samples t ON t.shop_id=s.id AND t.id=w.sample
    LEFT JOIN kol_creator_accounts ac ON ac.shop_id=s.id AND ac.handle=w.h
    LEFT JOIN kol_avatar_cache a ON a.shop_id=s.id AND a.handle=w.h
    WHERE s.status='active' AND (w.shop=s.id OR (w.shop=0 AND c.id IS NOT NULL))
      AND (?2 IS NULL OR s.id IN (SELECT value FROM json_each(?2)))
      AND (w.creator IS NULL OR w.creator=c.id) AND (ac.creator_id IS NULL OR ac.creator_id=c.id)
      AND (w.sample IS NULL OR (lower(ltrim(t.creator_username,'@'))=w.h AND (t.creator_id IS NULL OR t.creator_id=c.id)))
      AND (ac.open_id IS NULL OR ac.open_id=COALESCE(w.oid,t.creator_open_id,ac.open_id))
      AND (a.open_id IS NULL OR a.open_id=COALESCE(w.oid,t.creator_open_id,ac.open_id,a.open_id))
      AND NOT EXISTS(SELECT 1 FROM former WHERE former.h=w.h)
    ORDER BY w.pos,a.stored_at DESC,s.id`)
    .bind(JSON.stringify(b.items),allowed,+canReadInbox(user),+(user.role!=='bd'),user.id).all<Found>()).results;
  const out=new Map<number,string>();
  const until=Math.floor(at/3600)*3600+7200;
  const pending:Promise<void>[]=[];
  for(const r of found) {
    if(out.has(r.pos)) continue;
    if(r.image_key && r.stored_at && r.stored_at>=at-avatarLife) {
      const path=`${r.store}-${r.image_key}-${r.stored_at}-${until}`;
      out.set(r.pos,'');
      pending.push(tag(env,user,path).then(sig=>{out.set(r.pos,img(`/kol/avatars/${path}/${sig}`));}));
    } else {
      const link=(r.expires_at && r.expires_at>at+60 ? avatarUrl(r.url,at):null)
        ??avatarUrl(r.profile,at)??avatarUrl(r.avatar,at);
      if(link)out.set(r.pos,img(link.url));
    }
  }
  await Promise.all(pending);
  return out;
}

// 账号列表在各自的权限检查之后产生。一个请求共用一次查询，导出和流式响应不经过替换。
export async function withPortraits(env:Env,user:SessionUser,render:()=>Promise<Response>) {
  const b:Bundle={nonce:crypto.randomUUID(),user,items:[],index:new Map()};
  const res=await requests.run(b,render);
  if(!b.items.length||res.status!==200||!res.headers.get('content-type')?.startsWith('text/html')
    ||res.headers.has('content-disposition')) return res;
  const urls=await resolve(env,b).catch(()=>{console.warn('[avatars] fallback');return new Map<number,string>();});
  const html=(await res.text()).replace(new RegExp('<!--'+b.nonce+':([0-9]+)-->','g'),(_,k)=>urls.get(+k)??'');
  const output=new Response(html,res);
  output.headers.delete('Content-Length');
  output.headers.set('Cache-Control','private, no-store');
  return output;
}
