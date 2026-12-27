import {readPack,voter} from '../kol/post_pack';
import {external} from '../kol/content_exchange';
import {intentMissing,termsMissing,scopeReady} from '../kol/commercial';
import {isTZ} from '../kol/tz';
import {tzWord} from './kol_commercial';
import {pendingExecution} from '../kol/contract_evidence';
import {boostWord} from './kol_boost';
import {boostOk} from '../kol/boost';
// 只根据当前用户已经可见的业务记录生成入口。没有流程副本，表单和最终判断仍由原路由负责。
import {now,type SessionUser} from '../env';
import type {LiveSlot} from '../kol/lives';
import {isImportedDeal} from '../kol/imported_deals';
import {canActAs,canOperate} from '../kol/rules';
import {canReconcile,type InviteDeal} from '../kol/contract_invite';
import {contractGaps,type PlanRow,type ContractGap} from '../kol/contract_rounds';
import {eligibleVersions,type Slot} from '../kol/publication';
import type {CloseNeed} from '../kol/closure_checks';
import {raterRoles,rateAs} from '../kol/wrapup';
import {roleNames,type Lang} from './i18n';
import {k,stageName,stepLabel} from './kol_i18n';
import {esc,ts} from './layout';

const labels={
  past:['历史导入','Imported history','Riwayat impor'],
  source:['沿用原导入记录。未录入的付款信息需核对原凭据。','Imported information. Check the original records for missing payment details.','Data impor. Periksa bukti asli jika informasi pembayaran belum tersedia.'],
  liveWait:['等待开播','Waiting for LIVE','Menunggu LIVE'],
  liveSample:['样品未确认','Confirm the sample','Konfirmasi sampel'],
  liveCart:['加车未确认','Confirm the cart','Konfirmasi keranjang'],
  liveProof:['起止时间、场次 ID、订单或凭据','Start, end, room ID and orders or evidence','Waktu mulai dan selesai, ID sesi, pesanan atau bukti'],
  liveResolve:['核对补场或已审批的降价','Verify make-up or approved reduction','Periksa sesi pengganti atau penurunan harga yang disetujui'],
  liveMins:[' 分钟',' min',' menit'],
  rawSaved:['素材文件已上传','Media file uploaded','Berkas media diunggah'],
  rawReview:['待核对原片','Review uploaded originals','Periksa berkas asli yang diunggah'],
  rawPending:['已上传待核对','Uploaded, awaiting review','Diunggah, menunggu verifikasi'],
  rawUpload:['还需上传视频原片','Original videos still to upload','Video asli yang masih perlu diunggah'],
  rawGap:['仍需归档','Still to archive','Masih perlu diarsipkan'],
  oldLink:['原发布记录，尚无逐条交付明细','Original post, no itemized deliveries on file','Publikasi asli, belum ada rincian per konten'],
  noLink:['请主管核对原发布记录','Ask a supervisor to verify the original post','Minta supervisor memeriksa publikasi asli'],
  find:['搜索与日期','Search and dates','Pencarian dan tanggal'],
  inspect:['查看导入记录','View imported record','Lihat catatan impor'],
  allDeals:['全部合作','All deals','Semua kerja sama'],
  start:['提报达人','Propose creators','Ajukan kreator'],
  helper:['验收后继续回收。历史导入单独列出。','Accepted deals stay in wrap-up. Imports are listed separately.','Lanjutkan penyelesaian setelah verifikasi. Riwayat impor dicantumkan terpisah.'],
  more:['查看全部事项','View all steps','Lihat semua langkah'],
  flow:['KOL 全流程','KOL workflow','Alur KOL'],
  owner:['经办人','Owner','Penanggung jawab'],
  assign:['待分配，由主管跟进','Unassigned, supervisor to follow up','Belum ditugaskan, ditangani supervisor'],
  proposal:['提报','Proposal','Pengajuan'],
  review:['审核','Review','Persetujuan'],
  work:['合作','Production','Kerja sama'],
  wrap:['回收','Wrap-up','Penyelesaian'],
  end:['已结束','Ended','Selesai'],
  open:['未结案','Open','Belum ditutup'],
  current:['当前阶段','Current stage','Tahap saat ini'],
  ready:['可以处理','Ready for you','Dapat Anda proses'],
  waiting:['等待处理','Waiting for','Menunggu'],
  others:['其他事项','Other steps','Langkah lain'],
  missing:['待补','Missing','Belum lengkap'],
  go:['去处理','Go to action','Proses'],
  view:['查看','View','Lihat'],
  log:['查看流程记录','View activity','Lihat riwayat'],
  again:['按退回意见重新提报','Revise and resubmit','Perbaiki dan ajukan kembali'],
  update:['待更新','Revision needed','Perlu revisi'],
  projectHelp:['本店暂无可选项目，请先建项目','Create an active project for this shop','Buat proyek aktif untuk toko ini'],
  selectProject:['请改选本店进行中的项目','Choose an active project for this shop','Pilih proyek aktif untuk toko ini'],
  deliveryPlan:['交付数量','Deliverable count','Jumlah konten'],
  contactHold:['已暂停联系，请勿发送邀约','Contact paused. Do not send an invitation.','Kontak dijeda. Jangan kirim undangan.'],
  account:['先核实本店达人账号，已发邀约可登记原编号','Verify the account for this shop or record an existing invitation','Verifikasi akun toko atau catat ID undangan sebelumnya'],
  changing:['先处理待审变更','Resolve the pending change first','Selesaikan perubahan dahulu'],
  quote:['税前报价','Pre-tax quote','Tarif sebelum pajak'],
  file:['合同原件','Contract file','Berkas kontrak'],
  plan:['付款计划及合计','Payment plan and totals','Rencana dan total pembayaran'],
  finalPlan:['尾款应在全部验收后审批','Payment after final acceptance','Pelunasan setelah semua hasil disetujui'],
  dates:['各笔付款的到期规则','Due rules for every payment','Jatuh tempo tiap pembayaran'],
  inviteMissing:['平台邀约还需要合作商品和佣金。已在外部完成时可登记原邀约。','An invitation needs a product and commission. Record the original if already sent.','Undangan memerlukan produk dan komisi. Catat undangan asli jika sudah dikirim.'],
  inviteSent:['结果尚未确认，请勿重发','Outcome pending. Do not resend.','Hasil belum pasti. Jangan kirim ulang.'],
  another:['需另一位处理人','Another reviewer needed','Perlu pemeriksa lain'],
  relay:['将退稿意见转给达人并登记','Record feedback sent to the creator','Catat penyampaian revisi ke kreator'],
  nextDraft:['按本条已通过的脚本提交初稿','Submit a draft for this approved script','Ajukan draf dari skrip yang disetujui'],
  verifyPost:['核实发布记录与审批状态','Check publication and approval status','Cek publikasi dan persetujuan'],
  lateReview:['核对原审批记录','Check the review history','Periksa riwayat persetujuan'],
  close:['资料已齐，可以结案','Ready to close','Siap ditutup'],
  tail:['发布验收后才能办理尾款','Final payment awaits publication acceptance','Pelunasan menunggu verifikasi publikasi'],
  mismatch:['付款金额待核对，请先核账','Check payment amounts before proceeding','Periksa nominal pembayaran dahulu'],
  reviewHold:['先核对本笔变更或付款状态','Check this change or payment first','Periksa perubahan atau pembayaran ini dahulu'],
  change:['变更审批完成后再处理付款','Payment resumes after change review','Pembayaran menunggu persetujuan perubahan'],
  waitHead:['签约款确认后再送审脚本或初稿','Scripts and drafts await the signing payment','Skrip dan draf menunggu konfirmasi pembayaran awal'],
} as const;
export const jt=(L:Lang,key:keyof typeof labels)=>labels[key][L==='zh'?0:L==='en'?1:2];

