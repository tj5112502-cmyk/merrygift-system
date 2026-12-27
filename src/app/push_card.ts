// 店铺管理里的「两店推送」卡片和两个按钮：检查（只读）、一键对齐（补开缺的）
import type {Hono} from 'hono';
import type {Env} from '../env';
import {audit} from '../lib/db';
import {checkAllPush,pushSeen,pushUrl,readPush,TOPICS} from '../hub/push_topics';
import {activeShops} from '../hub/sync';
import type {Lang} from './i18n';
import {esc,ts} from './layout';

const W={
  title:['两店推送','Shop push topics','Push semua toko'],
  note:['最近 14 天收到过就算已开。对齐会用已有的店铺授权给每家店补开其余的推送，不用切换 TikTok 后台账号。标「后台开」的，TikTok 没有公开的开通接口，要在 Partner Center 里开一次。',
    'Topics received in the last 14 days count as on. Align turns on the rest for every shop with the existing authorization. Topics marked Console must be turned on once in Partner Center.',
    'Topik yang diterima dalam 14 hari dianggap aktif. Samakan akan mengaktifkan sisanya di setiap toko. Topik bertanda Konsol harus diaktifkan sekali di Partner Center.'],
  check:['检查','Check','Periksa'],align:['一键对齐两店','Align all shops','Samakan semua toko'],
  topic:['推送','Topic','Topik'],on:['已开','On','Aktif'],none:['没收到过','None received','Belum diterima'],last:['最近收到','Last received','Terakhir diterima'],addr:['地址不对','Wrong URL','URL salah'],
  console:['后台开','Console','Konsol'],never:['还没检查过','Not checked yet','Belum diperiksa'],failed:['没开成功','Failed','Gagal'],err:['读取失败','Read failed','Gagal membaca'],
  other:['其他已开','Also on','Aktif lainnya'],
  t1:['订单状态','Order status','Status pesanan'],
  t11:['取消订单','Cancellations','Pembatalan'],t12:['退货退款','Returns','Retur'],t33:['达人新私信','Creator messages','Pesan kreator'],
  t27:['库存预警','Low stock','Stok menipis'],t56:['样品申请状态','Sample status','Status sampel'],t67:['退款成功','Refund success','Refund berhasil'],
  aligned:['已对齐，结果见下表','Done. See the table below','Selesai. Lihat tabel di bawah'],checked:['已检查，结果见下表','Checked. See the table below','Selesai diperiksa. Lihat tabel di bawah'],
} as const;
const w=(L:Lang,k:keyof typeof W)=>W[k][L==='en'?1:L==='id'?2:0];

export async function pushCard(env:Env,L:Lang){
  const shops=await activeShops(env),st=await Promise.all(shops.map(s=>readPush(env,s.id)));
  const seen=await Promise.all(shops.map(s=>pushSeen(env,s.id)));
  const known=new Set<string>(TOPICS.flatMap(t=>t.key?[t.key]:[]));
  const btn=(path:string,label:string,cls='')=>`<form method="post" action="/admin/shops/push/${path}" class="inline"><button${cls}>${esc(label)}</button></form>`;
  const cell=(s:Awaited<ReturnType<typeof readPush>>,key:string|null,last?:number)=>{
    if(last)return `<span class="pill ok">${esc(w(L,'on'))}</span><div class="muted f12">${esc(w(L,'last'))} ${ts(last)}</div>`;
    if(!key)return `<span class="muted">${esc(w(L,'console'))}</span>`;
    if(!s?.at)return '—';
    const x=s.on.find(o=>o.type===key);
    return x?.ok?`<span class="pill ok">${esc(w(L,'on'))}</span>`:`<span class="pill${x?' bad':''}">${esc(w(L,x?'addr':'none'))}</span>`;
  };
  return `<div class="card" id="push"><h2>${esc(w(L,'title'))}</h2><p class="muted">${esc(w(L,'note'))}</p>
<div class="page-tools">${btn('align',w(L,'align'))}${btn('check',w(L,'check'),' class="ghost"')}</div>
<table><tr><th>${esc(w(L,'topic'))}</th>${shops.map((s,i)=>`<th>${esc(s.name)}<div class="muted f12">${st[i]?.at?ts(st[i]!.at):esc(w(L,'never'))}</div></th>`).join('')}</tr>
${TOPICS.map(t=>`<tr><td>${esc(w(L,`t${t.type}`))} <span class="muted f12">${t.type}</span></td>${st.map((s,i)=>`<td>${cell(s,t.key,seen[i].get(t.type))}</td>`).join('')}</tr>`).join('')}</table>
${shops.map((s,i)=>{
    const x=st[i],other=(x?.on??[]).filter(o=>!known.has(o.type)).map(o=>o.type);
    return `${x?.err?`<p class="bad f12">${esc(s.name)} · ${esc(w(L,'err'))} ${esc(x.err)}</p>`:''}${x?.failed?`<p class="bad f12">${esc(s.name)} · ${esc(w(L,'failed'))} ${esc(x.failed.join('、'))}</p>`:''}${other.length?`<p class="muted f12">${esc(s.name)} · ${esc(w(L,'other'))} ${esc(other.join('、'))}</p>`:''}`;
  }).join('')}</div>`;
}

export function registerPush(web:Hono<any>,requireAdmin:any){
  for(const act of ['check','align'] as const)web.post(`/admin/shops/push/${act}`,requireAdmin,async(c:any)=>{
    const L=c.get('lang') as Lang,r=await checkAllPush(c.env,act==='align');
    if(act==='align')await audit(c.env,{actor_type:'user',actor_id:c.get('user').id,action:'shop.push.align',target:pushUrl(c.env),
      after:r.map(x=>({shop:x.shop,on:x.st.on.length,failed:x.st.failed,err:x.st.err}))});
    const bad=r.some(x=>x.st.err||x.st.failed);
    return c.redirect(`/admin/shops?m=${encodeURIComponent(w(L,act==='align'?'aligned':'checked'))}${bad?'&err=1':''}#push`);
  });
}
