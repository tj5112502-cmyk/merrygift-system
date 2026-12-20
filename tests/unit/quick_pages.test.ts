import test from 'node:test';
import assert from 'node:assert/strict';
import {prefetchAllowed,quickPaths,speculative} from '../../src/app/quick_pages';
import {page} from '../../src/app/layout';
import {web} from '../../src/app/web';

test('预取仅放行已检查的固定纯读路径，访客不加载推测规则',()=>{
  assert.ok(!page(null,'zh','/','登录','').includes('speculationrules'));
  for(const p of quickPaths){
    assert.ok(prefetchAllowed(new URL(p,'https://local.test')));
    assert.ok(!prefetchAllowed(new URL(p+'?q=1','https://local.test')));
  }
  assert.ok(speculative(new Request('https://local.test',{headers:{Purpose:'Prefetch'}})));
  assert.ok(!speculative(new Request('https://local.test')));
});
test('主动预取危险路径在鉴权查库之前即停止，无登录会话不返回页面',async()=>{
  for(const path of ['/logout','/lang/en','/kb/scripts','/kb/product/1/100','/kol/inbox/1/c1','/kol/outreach/search?go=1',
    '/kol/c/1/file/invoice','/fulfillment/buyers.csv','/orders','/tickets?state=all','/admin','/admin/audit']){
    const r=await web.request('https://local.test'+path,{headers:{'sec-purpose':'prefetch;prerender',cookie:'mg_session=any'}},{});
    assert.equal(r.status,204,path);
    assert.equal(r.headers.get('cache-control'),'no-store');
    assert.ok(!r.headers.get('set-cookie'));
  }
  assert.equal((await web.request('https://local.test/tickets',{headers:{purpose:'prefetch'}},{})).status,204);
});