// 同一阶段的筛选和单笔进度共用一套分类。已验收仍需回收，不能当成已结案。
export const phases={
  proposal:['draft'],review:['list_review','contract_review'],
  work:['negotiating','contracted','invited','content','published'],wrap:['accepted'],
  end:['closed','rejected','cancelled'],
} as const;
export type Phase=keyof typeof phases;
export const phaseKeys=Object.keys(phases) as Phase[];
export const phaseOf=(stage:string)=>phaseKeys.find(p=>(phases[p] as readonly string[]).includes(stage));

type Approval={id:number;step:string;role:string;ref_id:number|null;status:string;decided_by:number|null;
  comment?:string|null;created_at:number;delivery_key?:string|null};
type Payment=PlanRow & {final_hold?:string|null;id:number;label:string;trigger:string;status:string;reject_note?:string|null;paid_by?:number|null;approved_minor?:number|null};
type Version=Parameters<typeof eligibleVersions>[0][number]&{revision_due?:string|null};
type Plan={id:number;status:string;ship_by?:string|null};
// 仅用于交接提示。归档仍须主管逐份核实 R2 对象并去重。
export const pendingOriginalSql = "a.kind='file' AND a.archive_by IS NULL AND substr(a.mime,1,6)='video/' AND a.size>0 AND length(a.r2_key)>0";
export type Recovery={ratings:{role:string}[];needs:CloseNeed[];pendingFiles?:number};
type JourneySlot=Slot&Partial<Pick<LiveSlot,'actual_minutes'|'live_start'|'sample_ok_at'|'cart_ok_at'|
  'live_revision'|'live_recorded_by'|'live_checked_by'|'live_required'|'live_remedy'|'makeup_for'>>;
