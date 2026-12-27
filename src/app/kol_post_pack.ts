import type {SessionUser} from '../env';
import type {Collab} from '../kol/service';
import {readPack,voter,type PostPack} from '../kol/post_pack';
import {confirmedProducts} from '../kol/content_exchange';
import {eligibleVersions,type Slot} from '../kol/publication';
import {roleNames,type Lang} from './i18n';
import {esc,ts,pageOf,pager} from './layout';
import {k} from './kol_i18n';
import {shrinkJS} from './kol_image_client';
import {productPicture} from './product_photos';

const words={
  title:['发布前确认','Pre-publication check','Konfirmasi sebelum tayang'],
  open:['查看已确认内容','View approved details','Lihat detail disetujui'],
  submit:['提交发布前确认','Submit for review','Ajukan konfirmasi'],
  wait:['待核对','Pending review','Menunggu pemeriksaan'],
  redo:['修改后重新提交','Revise and resubmit','Revisi dan ajukan ulang'],
  approved:['可登记发布','Ready to record the post','Siap mencatat tayangan'],
  other:['需要另一位审核人','Another reviewer is needed','Perlu peninjau lain'],
  art:['封面图片','Cover image','Gambar sampul'],
  caption:['标题','Title','Judul'],
  tags:['标签（以 # 开头，空格分隔）','Hashtags (separate with spaces)','Tagar (pisahkan dengan spasi)'],
  product:['挂车商品','Tagged product','Produk di keranjang'],
  upload:['上传 JPG、PNG 或 WebP。提交前请核对预览，系统保留预览版本。','Upload JPG, PNG or WebP. Check the preview. This is the copy saved for review.','Unggah JPG, PNG atau WebP. Periksa pratinjau yang disimpan untuk peninjauan.'],
  error:['图片处理失败，请换一张不超过 12 MB 的图片。','Choose a valid image up to 12 MB.','Pilih gambar valid hingga 12 MB.'],
  confirm:['确认提交本版。改动后须重新审核。','Submit this version. Changes require another review.','Kirim versi ini. Perubahan perlu ditinjau ulang.'],
  checked:['已核对本版封面、终稿和发布信息','I reviewed this cover, final draft and post details','Saya telah memeriksa sampul, draf akhir dan detail unggahan ini'],
  approve:['确认可发布','Approve for posting','Setujui untuk tayang'],
  note:['退回或管理员代审时须写明原因','Reason needed for returns or admin decisions','Alasan wajib untuk revisi atau keputusan admin'],
  reason:['改动说明','Changes','Perubahan'],
  again:['更换本版内容','Replace this version','Ganti versi ini'],
  published:['实际发布的封面、标签、标题与确认版一致','The posted cover, hashtags and title match the approved version','Sampul, tagar dan judul yang tayang sesuai versi disetujui'],
  past:['提交与审批记录','Submission and review history','Riwayat pengajuan dan persetujuan'],
} as const;
export const postWord=(L:Lang,key:keyof typeof words)=>words[key][L==='zh'?0:L==='en'?1:2];

const client=`<script>(function(){
${shrinkJS}
for(const input of document.querySelectorAll('input[data-cover]')){
  let current=0,url;
  const preview=input.form.querySelector('img[data-preview]');
  input.addEventListener('change',async function(){
    const turn=++current,src=input.files[0];
    if(url)URL.revokeObjectURL(url);
    preview.hidden=true;
    input.setCustomValidity(input.dataset.error);
    if(!src)return;
    try{
      const blob=await shrink(src);
      if(turn!==current)return;
      const transfer=new DataTransfer();
      transfer.items.add(new File([blob],'cover.jpg',{type:'image/jpeg'}));
      input.files=transfer.files;
      url=URL.createObjectURL(blob);
      preview.src=url;
      preview.hidden=false;
      input.setCustomValidity('');
    }catch(e){if(turn===current)input.reportValidity();}
  });
}
})();</script>`;

