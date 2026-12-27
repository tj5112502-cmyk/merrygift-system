import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {encryptString} from '../../src/lib/crypto';
import {now} from '../../src/env';
import {hotList} from '../../src/hub/bestsellers';
import {canSeeHot,hotPage,rangeText} from '../../src/app/hot_rank';

async function setup(t:any,reply:(path:string,q:URLSearchParams)=>any){
  const db=schemaDb();
  const env={DB:d1(db),TTS_API_BASE:'https://example.invalid',MASTER_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')} as any;
  const enc=await encryptString(env.MASTER_KEY,'offline');
  db.prepare("INSERT INTO apps VALUES(1,'a','a',?,'s',1,1)").run(enc);
  db.exec(`INSERT INTO shops(id,app_id,name,tts_shop_id,status,created_at,updated_at) VALUES(1,1,'MG','T1','active',1,1);
    INSERT INTO products(shop_id,product_id,synced_at) VALUES(1,'P1',1);
    INSERT INTO creators(id,handle,created_at,updated_at) VALUES(1,'ani',0,0)`);
  db.prepare("INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(1,?,?,1,1,1)").run(enc,enc);
  const calls:string[]=[];
  t.mock.method(globalThis,'fetch',async(url:string)=>{
    const u=new URL(url);
    if(u.pathname.endsWith('/categories'))return Response.json({code:0,data:{categories:[{id:'601450',parent_id:'0',local_name:'Kecantikan'}]}});
    calls.push(u.pathname+' '+u.searchParams.get('date'));
    return Response.json(reply(u.pathname,u.searchParams));
  });
  return {db,env,calls};
}
const boss={id:1,role:'admin',shop_scope:'*'} as any;
const day=(i:number)=>new Date((now()+7*3600-i*86400)*1000).toISOString().slice(0,10);

test('最新一天没出数就往前找，6 小时内不重复调用，平台报错用旧榜并标明',async t=>{
  let down=false;
  const {env,db,calls}=await setup(t,(_p,q)=>down?{code:500,message:'secret'}:q.get('date')===day(1)?{code:36009,message:'date'}:q.get('date')===day(2)?{code:0,data:{}}
    :{code:0,data:{products:[{rank:2,id:'9',name:'B'},{rank:1,id:'8',name:'A',gmv_range:'Rp97000.00~Rp191000.00'}]}});
  const r=await hotList(env,'products','7D','601450');
  assert.equal(r.day,day(3));assert.deepEqual(r.rows.map(x=>x.id),['8','9']);assert.equal(calls.length,3);
  await hotList(env,'products','7D','601450');assert.equal(calls.length,3);
  down=true;db.exec('UPDATE api_cache SET at=1');
  const stale=await hotList(env,'products','7D','601450');assert.equal(stale.stale,true);assert.equal(stale.at,r.at);
  const used=calls.length;
  assert.equal((await hotList(env,'products','7D','601450')).stale,true);assert.equal(calls.length,used); // 出错后 10 分钟内不再逐次重试
  const html=await hotPage(env,boss,'zh',{kind:'videos'});
  assert.match(html,/暂时没有返回榜单/);assert.ok(!html.includes('secret'));
});

test('标出自营商品和已有达人，关键词取并集，内容转义，图片只收 https',async t=>{
  const {env}=await setup(t,p=>({code:0,data:p.includes('products')?{products:[
    {rank:1,id:'1',name:'Parfum <b>X</b>',shop_id:'T1',shop_name:'MG',product_image:{thumb_urls:['javascript:alert(1)']}},
    {rank:2,id:'2',name:'Hampers Natal',shop_id:'T9',shop_name:'Lain',product_image:{thumb_urls:['https://img.example/x.jpg']}},{rank:3,id:'3',name:'Sabun',shop_id:'T9'}]}
    :p.includes('videos')?{videos:[{rank:1,id:'77',nick_name:'N',views:5,product_infos:[{product_id:'P1',product_name:'Punya kita'}]}]}
    :{creators:[{rank:1,user_name:'Ani',nick_name:'A'},{rank:2,user_name:'budi',nick_name:'B',followers_count:5000},{rank:3,user_name:'adagency',nick_name:'C',followers_count:136}]}}));
  const p=await hotPage(env,boss,'zh',{q:'parfum，hampers'});
  assert.ok(p.includes('Parfum &lt;b&gt;X')&&p.includes('Hampers Natal')&&!p.includes('Sabun'));
  assert.equal(p.match(/>我们的</g)?.length,1);assert.ok(!p.includes('javascript:'));assert.match(p,/img\.example/);
  assert.match(await hotPage(env,boss,'zh',{kind:'videos'}),/Punya kita <span class="pill ok">我们的/);
  const c=await hotPage(env,boss,'zh',{kind:'creators'});
  assert.ok(!c.includes('adagency')&&c.includes('已隐藏 1 个粉丝不到'));
  assert.equal(c.match(/达人库已有/g)?.length,1);assert.match(c,/keyword=budi&amp;shop=1/);
  assert.ok(!(await hotPage(env,{...boss,role:'brand_manager'},'zh',{kind:'creators'})).includes('keyword=budi'));
  assert.equal(canSeeHot({...boss,role:'warehouse'}),false);
  assert.match(rangeText('Rp97000.00~Rp191000.00'),/^Rp97.000 – Rp191.000$/);
});