// 少播复核要求有实播版本。仅有分钟数的旧资料沿用历史规则。
export function shortLive(s:JourneySlot){
  return s.kind==='live' && !!s.live_revision && s.actual_minutes!=null && s.actual_minutes<(s.live_required??0) && !s.live_remedy;
}
export type JourneyData={
  summary?:boolean;
  approvals:Approval[];payments:Payment[];versions:Version[];delivs:JourneySlot[];
  plans:Plan[];changes:{status:string;kind:string;tz_wait?:number|null}[];recovery?:Recovery;owner?:string;
  activeProject?:boolean;noProjects?:boolean;contactHold?:boolean;hasAccount?:boolean;
  settlement?:boolean;archive?:boolean;repair?:boolean;verifyAdjustment?:boolean;
};
export type Action={title:string;by:string;to:string;mine:boolean;detail:string};

// 同一个合同快照、稿件或发布凭据不能由同一人代签两次。旧版合同先由经办撤回，再重新送审。
export function currentVote(c:InviteDeal,a:Approval){
  if(a.status!=='pending'||phaseOf(c.stage)==='end')return false;
  if(a.step==='list')return c.stage==='list_review';
  if(a.step==='contract')return c.stage==='contract_review';
  return true;
}
export function mayReview(u:SessionUser,a:Approval,all:Approval[]){
  if(a.status!=='pending'||!canActAs(u,a.role))return false;
  if(a.step==='contract'&&!a.ref_id)return false;
  if(!['contract','script','draft','change','publish'].includes(a.step))return true;
  return !all.some(x=>x.step===a.step && x.decided_by===u.id && (a.step!=='change'||x.status==='approved') &&
    (a.step==='publish'&&a.delivery_key?x.delivery_key===a.delivery_key:
      x.ref_id===a.ref_id && (a.step!=='publish'||a.created_at===x.created_at)));
}

// 只用于展示拦截原因。退回凭证仍由原复核规则处理，实际写入由 payment_ledger 在事务中复核。
export function paymentHold(L:Lang,c:InviteDeal,p:Payment,ps:Payment[],changes:JourneyData['changes']) {
  if(c.is_koc)return '';
  if(changes.some(a=>a.status==='pending'&&['quote','cancel'].includes(a.kind)))return jt(L,'change');
  if(p.final_hold)return p.final_hold==='delivery'?jt(L,'tail'):boostWord(L,p.final_hold==='signature'?'sign':p.final_hold==='prior'?'prior':'verify');
  if(p.trigger==='published'&&!c.accepted_at&&p.status!=='proof_submitted')return jt(L,'tail');
  if(p.status==='approved'&&(
    !Number.isSafeInteger(c.gross_minor)||!c.gross_minor||c.gross_minor<(c.quote_minor??0)||
    ps.some(x=>!Number.isSafeInteger(x.amount_minor)||x.amount_minor<=0)||
    ps.reduce((total,x)=>total+x.amount_minor,0)!==c.gross_minor||
    (p.approved_minor!=null&&p.approved_minor!==p.amount_minor)
  ))return jt(L,'mismatch');
  return '';
}

