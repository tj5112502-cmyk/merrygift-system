import {discovered} from '../kol/sample_discovery';
import {jakartaDay,now,type Env,type SessionUser} from '../env';
import {canActAs} from '../kol/rules';
import {canCheck,checks,checkLink,type CheckStep} from '../kol/sample_acceptance';
import type {Sample} from '../kol/koc_samples';
import type {Lang} from './i18n';
import {kocText,type KocKey} from './koc_i18n';
import {esc,ts} from './layout';

export const checkTitle:Record<CheckStep,KocKey>={
  submitted:'toCheck',requested:'waivePending',approved:'verified',returned:'redoVideo',waived:'excused',
};

export async function acceptancePanel(env:Env,u:SessionUser,L:Lang,s:Sample,stamp:string,url:string,recordUrl:string){
  const l=(k:KocKey)=>esc(kocText(L,k));
  const title=`<h3>${l('acceptance')}</h3>`;
  if(s.collab_id)return `<section class="card" id="acceptance">${title}<a href="/kol/c/${s.collab_id}#deliverables">${l('useFormal')} · #${s.collab_id} →</a></section>`;
  if(!canCheck(s)||(!s.video_step&&['COMPLETED','OPS_COMPLETED'].includes(s.status)&&!s.videos))return '';
  const {latest,entries}=await checks(env,s);
  const owner=s.follow_id===u.id&&u.role==='bd',manager=canActAs(u,'supervisor');
  const action=(value:string,label:KocKey,fields:string)=>`<form method="post" action="${esc(url)}">
    <input type="hidden" name="stamp" value="${stamp}"><input type="hidden" name="action" value="${value}">
    ${fields}<p><label><input type="checkbox" name="confirm" value="1" required> ${l('checkConfirm')}</label></p>
    <button${['submit','approve'].includes(value)?'':' class="ghost"'}>${l(label)}</button></form>`;
  const reason=(label:KocKey,required=true)=>`<label>${l(label)}<textarea name="reason" maxlength="500" rows="2"${required?' required':''}></textarea></label>`;
  const redo=(open=false)=>`<details class="more"><summary>${l(open?'reopen':'sendBack')}</summary>
    ${action(open?'reopen':'return',open?'reopen':'sendBack',reason('whyReturn')+
      `<label>${l('reviseBy')}<input type="date" name="due" min="${jakartaDay(now())}" required></label>`)}</details>`;
  const link=(id:string|null)=>{
    const href=checkLink(s.creator_username,id);
    return href?`<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">TikTok · ${esc(id)} ↗</a>`:'';
  };
  const request=latest?.data.step==='requested';
  let body='';
  if(latest)body=`<p><b>${l(checkTitle[latest.data.step])}</b> · ${esc(latest.operator)} · ${ts(latest.at)}
    ${latest.data.due?`<br>${l('reviseBy')} · <b>${esc(latest.data.due)} WIB</b>`:''}</p>
    ${link(latest.data.video)}${latest.summary!==latest.data.video?`<p>${esc(latest.summary)}</p>`:''}`;
  if(!latest||latest.data.step==='returned'){
    if(!s.follow_id)body+=`<p class="muted">${l('bdFree')}</p>`;
    else if(!owner)body+=`<p>${l('waitBd')} · ${esc(s.follow_name??'BD')}</p>`;
    else if(entries.length){
      const selected=entries.map(v=>`<p><label><input type="radio" name="record" value="${v.id}" required> ${esc(v.actual_on)} · #${v.id}</label>
        ${link(v.video_id)}</p>`).join('');
      body+=action('submit','submitVideo',selected+reason(latest?'resolved':'checkMemo',!!latest));
    } else {
      const videos=await discovered(env,u,s);
      if(videos.length) body+=`<p>${l('foundVideo')}</p>`+videos.map(v=>`<form method="post" action="${esc(recordUrl)}">
        <p>${esc(v.day)} · ${link(v.video_id)}</p>
        <input type="hidden" name="stamp" value="${stamp}"><input type="hidden" name="kind" value="video">
        <input type="hidden" name="candidate" value="1"><input type="hidden" name="video" value="${esc(v.video_id)}">
        <input type="hidden" name="date" value="${esc(v.day)}">
        <p><label><input type="checkbox" name="confirm" value="1" required> ${l('matchVideo')}</label></p>
        <button class="ghost">${l('addVideo')}</button></form>`).join('');
      body+=`<p><a href="#video-evidence">${l('logBefore')} →</a></p>
        <details class="more"><summary>${l('askWaive')}</summary>${action('request','askWaive',reason('whyWaive'))}</details>`;
    }
  } else if(request||latest.data.step==='submitted'){
    if(manager&&latest.user_id!==u.id){
      body+=request?action('waive','giveWaiver',reason('whyWaive')):action('approve','acceptVideo',
        (['account','link','product','content'] as const).map(name=>`<p><label><input type="checkbox" name="${name}" value="1" required>
          ${l(({account:'rightAccount',link:'rightLink',product:'rightProduct',content:'rightContent'} as const)[name])}</label></p>`).join('')+reason('checkMemo',false));
      body+=redo();
    } else body+=`<p class="muted">${l('waitCheck')}</p>`;
  } else if(manager)body+=redo(true);
  return `<section id="acceptance" class="card koc-panel">${title}
    <p class="muted">${l('checkNote')}</p>${body}</section>`;
}
