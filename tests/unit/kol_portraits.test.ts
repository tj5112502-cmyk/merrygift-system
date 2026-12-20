import test from 'node:test';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {portrait,portraitResponse,withPortraits} from '../../src/app/portraits';
import {kol} from '../../src/app/kol';

const boss={role:'admin',id:1,username:'boss',display_name:'Boss',lang:'zh',shop_scope:'*'} as const;
const bd={...boss,id:2,role:'bd',shop_scope:'1'} as const;
const live='https://p16-sign.tiktokcdn.com/user-img.jpg?x-expires=2199946000&x-signature=test';
const now=Math.floor(Date.now()/1000);
function fixture() {
  const db=schemaDb();
  db.exec(`INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'shop','active',1,1),(2,2,'other','active',1,1);
    INSERT INTO users(id,username,display_name,pw_hash,role,created_at,updated_at) VALUES(1,'boss','Boss','test','admin',0,0),(2,'bd','B','test','bd',0,0);
    INSERT INTO creators(id,handle,owner_user_id,created_at,updated_at) VALUES(1,'alpha',2,0,0),(2,'other',1,0,0);
    INSERT INTO kol_avatar_cache(shop_id,handle,open_id,stored_at) VALUES(1,'alpha','scoped-private-alpha',unixepoch()),(2,'alpha','two',unixepoch()),
      (2,'other','other',unixepoch()),(1,'unowned','missing',unixepoch());
    INSERT INTO kol_samples(shop_id,id,creator_username,creator_open_id,status,first_seen_at,status_changed_at,updated_at)
      VALUES(1,'a','alpha','scoped-private-alpha','PENDING',1,1,1),(1,'b','alpha','other-id','PENDING',1,1,1);`);
  const objects:string[]=[];
  const env={DB:d1(db),MASTER_KEY:'local-test',RAW:{async get(key:string){
    objects.push(key);return {body:new Uint8Array([71,41]),httpMetadata:{contentType:'image/jpeg'}};
  }}} as any;
  const html=async(fn:()=>string,u:any=boss)=> (await withPortraits(env,u,async()=>new Response(fn(),{headers:{'Content-Type':'text/html'}}))).text();
  const route=async(path:string,u:any=boss)=>portraitResponse(env,u,path.split('/').at(-2)!,path.split('/').at(-1)!);
  return {env,objects,db,html,route};
}
const link=(s:string)=>/<img src="([^"]+)"/.exec(s)?.[1];

test('同一页头像一次批量取，按当前店铺身份核对，保留可复制的 ID',async()=>{
  const {env,db,html}=fixture();
  const text=await html(()=> Array(120).fill('').map(()=>portrait('@ALPHA',1,{sample:'a'})+'@alpha').join(''));
  assert.match(text,/kol-face/);
  assert.match(text,/aria-hidden="true"/);
  assert.match(text,/loading="lazy" decoding="async" referrerpolicy="no-referrer"/);
  assert.equal(text.match(/<img /g)?.length,120);
  assert.equal(text.match(/@alpha/g)?.length,120);
  assert.equal(env.DB.stats.queries,1);
  assert.doesNotMatch(text,/scoped-private-alpha|<!--|x-signature|creator_open_id/);
  const other=await html(()=>portrait('alpha',2));
  assert.notEqual(link(text),link(other));
  assert.equal(link(await html(()=>portrait('alpha',1,{sample:'b'}))),undefined);
  assert.equal(link(await html(()=>portrait('alpha',1,{open:'other-id'}))),undefined);
  assert.equal(link(await html(()=>portrait('alpha',1,{creator:2}))),undefined);
  assert.equal(link(await html(()=>portrait('alpha',1,{sample:'absent'}))),undefined);
  assert.equal(link(await html(()=>portrait('alpha',2),bd)),undefined);
  assert.equal(link(await html(()=>portrait('other'),bd)),undefined);
  assert.equal(link(await html(()=>portrait('unowned'))),undefined);
  db.exec(`UPDATE creators SET handle='new',prior_handles='["alpha"]' WHERE id=1`);
  assert.equal(link(await html(()=>portrait('alpha',1))),undefined);
});

