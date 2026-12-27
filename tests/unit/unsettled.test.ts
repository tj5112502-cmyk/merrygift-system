import test from 'node:test';
import assert from 'node:assert/strict';
import {schemaDb} from './schema';
import {d1} from './d1shim';
import {encryptString} from '../../src/lib/crypto';
import {now} from '../../src/env';
import {parseTx,readUnsettled,syncUnsettled} from '../../src/hub/unsettled';
import {refreshUnsettled,unsettledPage} from '../../src/app/unsettled_page';

async function setup(t:any,list:any[]){
  const db=schemaDb();
  const env={DB:d1(db),TTS_API_BASE:'https://example.invalid',MASTER_KEY:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')} as any;
  const enc=await encryptString(env.MASTER_KEY,'offline');
  for(const n of [1,2]){
    db.prepare("INSERT INTO apps VALUES(?,?,?,?,?,1,1)").run(n,'a'+n,'k'+n,enc,'s'+n);
    db.prepare("INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(?,?,?,'active',1,1)").run(n,n,'Shop'+n);
    db.prepare("INSERT INTO shop_credentials(shop_id,access_token_enc,refresh_token_enc,access_expires_at,refresh_expires_at,refreshed_at) VALUES(?,?,?,1,1,1)").run(n,enc,enc);
  }
  const mode={calls:0,hook:(_q:URLSearchParams):any=>null};
  t.mock.method(globalThis,'fetch',async(url:string)=>{
    const q=new URL(url).searchParams;mode.calls++;
    const bad=mode.hook(q);if(bad)return Response.json(bad);
    const from=Number(q.get('page_token')||0),size=Number(q.get('page_size'));
    const hit=q.get('order_id')?list.filter(x=>x.order_id===q.get('order_id')):list;
    return Response.json({code:0,data:hit.length?{transactions:hit.slice(from,from+size),total_count:hit.length,next_page_token:from+size<hit.length?String(from+size):''}:{}});
  });
  return {db,env,mode};
}
const tx=(i:number,o:any={})=>({id:'t'+i,type:'ORDER',order_id:String(500000+i),currency:'IDR',est_settlement_amount:'80',est_revenue_amount:'100',est_fee_tax_amount:'-15',est_shipping_cost_amount:'-5',
  order_create_time:1000+i,fee_tax_breakdown:{fee:{dynamic_commission_amount:'-10',affiliate_commission_amount:'-5',affiliate_commission_before_pit_amount:'-6',transaction_fee_amount:'0'}},...o});
const boss={id:1,role:'admin',shop_scope:'*'} as any;

test('整店读完再替换快照，签收与未签收分开，按预计日归类，参考字段不当扣费，币种不混加',async t=>{
  const late=String(now()-3*86400),soon=String(now()+2*86400);
  const list=[...Array.from({length:150},(_,i)=>tx(i)),tx(200,{order_delivery_time:5,estimated_settlement:late,unsettled_reason:'waiting'}),tx(201,{order_delivery_time:5,estimated_settlement:soon}),
    tx(202,{order_delivery_time:5,estimated_settlement:'Delivered + 3 days'}),tx(203,{currency:'USD'})];
  const {env,mode}=await setup(t,list);
  const real=Date.now;let extra=0;t.mock.method(Date,'now',()=>real()+extra);
  mode.hook=q=>{if(!q.get('page_token'))extra=30_000;return null};
  assert.equal(await syncUnsettled(env,1,20_000),false);
  let st=await readUnsettled(env,1);
  assert.equal(st.snap,null);assert.equal(st.run!.seen,100);
  mode.hook=()=>null;
  assert.equal(await syncUnsettled(env,1,20_000),true);
  st=await readUnsettled(env,1);const s=st.snap!;
  assert.equal(s.all.n,153);assert.equal(s.open.n,150);assert.equal(s.delivered.n,3);assert.equal(s.all.net,153*8000);
  assert.equal(Object.values(s.days).length,2);assert.equal(s.noDate.n,1);assert.equal(s.mixed,true);
  assert.deepEqual(Object.keys(s.fees).sort(),['affiliate_commission_amount','dynamic_commission_amount']);
  const html=await unsettledPage(env,boss,'zh',{});
  assert.match(html,/已过预计日期/);assert.match(html,/动态佣金/);assert.match(html,/其他币种/);
});

test('读取出错保留旧快照，不外露平台原文；店铺权限；明细点开才调接口',async t=>{
  const {env,mode}=await setup(t,[tx(1),tx(2,{type:'<i>X</i>'})]);
  await syncUnsettled(env,1,20_000);
  mode.hook=()=>({code:105005,message:'secret'});
  await syncUnsettled(env,1,20_000);
  const st=await readUnsettled(env,1);
  assert.equal(st.snap!.all.n,2);assert.equal(st.err,'105005');assert.ok(!JSON.stringify(st).includes('secret'));
  mode.hook=()=>null;mode.calls=0;
  await unsettledPage(env,boss,'zh',{shop:'1'});assert.equal(mode.calls,0);
  const open=await unsettledPage(env,boss,'zh',{shop:'1',list:'1'});
  assert.equal(mode.calls,1);assert.ok(open.includes('500001')&&!open.includes('<i>X'));
  const one=await unsettledPage(env,boss,'zh',{shop:'1',order:'500002'});
  assert.ok(one.includes('id=500002')&&!one.includes('id=500001'));
  const sup={...boss,role:'supervisor',shop_scope:'1'};
  assert.ok(!(await unsettledPage(env,sup,'zh',{shop:'2'})).includes('Shop2'));
  assert.equal(await refreshUnsettled(env,sup,'zh','2',()=>{}),null);
  assert.equal(parseTx({}).net,0);
});
