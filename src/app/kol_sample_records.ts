import {checkTitle} from './koc_acceptance';
import type {CheckData} from '../kol/sample_acceptance';
import {jakartaDay,now,type Env,type SessionUser} from '../env';
import {numLocale} from '../lib/fmt';
import {canActAs} from '../kol/rules';
import type {Sample} from '../kol/koc_samples';
import {canRecordReceipt,canRecordVideo,historySize,sampleArchive,type TimelineItem} from '../kol/sample_records';
import type {Lang} from './i18n';
import {k} from './kol_i18n';
import {kocText,type KocKey} from './koc_i18n';
import {esc,pageOf,pager,panelHead,ts} from './layout';

export async function trackingCard(env:Env,u:SessionUser,L:Lang,s:Sample,stamp:string,path:string,query:string,pg?:string) {
  const l=(x:KocKey)=>esc(kocText(L,x)),num=(n:number)=>n.toLocaleString(numLocale());
  const today=jakartaDay(now())!;
  const {items,total,peers}=await sampleArchive(env,u,s,{pg:pg??'1'});
  const next=s.next_on?`<p class="${s.next_on<=today?'bad':'muted'}">${l('nextOn')} · ${esc(s.next_on)} WIB</p>`:'';
  const open=`<form method="post" action="${esc(path+'/record'+query)}"><input type="hidden" name="stamp" value="${stamp}">`;
  const note=`<label>${l('summary')}<textarea name="summary" required maxlength="500" rows="2"></textarea></label>`;
  const save=(submit:KocKey,check:KocKey)=>`<label class="koc-check"><input type="checkbox" name="confirm" value="1" required>
    ${l(check)}</label><button class="ghost">${l(submit)}</button></form>`;
  const follow=`<details class="more"><summary>${l('record')}</summary>
    ${open}<div class="fgrid"><label>${l('visit')}<select name="kind" required
      onchange="const d=this.form.elements.date;d.disabled=this.value!=='remind';d.required=!d.disabled">
      <option value="note">${l('note')}</option><option value="remind">${l('remind')}</option>
      ${s.next_on?`<option value="clear">${l('clear')}</option>`:''}</select></label>
      <label>${l('nextOn')}<input name="date" type="date" min="${today}" disabled></label>${note}</div>
      <p class="muted">${l('reminders')}</p>${save('record','confirmRecord')}</details>`;
  const receipt=canRecordReceipt(s)?`<details class="more"><summary>${l('receipt')}</summary>
    ${open}<input type="hidden" name="kind" value="receipt"><div class="fgrid">
      <label>${k(L,'parcel_received')}<input name="date" type="date" required max="${today}"></label>
      <label>${k(L,'parcel_receipt')}<input name="summary" maxlength="300" required></label></div>
    ${save('receipt','evidence')}</details>`:'';
  const video=canRecordVideo(s)?`<details id="video-evidence" class="more"><summary>${l('video')}</summary>
    ${open}<input type="hidden" name="kind" value="video"><div class="fgrid">
      <label>${l('videoField')}<input name="video" maxlength="500" required></label>
      <label>${l('videoDay')}<input name="date" type="date" required max="${today}"></label>
      <label>${k(L,'notes')}<input name="summary" maxlength="500"></label></div>
      <p class="muted">${l('videoQueue')}</p>${save('video','confirmVideo')}</details>`:'';
  const entry=(r:TimelineItem)=>{
    const review=r.acceptance?JSON.parse(r.acceptance) as CheckData:null;
    const title=review?l(checkTitle[review.step]):r.kind==='review'?l('reviewLog'):r.kind==='status'?l('statusLog'):r.kind==='manual'?k(L,'manual_sample'):l(r.kind);
    const protectedEntry=!!s.video_step&&['submitted','approved'].includes(s.video_step)&&
      (r.kind==='receipt'||r.id===s.review_video_record);
    const correction=canActAs(u,'supervisor')&&!protectedEntry&&!review&&!r.voided&&['receipt','note','video'].includes(r.kind)?
      `<details class="more"><summary>${l('retract')} #${r.id}</summary>
        ${open}<input type="hidden" name="kind" value="retract"><input type="hidden" name="target" value="${r.id}">
        <label>${k(L,'reason')}<input name="summary" required maxlength="500"></label>${save('retract','retractCheck')}</details>`:'';
    const href=r.video_id&&s.creator_username&&/^[\w.]{2,40}$/.test(s.creator_username)&&/^\d+$/.test(r.video_id)?
      `https://www.tiktok.com/@${encodeURIComponent(s.creator_username)}/video/${r.video_id}`:'';
    return `<div class="li"><div><b>${title}</b> ${r.id>0?'#'+r.id:''}${r.target_id?' → #'+r.target_id:''}
      ${review?.record?` · ${l('video')} #${review.record}`:''}${review?.due?` · ${l('reviseBy')} ${esc(review.due)}`:''}
      ${r.voided?`<span class="pill bad">${l('voided')}</span>`:''}
      <div class="muted">${esc(r.operator??l('system'))} · ${ts(r.at)}</div>
      ${r.from_status?`<div>${esc(r.from_status)} → ${esc(r.status)}</div>`:''}
      ${r.actual_on?`<div>${esc(r.actual_on)} · ${esc(r.status)}</div>`:''}
      ${r.next_on?`<div>${l('nextOn')} ${esc(r.next_on)}</div>`:''}
      ${href && !r.voided?`<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">TikTok ${esc(r.video_id)} ↗</a>`:esc(r.video_id??'')}
      ${r.kind==='video'&&!r.voided?`<div class="muted">${l(r.tracked?'inCollector':'checkCollector')}</div>`:''}
      ${r.summary?`<div>${esc(r.summary)}</div>`:''}${correction}</div></div>`;
  };
  const peerUrl=`/kol/koc?store=${s.shop_id}&stage=all&peer=${encodeURIComponent(s.id)}`;
  const details=peers?`${panelHead(kocText(L,'peer')+' · '+num(peers.total),kocText(L,'peerHint'),
    `<a href="${esc(peerUrl)}">${l('all')} →</a>`)}
    <p>TikTok ${num(peers.requests)} · ${k(L,'manual_tag')} ${num(peers.manual)} · ${l('rejected')} ${num(peers.rejected)}
    · ${l('done')} ${num(peers.done)} · ${l('withVideo')} ${num(peers.with_video)}</p>`:`<p class="muted">${l('noIdentity')}</p>`;
  const pages=pager(L,total,pageOf({pg},total,historySize),n=>path+query+(query?'&':'?')+'log='+n+'#history');
  return `<section class="card koc-panel" id="tracking">${panelHead(kocText(L,'visit'),kocText(L,'privacy'))}
    ${next}${follow}${receipt}${video}</section><section class="card koc-panel">${details}</section>
    <section class="card koc-panel" id="history">${panelHead(kocText(L,'timeline')+' · '+num(total),kocText(L,'logsHint'))}
    ${items.map(entry).join('')||`<p class="empty">${k(L,'none')}</p>`}${pages}</section>`;
}