export function actionsFor(L:Lang,u:SessionUser,c:InviteDeal,d:JourneyData):Action[] {
  const tr=(key:keyof typeof labels)=>jt(L,key);
  const role=(key:string)=>roleNames[key]?.[L]??key;
  const sup=role('supervisor'),manager=canActAs(u,'supervisor');
  const bd=c.bd_user_id?d.owner||k(L,'ns_bd'):sup;
  const op=canOperate(u,c.bd_user_id);
  const {approvals,payments,versions,delivs,plans,recovery}=d;
  const imported=isImportedDeal(c);
  const pending=approvals.filter(a=>currentVote(c,a));
  const rows:Action[]=[];
  const add=(title:string,by:string,to:string,mine:boolean,detail='')=>rows.push({title,by,to,mine,detail});
  const next=(title:string,to:string,detail='')=>add(title,bd,to,op,detail);
  const reason=(step:string,id?:number)=>{
    // 双签退回时另一人的待审会作废。作废行不能盖住本轮的退回意见。
    const last=approvals.find(a=>a.step===step && a.status!=='void' && (id==null||id===a.ref_id));
    return last?.status==='rejected'?last.comment||tr('update'):'';
  };
  if(c.is_koc||phaseOf(c.stage)==='end')return [];
  const waitTZ=d.changes.some(x=>x.tz_wait);
  if(waitTZ)add(k(L,'wd_tzChange'),'TZ','change-check',isTZ(u));
  for(const a of pending){
    if(waitTZ&&a.step==='change')continue;
    if(a.step==='contract'&&!a.ref_id)continue;
    const version=['draft','script'].includes(a.step)?versions.find(v=>v.id===a.ref_id):null;
    const seq=version?.delivery_seq??(a.step==='publish'?delivs.find(v=>v.id===a.ref_id)?.seq:null);
    const p=a.step==='payment'?payments.find(p=>p.id===a.ref_id):null;
    const pay=p?.label;
    const hold=a.step!=='payment'?'':p?.status==='pending_approval'?paymentHold(L,c,p,payments,d.changes):tr('reviewHold');
    const ref=[seq?'#'+seq:'',version?'v'+version.version:'',pay].filter(Boolean).join(' · ');
    const mine=!hold&&mayReview(u,a,approvals)&&!(version?.exchange&&version.submitted_by===u.id);
    add(stepLabel(L,a.step),role(a.role),mine?'vote-'+a.id:'decisions',mine,
      [ref,hold||(!mine&&canActAs(u,a.role)?tr('another'):'')].filter(Boolean).join(' · '));
  }
  if(c.stage==='draft'){
    const note=c.tz_note||reason('list');
    next(note?tr('again'):k(L,'ns_submit_list'),'proposal',note);
  }
  if(c.stage==='list_review'&&!pending.some(a=>a.step==='list'))add(tr('lateReview'),sup,'decisions',false);
  if(c.stage==='negotiating'&&(intentMissing(c)||c.tz_state==='pending')){
    add(tzWord(L,intentMissing(c)?'intent':'terms'),'TZ','commercial',isTZ(u),c.project_id&&d.activeProject===false?tr('selectProject'):'');
    if(d.noProjects)add(tr('projectHelp'),sup,manager?'new-project':'terms',manager);
  }else if(c.stage==='negotiating'){
    const label=(g:ContractGap)=>g==='project'||g==='gross'?k(L,g):tr(g);
    const missing=contractGaps(c,payments);
    const gaps=missing.map(label);
    if(!delivs.length)gaps.push(tr('deliveryPlan'));
    if(c.project_id&&d.activeProject===false)gaps.push(tr('selectProject'));
    if(d.noProjects)add(tr('projectHelp'),sup,manager?'new-project':'terms',manager);
    const changing=d.changes.some(x=>x.status==='pending');
    const why=[reason('contract'),changing?tr('changing'):'',gaps.length?tr('missing')+' · '+gaps.join(' / '):''].filter(Boolean);
    const ready=!gaps.length&&!changing;
    if(termsMissing(c)){
      const scope=scopeReady(c,delivs.length);
      const ask=scope&&!changing&&missing.every(x=>x==='file')&&d.activeProject!==false;
      next(ask?tzWord(L,'ask'):k(L,'wd_terms'),ask?'commercial':'terms',
        [c.tz_note,scope?'':tzWord(L,'incomplete'),...(!ask?why:[])].filter(Boolean).join(' · '));
    }else next(k(L,ready?'ns_submit_contract':'wd_terms'),op&&ready?'send-contract':'terms',why.join(' · '));
  }
  if(c.stage==='contract_review'&&!pending.some(a=>a.step==='contract'&&a.ref_id)){
    next(k(L,'contract_withdraw'),'signature',k(L,'contract_legacy'));
  }
  if(['contracted','invited','content','published','accepted'].includes(c.stage)){
    if(c.contract_nonce&&!c.contract_signed_at)next(k(L,'wd_sign'),'signature');
    for(const p of payments){
      const to='pay-'+p.id,hold=paymentHold(L,c,p,payments,d.changes);
      if(p.status==='proof_submitted'){
        add(k(L,'wd_verify'),sup,to,!hold&&manager&&p.paid_by!==u.id,
          [p.label,hold,p.paid_by===u.id?tr('another'):''].filter(Boolean).join(' · '));
      }else if(p.status==='approved'||(p.status==='waiting'&&reason('payment',p.id))){
        const returned=p.status==='waiting';
        const detail=returned?reason('payment',p.id):p.reject_note;
        add(hold||k(L,returned?'wd_resubmit':detail?'wd_fixProof':'wd_pay'),bd,to,op&&!hold,
          [p.label,detail].filter(Boolean).join(' · '));
      }
    }
  }
  if(c.stage==='contracted'){
    const uncertain=['sending','unknown'].includes(c.invite_state??'');
    if(uncertain)add(k(L,'wd_checkInvite'),sup,op?'invite':'timeline',manager&&canReconcile(c),tr('inviteSent'));
    else if(!pendingExecution(c,payments)) {
      const info=[d.contactHold?tr('contactHold'):d.hasAccount===false?tr('account'):'',
        d.changes.some(x=>x.status==='pending')?tr('changing'):'',
        !c.products||c.products==='[]'?tr('inviteMissing'):''].filter(Boolean);
      next(k(L,'wd_invite'),op?'invite':'terms',info.join(' · '));
    }
  }
  for(const plan of plans){
    if(['approved','shipped'].includes(plan.status))next(k(L,plan.status==='approved'?'wd_ship':'wd_receipt'),
      'sample-'+plan.id,'#'+plan.id+(plan.status==='approved'&&plan.ship_by?' · '+plan.ship_by:''));
    if(plan===plans[0]&&plan.status==='rejected'&&['negotiating','contract_review','contracted','invited','content'].includes(c.stage))
      next(k(L,'wd_fixSample'),'sample-plan',reason('sample',plan.id));
  }
  if(c.kind==='live'&&['contracted','invited','content'].includes(c.stage)){
    const at=now();
    for(const slot of delivs){
      if(slot.kind!=='live'||slot.status!=='pending')continue;
      const seq=' #'+slot.seq,anchor='live-'+slot.id;
      if(shortLive(slot)){
        const own=slot.live_recorded_by===u.id,changing=d.changes.some(z=>z.status==='pending');
        const detail=[slot.actual_minutes+' / '+slot.live_required+tr('liveMins'),changing?tr('changing'):tr('liveResolve'),own?tr('another'):''];
        add(k(L,'wd_shortLive')+' ·'+seq,sup,anchor,manager&&!own&&!changing&&!slot.live_checked_by,detail.filter(Boolean).join(' · '));
        continue;
      }
      if(slot.actual_minutes!=null)continue;
      const to=delivs.length>1?anchor:'lives';
      const required=slot.live_required?slot.live_required+tr('liveMins'):'';
      if(!slot.live_start)next(k(L,slot.makeup_for?'wd_makeupLive':'wd_planLive')+seq,to,required);
      else if(slot.live_start<at)next(k(L,'wd_actualLive')+seq,to,tr('liveProof'));
      else{
        const missing=[!slot.sample_ok_at&&tr('liveSample'),!slot.cart_ok_at&&tr('liveCart')].filter(Boolean);
        const time=ts(slot.live_start);
        if(missing.length)next(k(L,'wd_prepareLive')+seq,to,[...missing,time].join(' · '));
        else add(tr('liveWait')+seq,bd,to,false,time);
      }
    }
  }
  const canSubmit=['invited','content'].includes(c.stage)&&!pendingExecution(c,payments);
  if(canSubmit){
    const head=payments.some(p=>p.trigger==='signing'&&p.status!=='paid'&&!p.final_hold);
    const brief=versions.some(v=>v.kind==='brief');
    if(!brief||c.stage==='invited')next(k(L,'ns_brief'),op?'brief-form':'content',head?tr('waitHead'):'');
    if(head&&brief&&c.kind==='video')add(tr('waitHead'),sup,'debt',false);
    for(const slot of delivs){
      if(slot.status!=='pending')continue;
      const seq=slot.seq,num='#'+seq;
      if(versions.some(v=>v.status==='submitted'&&(v.delivery_seq==null||v.delivery_seq===seq)))continue;
      if(slot.kind==='live'&&(slot.actual_minutes==null||shortLive(slot)))continue;
      if(c.stage==='invited'||(external(c)&&!brief))continue;
      if(slot.kind==='video'){
        const scripts=eligibleVersions(versions,delivs,slot,'script');
        const drafts=eligibleVersions(versions,delivs,slot,'draft');
        const kind=!scripts.length&&(external(c)||c.script_rounds!==0&&(!!c.script_rounds||c.draft_rounds!==0))?'script':
          (external(c)||c.draft_rounds!==0)&&!drafts.some(v=>!v.parent_script||scripts.some(s=>s.id===v.parent_script))?'draft':null;
        if(kind){
          if(head)continue;
          const current=versions.find(v=>v.delivery_seq===seq&&v.kind===kind);
          const note=current?.status==='rejected'?reason(kind,current.id):'';
          if(current?.status==='rejected'&&current.exchange&&!current.feedback){
            next(tr('relay')+' '+num+' · '+k(L,kind)+' v'+current.version,op?'feedback-'+current.id:'content',
              [note,current.revision_due].filter(Boolean).join(' · '));
            continue;
          }
          next(k(L,kind==='script'?'ns_script':'ns_draft')+' '+num,op?kind+'-form-'+seq:'content',
            [note,current?.revision_due,kind==='draft'&&scripts.length?tr('nextDraft'):''].filter(Boolean).join(' · '));
          continue;
        }
        if(external(c)){
          const pack=readPack(slot),anchor='art-'+slot.id;
          if(pack?.state==='pending'){
            const waiting=pack.roles.filter(r=>!pack.votes.some(v=>v.role===r));
            add(k(L,'wd_checkArt')+' '+num,waiting.map(role).join(' · '),anchor,!!voter(pack,u));continue;
          }
          if(pack?.state!=='approved'){
            next(k(L,pack?'wd_redoArt':'wd_submitArt')+' '+num,anchor,
              [pack?.votes.at(-1)?.note,pack?.due,slot.return_note].filter(Boolean).join(' · '));continue;
          }
        }
      }
      next(k(L,slot.return_note?'wd_fixDelivery':slot.kind==='live'?'wd_postLive':'ns_publish')+' '+num,op?'delivery-'+slot.id:'deliverables',
        [slot.return_note,slot.revision_due||c.delivery_date].filter(Boolean).join(' · '));
    }
  }
  for(const slot of delivs.filter(v=>v.status==='published')){
    if(!pending.some(a=>a.step==='publish'&&(a.ref_id==null||a.ref_id===slot.id))){
      add((slot.delivery_key?tr('verifyPost'):k(L,'wd_accept'))+' #'+slot.seq,bd,'deliverables',op&&!slot.delivery_key);
    }
  }
  if(c.stage==='accepted'&&!recovery)add(tr('noLink'),sup,'deliverables',false);
  if(recovery){
    if(c.need_ad_code){
      const missing=delivs.filter(v=>v.kind==='video'&&v.status!=='pending'&&!v.ad_code?.trim());
      const checks=delivs.filter(v=>v.kind==='video'&&v.status==='accepted'&&v.ad_code?.trim()&&!boostOk(v));
      if(checks.length&&payments.some(p=>p.status!=='paid'))add(boostWord(L,'verify'),sup,'codes',manager,checks.map(v=>'#'+v.seq).join(', '));
      if(missing.length)next(k(L,'ad_code'),'codes',tr('missing')+' · '+missing.map(v=>'#'+v.seq).join(', '));
      else if(!delivs.length&&c.kind==='video'&&!c.ad_code?.trim())next(k(L,'ad_code'),'codes',tr('missing'));
    }
    if(!imported&&['published','accepted'].includes(c.stage)){
      const done=new Set(recovery.ratings.map(r=>r.role));
      const roles=raterRoles(c).filter(r=>!done.has(r));
      const as=rateAs(u,c,done);
      for(const r of roles)add(k(L,'ratings')+' · '+role(r),r==='bd'?bd:role(r),'ratings',as===r);
    }
    for(const item of recovery.needs){
      if(imported&&item.reason==='balance'&&!payments.length)continue;
      switch(item.reason){
        case 'code':case 'rating':break;
        case 'payment':if(!rows.some(r=>r.to.startsWith('pay-'))&&!pending.some(a=>a.step==='payment'))add(item.text,sup,'debt',false);break;
        case 'change':if(!pending.some(a=>a.step==='change'))add(item.text,sup,'decisions',false);break;
        case 'issue':add(item.text,sup,'issues',manager);break;
        case 'settlement':add(item.text,sup,d.settlement?'settlement':'close',!!d.verifyAdjustment);break;
        case 'balance':add(item.text,bd,d.repair?'repair':d.settlement?'settlement':'close',!!d.repair);break;
        case 'rights':add(item.text,sup,d.archive?'archive':'originals',manager&&!!d.archive);break;
        case 'file':{
          const pending=recovery.pendingFiles??0,missing=item.missingFiles??1;
          if(pending)add(tr('rawReview'),sup,'originals',manager,tr('rawPending')+' · '+pending+' / '+tr('rawGap')+' · '+missing);
          if(missing>pending)next(item.text,'originals',tr('rawUpload')+' · '+(missing-pending));
          break;
        }
        case 'publish':add(item.text,bd,'deliverables',false);break;
        default:add(item.text,sup,'close',false);
      }
    }
    if(!imported&&c.stage==='accepted'&&!recovery.needs.length){
      if(!d.summary)next(tr('close'),'close');
      else if(!rows.length)next(k(L,'wd_close'),'recover');
    }
  }
  return rows.sort((a,b)=>Number(b.mine)-Number(a.mine));
}

