import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {filterJS} from '../../src/app/filters';

function fixture(opts:{method?:string; action?:string; extra?:boolean; submitter?:boolean}={}){
  const listeners:Record<string,Function>={}, global:Record<string,Function>={}, button={hidden:false,dataset:{},parentElement:{tagName:'FORM'}};
  const from={name:'from',value:'2026-12-01',validity:{valid:true},hasAttribute:(_name:string)=>false},to={...from,name:'to',value:'2026-12-20'};
  let fired=0, timer:Function|undefined,ms=0;
  const form={
    method:opts.method??'get', action:opts.action??'/orders', isConnected:true,
    querySelector:(s:string)=>s.includes('formaction')?opts.submitter:s.includes('textarea')?opts.extra:button,
    querySelectorAll:()=>[from,to],
    addEventListener:(k:string,fn:Function)=>listeners[k]=fn,checkValidity:()=>true, requestSubmit:()=>fired++,
  };
  runInNewContext(filterJS.slice(8,-9),{
    matchMedia:()=>({matches:false}),addEventListener:()=>{},HTMLFormElement:{prototype:{requestSubmit(){}}},
    URL,location:new URL('https://local.test/'),document:{
      querySelectorAll:(s:string)=>s.startsWith('form')?[form]:[], addEventListener:(k:string,fn:Function)=>global[k]=fn,
    },setTimeout:(fn:Function,duration:number)=>{timer=fn;ms=duration},clearTimeout:()=>timer=undefined,
  });
  return {button,from,to,change:(select=false)=>listeners.change?.({target:{matches:(s:string)=>s==='select'?select:true}}),
    edit:()=>global.input({target:{form:{method:'post'}}}),fire:()=>{timer?.();timer=undefined;return fired},delay:()=>ms};
}
test('自动筛选只对明确的本站 GET 控件生效，复杂提交保留手动操作',()=>{
  for(const opts of [{method:'post'},{action:'//other.test'},{submitter:true}]){
    const f=fixture(opts);
    f.change(true);
    assert.equal(f.fire(),0);
    assert.equal(f.button.hidden,false);
  }
  const search=fixture({extra:true});
  assert.equal(search.button.hidden,false);
  search.change(true);
  assert.equal(search.fire(),1);
});
test('快速筛选等日期完整有效，连续修改只触发一次，有表单待保存时中止',()=>{
  const f=fixture();
  assert.equal(f.button.hidden,true);
  f.from.value='2026-12-22';f.change();
  assert.equal(f.fire(),0);
  assert.equal(f.button.hidden,false);
  f.to.value='2026-12-23';f.change();f.to.value='2026-12-24';f.change();
  assert.equal(f.delay(),400);
  assert.equal(f.fire(),1);
  f.change(true);f.edit();
  assert.equal(f.button.hidden,false);
  assert.equal(f.fire(),1);
  f.change(true);
  assert.equal(f.fire(),1);
});

test('视频发布时间可留空，反向区间和输入不完整时阻止自动筛选',()=>{
  const f=fixture({extra:true,action:'/video/summary'});
  f.from.name='pf'; f.to.name='pt';
  for (const d of [f.from,f.to]) {
    d.hasAttribute=name=>name==='data-optional';
    d.value='';
  }
  f.change(true);
  assert.equal(f.fire(),1);
  f.from.value='2026-12-20'; f.to.value='2026-12-01'; f.change(true);
  assert.equal(f.fire(),1);
  f.from.value=''; f.from.validity.valid=false; f.change();
  assert.equal(f.fire(),1);
  f.from.validity.valid=true; f.change();
  assert.equal(f.delay(),400);
  assert.equal(f.fire(),2);
  assert.equal(f.button.hidden,false);
});
