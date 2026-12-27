import {readFileSync,readdirSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { claimForm, invitationMode } from '../../src/app/actions';
import { page } from '../../src/app/layout';
import { schemaDb } from './schema';
import { d1 } from './d1shim';

test('同一次表单提交并发重放只领取一次，不串用户，不保存正文',async()=>{
  const db=schemaDb(),env:any={DB:d1(db)},id=randomUUID();
  const attempts=await Promise.all(Array.from({length:20},()=>claimForm(env,1,id)));
  assert.equal(attempts.filter(Boolean).length,1);
  assert.equal(await claimForm(env,2,id),true);
  assert.equal(await claimForm(env,1,'bad'),false);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM api_cache WHERE key LIKE 'form:%' AND body=''").get().n,2);
  db.close();
});
test('批量邀约不能将缺失按钮、冲突按钮或数组视为确认发送',()=>{
  for(const f of [{},{save_only:'1',send_now:'1'},{send_now:['1','1']},{save_only:'0'},{send_now:'true'},{send_now:1}])
    assert.equal(invitationMode(f),null);
  assert.equal(invitationMode({save_only:'1'}),'save');
  assert.equal(invitationMode({send_now:'1'}),'send');
});
test('三语操作反馈保留无脚本提示和错误语义，未信任文本不进入脚本',()=>{
  for(const lang of ['zh','en','id'] as const){
    const msg='<img src=x onerror=alert(0)>';
    const html=page(null,lang,'/','title','body',{msg,err:true});
    assert.ok(!html.includes(msg));
    assert.match(html,/role="alert" aria-live="assertive"/);
    assert.match(html,/data-no autofocus/);
    assert.match(page(null,lang,'/','title','body',{msg}),/role="status" aria-live="polite"/);
    assert.ok(html.includes(({zh:'处理中…',en:'Working…',id:'Memproses…'})[lang]));
  }
});
test('确认提示是带引号的 HTML 属性，三类删除在表单提交时确认具体对象',()=>{
  const root=new URL('../../src/app/',import.meta.url);
  for(const name of readdirSync(root,{recursive:true}).filter(n=>n.endsWith('.ts'))){
    const s=readFileSync(new URL(name,root),'utf8');
    assert.doesNotMatch(s,/\bdata-q=(?!["'])/,name);
  }
  for(const [file,path,field] of [['biz','/orders/adspend/del','orig(r)'],['footage','/own/tags/remove','esc(t)'],['asset_library','/kol/assets/${a.id}/delete','esc(a.name)']]){
    const s=readFileSync(new URL(file+'.ts',root),'utf8');
    const at=s.indexOf('action="'+path+'"');
    assert.ok(at>=0);
    const tag=s.slice(at,s.indexOf('>',at));
    assert.ok(tag.includes('data-q="')&&tag.includes(field)&&tag.includes('onsubmit=')&&tag.includes('mgAsk'),file);
  }
});
test('历史导入、批量申请与付款复核复用确认框，数量包含表单外关联的选择',()=>{
  const root=new URL('../../src/app/',import.meta.url);
  const read=(file:string)=>readFileSync(new URL(file+'.ts',root),'utf8');
  assert.match(read('history_import'),/window\.mgReview\(message,text\.submit/);
  assert.match(read('actions'),/Array\.from\(f\.elements\)/);
  for(const [file,action] of [['kol/approvals','/kol/approvals/batch'],['kol/samples','/kol/samples/approve']]){
    const source=read(file);
    assert.equal((source.match(/data-review-items/g)??[]).length,1,file);
    const form=source.split('action="'+action+'"')[1]?.split('>')[0];
    assert.ok(form?.includes('data-review="') && form.includes('data-review-items'),action);
  }
  assert.match(read('kol/payments'),/data-review="[^>]*esc\(money\(p\.amount_minor,currency\)/);
  assert.match(read('kol_settlements'),/data-review="[^>]*esc\(m\(a\.amount\)\)/);
  for(const lang of ['zh','en','id'] as const)
    assert.ok(page(null,lang,'','','').includes('data-selected="'));
});