type Snapshot={post_snapshot:string;total:number};
// 复用详情页批次。只读取本单这页审批历史，大页码回到末页。
export function postHistory(db:D1Database,id:number,pg?:string){
  const {per,offset}=pageOf({pg},Number.MAX_SAFE_INTEGER);
  return db.prepare(`WITH total AS MATERIALIZED (SELECT COUNT(*) n FROM kol_events WHERE collab_id=? AND post_snapshot IS NOT NULL)
    SELECT post_snapshot,(SELECT n FROM total) total FROM kol_events WHERE collab_id=? AND post_snapshot IS NOT NULL
    ORDER BY id DESC LIMIT ? OFFSET (SELECT MIN(?,MAX(0,n-1)/?*?) FROM total)`).bind(id,id,per,offset,per,per);
}
export function artwork(u:SessionUser,L:Lang,c:Collab,slots:Slot[],
  versions:Parameters<typeof eligibleVersions>[0],names:Map<number,string>,canSubmit:boolean,old:Snapshot[],pg?:string){
  const w=(key:keyof typeof words)=>postWord(L,key);
  const by=(id:number)=>esc(names.get(id)??'#'+id);
  const products=confirmedProducts(c.products);
  const choice='style="display:flex;align-items:center;gap:8px;min-height:44px"';
  const check=(name:string,label:string)=>`<label ${choice}><input type="checkbox" name="${name}" value="1" required> ${esc(label)}</label>`;
  const link=(p:PostPack)=>`/kol/c/${c.id}/cover/${esc(p.cover)}`;
  const art=(p:PostPack)=>`<div style="overflow-wrap:anywhere">
    <a href="${link(p)}" target="_blank" rel="noopener"><img loading="lazy" src="${link(p)}" alt="${w('art')}"
      style="max-width:100%;max-height:220px;border-radius:var(--r-thumb)"></a>
    <p><b>${esc(p.caption)}</b><br>${esc(p.tags.join(' '))}</p>
    ${productPicture(c.shop_id,p.product,null,36)} ${esc(p.product)}
    <p class="muted">${by(p.by)} · ${ts(p.at)} · ${k(L,'draft')} v${versions.find(x=>x.id===p.draft)?.version??'—'}</p>
    ${p.reason?`<p>${esc(p.reason)}</p>`:''}
    ${p.votes.map(v=>`<p>${esc(roleNames[v.role]?.[L])} · ${by(v.by)} · ${ts(v.at)} · ${k(L,v.approve?'approve':'reject')}
      ${v.note?'<br>'+esc(v.note):''}</p>`).join('')}
    ${p.due?`<p class="bad">${k(L,'contentDue')} · ${esc(p.due)} WIB</p>`:''}</div>`;
  const rows=slots.map(d=>{
    const p=readPack(d),draft=eligibleVersions(versions,slots,d,'draft').find(v=>v.exchange&&v.parent_script&&
      eligibleVersions(versions,slots,d,'script').some(x=>x.id===v.parent_script));
    const actionable=d.status==='pending'&&c.stage==='content'&&draft;
    if(!actionable&&!p)return '';
    const start=`<form method="post" action="/kol/c/${c.id}/artwork/${d.id}" enctype="multipart/form-data">
      <input type="hidden" name="revision" value="${esc(p?.revision??'')}">
      <input type="hidden" name="draft" value="${draft?.id??0}">`;
    const submit=`${start}<p>${k(L,'draft')} v${draft?.version??'—'} · <a href="#content">${k(L,'content')} ↑</a></p>
      <label>${w('art')}<input type="file" required data-cover data-error="${w('error')}" name="cover" accept="image/jpeg,image/png,image/webp"></label>
      <p class="muted">${w('upload')}</p><p><img data-preview hidden alt="${w('art')}" style="max-width:100%;max-height:220px"></p>
      <label>${w('caption')}<textarea name="caption" maxlength="500" required rows="2">${esc(p?.caption??'')}</textarea></label>
      <label>${w('tags')}<input style="width:100%" name="tags" maxlength="2500" required value="${esc(p?.tags.join(' ')??'')}"></label>
      <p>${w('product')}</p>${products.map(id=>`<p><label ${choice}><input type="radio" name="product" value="${esc(id)}" required
        ${p?.product===id||products.length===1?'checked':''}> ${productPicture(c.shop_id,id,null,36)} ${esc(id)}</label></p>`).join('')}
      ${p?`<label>${w('reason')}<textarea required name="note" rows="2" maxlength="500"></textarea></label>`:''}
      ${check('confirm',w('confirm'))}<button name="action" value="submit">${w('submit')}</button></form>`;
    const canVote=actionable&&p&&voter(p,u);
    const waiting=p?.state==='pending'?p.roles.filter(r=>!p.votes.some(v=>v.role===r)).map(r=>roleNames[r]?.[L]).join(' · '):'';
    return `<div id="art-${d.id}"><h3>${w('title')} · #${d.seq}</h3>
      ${p?art(p):''}
      ${waiting?`<p>${w('wait')} · ${esc(waiting)}${!canVote&&p?.by===u.id?' · '+w('other'):''}</p>`:''}
      ${actionable&&p?.state==='approved'?`<p class="ok">${w('approved')}</p>`:''}
      ${canVote?`${start}${(['art','caption','tags','product'] as const).map(x=>check('checked_'+x,w(x))).join('')}
        ${check('confirm',w('checked'))}<label>${w('note')}<textarea name="note" maxlength="500" rows="2"></textarea></label>
        <label>${k(L,'contentDue')}<input type="date" name="due"></label>
        <p class="inline"><button name="action" value="approve">${w('approve')}</button>
        <button name="action" value="return" class="ghost" formnovalidate>${k(L,'reject')}</button></p></form>`:''}
      ${actionable&&canSubmit?(!p?submit:`<details class="more"><summary>${w(p.state==='returned'?'redo':'again')}</summary>${submit}</details>`):''}
    </div>`;
  }).join('');
  const total=old[0]?.total??0,nav=pager(L,total,pageOf({pg},total),n=>`/kol/c/${c.id}?pg=${n}#post-history`);
  if(!rows&&!old.length)return '';
  const history=old.length?`<details id="post-history" class="more"${pg?' open':''}><summary>${w('past')} · ${total}</summary>${nav}${old.map(e=>{
    const p=JSON.parse(e.post_snapshot) as PostPack;
    const last=p.votes.at(-1),status=last?k(L,last.approve?'approve':'reject'):w('submit');
    return `<p>#${slots.find(d=>d.id===p.slot)?.seq??'—'} · ${ts(last?.at??p.at)} · ${by(last?.by??p.by)} · ${status}
      <br><a href="${link(p)}" target="_blank" rel="noopener">${esc(p.caption)}</a> · ${esc(p.tags.join(' '))}
      ${last?.note||p.reason?'<br>'+esc(last?.note??p.reason??''):''}</p>`;
  }).join('')}${nav}</details>`:'';
  return `<section class="card" style="overflow-wrap:anywhere">${rows}${history}</section>${canSubmit?client:''}`;
}
