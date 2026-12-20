import test from 'node:test';
import assert from 'node:assert/strict';
import {seededDb} from '../bench/seed';
import {d1} from './d1shim';
import {bizPage, dailyAgg, dailyReportPage,periodOf} from '../../src/app/biz';
import {dbAgg,weeklyPage} from '../../src/app/weekly';
const admin:any={id:1,role:'admin',shop_scope:'*'};
const day='2026-12-06';
test('日报、周报和经营口径可对账，隔离无平台凭据时仍能读取本地销售单',async()=>{
  const db=seededDb(12,10,437),env:any={DB:d1(db)};
  db.exec("UPDATE orders SET order_type='sample' WHERE rowid%4=0");
  for(const ids of [[1],[2],[1,2]]){
    const days=await dailyAgg(env,ids,day,day);
    const week=await dbAgg(env,ids,day,day);
    assert.equal(week.gmv,days[0].gmv);
    assert.equal(week.orders,days[0].n);
    assert.equal(week.orders,9*ids.length);
    assert.equal(week.rejected,days[0].rejected);
  }
  const html=await bizPage(env,admin,'zh',{shop:'1',from:day,to:day});
  assert.ok(html.includes('report=daily&amp;shop=1&amp;day='+day));
  const daily=await dailyReportPage(env,admin,'zh',{shop:'2',day,live:day,koc:day});
  assert.match(daily,/平台暂缺/);
  assert.match(daily,/"orders":9,/);
  assert.match(daily,/id="drText"/);
  const weekly=await weeklyPage(env,{...admin,shop_scope:'1'},'zh',{shop:'2',month:'2026-12'});
  assert.match(weekly,/id="weekly-orders">日期\t单数\tGMV\n/);
  assert.match(weekly,/name="t_gmv"/);
  assert.match(weekly,/id="wrTsv"/);
  assert.doesNotMatch(weekly,/\/orders\/list\?shop=2/);
  assert.ok(periodOf({from:'2026-13-99',to:'2026-13-99'}).len>0);
  db.close();
});
