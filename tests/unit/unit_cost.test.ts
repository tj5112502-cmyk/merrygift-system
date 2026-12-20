import test from 'node:test';
import assert from 'node:assert/strict';
import {seededDb} from '../bench/seed';
import {d1} from './d1shim';
import {saveUnitCost} from '../../src/app/unit_cost';
import {productsPage} from '../../src/app/products';

function setup(){
  const db=seededDb(4,4,1);
  const env:any={DB:d1(db)};
  const u:any={id:1,shop_scope:'1',role:'supervisor'};
  const fields={shop:'1',sku:'s1_1_0',product:'p1_1',apply:'1',cost:'50.000',was:'none',stamp:'0'};
  const read=()=>db.prepare('SELECT * FROM sku_costs WHERE shop_id=1 AND sku_id=?').get(fields.sku);
  const put=(over:Record<string,unknown>={},user=u)=>saveUnitCost(env,user,'zh',{...fields,...over});
  return {db,env,u,fields,read,put};
}
test('快捷成本并发提交仅一笔入库，旧值保护、修改与原审计一起生效',async()=>{
  const {db,put,read}=setup();
  const tries=await Promise.all([put(),put(),put()]);
  assert.equal(tries.filter(r=>!r.err).length,1);
  assert.equal(read().cost_minor,5000000);
  const next={stamp:String(read().updated_at),was:'5000000',cost:'62000'};
  assert.ok(!(await put(next)).err);
  assert.ok((await put({...next,cost:'64000'})).err);
  assert.equal(read().cost_minor,6200000);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='sku_costs.update'").get().n,2);
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'audit failed'); END");
  await assert.rejects(put({...next,was:'6200000',stamp:String(read().updated_at),cost:'3000'}));
  assert.equal(read().cost_minor,6200000);
  db.close();
});
test('行内成本不接受空金额、跨店、删除商品、错误SKU和分币种覆盖，只对主管和管理员显示',async()=>{
  const {db,env,u,fields,put,read}=setup();
  for(const over of [{cost:''},{cost:'0'},{cost:'-2'},{cost:['42','5']},{stamp:'bad'},{product:'p1_2'},{sku:'s1_0_1',product:'p1_0'},
    {sku:'s2_1_0',shop:'2',product:'p2_1'},{apply:''},{apply:['1','1']}]){
    assert.ok((await put(over)).err);
    assert.equal(read(),undefined);
  }
  for(const role of ['brand_manager','ops','bd','warehouse'])assert.ok((await put({},{...u,role})).err);
  assert.ok(!(await put({}, {...u, role:'admin'})).err);
  db.exec("UPDATE sku_costs SET cny_milli=1500,idr_part_minor=4000");
  assert.ok((await put({stamp:String(read().updated_at),was:'5000000',cost:'5'})).err);
  assert.equal(read().cny_milli,1500);
  const html=await productsPage(env,u,'zh',{all:'1'});
  assert.match(html,/分币种成本/);
  assert.match(html,/action="\/products\/cost"/);
  assert.doesNotMatch(html,new RegExp('name="sku" value="'+fields.sku+'"'));
  assert.doesNotMatch(await productsPage(env,{...u,role:'brand_manager'},'zh',{}),/action="\/products\/cost"/);
  db.close();
});
