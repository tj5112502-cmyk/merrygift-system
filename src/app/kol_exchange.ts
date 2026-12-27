import {now} from '../env';
import {channels,confirmedProducts,type Exchange,type Feedback} from '../kol/content_exchange';
import type {Collab,VersionKind} from '../kol/service';
import type {Lang} from './i18n';
import {esc,ts} from './layout';
import {productPicture} from './product_photos';

const words={
  whatsapp:['WhatsApp','WhatsApp','WhatsApp'],email:['电子邮件','Email','Email'],tiktok:['TikTok','TikTok','TikTok'],
  lark:['Lark','Lark','Lark'],other:['其他','Other','Lainnya'],
  storyline:['Storyline（脚本）','Storyline (script)','Storyline (skrip)'],
  first:['修改轮次只计返工，脚本和初稿都要先审核。','Revision limits apply after the first script and draft reviews.','Batas revisi berlaku setelah tinjauan awal skrip dan draf.'],
  brief:['已发出 Brief 和约定商品','Brief and agreed products sent','Brief dan produk telah dikirim'],
  briefTime:['实际发出时间','Sent at','Waktu dikirim'],
  received:['已收到达人本版稿件','I received this version from the creator','Saya sudah menerima versi ini dari kreator'],
  receiveTime:['收到时间','Received at','Waktu diterima'],
  via:['交接渠道','Channel','Kanal'],
  actual:['仅登记已发生的交接。系统不会代发给达人。','Log actual exchanges only. No message will be sent.','Hanya catat komunikasi yang sudah terjadi. Sistem tidak mengirim pesan.'],
  newBrief:['更新 Brief 后，未发布视频要按新版重审脚本和初稿。','A new brief requires fresh script and draft approvals for unposted videos.','Brief baru memerlukan persetujuan ulang skrip dan draf untuk video yang belum tayang.'],
  resolution:['本版如何处理退稿意见','How this version addresses feedback','Perbaikan sesuai masukan'],
  feedback:['登记已转达的退稿意见','Log feedback sent','Catat masukan yang disampaikan'],
  feedbackTime:['转达时间','Sent at','Waktu disampaikan'],
  response:['达人回复','Creator reply','Jawaban kreator'],
  waiting:['暂未回复','No reply yet','Belum ada jawaban'],
  replied:['已回复','Replied','Sudah menjawab'],
  sent:['已向达人转达本版修改意见','I sent this feedback to the creator','Saya sudah menyampaikan revisi ini ke kreator'],
  reply:['回复摘要（已回复时填写）','Reply summary if received','Ringkasan jika ada jawaban'],
  next:['请先登记本版意见已转达，再提交修改稿。','Log feedback before submitting a revision.','Catat penyampaian masukan sebelum mengajukan revisi.'],
  revise:['处理意见','Changes made','Perbaikan'],
} as const;
export const contentWord=(L:Lang,k:keyof typeof words)=>words[k][L==='zh'?0:L==='en'?1:2];
const channel=(L:Lang,time:'receiveTime'|'briefTime'|'feedbackTime')=>{
  const l=(x:keyof typeof words)=>contentWord(L,x);
  const latest=new Date((now()+25200)*1000).toISOString().slice(0,16);
  return `<p class="muted">${l('actual')}</p><div class="fgrid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))">
    <label>${l('via')}<select name="via" required><option value="">—</option>
      ${channels.map(x=>`<option value="${x}">${l(x)}</option>`).join('')}</select></label>
    <label>${l(time)} · WIB<input type="datetime-local" name="sent_at" max="${latest}" required></label></div>`;
};
type V={id:number;kind:string;version:number;delivery_seq?:number|null;status:string;exchange?:string|null;
  feedback?:string|null;revised_from?:number|null;submitted_by?:number|null;brief_ref?:number|null};
const checked=(text:string)=>`<p><label><input type="checkbox" name="confirm" required value="1"> ${text}</label></p>`;
const goods=(shop:number,ids:string[])=>ids.map(id=>`<span>${productPicture(shop,id,null,36)} ${esc(id)}</span>`).join(' · ');

export function exchangeFields(L:Lang,c:Collab,kind:VersionKind,last:V|undefined,brief?:V,script?:V){
  const l=(x:keyof typeof words)=>contentWord(L,x);
  if(kind==='brief')return `${last?`<p class="bad">${l('newBrief')}</p>`:''}
    <p>${goods(c.shop_id,confirmedProducts(c.products))}</p>${channel(L,'briefTime')}${checked(l('brief'))}`;
  return `<input type="hidden" name="brief_id" value="${brief?.id??0}">
    ${kind==='draft'?`<input type="hidden" name="script_id" value="${script?.id??0}">`:''}
    ${channel(L,'receiveTime')}${last?.status==='rejected'?`<label>${l('resolution')}
      <textarea name="resolution" required maxlength="1000" rows="2"></textarea></label>`:''}
    ${checked(l('received'))}`;
}
export function exchangeHistory(L:Lang,c:Collab,v:V,names:Map<number,string>,allow=false) {
  if(!v.exchange)return '';
  const l=(x:keyof typeof words)=>contentWord(L,x),x=JSON.parse(v.exchange) as Exchange;
  const info=`<div class="muted">${l(v.kind==='brief'?'briefTime':'receiveTime')} · ${ts(x.at)} · ${l(x.via)}
    · ${esc(names.get(v.submitted_by??0)??'—')}${v.brief_ref?' · Brief #'+v.brief_ref:''}</div>
    ${x.products?goods(c.shop_id,x.products):''}
    ${x.resolution?`<p>${l('revise')} #${v.revised_from} · ${esc(x.resolution)}</p>`:''}`;
  if(v.feedback){
    const f=JSON.parse(v.feedback) as Feedback;
    return info+`<p>${l('feedbackTime')} · ${ts(f.at)} · ${l(f.via)} · ${esc(names.get(f.by)??'—')}<br>
      ${l('response')} · ${esc(f.reply||l('waiting'))}</p>`;
  }
  if(!allow||v.status!=='rejected')return info;
  return info+`<details class="more"><summary>${l('feedback')}</summary>
    <form id="feedback-${v.id}" method="post" action="/kol/c/${c.id}/versions/${v.id}/feedback">
      ${channel(L,'feedbackTime')}
      <div class="fgrid"><label>${l('response')}<select name="response" required><option value="">—</option>
        <option value="waiting">${l('waiting')}</option><option value="received">${l('replied')}</option></select></label>
      <label>${l('reply')}<textarea name="reply" rows="2" maxlength="1000"></textarea></label></div>
      ${checked(l('sent'))}<button>${l('feedback')}</button></form></details>`;
}
