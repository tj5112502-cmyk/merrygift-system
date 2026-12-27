import assert from 'node:assert/strict';
import test from 'node:test';
import { financeCheckPage } from '../../src/app/biz';
import { shopCheckPage } from '../../src/app/shop_check';
import { jakartaDay, now, type Env, type SessionUser } from '../../src/env';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

const user = {role:'admin', shop_scope:'1', id:1, lang:'zh', username:'test', display_name:'Demo'} as SessionUser;
const day = jakartaDay(now() - 86400);
type MoneyPart = [string|null, number|null];

function fixture() {
  const db=schemaDb(), env={DB:d1(db)} as Env;
  db.exec(`INSERT INTO apps VALUES(1,'test','k','unused','z',1,1),(2,'test2','k2','unused','z2',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'Test','active',1,1),(2,2,'Other','active',1,1);
    INSERT INTO fin_statements(shop_id,statement_id,statement_time,day,currency,settlement_minor,tx_synced,synced_at)
    VALUES(2,'BILL',1,'${day}','IDR',999999,1,1);
    INSERT INTO fin_transactions(shop_id,tx_id,statement_id,currency,settlement_minor,synced_at)
    VALUES(2,'other','BILL','IDR',999999,1);`);
  for (const job of ['orders','returns','finance','cancellations','affiliate_orders']) {
    db.prepare("INSERT INTO sync_runs(shop_id,resource,status,started_at,finished_at,window_from,window_to) VALUES(1,?,'ok',unixepoch()-620,unixepoch()-600,unixepoch()-280000,unixepoch()-620)").run(job);
  }
  const insertBill=db.prepare("INSERT INTO fin_statements(shop_id,statement_id,statement_time,day,currency,settlement_minor,tx_synced,synced_at) VALUES(1,'BILL',1,?,?,?,?,1)");
  const insertPart=db.prepare("INSERT INTO fin_transactions(shop_id,tx_id,statement_id,type,currency,settlement_minor,synced_at) VALUES(1,?,'BILL','TEST',?,?,1)");
  function seed(bill:MoneyPart, parts:MoneyPart[], synced=1) {
    db.exec('DELETE FROM fin_transactions WHERE shop_id=1; DELETE FROM fin_statements WHERE shop_id=1;');
    insertBill.run(day,bill[0],bill[1],synced);
    for (const [i,[currency,amount]] of parts.entries()) insertPart.run(String(i),currency,amount);
  }
  const render=(lang:'zh'|'en'|'id'='zh')=>financeCheckPage(env,user,lang,{shop:'1'});
  async function cells(lang:'zh'|'en'|'id'='zh') {
    const row=(await render(lang)).match(/<tr>[^]*?<\/tr>/g)?.find(x=>x.includes('BILL'));
    assert.ok(row);
    return Array.from(row.matchAll(/<td[^>]*>(.*?)<\/td>/g),m=>m[1]);
  }
  return {db,env,seed,cells,render,summary:()=>shopCheckPage(env,user,'zh',day,now())};
}

test('两个核对入口在明细不全、金额缺失和跨币种时均不显示零差额',async t=>{
  const f=fixture(); t.after(()=>f.db.close());
  const noNetwork=t.mock.method(globalThis,'fetch',async()=>{throw Error('no network')});
  const cases:Array<[MoneyPart,MoneyPart[],number]>=[
    [['IDR',120000],[['USD',120000]],1],
    [['IDR',0],[],1],
    [['IDR',120000],[['IDR',120000],['IDR',null]],1],
    [['IDR',120000],[['IDR',120000]],0],
    [['IDR',null],[['IDR',0]],1],
    [[null,0],[[null,0]],1],
    [['IDR',0],[[null,0]],1],
    [['<svg>',10],[['<svg>',10]],1],
  ];
  for (const [bill,parts,synced] of cases) {
    f.seed(bill,parts,synced);
    assert.deepEqual((await f.cells()).slice(-2),['—','明细待核实']);
    assert.match(await f.summary(),/明细待核实 1/);
  }
  assert.equal((await f.cells('en')).at(-1),'Details to check');
  assert.equal((await f.cells('id')).at(-1),'Rincian perlu diperiksa');
  assert.doesNotMatch(await f.render(),/<svg> 0\.1/);
  assert.equal(noNetwork.mock.callCount(),0);
});

test('结算核对按单据币种和店铺对照，小差异不被忽略，真实零值仍可核实',async t=>{
  const f=fixture(); t.after(()=>f.db.close());
  f.seed(['IDR',0],[['IDR',0]]);
  assert.deepEqual((await f.cells()).slice(-2),['IDR 0','IDR 0']);
  assert.match(await f.summary(),/逐单金额一致/);
  f.seed(['USD',120000],[['USD',123000],['USD',-3000]]);
  assert.deepEqual((await f.cells()).slice(-2),['USD 1,200','USD 0']);
  assert.match(await f.summary(),/逐单金额一致/);
  f.seed(['IDR',120000],[['IDR',119900]]);
  assert.match(await f.render(),/<td class="bad">IDR 1<\/td>/);
  assert.match(await f.summary(),/有差异 1/);
  f.seed(['IDR',120000],[['IDR',120001]]);
  assert.equal((await f.cells()).at(-1),'IDR -0.01');
  assert.equal(await financeCheckPage(f.env,user,'zh',{shop:'2'}),'<div class="card">—</div>');
});

test('结算明细的类型汇总分币种，不能相加显示为单一币种',async t=>{
  const f=fixture(); t.after(()=>f.db.close());
  f.seed(['IDR',10000],[['IDR',12300],['USD',23400]]);
  const before=f.db.prepare('SELECT total_changes() n').get()!.n;
  const rows=(await f.render()).match(/<tr>[^]*?<\/tr>/g)?.filter(x=>x.includes('<td>TEST</td>'))??[];
  assert.equal(rows.length,2);
  assert.match(rows.join(''),/>IDR 123</);
  assert.match(rows.join(''),/>USD 234</);
  assert.doesNotMatch(rows.join(''),/>IDR 357</);
  assert.equal(f.db.prepare('SELECT total_changes() n').get()!.n,before);
});
