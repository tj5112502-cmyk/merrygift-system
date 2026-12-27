import {jakartaDay,now,type SessionUser} from '../env';
import type {Collab,Deliverable} from '../kol/service';
import {boostOk,boostStamp} from '../kol/boost';
import {canActAs} from '../kol/rules';
import type {Lang} from './i18n';
import {esc,ts} from './layout';

const words={
  rule:['短视频最后一笔（含单笔全款）请选择「全部发布验收后」。要求广告码时，主管须逐条核实授权。','Choose final acceptance for the last or only video payment. A supervisor checks each required Boost Code.','Pilih setelah semua hasil disetujui untuk pelunasan video. Supervisor memeriksa setiap kode iklan wajib.'],
  title:['广告码核验','Verify Boost Code','Verifikasi kode iklan'],
  active:['已核验','Verified','Terverifikasi'],
  overdue:['已到期，请重新核验','Expired. Verify again','Kedaluwarsa. Verifikasi ulang'],
  wait:['待主管在平台核验','Supervisor to check on TikTok','Menunggu verifikasi supervisor di TikTok'],
  until:['有效至（雅加达）','Valid through (Jakarta)','Berlaku sampai (Jakarta)'],
  basis:['授权对象、用途及核验依据（勿重复填码）','Advertiser, scope and check reference (omit the code)','Pengiklan, tujuan dan bukti pemeriksaan (tanpa kode)'],
  check:['我已在平台核实该视频、账号、授权范围和期限','I verified the video, account, scope and expiry on TikTok','Saya sudah memeriksa video, akun, cakupan, dan masa berlaku di TikTok'],
  warn:['换码后需重新核验','Replacing the code clears verification','Penggantian kode membatalkan verifikasi'],
  save:['保存广告码','Save code','Simpan kode'],
  prior:['等待前款复核已付','Waiting for earlier payments','Menunggu verifikasi pembayaran sebelumnya'],
  sign:['请先登记实际签署','Record the signing first','Catat penandatanganan dahulu'],
  verify:['核验各条视频的广告码','Verify each Boost Code','Verifikasi semua kode iklan'],
};
export const boostWord=(L:Lang,k:keyof typeof words)=>words[k][L==='zh'?0:L==='en'?1:2];

export async function boostRow(L:Lang,c:Collab,u:SessionUser,d:Deliverable,op:boolean){
  const w=(k:keyof typeof words)=>boostWord(L,k),valid=boostOk(d),stamp=await boostStamp(d);
  const check=c.need_ad_code&&!c.is_koc&&d.status==='accepted'&&d.ad_code&&c.stage!=='closed';
  const info=valid?`<div class="ok">${w('active')} · ${esc(d.boost_until)} · #${d.boost_by} · ${ts(d.boost_at!)}</div><div>${esc(d.boost_scope)}</div>`:
    check?`<p class="bad">${d.boost_at?w('overdue'):w('wait')}</p>`:'';
  const fields=`<input type="hidden" name="deliverable_id" value="${d.id}"><input type="hidden" name="stamp" value="${stamp}">`;
  return `<tr><td>#${d.seq}</td><td style="overflow-wrap:anywhere">${esc(d.ad_code||'—')}${info}
    ${op&&c.stage!=='closed'?`<form method="post" action="/kol/c/${c.id}/adcode" class="inline">${fields}
      <label>Boost Code<input name="ad_code" value="${esc(d.ad_code??'')}" maxlength="512" required size="16" autocomplete="off"></label>
      <button class="ghost">${w('save')}</button>${valid?`<span class="muted">${w('warn')}</span>`:''}</form>`:''}
    ${check&&canActAs(u,'supervisor')?`<details ${valid?'':'open'}><summary>${w('title')} #${d.seq}</summary>
      ${d.publish_url&&/^https:\/\/(?:www\.)?tiktok\.com\//i.test(d.publish_url)?`<a href="${esc(d.publish_url)}" target="_blank" rel="noopener noreferrer">${esc(d.publish_url)}</a>`:''}
      <form method="post" action="/kol/c/${c.id}/boost-check" style="display:grid;gap:10px;justify-items:start">${fields}
        <label style="display:grid;gap:4px;width:100%">${w('basis')}<input name="scope" maxlength="240" required autocomplete="off"></label>
        <label style="display:grid;gap:4px">${w('until')}<input name="until" type="date" min="${jakartaDay(now())}" required></label>
        <label style="display:flex;align-items:flex-start;gap:6px"><input type="checkbox" name="confirm" value="1" required> ${w('check')}</label>
        <button>${w('title')}</button></form></details>`:''}</td></tr>`;
}