test('私有图片只给当前登录者，跨用户、跨权限、过期、改路径都不访问存储',async()=>{
  const {html,route,objects,db}=fixture();
  const url=link(await html(()=>portrait('alpha',1),bd))!;
  assert.match(url,/^\/kol\/avatars\/1-/);
  for(const x of [null,boss,{...bd,id:3},{...bd,role:'ops'},{...bd,shop_scope:'2'}])
    assert.equal((await route(url,x)).status,404);
  for(const bad of [url+'f',url.replace('/1-','/2-'),url.replace(/-\d+\/([a-f0-9]+)$/,'-1111111111/$1')])
    assert.equal((await route(bad,bd)).status,404);
  assert.equal(objects.length,0);
  const image=await route(url,bd);
  assert.equal(image.status,200);
  assert.equal(image.headers.get('Content-Type'),'image/jpeg');
  assert.equal(image.headers.get('x-content-type-options'),'nosniff');
  assert.match(image.headers.get('cache-control')! ,/private/);
  assert.equal(objects.length,1);
  db.exec('UPDATE kol_avatar_cache SET stored_at=1');
  assert.equal(link(await html(()=>portrait('alpha',1))),undefined);
});

test('复用会话图片须能读本店唯一会话，BD 无权查看的、同名冲突的或非白名单的图片不显示',async()=>{
  const {db,html}=fixture();
  db.prepare(`INSERT INTO kol_conversations(shop_id,id,username,avatar,synced_at) VALUES(1,'1','other',?,?)`).run(live,now);
  assert.ok(link(await html(()=>portrait('other',1))));
  assert.equal(link(await html(()=>portrait('other',1),bd)),undefined);
  assert.equal(link(await html(()=>portrait('other',1),{...boss,role:'brand_manager'})),undefined);
  db.exec("UPDATE kol_conversations SET creator_id=1 WHERE id='1'");
  assert.equal(link(await html(()=>portrait('other',1))),undefined);
  db.exec("UPDATE kol_conversations SET creator_id=NULL WHERE id='1'");
  db.prepare("INSERT INTO kol_conversations(shop_id,id,username,avatar,synced_at) VALUES(1,'2','other',?,?)").run(live,now);
  assert.equal(link(await html(()=>portrait('other',1))),undefined);
  const missing=await html(()=>portrait('portrait.test',1,{url:'javascript:alert(1)'}));
  assert.match(missing,/data-initial="PO"/);
  assert.doesNotMatch(missing,/src=|<img|javascript/i);
  assert.equal(await html(()=>portrait('"><script>',1)),'');
  assert.equal(link(await html(()=>portrait('other',1,{url:live.replace('2199946000','999')}))),undefined);
});

test('同一 Worker 并发页面上下文隔离，静态图片不查库，非 HTML 和文件保持原样',async()=>{
  const {env}=fixture();
  const render=(u:any)=>withPortraits(env,u,async()=>{
    await Promise.resolve();
    return new Response(portrait('alpha',2,{url:live}),{headers:{'Content-Type':'text/html'}});
  });
  const [a,b]=await Promise.all([render(boss),render(bd)]);
  assert.ok(link(await a.text()));
  assert.equal(link(await b.text()),undefined);
  assert.equal(env.DB.stats.queries,0);
  const exportFile=new Response('alpha,12',{headers:{'Content-Type':'text/csv'}});
  const r=await withPortraits(env,boss,async()=>{portrait('alpha',1);return exportFile;});
  assert.equal(r,exportFile);assert.equal(await r.text(),'alpha,12');
});

test('真实达人库路由展示头像，图片不触发档案更新，不能由同店另一用户复用',async()=>{
  const {env,db,objects}=fixture();
  const app=new Hono<any>();
  let user:any=boss;
  app.use('*',async(c,next)=>{c.set('user',user);c.set('lang','zh');await next();});
  app.route('/kol',kol);
  const get=(p:string)=>app.request(p,{},env);
  db.exec("INSERT INTO settings(key,value,updated_at) VALUES('usd_idr','16000',0)");
  const r=await get('/kol/creators?q=alpha');
  assert.equal(r.status,200);
  const h=await r.text();
  assert.match(h,/@alpha/);
  assert.match(h,/class="kol-face"/);
  const img=link(h)!;
  assert.ok(img);
  assert.equal((await get(img)).status,200);
  user=bd;
  assert.equal((await get(img)).status,404);
  user=null;
  assert.equal((await get(img)).status,404);
  assert.equal(objects.length,1);
  assert.equal(db.prepare('SELECT updated_at FROM creators WHERE id=1').get().updated_at,0);
});