// 仅链接已有内页。不会发起审批、邀约、催促或其他写操作。
export const actionUrl=(a:Action,prefix='')=>a.to==='new-project'?'/kol/progress/projects':prefix+'#'+a.to;
const style=`<style>
#journey{margin:0 0 18px;overflow-wrap:anywhere}
.kj-head,.kj-files{display:flex;align-items:center;justify-content:space-between;gap:4px 16px;flex-wrap:wrap}
.kj-head h2{margin:0;font-size:17px}
.kj-head span{font-size:13px;color:var(--text-body)}
.kj-rail{display:flex;gap:4px;list-style:none;margin:14px 0 6px;padding:0}
.kj-rail li{flex:1;min-width:0;font-size:13px;line-height:1.4;color:var(--text-2);border-top:3px solid var(--track);padding-top:6px}
.kj-rail li[aria-current]{color:var(--accent-link);font-weight:600;border-color:var(--accent)}
#journey .kj-step{display:grid;grid-template-columns:minmax(0,1fr) minmax(100px,24%) auto;gap:6px 14px;align-items:center;color:var(--text-body);border-top:1px solid var(--hairline);padding:12px 0;font-size:14px;line-height:1.5;text-decoration:none}
#journey .kj-step:hover,#journey .kj-step:focus-visible{background:var(--hover)}
#journey .kj-step strong{display:block;font-weight:600;color:var(--text)}
#journey .kj-step small{display:block;font-size:13px}
.kj-step .kj-go{font-weight:500;color:var(--accent-link)}
#journey .kj-step[data-mine] .kj-who{font-weight:600;color:var(--text)}
.kj-files{justify-content:start;border-top:1px solid var(--hairline);padding-top:8px;font-size:13px}
#journey summary{font-size:14px;color:var(--accent-link);padding:8px 0}
#journey,.split [id]{scroll-margin-block-start:108px}
.split :target{outline:2px solid var(--accent);outline-offset:3px}
@media(max-width:640px){
  #journey .kj-step{grid-template-columns:minmax(0,1fr) auto;gap:3px 10px}
  #journey .kj-step .kj-who{grid-column:1;font-size:13px}
  #journey .kj-go{grid-column:2;grid-row:1 / span 2;max-width:25vw}
}
</style>`;

