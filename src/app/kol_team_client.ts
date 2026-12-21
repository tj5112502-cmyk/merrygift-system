// 同源小窗，正文、作者与引用只以文本节点显示。输入草稿只保留在本次页面内存里。
export const teamJS=String.raw`(function(){
'use strict';
const dialog=document.getElementById('team-dialog'),entry=document.getElementById('team-open');
if(!dialog||!entry||typeof dialog.showModal!=='function')return;
const viewer=encodeURIComponent(document.getElementById('workspace-nav').dataset.viewer);
const text=JSON.parse(dialog.dataset.words),here=document.querySelector('[data-team-key]');
const label=(tag,value,cls)=>{
  const node=document.createElement(tag);
  if(value!==null)node.textContent=value;
  if(cls)node.className=cls;
  return node;
};
const button=(value,on,cls)=>{
  const b=label('button',value,cls);b.type='button';b.addEventListener('click',on);return b;
};
const icon=(value,name,on)=>{
  const b=button(value,on);b.setAttribute('aria-label',name);b.title=name;return b;
};
const bar=label('div',null,'tc-bar'),caption=label('b',''),stream=label('div',null,'tc-stream');
const note=label('p','', 'tc-note'),compose=label('div',null,'tc-compose'),full=label('div',null,'tc-full');
const home=icon('←',text.list,()=>inbox(1)),close=icon('×',text.close,()=>dialog.close());
const update=icon('↻',text.refresh,()=>refresh(true));
bar.append(home,caption,update,close);
note.setAttribute('role','status');stream.tabIndex=0;
const body=label('textarea',null),file=label('input',null),send=button(text.send,publish);
const add=button('+ '+text.photo,()=>file.click()),count=label('small','0 / 2000');
const ops=label('div',null,'tc-ops'),quote=label('div',null,'tc-preview'),thumb=label('div',null,'tc-preview');
body.rows=2;body.maxLength=2000;body.placeholder=text.text;body.setAttribute('aria-label',text.text);
file.type='file';file.accept='image/png,image/jpeg,image/webp';file.hidden=true;
send.dataset.send='';ops.append(add,count,send);compose.append(quote,thumb,body,file,ops);
dialog.append(bar,stream,note,compose,full);
full.hidden=true;note.hidden=true;
const stamp=new Intl.DateTimeFormat(document.documentElement.lang||'zh',{timeZone:'Asia/Jakarta',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const time=at=>stamp.format(at*1000)+' WIB';
const roomName=r=>r.shop+' · '+(r.kind==='bd'?text.bdName+' · '+r.name:text[r.kind]+' '+(r.name?'@'+r.name+' ':'')+(r.kind==='lead'?'':'#'+r.ref));
const focused=()=>document.visibilityState==='visible'&&document.hasFocus();
const active=()=>dialog.open&&focused()&&full.hidden;
let room='',version=0,index=1,until=0,loading=false,sending=false,busyPic=false,signature='',timer=0,preview='';
const drafts=new Map(),seen=new Set();
const draft=()=>{
  if(!drafts.has(room))drafts.set(room,{text:'',reply:null,photo:null,nonce:''});
  return drafts.get(room);
};
function message(s){note.hidden=!s;note.textContent=s||'';}
function resetPreview(){if(preview)URL.revokeObjectURL(preview);preview='';thumb.replaceChildren();}
function state(){
  const d=draft();
  add.disabled=busyPic||sending;file.disabled=add.disabled;body.disabled=sending;
  send.disabled=busyPic||sending||(!d.photo&&!d.text.trim());send.textContent=sending?text.sending:text.send;
  count.textContent=d.text.length+' / 2000';
}
function previewDraft(){
  const d=draft();
  body.value=d.text;quote.replaceChildren();resetPreview();
  if(d.reply){
    const remove=icon('×',text.remove,()=>{d.reply=null;d.nonce='';previewDraft();});remove.disabled=sending;
    quote.append(label('small',text.reply+' '+d.reply.author+' · '+(d.reply.text||text.photo).slice(0,72),'tc-quote'),remove);
  }
  if(d.photo){
    preview=URL.createObjectURL(d.photo);
    const img=label('img',null);img.src=preview;img.alt=text.photo;
    const remove=icon('×',text.remove,()=>{d.photo=null;d.nonce='';previewDraft();});remove.disabled=sending;
    thumb.append(img,remove);
  }
  state();
}
function begin(key){
  clearTimeout(timer);version++;room=key;until=0;signature='';seen.clear();busyPic=false;
  message('');compose.hidden=true;home.hidden=!key;closeFull();
  caption.textContent=text.name;stream.replaceChildren(label('p',text.loading));loading=false;
  if(!dialog.open)dialog.showModal();
  return version;
}
function failure(e){
  if(e.denied){
    drafts.clear();signature='';resetPreview();compose.hidden=true;body.value='';quote.replaceChildren();closeFull();
    stream.replaceChildren();caption.textContent=text.name;message(text.unavailable);
  }else message(text.retry);
}
async function api(path,options){
  const response=await fetch('/kol/team/'+path,{cache:'no-store',redirect:'error',credentials:'same-origin',...options,
    headers:{...options?.headers,'x-mg-viewer':viewer}});
  if(!response.ok||!response.headers.get('content-type')?.includes('application/json')){
    const e=new Error('unavailable');e.denied=[401,403,404].includes(response.status);throw e;
  }
  return response.json();
}
let counting=false;
async function badge(){
  if(counting||document.hidden)return;
  counting=true;
  try{
    const data=await api('unread'),el=entry.querySelector('span');
    el.hidden=!data.unread;el.textContent=data.unread>99?'99+':String(data.unread);
    entry.setAttribute('aria-label',text.name+(data.unread?' · '+text.unread+' '+el.textContent:''));
  }catch{entry.querySelector('span').hidden=true;entry.setAttribute('aria-label',text.name);}
  finally{counting=false;}
}
function row(r,direct){
  const btn=button(null,()=>openRoom(r.key),'tc-row'),box=label('span',null);
  box.append(label('b',roomName(r)));
  if(direct)box.append(label('small',text.bd));
  else box.append(label('small',r.author+' · '+time(r.at)));
  btn.append(box);
  if(r.unread)btn.append(label('em',String(r.unread)));
  return btn;
}
async function inbox(pg){
  const turn=begin('');index=pg;
  try{
    const data=await api('inbox?page='+index);
    if(turn!==version||!dialog.open)return;
    stream.replaceChildren();
    if(here)stream.append(button(text.current+' · '+text.discuss+' →',()=>openRoom(here.dataset.teamKey),'tc-row'));
    const contacts=label('details',null);
    contacts.append(label('summary',text.start+' · '+text.contacts));
    for(const item of data.contacts)contacts.append(row(item,true));
    contacts.open=!data.rooms.length;
    stream.append(contacts,label('p',text.list,'tc-label'));
    if(!data.rooms.length)stream.append(label('p',text.empty));
    for(const item of data.rooms)stream.append(row(item,false));
    if(index>1)stream.append(button('← '+text.back,()=>inbox(index-1)));
    if(data.more)stream.append(button(text.more+' →',()=>inbox(index+1)));
    stream.scrollTop=0;caption.textContent=text.name;
  }catch(e){if(turn===version)failure(e);}
}
function closeFull(){full.hidden=true;full.replaceChildren();}
function expand(src,trigger){
  const img=label('img',null);img.alt=text.photo;img.src=src;
  const done=icon('×',text.close,()=>{closeFull();trigger.focus();schedule();});
  full.replaceChildren(img,done);full.hidden=false;done.focus();
}
function bubble(item){
  const line=label('div',null,'tc-line'+(item.mine?' mine':''));
  const box=label('div',null,'tc-bubble');
  if(!item.mine&&!item.read)box.dataset.unseen=String(item.id);
  line.append(label('small',(item.mine?text.me:item.author)+' · '+time(item.at)));
  if(item.reply)box.append(label('small',item.reply.author+' · '+(item.reply.quote||text.photo),'tc-quote'));
  if(item.photo){
    const img=label('img',null);
    const open=button(null,()=>expand(img.src,open),'tc-image');open.setAttribute('aria-label',text.viewer);
    img.alt=text.photo;img.src='/kol/team/image/'+item.id;
    img.addEventListener('load',schedule);
    img.addEventListener('error',()=>{img.alt=text.failed;open.disabled=true;});
    open.append(img);box.append(open);
  }
  if(item.text)box.append(label('p',item.text));
  line.append(box);
  const meta=label('div',null,'tc-meta');
  if(item.mine&&item.readers.length){
    const d=label('details',null);
    d.append(label('summary',text.read+' '+item.readers.length));
    for(const r of item.readers)d.append(label('small',r.name+' · '+time(r.at)));
    meta.append(d);
  }else if(item.mine)meta.append(label('small',text.unread));
  const reply=button(text.reply,()=>{
    if(sending)return;
    const d=draft();d.reply=item;d.nonce='';previewDraft();body.focus();
  });
  meta.append(reply);line.append(meta);return line;
}
function target(t){
  const ref=encodeURIComponent(t.ref);
  if(t.kind==='deal')return '/kol/c/'+ref;
  if(t.kind==='sample')return '/kol/koc/'+t.shopId+'/'+ref;
  if(t.kind==='creator')return '/kol/identities/'+ref+'?shop='+t.shopId;
  if(t.kind==='lead')return '/kol/follow/'+t.shopId+'/'+ref;
  return '';
}
function openRoom(key){
  begin(key);index=1;load(true);
}
async function load(jump){
  if(!room||loading||!dialog.open)return;
  const turn=version;
  loading=true;
  try{
    const data=await api('room?key='+encodeURIComponent(room)+'&before='+until);
    if(turn!==version||!dialog.open)return;
    const t=data.room,hash=JSON.stringify(data);
    if(hash===signature&&!jump)return;
    if(!jump&&stream.querySelector('details[open]'))return;
    const atEnd=stream.scrollTop+stream.clientHeight>=stream.scrollHeight-36,offset=stream.scrollTop;
    signature=hash;caption.textContent=roomName(t);
    stream.replaceChildren();
    const intro=label('div',null,'tc-intro');
    intro.append(label('small',['sample','lead'].includes(t.kind)?text.restricted:text.bd),label('small',text.privacy));
    if(target(t)){
      const link=label('a',text.open+' →');link.href=target(t);intro.append(link);
    }
    if(data.more)intro.append(button(text.older,()=>{until=data.lines[0].id;load(true);}));
    stream.append(intro);
    if(!data.lines.length)stream.append(label('p',text.empty));
    for(const item of data.lines)stream.append(bubble(item));
    if(until)stream.append(button(text.back+' →',()=>{until=0;load(true);}));
    if(compose.hidden){compose.hidden=false;previewDraft();}
    stream.scrollTop=jump||atEnd?stream.scrollHeight:offset;
    if(jump||atEnd)for(const img of stream.querySelectorAll('img')){
      img.addEventListener('load',()=>{if(turn===version&&stream.scrollHeight-stream.scrollTop-stream.clientHeight<=img.height+80)stream.scrollTop=stream.scrollHeight;},{once:true});
    }
    schedule();
  }catch(e){if(turn===version)failure(e);}
  finally{if(turn===version)loading=false;}
}
function schedule(){
  clearTimeout(timer);
  if(!room||!active()||compose.hidden)return;
  timer=setTimeout(acknowledge,550);
}
async function acknowledge(){
  if(!room||!active()||compose.hidden)return;
  const area=stream.getBoundingClientRect(),ids=[];
  for(const box of stream.querySelectorAll('[data-unseen]')){
    const key=Number(box.dataset.unseen),r=box.getBoundingClientRect(),img=box.querySelector('img');
    if(seen.has(key)||(img&&(!img.complete||!img.naturalWidth))||!r.height)continue;
    if(r.bottom<=area.bottom+1&&r.bottom>area.top+12&&(r.top>=area.top-1||r.height>area.height))ids.push(key);
  }
  if(!ids.length||!active())return;
  const turn=version;
  for(const id of ids)seen.add(id);
  try{
    await api('read',{method:'POST',headers:{'x-mg-team':'1','Content-Type':'application/json'},body:JSON.stringify({key:room,ids})});
    badge();
  }catch(e){
    if(turn===version){for(const id of ids)seen.delete(id);if(e.denied)failure(e);}
  }
}
async function shrink(src){
  if(!src||!['image/png','image/jpeg','image/webp'].includes(src.type)||src.size>12*1024*1024)throw new Error();
  let bitmap,url;
  try{
    if(typeof createImageBitmap==='function')bitmap=await createImageBitmap(src);
    else {
      url=URL.createObjectURL(src);bitmap=new Image();
      await new Promise((resolve,reject)=>{bitmap.onload=resolve;bitmap.onerror=reject;bitmap.src=url;});
    }
    if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>48000000)throw new Error();
    const zoom=Math.min(1,2048/Math.max(bitmap.width,bitmap.height));
    const c=document.createElement('canvas');
    c.width=Math.max(1,Math.round(bitmap.width*zoom));c.height=Math.max(1,Math.round(bitmap.height*zoom));
    const ctx=c.getContext('2d',{alpha:false});ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
    ctx.drawImage(bitmap,0,0,c.width,c.height);
    for(const quality of [.86,.71,.55]){
      const blob=await new Promise(resolve=>c.toBlob(resolve,'image/jpeg',quality));
      if(blob&&blob.size<=3145728)return blob;
    }
    throw new Error();
  }finally{bitmap?.close?.();if(url)URL.revokeObjectURL(url);}
}
file.addEventListener('change',async()=>{
  const src=file.files[0];file.value='';
  if(!src||!room||sending||busyPic)return;
  const turn=version;busyPic=true;state();message('');
  try{
    const pic=await shrink(src);
    if(turn===version){const d=draft();d.photo=pic;d.nonce='';previewDraft();}
  }catch{if(turn===version)message(text.badImage);}
  finally{if(turn===version){busyPic=false;state();}}
});
body.addEventListener('input',()=>{const d=draft();d.text=body.value;d.nonce='';state();message('');});
async function publish(){
  if(sending||busyPic||!room||compose.hidden||send.disabled)return;
  const key=room,turn=version,d=draft();
  const f=new FormData();f.set('key',key);f.set('text',d.text);
  if(!d.nonce)d.nonce=crypto.randomUUID();
  f.set('nonce',d.nonce);
  if(d.reply)f.set('reply',String(d.reply.id));
  if(d.photo)f.set('photo',d.photo,'image.jpg');
  sending=true;message('');previewDraft();
  try{
    await api('send',{method:'POST',headers:{'x-mg-team':'1'},body:f});
    drafts.delete(key);
    if(room===key&&dialog.open){until=0;previewDraft();loading=false;version++;await load(true);}
    badge();
  }catch(e){if(turn===version)failure(e);}
  finally{sending=false;if(room&&dialog.open)previewDraft();}
}
function refresh(force){
  if(force)message('');
  if(!dialog.open)return;
  if(room){load(force);schedule();}
  else if(force)inbox(index);
}
entry.addEventListener('click',()=>here?openRoom(here.dataset.teamKey):inbox(1));
for(const btn of document.querySelectorAll('[data-team-key]'))btn.addEventListener('click',()=>openRoom(btn.dataset.teamKey));
stream.addEventListener('scroll',schedule,{passive:true});
dialog.addEventListener('cancel',e=>{if(!full.hidden){e.preventDefault();closeFull();schedule();}});
dialog.addEventListener('close',()=>{version++;clearTimeout(timer);resetPreview();stream.replaceChildren();closeFull();body.value='';quote.replaceChildren();room='';});
window.addEventListener('focus',()=>{if(active())refresh(false);});
window.addEventListener('blur',()=>{clearTimeout(timer);});
document.addEventListener('visibilitychange',()=>{if(active())refresh(false);else clearTimeout(timer);});
window.addEventListener('pagehide',()=>{if(dialog.open)dialog.close();drafts.clear();});
setInterval(()=>{if(active()&&room&&!sending&&!until)refresh(false);},12000);
setInterval(()=>{if(focused())badge();},90000);
if(!document.hidden)badge();
})();`;
