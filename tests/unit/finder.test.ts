import {commandPages,commandJS} from '../../src/app/command_panel';
import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const boss = {id:1,role:'admin',shop_scope:'*',username:'boss',display_name:'Boss',lang:'zh'} as const;
const bd = {...boss,id:2,role:'bd',username:'bd1',shop_scope:'1'} as const;
const sup = {...boss,id:3,role:'supervisor',username:'sup'} as const;
const bm = {...boss,id:4,role:'brand_manager',username:'bm'} as const;
function fixture() {
  const db = schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','1','x',1,0,0),(3,'sup','Sup','supervisor','*','x',1,0,0),
      (4,'bm','Brand','brand_manager','*','x',1,0,0),(5,'bd2','B','bd','*','x',1,0,0);
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at) VALUES(1,'alpha','id-a',2,0,0),(2,'beta','id-b',5,0,0);
    INSERT INTO kol_projects(id,name,shop_id,created_at,updated_at) VALUES (1,'P1',1,0,0),(2,'P2',2,0,0);`);
  const env = { DB:d1(db) } as any;
  const row = (sql:string,...args:unknown[]) => db.prepare(sql).get(...args);
  return { db,env,row };
}
import { findWorkspace } from '../../src/app/finder';
import { web } from '../../src/app/web';

function sample() {
  const {env,db}=fixture();
  db.exec(`INSERT INTO kol_collabs(id,shop_id,creator_id,bd_user_id,stage,quote_minor,created_at,updated_at)
     VALUES(1,1,1,2,'draft',123987654,1,1),(2,2,1,2,'draft',123987654,1,1),(3,1,2,5,'draft',123987654,1,1);
     INSERT INTO orders(shop_id,order_id,order_type,day,status,synced_at,buyer_hash)
     VALUES(1,'9223372036854775809','sale','2026-12-19','COMPLETED',1,'secret-buyer'),
     (2,'9223372036854775810','sale','2026-12-19','COMPLETED',1,'secret-buyer');
     INSERT INTO products(shop_id,product_id,title,status,synced_at) VALUES
     (1,'9223372036854775820','Aroma <Tea>','ACTIVATE',1),(2,'11111','Aroma B','ACTIVATE',1),
     (1,'7777','Aroma del','DELETED',1);
     INSERT INTO product_skus(shop_id,product_id,sku_id,synced_at)
     VALUES(1,'9223372036854775820','A',1),(2,'11111','B',1),(1,'7777','C',1)`);
  return {env,db};
}
test('全局搜索按当前账号与店铺限制达人和合作，不把报价、用户资料或其他店铺带回',async()=>{
  const {env}=sample();
  const ask=(q:string,u:any=bd)=>findWorkspace(env,u,q);
  assert.deepEqual(await ask('#3'),[]);
  assert.deepEqual(await ask('#2'),[]);
  assert.equal((await ask('1'))[0].href,'/kol/c/1');
  assert.equal((await ask('#3',sup))[0].href,'/kol/c/3');
  assert.equal((await ask('@ALP'))[0].href,'/kol/identities/1?shop=1');
  assert.deepEqual(await ask('@beta'),[]);
  assert.deepEqual(await ask('@alpha',{...bd,role:'warehouse'}),[]);
  assert.deepEqual(await ask('9223372036854775810'),[]);
  const order=await ask('92233720368547758');
  assert.equal(order.find(d=>d.kind==='order')?.href,'/orders/list?shop=1&id=9223372036854775809&detail=1');
  assert.equal((await ask('aroma')).length,1);
  assert.equal((await ask('aroma'))[0].href,'/products?shop=1&product=9223372036854775820');
  assert.equal((await ask('Aroma',boss))[1].href,'/products/p/1/9223372036854775820');
  assert.equal((await ask(''))[0].href,'/orders/list?shop=1');
  assert.equal((await ask('',boss)).length,2);
  assert.deepEqual(await ask('x'.repeat(81)),[]);
  assert.deepEqual(await ask('%_'),[]);
  assert.deepEqual(await ask('alpha',{...bd,shop_scope:''}),[]);
  const data=await Promise.all(['#1','@alpha','92233720368547758','aroma',''].map(q=>ask(q)));
  for(const hit of data.flat())assert.deepEqual(Object.keys(hit).sort(),['detail','href','kind','label']);
  assert.doesNotMatch(JSON.stringify(data),/secret-buyer|id-a|123987654|id-b/);
  const res=await web.request('https://example.test/nav/find',{},env);
  assert.equal(res.status,302);
  assert.equal(res.headers.get('location'),'/login');
});
test('按账号前缀、合作号、订单号走索引，搜索顺序与只读限制',async()=>{
  const {env,db}=sample();
  const plans:string[]=[];
  const run=env.DB.batch;
  env.DB.batch=async(stmts:any[])=>{
    for(const s of stmts){
      assert.match(s.__sql,/^WITH scope/);
      plans.push(...db.prepare('EXPLAIN QUERY PLAN '+s.__sql).all(...s.__args).map((r:any)=>String(r.detail)));
    }
    return run(stmts);
  };
  await findWorkspace(env,bd,'92233720368547758');
  await findWorkspace(env,bd,'#1');
  assert.ok(plans.some(s=>/SEARCH o USING/.test(s)));
  assert.ok(!plans.some(s=>/SCAN (cr|k|o|f)\b/.test(s)),plans.join('\n'));
});
test('快捷操作只打开原有入口，菜单先按角色过滤，无注销、外站或直接提交',()=>{
  const list=(u:any)=>commandPages(u,'zh').map(x=>x.href);
  assert.ok(list(boss).includes('/ads#import'));
  assert.ok(list(bd).includes('/kol#propose'));
  assert.ok(!list(bd).includes('/admin'));
  assert.ok(!list(bd).includes('/ads#import'));
  assert.ok(!list(bm).includes('/kol#propose'));
  assert.ok(!list({...bd,role:'ops'}).some(x=>x.startsWith('/kol')));
  assert.ok(list(boss).every(x=>x.startsWith('/')&&!x.startsWith('//')&&!x.includes('logout')));
  assert.doesNotThrow(()=>new Function(commandJS.slice(8,-9)));
  assert.doesNotMatch(commandJS,/innerHTML|requestSubmit|\.submit\(/);
});
