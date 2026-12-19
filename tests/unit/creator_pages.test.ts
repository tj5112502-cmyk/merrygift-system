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
import { Hono } from 'hono';
import { kol } from '../../src/app/kol';

test('达人库检索历史别名、跨页达到旧档，合作次数只统计当前账号能看见的记录',async()=>{
  const {env,db}=fixture();
  db.exec(`UPDATE creators SET prior_handles='["pastname"]' WHERE id=1;
    WITH RECURSIVE n(i) AS (SELECT 3 UNION ALL SELECT i+1 FROM n WHERE i<301)
      INSERT INTO creators(id,handle,created_at,updated_at) SELECT i,'acct'||i,i,i FROM n;
    INSERT INTO kol_collabs(creator_id,shop_id,bd_user_id,created_at,updated_at) VALUES(1,1,2,1,1),(1,1,5,1,1),(1,2,2,1,1)`);
  const app=new Hono<any>();
  app.use('*',async(c,next)=>{c.set('user',c.env.actor??bd);c.set('lang','zh');await next();});
  app.route('/kol',kol);
  const html=async(q:string)=>{const r=await app.request('/kol/creators?'+q,{},env);assert.equal(r.status,200);return r.text();};
  assert.match(await html('pg=7'),/\/kol\/identities\/1"/);
  assert.match(await html('q=pastname'),/<td class="num">1<\/td>/);
  env.actor={...sup,shop_scope:'1'};
  assert.match(await html('q=alpha'),/<td class="num">2<\/td>/);
  env.actor=boss;
  assert.match(await html('q=alpha'),/<td class="num">3<\/td>/);
});