export function journeyCard(L:Lang,u:SessionUser,c:InviteDeal,d:JourneyData){
  if(c.is_koc)return '';
  const tr=(key:keyof typeof labels)=>jt(L,key);
  const phase=phaseOf(c.stage),steps=actionsFor(L,u,c,d);
  const imported=isImportedDeal(c);
  const header=`<div class="kj-head"><h2><a href="/kol?flow=kol">${tr('flow')}</a> · ${esc(stageName(L,c.stage))} · #${c.id}</h2>
    <span>${tr('owner')} · ${esc(d.owner||tr('assign'))}</span></div>`;
  const ordered=phase==='end'?phaseKeys:phaseKeys.slice(0,-1);
  const rail=imported?`<p class="muted"><b>${tr('past')}</b> · ${tr('source')}</p>`:`<ol class="kj-rail" aria-label="${tr('current')}">${ordered.map(p=>
    `<li${p===phase?' aria-current="step"':''}>${tr(p)}</li>`).join('')}</ol>`;
  const line=(a:Action)=>`<a class="kj-step" href="${esc(actionUrl(a))}"${a.mine?' data-mine':''}>
    <span><strong>${esc(a.title)}</strong>${a.detail?`<small>${esc(a.detail)}</small>`:''}</span>
    <span class="kj-who">${a.mine?tr('ready'):tr('waiting')} · ${esc(a.by)}</span>
    <span class="kj-go">${a.mine?tr('go'):tr('view')} →</span></a>`;
  const visible=steps.slice(0,5).map(line).join('');
  const more=steps.length>5?`<details><summary>${tr('others')} · ${steps.length-5}</summary>${steps.slice(5).map(line).join('')}</details>`:'';
  const link=(id:string,text:string)=>`<a href="#${id}">${esc(text)}</a>`;
  const files=[
    !['draft','list_review'].includes(c.stage)?link('terms',k(L,'contract')):'',
    c.contract_key&&['negotiating','contract_review','contracted'].includes(c.stage)?link('ai',k(L,'ai_review')):'',
    d.archive?link('archive',k(L,'arTitle')):'',
    c.kind==='live'&&d.delivs.some(s=>s.kind==='live')&&['contracted','invited','content','published','accepted','closed'].includes(c.stage)?link('lives',k(L,'wd_live')):'',
    d.payments.length?link('debt',k(L,'payments')):'',
    d.plans.length||['negotiating','contract_review','contracted','invited','content'].includes(c.stage)?link('sample-plan',k(L,'sample_plan')):'',
    ['invited','content','published','accepted','closed'].includes(c.stage)?link('deliverables',k(L,'deliverables')):'',
    d.recovery?link('recover',k(L,'recover')):'',
    d.recovery?link('originals',k(L,'assets')):'',
    d.approvals.length?link('decisions',k(L,'approvers')):'',
    link('timeline',tr('log')),
  ].join('');
  return `${style}<section class="card" id="journey" aria-label="${tr('flow')}">${header}${rail}${visible}${more}<nav class="kj-files">${files}</nav></section>`;
}
