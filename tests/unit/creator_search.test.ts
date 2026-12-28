import test from 'node:test';
import assert from 'node:assert/strict';
import {commonCriteria,filterCreators,findForm,findTabs,matchRadar,searchUrl} from '../../src/app/creator_search';

test('找达人跨来源只传公共筛选，切换不带自动查询、模板、选中项及游标',()=>{
  const q={keyword:'@Foo',fmin:'0',fmax:'500',shop:'2',no_mcn:'1',new_only:'1',go:'1',cursor:'cursor',pick:'id',batch:'1',template:'2'};
  const f=commonCriteria(q);
  for(const v of ['market','creators','radar'] as const){
    const url=new URL(searchUrl(v,q),'https://local');
    assert.deepEqual(commonCriteria(Object.fromEntries(url.searchParams)),f);
    assert.deepEqual([...url.searchParams.keys()].sort(),['fmin','fmax','no_mcn','new_only','shop',v==='market'?'keyword':'q'].sort());
  }
  assert.deepEqual(commonCriteria({q:'abc',shop:'bad',fmax:'1e6',fmin:'-1'}),{q:'abc'});
  for(const L of ['zh','id','en'] as const){
    const text=findTabs(L,'market',q)+findForm(L,'radar',{q:'"><script>'});
    assert.doesNotMatch(text,/go=|undefined|<script>/);
    assert.match(text,/&lt;script&gt;/);
    assert.ok(text.includes('href="/kol/outreach"'));
  }
});
test('雷达和本地筛选上限、缺少粉丝数、合作标记、MCN、文本按同一输入过滤',()=>{
  const q={q:'@Foo',fmin:'100',fmax:'500',no_mcn:'1',new_only:'1'};
  const row={handle:'test',nickname:'foo',follower_count:100,mcn_name:null,has_collaborated:0};
  const {f,word,query,args}=filterCreators(q);
  assert.equal(word,'foo');
  assert.deepEqual(args,['foo','foo','foo',100,500]);
  assert.doesNotMatch(query,/foo/);
  assert.ok(matchRadar(f,row));
  assert.ok(matchRadar(f,{...row,follower_count:500}));
  for(const obj of [{nickname:null},{follower_count:null},{follower_count:501},{follower_count:99},{mcn_name:'A'},{has_collaborated:1}])
    assert.equal(matchRadar(f,{...row,...obj}),false);
})
