import {bdField} from './koc_bd';
import {sampleBd,readBd} from '../kol/sample_bd';
import {careOwners} from '../kol/koc_care';
import {isTZ} from '../kol/tz';
import {editSchedule,changeHistory,changeCheck} from './kol_change_check';
import {publishSlots,confirmCommercial,confirmIntent,intentMissing,termsMissing,type TzAction} from '../kol/commercial';
import {commercialPanel,editScope,tzWord} from './kol_commercial';
import {inspection,contractWord} from './contract_inspection';
import {pendingExecution} from '../kol/contract_evidence';
import {verifyBoost} from '../kol/boost';
import {boostRow,boostWord} from './kol_boost';
import {topicButton} from './kol_team_view';
import {team} from './kol_team_routes';
import {careMarks} from '../kol/koc_care';
import {careBadge} from './koc_care';
import {batchCSS,batchControls,stageControls} from './koc_desk_style';
import {sampleScores,scoreKey,planScores} from '../kol/koc_score';
import {scoreCard as initialScore,scorePreview,scoreStyles} from './koc_score';
import { productPicture, withProductPictures } from './product_photos';
import {reportTheme} from './appearance';
import {assetTools,canDeleteAsset} from './asset_library';
import {findTabs,findForm,filterCreators,searchUrl} from './creator_search';
import {t as archiveT} from './i18n';
import {t as actionText} from './i18n';
// 工作台 · 达人联盟（第 1 期）：达人库、名单、审批、报价与合同、付款节点
import { portrait, portraitResponse, withPortraits } from './portraits';
import { pageOf as creatorPage,pager as creatorPager } from './layout';
import { BIG_UPLOAD_JS, takeStaged } from './bigupload';
import { checkRecipient } from '../kol/identity';
import { registerIdentity } from './kol_identity';
import { numLocale } from '../lib/fmt';
import { dealPage,assetPage,listLink } from './kol_lists';
import { proposalLimit,sendProposal } from '../kol/list_review';
import { pageOf as listPage,pager as listPager } from './layout';
import { ensureFootage } from './footage';
import { registerIntake } from './kol_intake';
import { Hono } from 'hono';
import { previewHeaders } from './bigupload';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { allIn, audit, inShopScope } from '../lib/db';
import { canActAs, canOperate, canSeeKol, seesAllCollabs, STAGES, TRIGGERS, type Trigger } from '../kol/rules';
import {
  publish,
  submitVersion,
  cancelCollab,
  createCollab,
  decide,
  event,
  getCollab,
  KolError,
  OpenCollabError,
  submitPaymentProof,
  confirmPayment,
  saveContractFields,
  submitContract,
  submitList,
  deliverablesOf,
  type Deliverable,
  requestPublishCheck,
  DIRECT_CANCEL_STAGES,
  setAdCode,
  requestChange,
  upsertCreator,
  type Collab,
  DUE_MODES,
  type DueMode,
} from '../kol/service';
import { dueOf, listProjects, projectBudget, signedAtMap } from '../kol/payplan';
import { taskPanel } from './kol_workdesk';
import { registerPayBoard } from './kol_pay';
import { paymentStamp, resubmitPayment } from '../kol/payment_ledger';
import { DIMENSIONS, latestScores, scoreCreator, type ScoreDetail } from '../kol/scoring';
import { canReadInbox, readVersion, inboxJoin, unreadSync } from '../kol/inbox_sync';
import { fetchMessages, listConversations, markRead, openConversation, sendMessage, type MsgType } from '../kol/messages';
import { batchStamp,batchReviewFacts,sampleQuiet, sampleScope, scopedSamples, releaseReview } from '../kol/sample_review';
import { syncSamples } from '../kol/sample_sync';
import { lateFilters, lateInfo, POST_DAYS } from '../kol/sample_late';
import { sampleSyncNote } from './sample_note';
import { recordManualSample, REJECT_REASONS, reviewSample, setManualStatus, type RejectReason, createSamplePlan, shipSamplePlan, receiveSamplePlan } from '../kol/samples';
import { attachContract, contractStamp, recordSigning, staleContract, withdrawContract } from '../kol/contract_rounds';
import { contractHistory, reviewProgress } from './contract_history';
import { trMsg } from './msg_i18n';
import { reviewNotice } from '../kol/review';
import { latestReview, runContractReview, type ReviewResult } from '../kol/review';
import { canReconcile,inviteReview,reconcileInvite,type InviteDeal } from '../kol/contract_invite';
import { proposalProfiles } from '../kol/proposal_profiles';
import { enrichCreator, enrichOrQueue, getMarketCreator, getQuota, inviteEndTime, searchMarketplace, sendTargetInvite } from '../kol/tiktok';
import { getSetting } from '../lib/db';
import { LarkError, listTabs, quoteSheets, readTab, resolveSheet } from '../lark/sheets';
import { pageOf as quotePage, pager as quotePager } from './layout';
import { applyImport, guessMapping, previewImport, importStamp, IMPORTABLE, IMPORT_STAGES, IMPORT_PAGE, type Mapping, type QuoteScope } from '../kol/quotes';
import { collabRoi, type Roi } from '../kol/roi';
import { roiReport,coverageNote } from './kol_roi';
import {currentVote,jt,journeyCard,mayReview,paymentHold,pendingOriginalSql,shortLive,type Recovery} from './kol_journey';
import {workflowPanel} from './kol_workflow';
import { addIssue, closeNeeds, closeCollab, ISSUE_CATEGORIES, rate, rateAs, raterRoles, ratingsOf } from '../kol/wrapup';
import { curveSvg, getTrack, lastHourGain, markPotential, samplesOf, setPaused, trackForCollab, type Track } from '../kol/tracking';
import { roleNames, type Lang } from './i18n';
import { registerOutreach } from './outreach';
import { registerHandover } from './kol_handover';
import { handoverTeam } from '../kol/handover';
import { registerBoard } from './kol_board';
import { registerFollowups } from './kol_followups';
import { registerKocSamples } from './kol_koc_samples';
import { kocText } from './koc_i18n';
import { sameBatchShop, checkApprovalBatch } from '../kol/sample_whatsapp';
import { waFields,waControls } from './kol_sample_whatsapp';
import {partnerLink,partnerPanel} from './kol_partner_book';
import {naturalLink,naturalPanel} from './kol_natural';
import { canFollow } from '../kol/followups';
import { registerRadar } from './kol_radar';
import { liveCardFor, registerLives } from './kol_lives';
import { watchCard } from './video_monitor';
import { issueCount, latestCheck, runScriptPrecheck, type CheckResult } from '../kol/precheck';
import type { WatchTrack } from '../hub/video_watch';
import { amountIdr, toIdrMinor, usdIdr } from '../lib/fx';
import { k, stageName, stepLabel, type KKey } from './kol_i18n';
import { esc, money, page, portraitCss, subnav as segNav, ts, type NavItem } from './layout';
import { normEmail, normWa, waLink, waShow } from '../kol/contact';
import { contactLinkAllowed,revealContact,updateContact } from '../kol/contact_access';

type Vars = { user: SessionUser | null; lang: Lang };
export const kol = new Hono<{ Bindings: Env; Variables: Vars }>();

kol.route('/team',team);

// 图片请求不查询汇率、不重新访问平台。先校验登录者、角色、店铺与短期签名。
kol.get('/avatars/:path/:signature',c=>portraitResponse(c.env,c.get('user'),c.req.param('path'),c.req.param('signature')));

// 只在需要换算美元金额的页面读取本地汇率，附件、无权请求和其他业务不查。
kol.use('*', async (c, next) => {
  const u = c.get('user');
  if (!u) return c.redirect('/login');
  if (!canSeeKol(u)) return c.html(page(u, c.get('lang'), '/kol', k(c.get('lang'), 'no_kol_access'), `<div class="card">${esc(k(c.get('lang'), 'no_kol_access'))}</div>`), 403);
  const path=c.req.path.replace(/^\/kol(?=\/)/,'');
  const file=/^\/(?:c\/\d+\/(?:vfile\/\d+|file\/(?:contract|invoice|signed)|review\/\d+\/print|settlement\/\d+\/proof)|payments\/\d+\/proof|assets\/\d+)$/.test(path);
  if(/^\/c\/\d+\/file\//.test(path)&&!file) return c.notFound();
  if(u.role==='brand_manager' && file && path.endsWith('/proof')) return c.notFound();
  const response=await withProductPictures(c.env,u,c.get('lang'),()=>withPortraits(c.env,u,async()=>{await next();return c.res;}));
  if(response!==c.res)c.res=response;
  if(file && c.req.method==='GET' && [200,206].includes(c.res.status)) {
    const ref=c.req.query('version')||c.req.query('event');
    await audit(c.env,{actor_type:'user',actor_id:u.id,action:'kol.file.read',target:path,
      after:{version:ref&&/^\d+$/.test(ref)?ref:null}});
    c.header('Cache-Control','private, no-store');
    c.header('X-Content-Type-Options','nosniff');
  }
});

// 跳回页面并带提示；路径里的 #锚点 放到最后，否则提示参数会被当成锚点的一部分
const back = (c: any, path: string, msg: string, err = false) => {
  const [p, hash] = path.split('#');
  return c.redirect(`${p}${p.includes('?') ? '&' : '?'}m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}${hash ? `#${hash}` : ''}`);
};
const flashOf = (c: any) => (c.req.query('m') ? { msg: c.req.query('m') as string, err: c.req.query('err') === '1' } : undefined);

import { settlementSection,registerSettlements } from './kol_settlements';
registerSettlements(kol,{loadForOp,back,parseIdr});

async function visibleShops(env: Env, u: SessionUser) {
  const r = await env.DB.prepare(`SELECT id, name FROM shops WHERE status = 'active' ORDER BY id`).all<{ id: number; name: string }>();
  return r.results.filter((s) => inShopScope(u.shop_scope, s.id));
}

function canView(u: SessionUser, c: Collab) {
  if (!inShopScope(u.shop_scope, c.shop_id)) return false;
  return seesAllCollabs(u) || c.bd_user_id === u.id;
}

// "5000000"、"5.000.000"、"5jt"、"1,5jt"、"800k" → 最小单位（×100）
export function parseIdr(v: unknown): number | null {
  let s = String(v ?? '').trim().toLowerCase().replace(/\s/g, '');
  if (!s) return null;
  let mult = 1;
  if (s.endsWith('jt')) {
    mult = 1_000_000;
    s = s.slice(0, -2).replace(',', '.');
  } else if (s.endsWith('k') || s.endsWith('rb')) {
    mult = 1_000;
    s = s.replace(/(k|rb)$/, '').replace(',', '.');
  } else {
    s = s.replace(/[.,]/g, '');
  }
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * mult * 100);
}

function parseProducts(text: string) {
  const out: Array<{ product_id: string; commission_bp: number }> = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const [id, pct] = line.split(/[\s,，]+/);
    if (!/^\d{6,25}$/.test(id ?? '')) throw new KolError(`商品 ID 不对：${line}`);
    const p = Number(String(pct ?? '').replace('%', ''));
    if (!(p > 0 && p <= 80)) throw new KolError(`佣金比例不对：${line}`);
    out.push({ product_id: id, commission_bp: Math.round(p * 100) });
  }
  return out;
}

function parsePayments(text: string) {
  const out: Array<{ label: string; percent_bp: number; trigger: Trigger }> = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const parts = line.split(/\s+/);
    if (parts.length < 3) throw new KolError(`付款节点格式不对：${line}`);
    const trigger = parts.pop() as Trigger;
    const pct = Number(String(parts.pop()).replace('%', ''));
    const label = parts.join(' ');
    if (!TRIGGERS.includes(trigger)) throw new KolError(`触发条件只能是 ${TRIGGERS.join(' / ')}：${line}`);
    if (!(pct > 0 && pct <= 100)) throw new KolError(`比例不对：${line}`);
    out.push({ label, percent_bp: Math.round(pct * 100), trigger });
  }
  return out;
}

// 付款节点表格行：名称、比例、进入审批的时机、付款时间（固定日期 / 签约或发布后 N 天）
function parsePayRows(f: Record<string, unknown>) {
  const out: Array<{ label: string; percent_bp: number; trigger: Trigger; due_mode: DueMode | null; due_days: number | null; due_date: string | null }> = [];
  for (let i = 0; i < 12; i++) {
    const label = String(f[`pay_label_${i}`] ?? '').trim();
    const pctRaw = String(f[`pay_pct_${i}`] ?? '').trim();
    if (!label && !pctRaw) continue;
    const pct = Number(pctRaw.replace('%', '').replace(',', '.'));
    if (!label) throw new KolError(`第 ${i + 1} 行付款节点没填名称`);
    if (!(pct > 0 && pct <= 100)) throw new KolError(`「${label}」的比例不对`);
    const trigger = String(f[`pay_trig_${i}`] ?? '') as Trigger;
    if (!TRIGGERS.includes(trigger)) throw new KolError(`「${label}」的审批时机不对`);
    const mode = String(f[`pay_due_${i}`] ?? '') as DueMode | '';
    const dv = String(f[`pay_dv_${i}`] ?? '').trim();
    let due_mode: DueMode | null = null, due_days: number | null = null, due_date: string | null = null;
    if (mode === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dv)) throw new KolError(`「${label}」的付款日期格式是 2026-12-20`);
      due_mode = 'date';
      due_date = dv;
    } else if (mode === 'signing' || mode === 'published' || mode === 'accepted') {
      const n = Number(dv);
      if (!/^\d{1,3}$/.test(dv) || !Number.isInteger(n) || n < 0 || n > 365) throw new KolError(`「${label}」请填几天（0–365）`);
      due_mode = mode;
      due_days = n;
    } else if (dv) throw new KolError(`「${label}」先选付款时间的方式`);
    out.push({ label, percent_bp: Math.round(pct * 100), trigger, due_mode, due_days, due_date });
  }
  return out;
}

async function userNames(env: Env) {
  const r = await env.DB.prepare('SELECT id, display_name FROM users').all<{ id: number; display_name: string }>();
  return new Map(r.results.map((x) => [x.id, x.display_name]));
}

// 达人联盟导航：待办 · 合作 · 达人 · 寄样 · 私信 · 回收（素材 / 数据 / 投入产出合在一起）
const PROGRESS_TABS=['overview','projects','payments'];
const WORK_TABS = ['approvals','koc','samples','inbox','follow','batch'];
const EFFECT_TABS=['roi','analytics','performance','renewal','week'];
type NavCounts = { pending?:number; inbox:boolean; lead:boolean } | number;
const subnav = (L: Lang, on: string, counts: NavCounts, scope?:number) => {
  const current=scope&&Number.isSafeInteger(scope)&&scope>0?scope:null;
  const lead=typeof counts!=='number'&&counts.lead;
  const pendingCount = typeof counts === 'number' ? counts : counts.pending;
  const inbox=typeof counts!=='number'&&counts.inbox;
  const isOn = (key: string) => on === key || (key==='desk' && WORK_TABS.includes(on)) || (key==='creators' && ['radar','market'].includes(on)) || (key === 'collabs' && ['quotes','workflow'].includes(on)) || (key==='progress' && PROGRESS_TABS.includes(on)) || (key==='results' && EFFECT_TABS.includes(on));
  const tab = (href: string, key: string, label: string, badge = 0): NavItem => ({ href, label, on: isOn(key), badge });
  const main = `<div class="creator-sections"${pendingCount===undefined?'':` data-people-count="${pendingCount}"`}>${segNav([
    tab('/kol/approvals', 'desk', k(L,'wd_title'), pendingCount),
    tab('/kol', 'collabs', k(L, 'collabs')),
    tab(lead?'/kol/progress/projects':'/kol/progress', 'progress', k(L,'progress')),
    tab('/kol/results', 'results', k(L,'effects')),
    tab('/kol/creators', 'creators', k(L, 'discover')),
    tab('/kol/lives', 'lives', k(L, 'creator_lives')),
    ...(!inbox?[]:[tab('/kol/outreach', 'outreach', k(L, 'outreach'))]),
  ])}</div>`;
  if(on==='collabs'||on==='workflow')return main+segNav([
    {href:'/kol',label:jt(L,'allDeals'),on:on==='collabs'},
    tab('/kol?flow=kol','workflow',jt(L,'flow')),
  ],2);
  if(EFFECT_TABS.includes(on))return main+segNav([
    tab('/kol/results','roi',k(L,'roi')),
    tab('/video?src=kol','videos',k(L,'videos')),
    tab('/own/assets?source=kol','assets',k(L,'assets')),
    tab('/kol/results/content','analytics',k(L,'by_content')),
    ...(!inbox?[]:[
      tab('/kol/results/performance','performance',k(L,'df_title')),
      tab('/kol/results/renewal','renewal',k(L,'rn_title')),
      tab('/kol/results/week','week',k(L,'cw_title')),
    ]),
  ],2);
  if(PROGRESS_TABS.includes(on))return main+segNav([
    ...(lead?[tab('/kol/progress/projects','projects',k(L,'budget_tab'))]:[]),
    tab('/kol/progress','overview',k(L,'progress_tab')),
    tab('/kol/progress/payments','payments',k(L,'pay_board')),
  ],2);
  if(WORK_TABS.includes(on))return main+segNav([
    tab('/kol/approvals','approvals',k(L,'todo')),
    ...(!inbox?[]:[
      tab('/kol/work/koc'+(current?'?store='+current:''),'koc','KOC'),
      tab('/kol/work/batch?tab=pending'+(current?'&shop='+current:''),'batch',k(L,'wd_bulkSamples')),
      tab('/kol/work/follow','follow',k(L,'wd_follow')),
      tab('/kol/work/inbox','inbox',k(L,'inbox')),
    ]),
    tab('/kol/work/samples','samples',k(L,'wd_archive')),
  ],2);
  return main;
};

registerFollowups(kol,visibleShops,async c=>subnav(c.get('lang'),'follow',menuFor(c.get('user')!)),back,flashOf);
registerKocSamples(kol,visibleShops,async c=>subnav(c.get('lang'),'koc',menuFor(c.get('user')!),Number(c.req.param('shop')??c.req.query('store'))),back,flashOf);

// 批量触达（筛选 → 批量邀约 / 私信）页面在 outreach.ts
registerOutreach(kol, async (c) => subnav(c.get('lang'), /\/(?:creators\/market|outreach\/search)$/.test(c.req.path)?'market':'outreach', menuFor(c.get('user')!)));
// 达人看板（合作进度总览 / 达人数据看板）在 kol_board.ts；nextStep 定义在本文件下方（函数声明会提升）
registerPayBoard(kol, { nav: async (c, on) => subnav(c.get('lang'), on, menuFor(c.get('user')!)) });
registerIntake(kol,visibleShops,async c=>subnav(c.get('lang'),'projects',menuFor(c.get('user')!)),back,flashOf);
registerRadar(kol, { nav: async (c, on) => subnav(c.get('lang'), on, menuFor(c.get('user')!)) });
registerBoard(kol, { nav: async (c, on) => subnav(c.get('lang'), on, menuFor(c.get('user')!)), nextStep: (L, col, a, p, v) => nextStep(L, col, a, p, v) });
registerLives(kol, { header: async (c) => subnav(c.get('lang'), 'lives', menuFor(c.get('user')!)), loadForOp: (c) => loadForOp(c), back: (c, p, m, e) => back(c, p, m, e) });
import { conversionPanel } from './kol_conversions';
import { canReport } from '../kol/conversions';
kol.on('GET',['/week','/results/week'],async c=>{
  const u=c.get('user')!,L=c.get('lang');
  if(!canReport(u)) return c.notFound();
  try {
    const content=await conversionPanel(c.env,u,L,await visibleShops(c.env,u),c.req.query());
    return c.html(page(u,L,'/kol',k(L,'cw_title'),subnav(L,'week',menuFor(u))+content));
  } catch(e) {
    if(e instanceof KolError) return back(c,'/kol/analytics',k(L,'cw_badDate'),true);
    throw e;
  }
});

// 视频监测搬到 /videos（自营 + 达人）；旧地址跳过去
kol.get('/videos/monitor', (c) => c.redirect('/videos?kind=kol'));

import { performancePanel } from './kol_performance';
kol.on('GET',['/performance','/results/performance'],async c=>{
  const u=c.get('user')!,L=c.get('lang');
  if(!['admin','supervisor','bd'].includes(u.role)) return c.notFound();
  try {
    const report=await performancePanel(c.env,u,L,await visibleShops(c.env,u),c.req.query());
    return c.html(page(u,L,'/kol',k(L,'df_title'),subnav(L,'performance',menuFor(u))+report));
  } catch(e) {
    if(e instanceof KolError) return back(c,'/kol/overview',k(L,'df_bad'),true);
    throw e;
  }
});

// 只透传本页已有的全店优先待办数。其他页面按需取导航角标，不重新生成整个工作台。
function menuFor(u:SessionUser,pending?:number){
  return {pending,inbox:canReadInbox(u),lead:canActAs(u,'supervisor')};
}

// ---------- AI 打分展示 ----------
const recColor: Record<string, string> = { recommend: 'var(--ok-bg)', consider: 'var(--heat-bg)', skip: 'var(--bad-bg)' };
function scorePill(L: Lang, sc: { total: number | null; detail: ScoreDetail } | undefined) {
  if (!sc) return '';
  const rec = sc.detail?.recommendation ?? '';
  return `<span class="pill" style="background:${recColor[rec] ?? 'var(--track)'}" title="${esc(L === 'id' ? sc.detail?.summary_id ?? '' : sc.detail?.summary_zh ?? '')}">${sc.total ?? '—'}${rec ? ` · ${esc(k(L, ('rec_' + rec) as any))}` : ''}</span>`;
}
function scoreCard(L: Lang, sc: { total: number | null; detail: ScoreDetail; created_at: number } | undefined, action: string) {
  const d = sc?.detail;
  const rows = d
    ? DIMENSIONS.map((dim) => {
        const x = d.scores?.[dim];
        return `<tr><td>${k(L, ('dim_' + dim) as any)} <span class="muted">${k(L, 'weight')} ${d.weights?.[dim] ?? ''}</span></td><td><b>${x?.score ?? '—'}</b></td><td>${esc(L === 'id' ? x?.reason_id ?? x?.reason_zh ?? '' : x?.reason_zh ?? '')}</td></tr>`;
      }).join('')
    : '';
  return `<div class="card"><h2>${k(L, 'ai_score')} ${sc ? scorePill(L, sc) : ''}</h2>${
    d ? `<p>${esc(L === 'id' ? d.summary_id ?? '' : d.summary_zh ?? '')}</p><table>${rows}</table><p class="muted">${ts(sc!.created_at)}</p>` : ''
  }<form method="post" action="${action}"><button class="ghost">${k(L, sc ? 'rescore' : 'ai_score')}</button></form></div>`;
}

import { kocCard,kocWork } from './kol_koc';
import { setKocTerms } from '../kol/koc';
kol.post('/c/:id/koc',async c=>{
  const path=`/kol/c/${Number(c.req.param('id'))}#koc`;
  try {
    const {u,col}=await loadForOp(c);
    const f=await c.req.parseBody();
    await setKocTerms(c.env,u,col,{action:String(f.action??''),date:String(f.date??''),days:Number(f.days),
      stamp:String(f.stamp??''),reason:String(f.reason??'')});
    return back(c,path,'已保存');
  } catch(e) { return back(c,path,(e as Error).message,true); }
});

// ---------- 合作列表 ----------
kol.get('/', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const q=c.req.query();
  if(q.flow==='kol'){
    const [view,shops]=await Promise.all([dealPage(c.env,u,L,q),visibleShops(c.env,u)]);
    const proposal=await proposeCard(c.env,L,u,{shops,store:view.store});
    const board=await workflowPanel(c.env,L,u,view,shops,proposal);
    // 批量结果随页面保留，逐项核对时不受四秒浮动提示限制。
    const flash=flashOf(c);
    const receipt=proposal&&q.batch==='1'&&flash?`<section id="proposal-result" class="card" role="${flash.err?'alert':'status'}" style="scroll-margin-top:132px">
      <h2>${k(L,'proposalBatch')}</h2><div style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(flash.msg)}</div>
    </section>`:'';
    return c.html(page(u,L,'/kol',jt(L,'flow'),subnav(L,'workflow',menuFor(u))+receipt+board,receipt?undefined:flash));
  }
  const [{stage,rows,cnt,link,form,nav},names]=await Promise.all([
    dealPage(c.env,u,L,c.req.query()),userNames(c.env),
  ]);
  const filters = [['active', k(L, 'filter_active')], ['all', k(L, 'filter_all')], ...STAGES.map((s) => [s, stageName(L, s)])]
    .map(([v, label]) => `<a href="${esc(link(1,v))}" class="pill${v === stage ? ' on' : ''}">${esc(label)}${cnt.get(v) ? ` ${cnt.get(v)}` : ''}</a>`)
    .join(' ');
  const drafts = rows.filter((r) => r.stage === 'draft' && canOperate(u, r.bd_user_id));
  const table = rows.length
    ? `<form method="post" action="/kol/submit-list"><div class="tbl-scroll"><table style="min-width:740px" data-cards="deals"><tr><th></th><th>${k(L, 'handle')}</th><th>${k(L, 'shop')}</th><th>${k(L, 'kind')}</th><th>${k(L, 'stage')}</th><th>${k(L, 'quote')}</th><th>${k(L, 'owner')}</th><th></th></tr>
${rows
  .map(
    (r) => `<tr><td>${r.stage === 'draft' && canOperate(u, r.bd_user_id) ? `<input type="checkbox" name="ids" aria-label="#${r.id}" value="${r.id}">` : ''}</td>
<td><b>${portrait(r.handle,r.shop_id)}@${esc(r.handle)}</b>${r.nickname ? `<div class="muted">${esc(r.nickname)}</div>` : ''}</td><td>${esc(r.shop_name)}${r.project_name?`<div class="muted">${esc(r.project_name)}</div>`:''}</td>
<td>${k(L, r.kind === 'live' ? 'kind_live' : 'kind_video')}</td><td><span class="pill">${esc(stageName(L, r.stage))}</span></td>
<td>${money(r.quote_minor, r.currency)}</td><td>${esc(names.get(r.bd_user_id) ?? '—')}</td><td><a href="/kol/c/${r.id}">${k(L, 'open')}</a></td></tr>`,
  )
  .join('')}</table></div>${drafts.length ? `<p><button>${k(L, 'submit_list')}</button></p>` : ''}</form>`
    : `<p class="empty">${k(L, 'no_collabs')}</p>`;
  return c.html(
    page(
      u,
      L,
      '/kol',
      k(L, 'collabs'),
      `${subnav(L, 'collabs', menuFor(u))}${await proposeCard(c.env, L, u)}<div class="card"><div style="margin-bottom:10px;line-height:2">${filters}</div>${form}${table}${nav}</div>`,
      flashOf(c),
    ),
  );
});

// 把一张卡片的内容变成「回收」卡里的一节
function asSection(html: string) {
  if (!html) return '';
  return html
    .replace('<div class="card">', '<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)">')
    .replace(/<h2>/, '<h3 style="margin:0 0 8px">')
    .replace(/<\/h2>/, '</h3>');
}

// 合作的下一步：做什么、该谁做（who：approver 等审批 / payer 等主管登记付款 / bd 负责人自己做）
type Next = { text: string; who: 'approver' | 'payer' | 'bd' } | null;
function nextStep(L: Lang, col: Collab, approvals: any[], payments: any[], versions: any[]): Next {
  const pend = approvals.filter((a) => a.status === 'pending');
  const roleTxt = (roles: string[]) => [...new Set(roles)].map((r) => roleNames[r]?.[L] ?? r).join(' + ');
  if (pend.length) {
    const steps = [...new Set(pend.map((a) => stepLabel(L, a.step)))].join('、');
    return { text: `${k(L, 'ns_wait')} ${roleTxt(pend.map((a) => col.is_koc&&['list','sample'].includes(a.step)?'TZ':a.role))} ${k(L, 'ns_approve')}：${steps}`, who: 'approver' };
  }
  const live = !['draft', 'list_review', 'cancelled', 'rejected'].includes(col.stage);
  const proofPay = payments.find((p) => p.status === 'proof_submitted');
  if (proofPay && live) return { text: `${k(L, 'ns_confirm_paid')}：${proofPay.label}`, who: 'payer' };
  const returnedPay = payments.find(p=>p.status==='waiting' && approvals.find(a=>a.step==='payment' && a.ref_id===p.id)?.status==='rejected');
  if (returnedPay && live) return {text:`${k(L,'payment_resubmit')} · ${returnedPay.label}`,who:'bd'};
  const approvedPay = payments.find((p) => p.status === 'approved');
  if (approvedPay && live) return { text: `${k(L, 'ns_upload_proof')}：${approvedPay.label}${approvedPay.reject_note ? `（${k(L, 'proof_returned')}）` : ''}`, who: 'bd' };
  if (col.contract_nonce && !col.contract_signed_at && ['contracted','invited','content','published','accepted'].includes(col.stage)) return {text:k(L,'contract_sign'),who:'bd'};
  const paidHead = !payments.some((p) => p.trigger === 'signing' && p.status !== 'paid' && !p.final_hold);
  const latest = (kind: string) => versions.find((v) => v.kind === kind);
  const bd = (key: string) => ({ text: k(L, key as any), who: 'bd' as const });
  switch (col.stage) {
    case 'draft':
      return bd('ns_submit_list');
    case 'negotiating':
      if(intentMissing(col)||col.tz_state==='pending')return {text:tzWord(L,intentMissing(col)?'intent':'terms'),who:'approver'};
      return bd(!col.contract_key ? 'ns_upload_contract' : !col.quote_minor ? 'ns_fill_fields' : 'ns_submit_contract');
    case 'contracted':
      if(col.kind==='video'&&!paidHead)return {text:contractWord(L,'wait'),who:'approver'};
      return bd('ns_invite');
    case 'invited':
    case 'content':
      if (col.is_koc) {
        const gate=(col as any)._kocGate;
        if (gate) return bd(('kc_'+gate) as any);
        const last=approvals.find(a=>a.step==='sample' && a.status!=='void');
        if (last?.status==='rejected' && col.koc_mode!=='waived') return bd('kc_return');
        return bd(col.koc_mode==='choose'?'kc_choose':'ns_publish');
      }
      if (!latest('brief')) return bd('ns_brief');
      if (col.kind === 'video' && !paidHead) return { text: k(L, 'head_unpaid'), who: 'approver' };
      if (col.kind === 'video' && col.script_rounds !== 0 && latest('script')?.status !== 'approved') return bd('ns_script');
      if (col.kind === 'video' && col.draft_rounds !== 0 && latest('draft')?.status !== 'approved') return bd('ns_draft');
      return bd('ns_publish');
    case 'published':
      return bd('request_publish_check');
    case 'accepted':
      return bd('ns_recover');
    default:
      return null;
  }
}

function nextStepBanner(L: Lang, col: Collab, approvals: any[], payments: any[], versions: any[]) {
  const n = nextStep(L, col, approvals, payments, versions);
  if (!n) return '';
  const prefix = n.who === 'bd' ? `${k(L, 'ns_bd')}：` : '';
  return `<div class="card" style="border-color:var(--accent);padding:10px 14px"><b>${k(L, 'ns_next')}</b>：${esc(prefix + n.text)}</div>`;
}

// 批量补全达人资料：并发 4 个，20 秒内能拉完的当场拉，剩下的放后台继续
async function enrichMany(env: Env, shopId: number, creatorIds: number[], ctx?: { waitUntil(p: Promise<unknown>): void }) {
  const stale = Math.floor(Date.now() / 1000) - 7 * 86400;
  const need: number[] = [];
  for (const id of [...new Set(creatorIds)]) {
    const r = await env.DB.prepare('SELECT profile_synced_at FROM creators WHERE id = ?').bind(id).first<{ profile_synced_at: number | null }>();
    if (!r?.profile_synced_at || r.profile_synced_at < stale) need.push(id);
  }
  const notFound: string[] = [];
  let done = 0;
  const one = async (id: number) => {
    try {
      const r = await enrichOrQueue(env, shopId, id);
      if (r === 'found') done++;
      else if (r === 'missing') {
        const h = await env.DB.prepare('SELECT handle FROM creators WHERE id = ?').bind(id).first<{ handle: string }>();
        notFound.push(`@${h?.handle ?? id}`);
      }
    } catch {
      /* 单个失败不影响提报 */
    }
  };
  const deadline = Date.now() + 20_000;
  let i = 0;
  // 并发 2：达人广场查询有 app 级频率限制，太快会被拒（被拒的排队，每小时自动补）
  for (; i < need.length && Date.now() < deadline; i += 2) await Promise.all(need.slice(i, i + 2).map(one));
  const rest = need.slice(i);
  if (rest.length && ctx) ctx.waitUntil((async () => { for (const id of rest) await one(id); })());
  return { done, notFound, later: rest.length };
}

function proposalEditor(L:Lang,last?:{id:number;proposal_note?:string|null}|null) {
  const group=last===undefined;
  return `<label style="width:min(360px,100%)">${k(L,'proposalNote')}
    <textarea name="proposal_note" rows="3" maxlength="${proposalLimit}" style="width:100%">${esc(last?.proposal_note??'')}</textarea>
    <span class="muted">${k(L,'proposalHint')}${group?' '+k(L,'proposalGroup'):''}</span>
  </label>${group?'':`<input type="hidden" name="flow" value="kol"><input type="hidden" name="proposal_round" value="${last?.id??0}">`}`;
}
function readProposal(value:unknown){
  const note=value===undefined?'':typeof value==='string'?value.replace(/\r\n?/g,'\n').trim():null;
  return note!==null&&note.length<=proposalLimit?note:null;
}
function proposalBlock(L:Lang,a?:{proposal_note?:string|null}){
  return a?.proposal_note?`<div class="proposal-note" style="margin:8px 0;overflow-wrap:anywhere">
    <b>${k(L,'proposalNote')}</b><div style="white-space:pre-wrap">${esc(a.proposal_note)}</div></div>`:'';
}

const maxProposals=100;
const proposalCap=(L:Lang)=>k(L,'proposalCap').replace('{n}',String(maxProposals));

// 一步提报：贴账号 → 建达人（已有就复用）→ 建合作 → 直接提交名单审核
async function proposeCard(env: Env, L: Lang, u: SessionUser,flow?:{shops:{id:number;name:string}[];store:string}) {
  if (!['admin', 'supervisor', 'bd'].includes(u.role)) return '';
  const shops = flow?.shops??await visibleShops(env,u);
  if (!shops.length) return '';
  const lark = seesAllCollabs(u) ? `<a class="pill" href="/kol/quotes">${k(L, 'import_lark')} →</a>` : '';
  return `<div class="card"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><h2 style="margin:0">${k(L, 'propose')}</h2>${lark}</div>
<form id="propose" method="post" action="/kol/propose" class="inline" style="margin-top:10px">${flow?'<input type="hidden" name="flow" value="kol">':''}<label>${k(L, 'handle')}<textarea name="handles" required placeholder="@username" style="min-height:60px;width:280px"></textarea><span class="muted">${k(L, 'handle_hint')}${flow?' '+esc(proposalCap(L)):''}</span></label>
<label>${k(L, 'shop')}<select name="shop_id">${shops.map((x) => `<option value="${x.id}"${flow?.store===String(x.id)?' selected':''}>${esc(x.name)}</option>`).join('')}</select></label>
<label>${k(L, 'kind')}<select name="kind"><option value="video">${k(L, 'kind_video')}</option><option value="live">${k(L, 'kind_live')}</option>${flow?'':`<option value="koc">${k(L, 'kind_koc')}</option>`}</select></label>
${flow?proposalEditor(L):`<label>${k(L, 'notes')}<input name="notes"></label>`}<button>${k(L, 'propose_submit')}</button></form>
${flow?`<script>(function(){
  var box=document.querySelector('#propose textarea[name=handles]');
  function count(){box.setCustomValidity(box.value.split(/[\\s,，]+/).filter(Boolean).length>${maxProposals}?${JSON.stringify(proposalCap(L))}:'')}
  box.addEventListener('input',count);count()
})()</script>`:''}</div>`;
}

kol.post('/propose', async (c) => {
  const u = c.get('user')!;
  let path='/kol';
  try {
    if (!['admin', 'supervisor', 'bd'].includes(u.role)) throw new KolError('没有权限提报');
    const f = await c.req.parseBody();
    const shopId = Number(f.shop_id);
    if (!(await visibleShops(c.env, u)).some((x) => x.id === shopId)) throw new KolError('没有这个店铺的权限');
    const kind = f.kind === 'live' ? 'live' : 'video';
    const koc = f.kind === 'koc';
    const workflow=f.flow==='kol'&&!koc;
    if(workflow)path='/kol?flow=kol&store='+shopId;
    const note=workflow?readProposal(f.proposal_note):'';
    if(note===null)return back(c,path+'#propose',k(c.get('lang'),'proposalLong'),true);
    const handles = String(f.handles ?? '').split(/[\n,，\s]+/).map((h) => h.trim()).filter(Boolean);
    const L=c.get('lang');
    if(workflow&&handles.length>maxProposals)return back(c,path+'#propose',proposalCap(L)+' '+k(L,'proposalZero'),true);
    if (!handles.length) throw new KolError('请填达人账号');
    const ids: number[] = [];
    const creatorIds: number[] = [];
    const skipped: string[] = [];
    const duplicates:number[]=[],unprocessed:number[]=[];
    const positions=new Map<number,number>();
    for (const [i,h] of handles.slice(0,maxProposals).entries()) {
      try {
        const cr = await upsertCreator(c.env, u, { handle: h, notes: workflow?undefined:String(f.notes ?? '').trim() || undefined });
        ids.push(await createCollab(c.env, u, cr.id, shopId, kind, koc));
        creatorIds.push(cr.id);
        if(workflow)positions.set(cr.id,i+1);
      } catch (e) {
        if(!workflow){skipped.push(`${h}（${(e as Error).message}）`);continue}
        if(e instanceof OpenCollabError){
          if(handles.length===1&&e.dealId!==null)return back(c,`/kol/c/${e.dealId}#journey`,k(L,'proposalExisting'),true);
          duplicates.push(i+1);
        }else unprocessed.push(i+1);
      }
    }
    if(workflow){
      // 先提交名单。达人广场慢、限流或暂时不可用，均不应让已建的合作滞留在草稿。
      const n=ids.length?await submitList(c.env,u,ids,{round:0,note}):0;
      const parts=[k(L,'proposalResult').replace('{sent}',String(n)).replace('{skip}',String(handles.length-n))
        .replace('{dup}',String(duplicates.length))];
      if(duplicates.length)parts.push(k(L,'proposalDup')+' · '+duplicates.join(', '));
      if(unprocessed.length)parts.push(k(L,'proposalCheck')+' · '+unprocessed.join(', '));
      if(n)parts.push(k(L,'proposalAwait'));
      if(n<ids.length)parts.push(k(L,'proposalStale'));
      const en=await proposalProfiles(c.env,shopId,positions);
      if(en.done)parts.push(k(L,'proposalProfiles').replace('{n}',String(en.done)));
      if(en.manual.length)parts.push(k(L,'proposalManual')+' · '+en.manual.join(', '));
      if(en.later)parts.push(k(L,'proposalLater').replace('{n}',String(en.later)));
      if(handles.length>1)path+='&stage='+(n?'review':'proposal')+'&batch=1#proposal-result';
      else path=n?`/kol/c/${ids[0]}#journey`:path+'#propose';
      return back(c,path,parts.join(handles.length>1?'\n':' '),!n);
    }
    // 旧入口和 KOC 保留原来的执行顺序和提示。
    const en=await enrichMany(c.env,shopId,creatorIds,c.executionCtx);
    const n=ids.length?await submitList(c.env,u,ids):0;
    const parts=[`已提报 ${n} 个，等主管审核`];
    if (en.done) parts.push(`已带上联盟后台资料 ${en.done} 个`);
    if (en.notFound.length) parts.push(`达人广场搜不到 ${en.notFound.length} 个（${en.notFound.slice(0, 5).join('、')}），审核时请人工看主页`);
    if (en.later) parts.push(`还有 ${en.later} 个资料在后台补全，稍后刷新`);
    if (skipped.length) parts.push(`跳过 ${skipped.length} 个：${skipped.slice(0, 5).join('；')}`);
    return back(c, path, parts.join('；'), !n);
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.post('/submit-list', async (c) => {
  const u = c.get('user')!;
  const f = await c.req.parseBody({ all: true });
  if(f.flow==='kol'){
    // 详情只允许提交当前单。店铺、经办和上一轮编号全部匹配才可重新送审。
    const L=c.get('lang');
    const stale=()=>back(c,'/kol?flow=kol',k(L,'proposalStale'),true);
    if(typeof f.ids!=='string'||!/^\d+$/.test(f.ids)||!Number.isSafeInteger(Number(f.ids))||
      typeof f.proposal_round!=='string'||!/^\d+$/.test(f.proposal_round)||!Number.isSafeInteger(Number(f.proposal_round)))return stale();
    const col=await getCollab(c.env,Number(f.ids)).catch(e=>{if(e instanceof KolError)return null;throw e;});
    if(!col||col.is_koc||!canView(u,col)||!canOperate(u,col.bd_user_id))return stale();
    const note=readProposal(f.proposal_note);
    const path='/kol/c/'+col.id;
    if(note===null)return back(c,path+'#proposal',k(L,'proposalLong'),true);
    const moved=await sendProposal(c.env,u,col,{round:Number(f.proposal_round),note});
    return back(c,path+'#journey',k(L,moved?'proposalDone':'proposalStale'),!moved);
  }
  const ids = ([] as unknown[]).concat(f.ids ?? []).map(Number).filter(Boolean);
  const allowed: number[] = [];
  for (const id of ids) {
    const col = await getCollab(c.env, id);
    if (canView(u, col) && canOperate(u, col.bd_user_id)) allowed.push(id);
  }
  const n = await submitList(c.env, u, allowed);
  return back(c, '/kol', `已提交 ${n} 个达人的名单审核`);
});

registerIdentity(kol,visibleShops,back,flashOf);

// ---------- 达人库 ----------
/** 点击后单独校验和审计，不在列表或合作 HTML 中预置联系方式。 */
function contactBox(L: Lang, collabId: number|null, cr: any, names: Map<number, string>, revealed=false) {
  if(!revealed) return cr.showContactLink
    ? `<div class="card"><a href="/kol/contacts/${cr.id}?deal=${collabId}">${k(L,'contactView')} →</a></div>`:'';
  const rows = [
    cr.whatsapp ? `<div><span class="muted f12">WhatsApp</span> <a href="${esc(waLink(cr.whatsapp))}" target="_blank" rel="noopener">${esc(waShow(cr.whatsapp))}</a></div>` : '',
    cr.email ? `<div><span class="muted f12">${k(L, 'ct_email')}</span> <a href="mailto:${esc(cr.email)}">${esc(cr.email)}</a></div>` : '',
    cr.contact_other ? `<div><span class="muted f12">${k(L, 'ct_other')}</span> ${esc(cr.contact_other)}</div>` : '',
  ].join('');
  const who = cr.contact_updated_at ? `<div class="muted f12">${esc(names.get(cr.contact_updated_by) ?? '')} · ${ts(cr.contact_updated_at)}</div>` : '';
  return `<div class="card"><h3>${k(L, 'ct_title')}</h3>${rows || `<p class="muted f12">${k(L, 'ct_none')}</p>`}${who}
<details class="more"><summary>${k(L, rows ? 'ct_edit' : 'ct_add')}</summary><form method="post" action="/kol/${collabId?'c/'+collabId+'/contact':'contacts/'+cr.id}" style="margin-top:8px">
<input type="hidden" name="revision" value="${esc(cr.contact_revision??'')}">
<label>WhatsApp<input name="whatsapp" inputmode="tel" value="${esc(cr.whatsapp ? `+${cr.whatsapp}` : '')}" placeholder="0812… / +62 812…"></label>
<label>${k(L, 'ct_email')}<input name="email" type="email" value="${esc(cr.email ?? '')}"></label>
<label>${k(L, 'ct_other')}<input name="other" maxlength="300" value="${esc(cr.contact_other ?? '')}" placeholder="IG / Line / ${k(L, 'ct_agent')}"></label>
<button>${k(L, 'save')}</button></form></details></div>`;
}

kol.get('/creators/natural',async c=>{
  const u=c.get('user')!,L=c.get('lang');
  if(!canFollow(u)) return c.notFound();
  try {
    const shops=await visibleShops(c.env,u);
    const body=await naturalPanel(c.env,u,L,c.req.query(),shops);
    return c.html(page(u,L,'/kol',k(L,'creators'),subnav(L,'creators',menuFor(u))+body,flashOf(c)));
  } catch(e) {if(e instanceof KolError) return c.notFound();throw e;}
});

kol.get('/creators/partners',async c=>{
  const u=c.get('user')!,L=c.get('lang');
  if(!canFollow(u)) return c.notFound();
  try {
    const [shops,team]=await Promise.all([visibleShops(c.env,u),
      u.role==='bd'?[u]:handoverTeam(c.env,u)]);
    const names=new Map(team.filter(person=>shops.some(s=>inShopScope(person.shop_scope,s.id)))
      .map(person=>[person.id,person.display_name]));
    const body=await partnerPanel(c.env,u,L,c.req.query(),shops,names);
    return c.html(page(u,L,'/kol',k(L,'creators'),subnav(L,'creators',menuFor(u))+body,flashOf(c)));
  } catch(e) {if(e instanceof KolError) return c.notFound();throw e;}
});

kol.get('/creators', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const {word:q,query,args:terms,f}=filterCreators(c.req.query());
  const n=await c.env.DB.prepare(`SELECT COUNT(*) n FROM creators cr ${query}`).bind(...terms).first<number>('n')??0;
  // 复投名单只预填经核对仍没有匹配档案的单个账号，保留原有人工建档步骤。
  const prefill=!n&&Object.keys(f).every(key=>key==='q'||key==='shop')&&canFollow(u)&&c.req.query('from')==='partners'&&/^[a-z0-9._]{2,40}$/.test(q)?q:'';
  const paging=creatorPage(c.req.query(),n,50);
  const url=searchUrl('creators',f);
  const nav=creatorPager(L,n,paging,pg=>url+(url.includes('?')?'&':'?')+'pg='+pg);
  const scope=JSON.stringify(u.shop_scope.split(',').map(Number).filter(Number.isSafeInteger));
  const rows=(await c.env.DB.prepare(
    `SELECT cr.*, (SELECT COUNT(*) FROM kol_collabs k WHERE k.creator_id=cr.id
       AND (? OR k.shop_id IN (SELECT value FROM json_each(?))) AND (? OR k.bd_user_id=?)) collabs
     FROM creators cr ${query} ORDER BY cr.updated_at DESC,cr.id DESC LIMIT ? OFFSET ?`)
    .bind(Number(u.shop_scope==='*'),scope,Number(seesAllCollabs(u)),u.id,...terms,paging.per,paging.offset).all<any>()).results;
  const shops = await visibleShops(c.env, u);
  const names = await userNames(c.env);
  const scores = await latestScores(c.env, rows.map((r) => r.id));
  const fx = await usdIdr(c.env);
  const srcName = (s: string) => k(L, `src_${s}` as any);
  // 店铺 × 类型合成一个下拉，一行放下
  const skOpts = shops
    .flatMap((s) => (['video', 'live'] as const).map((kind) => `<option value="${s.id}:${kind}">${shops.length > 1 ? `${esc(s.name)} · ` : ''}${k(L, kind === 'video' ? 'kind_video' : 'kind_live')}</option>`))
    .join('');
  // 备注里的导入标记 [导入:批次] 第 N 行 → 小标签，不显示行号
  const noteHtml = (n: string | null) => {
    if (!n) return '';
    const m = /^\[导入:([^\]]+)\]\s*(?:第\s*\d+\s*行)?\s*(.*)$/s.exec(n);
    if (!m) return `<div class="meta">${esc(n)}</div>`;
    return `<div class="meta"><span class="pill">${esc(k(L, 'imported'))} ${esc(m[1].replace(/-payment$/, ''))}</span>${m[2] ? ` ${esc(m[2])}` : ''}</div>`;
  };
  const list = rows.length
    ? `<div style="overflow-x:auto"><table class="list"><thead><tr><th>${k(L, 'handle')}</th><th>${k(L, 'source')}</th><th class="num">${k(L, 'followers')}</th><th class="num">${k(L, 'gmv30')}</th><th class="nowrap">${k(L, 'ai_score')}</th><th class="nowrap">${k(L, 'owner')}</th><th class="num">${k(L, 'collab_n')}</th><th class="nowrap">${k(L, 'new_collab')}</th></tr></thead><tbody>
${rows
  .map((r) => {
    const sc = scores.get(r.id);
    const gmv = toIdrMinor(r.gmv_minor, r.gmv_currency, fx);
    if (r.owner_user_id!==u.id && !(canActAs(u,'supervisor') && u.shop_scope==='*')) r.notes=null;
    const enrich = r.enrich_pending
      ? `<span class="meta">${k(L, 'enrich_pending')}</span>`
      : shops.length
        ? `<form method="post" action="/kol/creators/${r.id}/enrich" style="display:inline"><button class="link" title="${esc(r.profile_synced_at ? ts(r.profile_synced_at) : '')}">${k(L, 'enrich')}</button></form>`
        : '';
    return `<tr><td style="min-width:220px"><a href="/kol/identities/${r.id}"><b>${portrait(r.handle,0,{creator:r.id,url:r.avatar_url})}@${esc(r.handle)}</b> · ${k(L,'idTitle')}</a> <a href="https://www.tiktok.com/@${encodeURIComponent(r.handle)}" target="_blank" rel="noopener" title="${esc(k(L, 'open_tiktok'))}" aria-label="TikTok">↗</a>
${r.nickname && r.nickname.toLowerCase() !== String(r.handle).toLowerCase() ? `<div class="meta">${esc(r.nickname)}</div>` : ''}${noteHtml(r.notes)}</td>
<td class="nowrap"><span class="pill">${esc(srcName(r.source))}</span>
${contactLinkAllowed(u,r.owner_user_id)?`<div class="meta"><a href="/kol/contacts/${r.id}">${k(L,'contactView')}</a></div>`:''}</td>
<td class="num">${r.follower_count != null ? Number(r.follower_count).toLocaleString(numLocale()) : '—'}<div class="meta">${r.creator_level ? `Lv${r.creator_level} · ` : ''}${enrich}</div></td>
<td class="num">${gmv ? money(gmv, 'IDR') : '<span class="muted">—</span>'}</td>
<td class="nowrap">${sc ? `${scorePill(L, sc)}<br>` : ''}<form method="post" action="/kol/creators/${r.id}/score" style="display:inline"><button class="${sc ? 'link' : 'ghost sm'}">${k(L, sc ? 'rescore' : 'ai_score')}</button></form></td>
<td class="nowrap">${esc(names.get(r.owner_user_id) ?? '—')}</td><td class="num">${r.collabs}</td>
<td class="nowrap">${shops.length ? `<form method="post" action="/kol/collabs" style="display:flex;gap:6px;align-items:center"><input type="hidden" name="creator_id" value="${r.id}"><select name="sk" aria-label="${esc(k(L, 'shop'))}" style="padding:5px 8px;font-size:13px">${skOpts}</select><button class="ghost sm">${k(L, 'new_collab')}</button></form>` : '—'}</td></tr>`;
  })
  .join('')}</tbody></table></div>`
    : `<p class="empty">${esc(k(L, 'none'))}</p>`;
  const unscored = rows.filter((r) => !scores.has(r.id));
  const body = `${subnav(L, 'creators', menuFor(u))}${canFollow(u)?findTabs(L,'creators',f):''}
${canFollow(u)&&shops.length?`<div class="ph-act koc-panel">${partnerLink(u,L)}${naturalLink(u,L)}<a href="/kol/follow">${k(L,'fu_title')} →</a></div>`:''}
<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><div><h2 style="margin:0">${k(L, 'creators')}</h2><div class="meta">${esc(k(L, 'market_hint'))}</div></div>
${canFollow(u)?`<a href="${esc(searchUrl('market',f))}"><b>${k(L, 'market_search')} →</b></a>`:''}</div>
${canActAs(u,'supervisor')?`<p><a href="/kol/handover">${k(L,'handover')} →</a></p>`:''}
<details class="more"${prefill?' open':''}><summary>${k(L, 'add_creator')}</summary><form method="post" action="/kol/creators" class="fgrid" style="margin-top:10px">
<label class="wide">${k(L, 'handle')}<textarea name="handles" required placeholder="@username" style="min-height:76px">${esc(prefill)}</textarea><span class="meta">${k(L, 'handle_hint')}</span></label>
<label>${k(L, 'source')}<select name="source">${['bd', 'inbound', 'existing', 'marketplace'].map((s) => `<option value="${s}"${prefill&&s==='existing'?' selected':''}>${esc(srcName(s))}</option>`).join('')}</select></label>
<label>${k(L, 'notes')}<input name="notes"></label><label>&nbsp;<button>${k(L, 'add_creator')}</button></label></form></details></div>
<div class="card"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">${findForm(L,'creators',f)}
<span class="meta">${esc(k(L, 'shown_n').replace('{n}', String(rows.length)))}</span><span style="flex:1"></span>
${unscored.length ? `<form method="post" action="/kol/score-batch">${unscored.slice(0, 20).map((r) => `<input type="hidden" name="ids" value="${r.id}">`).join('')}<button class="ghost sm">${k(L, 'score_batch')}</button></form>` : ''}</div>${list}${nav}</div>`;
  return c.html(page(u, L, '/kol', k(L, 'creators'), body, flashOf(c)));
});

registerHandover(kol,back,flashOf);

kol.post('/creators', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const f = await c.req.parseBody();
  const handles = String(f.handles ?? '').split(/[\n,，\s]+/).map((h) => h.trim()).filter(Boolean);
  let created = 0;
  let existed = 0;
  const fresh: number[] = [];
  try {
    for (const h of handles.slice(0, 200)) {
      const r = await upsertCreator(c.env, u, { handle: h, source: String(f.source ?? 'bd'), notes: String(f.notes ?? '') });
      r.created ? (created++, fresh.push(r.id)) : existed++;
    }
  } catch (e) {
    return back(c, '/kol/creators', (e as Error).message, true);
  }
  // 新加的达人在后台从达人广场补全档案（最多 20 个，失败不影响添加）
  const shop = (await visibleShops(c.env, u))[0];
  if (shop && fresh.length) {
    c.executionCtx.waitUntil(
      (async () => {
        for (const id of fresh.slice(0, 20)) await enrichOrQueue(c.env, shop.id, id).catch(() => 'missing');
      })(),
    );
  }
  return back(c, '/kol/creators', `${k(L, 'created_n')} ${created} · ${k(L, 'existed_n')} ${existed}`);
});

kol.post('/collabs', async (c) => {
  const u = c.get('user')!;
  const f = await c.req.parseBody();
  const [skShop, skKind] = String(f.sk ?? '').split(':'); // 达人库一行的合并下拉「店铺:类型」
  const shopId = Number(f.sk ? skShop : f.shop_id);
  const kind = (f.sk ? skKind : f.kind) === 'live' ? 'live' : 'video';
  if (!inShopScope(u.shop_scope, shopId)) return back(c, '/kol/creators', '没有这个店铺的权限', true);
  try {
    const id = await createCollab(c.env, u, Number(f.creator_id), shopId, kind);
    return c.redirect(`/kol/c/${id}`);
  } catch (e) {
    return back(c, '/kol/creators', (e as Error).message, true);
  }
});

// ---------- KOL-13 脚本 AI 初审：只给审批人看（管理员、电商主管、品牌经理），BD 看不到 ----------
const seesPrecheck = (u: SessionUser) => ['admin', 'supervisor', 'brand_manager'].includes(u.role);
function precheckHtml(L: Lang, colId: number, v: { id: number }, chk: any) {
  const T = (zh: string, en: string, id: string) => (L === 'en' ? en : L === 'id' ? id : zh);
  const rerun = `<form method="post" action="/kol/c/${colId}/precheck/${v.id}" style="display:inline"><button class="ghost" style="font-size:12px;padding:2px 8px">${T('重新检查', 'Re-check', 'Cek ulang')}</button></form>`;
  const head = `<b>${T('AI 初审（仅供审批参考）', 'AI pre-check (for approvers)', 'Pra-cek AI (untuk penyetuju)')}</b>`;
  if (!chk) return `<div class="muted" style="font-size:13px">${head} · ${T('还没有结果', 'No result yet', 'Belum ada hasil')} ${rerun}</div>`;
  if (chk.status === 'running') return `<div class="muted" style="font-size:13px">${head} · ${T('检查中，稍后刷新', 'Running, refresh shortly', 'Sedang dicek')}</div>`;
  if (chk.status !== 'done') return `<div style="font-size:13px">${head} · <span class="bad">${esc(chk.error ?? chk.status)}</span> ${rerun}</div>`;
  const r = JSON.parse(chk.result_json) as CheckResult;
  const lang = L === 'id' ? 'id' : 'zh';
  const note = (x: any) => esc((lang === 'id' ? x.note_id ?? x.reason_id : x.note_zh ?? x.reason_zh) ?? '');
  const cov = { yes: ['ok', T('讲到', 'Covered', 'Ada')], partial: ['', T('部分', 'Partial', 'Sebagian')], no: ['bad', T('漏了', 'Missing', 'Tidak ada')] } as const;
  const pst = { ok: ['ok', T('正确', 'OK', 'Benar')], missing: ['bad', T('没提到', 'Missing', 'Tidak disebut')], wrong: ['bad', T('不在挂车清单', 'Not in cart list', 'Bukan produk keranjang')] } as const;
  const lvl = { high: ['bad', T('高', 'High', 'Tinggi')], medium: ['', T('中', 'Medium', 'Sedang')], low: ['', T('低', 'Low', 'Rendah')] } as const;
  const q = (s?: string) => (s ? `<div class="muted" style="font-size:12px">“${esc(s.slice(0, 200))}”</div>` : '');
  const sp = r.selling_points.length
    ? `<table>${r.selling_points.map((x) => `<tr><td style="width:90px"><span class="pill ${cov[x.covered]?.[0] ?? ''}">${esc(cov[x.covered]?.[1] ?? x.covered)}</span></td><td>${esc(x.point)}${q(x.evidence)}${note(x) ? `<div style="font-size:12px">${note(x)}</div>` : ''}</td></tr>`).join('')}</table>`
    : `<p class="muted">${r.brief_missing ? T('这个合作还没有 brief，卖点没法对照', 'No brief yet', 'Belum ada brief') : '—'}</p>`;
  const pr = r.products.length ? `<table>${r.products.map((x) => `<tr><td style="width:90px"><span class="pill ${pst[x.status]?.[0] ?? ''}">${esc(pst[x.status]?.[1] ?? x.status)}</span></td><td>${esc(x.name)}${q(x.evidence)}${note(x) ? `<div style="font-size:12px">${note(x)}</div>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">—</p>';
  const vi = r.violations.length
    ? `<table>${r.violations.map((x) => `<tr><td style="width:90px"><span class="pill ${lvl[x.level]?.[0] ?? ''}">${esc(lvl[x.level]?.[1] ?? x.level)}</span></td><td>${q(x.quote)}<div style="font-size:12px">${note(x)}${x.rule ? ` <span class="muted">（${esc(x.rule)}）</span>` : ''}</div></td></tr>`).join('')}</table>`
    : `<p class="muted">${T('没有发现', 'None found', 'Tidak ada')}</p>`;
  const n = issueCount(r);
  return `<details ${n ? 'open' : ''} style="font-size:13px;margin:4px 0 8px"><summary>${head} · <span class="pill ${n ? 'bad' : 'ok'}">${n ? T(`${n} 项要看`, `${n} to check`, `${n} perlu dicek`) : T('没发现问题', 'No issues', 'Tidak ada masalah')}</span> <span class="muted" style="font-size:12px">${esc(chk.provider ?? '')} · ${ts(chk.updated_at)}</span> ${rerun}</summary>
<p>${esc(lang === 'id' ? r.summary_id : r.summary_zh)}</p>
<h4 style="margin:8px 0 4px">${T('brief 必提卖点', 'Brief key points', 'Poin wajib brief')}</h4>${sp}
<h4 style="margin:8px 0 4px">${T('挂车商品', 'Cart products', 'Produk keranjang')}</h4>${pr}
<h4 style="margin:8px 0 4px">${T('违规和夸大说法', 'Violations / exaggeration', 'Pelanggaran / klaim berlebihan')}</h4>${vi}
<p class="muted" style="font-size:12px">${T('AI 只列证据和问题，通过还是退回由你决定。', 'AI lists evidence only; you decide.', 'AI hanya menunjukkan bukti; keputusan di Anda.')}</p></details>`;
}

// ---------- 待我审批 ----------
function paymentConfirmForm(L:Lang,u:SessionUser,p:any,currency=p.currency) {
  const ref=esc(p.transfer_ref??'—');
  return `<p>${k(L,'transfer_ref')} · ${ref}</p>`+
    (p.paid_by===u.id ? `<span class="muted">${k(L,'other_verifier')}</span>` :
    `<form method="post" class="inline" action="/kol/payments/${p.id}/confirm" data-review="#${p.id} · ${esc(p.label)} · ${esc(money(p.amount_minor,currency))}">
      <input type="hidden" name="stamp" value="${esc(paymentStamp(p))}">
      ${p.transfer_ref?'':`<label>${k(L,'transfer_ref')}<input name="transfer" maxlength="96"></label>`}
      <label>${k(L,'comment')}<input name="comment" maxlength="500"></label>
      <label><input type="checkbox" name="history_checked" value="1"> ${k(L,'history_checked')}</label>
      <button name="decision" value="approve">${k(L,'confirm_paid')}</button>
      <button class="ghost" name="decision" value="reject">${k(L,'reject')}</button></form>`);
}

kol.get('/approvals', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const roles = u.role === 'admin' ? ['supervisor', 'brand_manager'] : [u.role];
  const shops=await visibleShops(c.env,u);
  const selected=shops.find(sh=>sh.id===Number(c.req.query('store')));
  const scope=JSON.stringify(selected?[selected.id]:shops.map(sh=>sh.id));
  const panel=await taskPanel(c.env,u,L,shops,c.req.query());
  const rows = (
    await c.env.DB.prepare(
      `SELECT a.*, k.shop_id, k.quote_minor, k.currency, k.kind, k.bd_user_id, cr.handle, cr.nickname, cr.follower_count, cr.gmv_minor, cr.gmv_currency,
              cr.video_gmv_minor, cr.live_gmv_minor, cr.avg_video_views, cr.units_sold_range, cr.creator_level, cr.has_collaborated, cr.mcn_name, cr.profile_synced_at, cr.notes AS cr_notes, s.name AS shop_name,
              (k.is_koc=0 AND a.step='list' AND cr.enrich_pending IS NOT NULL AND cr.enrich_shop=k.shop_id) AS profile_queued,
              p.label AS pay_label, p.amount_minor AS pay_amount
         FROM kol_approvals a JOIN kol_collabs k ON k.id = a.collab_id JOIN creators cr ON cr.id = k.creator_id JOIN shops s ON s.id = k.shop_id
         LEFT JOIN kol_payments p ON a.step = 'payment' AND p.id = a.ref_id
        WHERE a.status = 'pending' AND a.role IN (${roles.map(() => '?').join(',')})
          ${isTZ(u)?'':"AND (k.is_koc=0 OR a.step NOT IN ('list','sample'))"}
          AND (a.step<>'change' OR NOT EXISTS(SELECT 1 FROM kol_change_tz g WHERE g.id=a.ref_id AND g.collab_id=k.id AND g.tz_wait=1))
          AND k.shop_id IN (SELECT value FROM json_each(?)) AND k.stage NOT IN ('closed','cancelled','rejected')
          AND NOT EXISTS(SELECT 1 FROM kol_approvals x WHERE x.collab_id=k.id AND x.step=a.step AND x.ref_id IS a.ref_id
            AND x.created_at=a.created_at AND x.status='approved' AND x.decided_by=?) ORDER BY a.created_at LIMIT 200`,
    )
      .bind(...roles,scope,u.id)
      .all<any>()
  ).results;
  const names = await userNames(c.env);
  const listRows = rows.filter((r) => r.step === 'list');
  const crIds = listRows.length ? await allIn<{ id: number; creator_id: number }>(c.env.DB, listRows.map((r) => r.collab_id), (ph) => `SELECT id, creator_id FROM kol_collabs WHERE id IN (${ph})`) : [];
  const crOf = new Map(crIds.map((x) => [x.id, x.creator_id]));
  const lscores = await latestScores(c.env, [...new Set(crIds.map((x) => x.creator_id))]);
  const otherRows = rows.filter((r) => r.step !== 'list');
  const fx = await usdIdr(c.env);
  const listTable = listRows.length
    ? `<div class="card"><h2>${stepLabel(L, 'list')}（${listRows.length}）</h2><form method="post" action="/kol/approvals/batch" data-review="${esc(stepLabel(L,'list'))}" data-review-items><div class="tbl-scroll"><table style="min-width:760px" data-cards="review">
<tr><th><input type="checkbox" aria-label="${k(L,'klSelect')}" onclick="document.querySelectorAll('.lb').forEach(x=>x.checked=this.checked)"></th><th>${k(L, 'handle')}</th><th>${k(L, 'followers')}</th><th>${k(L, 'gmv30')}</th><th>${k(L, 'avg_views')}</th><th>${k(L, 'units_sold')}</th><th>${k(L, 'level')}</th><th>${k(L, 'ai_score')}</th><th>${k(L, 'owner')}</th><th></th></tr>
${listRows
  .map(
    (r) => `<tr><td><input class="lb" type="checkbox" name="ids" aria-label="#${r.id}" value="${r.id}"></td>
<td><a href="/kol/c/${r.collab_id}">${portrait(r.handle,r.shop_id)}@${esc(r.handle)}</a> <a href="https://www.tiktok.com/@${encodeURIComponent(r.handle)}" target="_blank" rel="noopener" aria-label="TikTok">↗</a>${r.nickname ? ` <span class="muted">${esc(r.nickname)}</span>` : ''}
<div class="muted" style="font-size:12px">${esc(r.shop_name)} · ${k(L, r.kind === 'live' ? 'kind_live' : 'kind_video')}${r.has_collaborated ? ` · ${k(L, 'collab_before')}` : ''}${r.mcn_name ? ` · MCN ${esc(r.mcn_name)}` : ''}</div>
${r.profile_queued ? `<div class="muted">${k(L, 'enrich_pending')}</div>` : r.profile_synced_at ? '' : `<div class="bad" style="font-size:12px">${k(L, 'no_market_data')}</div>`}${r.cr_notes ? `<div class="muted" style="font-size:12px">${esc(String(r.cr_notes).slice(0, 80))}</div>` : ''}</td>
<td>${r.follower_count?.toLocaleString(numLocale()) ?? '—'}</td>
<td>${money(toIdrMinor(r.gmv_minor, r.gmv_currency, fx), 'IDR')}${r.video_gmv_minor != null ? `<div class="muted" style="font-size:12px">${k(L, 'kind_video')} ${money(toIdrMinor(r.video_gmv_minor, r.gmv_currency, fx), 'IDR')}${r.live_gmv_minor ? ` · ${k(L, 'kind_live')} ${money(toIdrMinor(r.live_gmv_minor, r.gmv_currency, fx), 'IDR')}` : ''}</div>` : ''}</td>
<td>${r.avg_video_views?.toLocaleString(numLocale()) ?? '—'}</td><td>${esc(r.units_sold_range ?? '—')}</td><td>${r.creator_level ?? '—'}</td>
<td>${scorePill(L, lscores.get(crOf.get(r.collab_id) ?? 0))}</td><td>${esc(names.get(r.bd_user_id) ?? '—')}</td>
<td><a href="/kol/c/${r.collab_id}#approve">${k(L, 'reject')}…</a></td></tr>`,
  )
  .join('')}</table></div><p><button>${k(L, 'approve_selected')}</button></p></form></div>`
    : '';
  // 脚本审批旁边显示 AI 初审结论
  const aiPill = new Map<number, string>();
  const scripts=otherRows.filter(x=>x.step==='script' && x.ref_id).map(x=>x.ref_id);
  const checks=await allIn<{version_id:number;status:string;result_json:string}>(c.env.DB,scripts,ph=>
    `SELECT version_id,status,result_json FROM kol_ai_checks WHERE id IN
      (SELECT MAX(id) FROM kol_ai_checks WHERE version_id IN (${ph}) GROUP BY version_id)`);
  for(const chk of checks) {
    if (chk.status !== 'done') {
      aiPill.set(chk.version_id, ` <span class="pill">${chk.status === 'running' ? 'AI…' : 'AI ✗'}</span>`);
      continue;
    }
    const n = issueCount(JSON.parse(chk.result_json));
    aiPill.set(chk.version_id, ` <span class="pill ${n ? 'bad' : 'ok'}">AI ${n ? `${n} ⚠` : '✓'}</span>`);
  }
  const otherTable = (await kocWork(c.env,{...u,shop_scope:(selected?[selected.id]:shops.map(s=>s.id)).join(',')},L))+(otherRows.length
    ? `<div class="card"><h2>${esc(k(L, 'pending'))}（${otherRows.length}）</h2><table data-cards="decision"><tr><th>${k(L, 'step')}</th><th>${k(L, 'handle')}</th><th>${k(L, 'shop')}</th><th>${k(L, 'amount')}</th><th></th></tr>
${otherRows
  .map(
    (r) => `<tr><td>${esc(stepLabel(L, r.step))}${r.pay_label ? ` · ${esc(r.pay_label)}` : ''}${r.step === 'script' ? aiPill.get(r.ref_id) ?? '' : ''}</td><td>${portrait(r.handle,r.shop_id)}@${esc(r.handle)}</td><td>${esc(r.shop_name)}</td>
<td>${r.step === 'payment' ? money(r.pay_amount, r.currency) : money(r.quote_minor, r.currency)}</td><td><a href="/kol/c/${r.collab_id}#approve">${k(L, 'open')}</a></td></tr>`,
  )
  .join('')}</table></div>`
    : '');
  // 待确认付款（主管 / 管理员）：BD 已上传凭证
  const toPay =
    u.role === 'admin' || u.role === 'supervisor'
      ? (
          await c.env.DB.prepare(
            `SELECT p.*, k.shop_id, k.bd_user_id, k.currency, cr.handle FROM kol_payments p JOIN kol_collabs k ON k.id = p.collab_id JOIN creators cr ON cr.id = k.creator_id WHERE p.status = 'proof_submitted'
              AND k.shop_id IN (SELECT value FROM json_each(?)) AND p.paid_by IS NOT ? ORDER BY p.updated_at LIMIT 100`,
          ).bind(scope,u.id).all<any>()
        ).results
      : [];
  const payTable = toPay.length
    ? `<div class="card"><h2>${k(L, 'todo_pay')}（${toPay.length}）</h2><table data-cards="payment"><tr><th>${k(L, 'handle')}</th><th>${k(L, 'payments')}</th><th>${k(L, 'amount')}</th><th>${k(L, 'proof')}</th><th></th></tr>${toPay
        .map(
          (p) => `<tr><td><a href="/kol/c/${p.collab_id}">${portrait(p.handle,p.shop_id)}@${esc(p.handle)}</a></td><td>${esc(p.label)}</td><td>${money(p.amount_minor, p.currency)}</td>
<td><a href="/kol/payments/${p.id}/proof" target="_blank">${k(L, 'proof')}</a> · ${esc(p.paid_date ?? '')} · ${esc(p.payee_name ?? '')}<div class="muted" style="font-size:12px">${esc(names.get(p.paid_by) ?? '')} · ${ts(p.updated_at)}</div></td>
<td>${paymentConfirmForm(L,u,p)}</td></tr>`,
        )
        .join('')}</table></div>`
    : '';
  const extra=listTable+otherTable+payTable;
  const body=`${subnav(L,'approvals',menuFor(u,panel.priority))}${panel.html}
    ${extra?`<details class="card"><summary>${k(L,'wd_detail')}</summary>${extra}</details>`:''}`;
  return c.html(page(u, L, '/kol', k(L,'wd_title'), body, flashOf(c)));
});

kol.use('/approvals/:id',async (c,next)=>{
  if(c.req.param('id')==='batch') return next();
  const id=Number(c.req.param('id'));
  if(!Number.isSafeInteger(id)) return c.notFound();
  const target=await c.env.DB.prepare('SELECT c.shop_id FROM kol_approvals a JOIN kol_collabs c ON c.id=a.collab_id WHERE a.id=?')
    .bind(id).first<{shop_id:number}>();
  if(!target || !inShopScope(c.get('user')!.shop_scope,target.shop_id)) return c.notFound();
  return next();
});

kol.post('/approvals/batch', async (c) => {
  const u = c.get('user')!;
  const f = await c.req.parseBody({ all: true });
  const ids = ([] as unknown[]).concat(f.ids ?? []).map(Number).filter(Boolean);
  let n = 0;
  for (const id of ids) {
    const a = await c.env.DB.prepare('SELECT a.step,c.shop_id FROM kol_approvals a JOIN kol_collabs c ON c.id=a.collab_id WHERE a.id=?')
      .bind(id).first<{step:string;shop_id:number}>();
    if (a?.step !== 'list' || !inShopScope(u.shop_scope,a.shop_id)) continue; // 批量只用于名单审核
    try {
      await decide(c.env, u, id, true, '');
      n++;
    } catch {
      /* 已处理或无权限的跳过 */
    }
  }
  return back(c, '/kol/approvals', `已通过 ${n} 个`);
});

import { reviewContent } from '../kol/content';
kol.post('/approvals/:id', async (c) => {
  const u = c.get('user')!;
  const f = await c.req.parseBody();
  if (f.decision!=='approve' && f.decision!=='reject') return back(c,'/kol/approvals',actionText(c.get('lang'),'flow_conflict'),true);
  const a = await c.env.DB.prepare('SELECT collab_id,step FROM kol_approvals WHERE id = ?').bind(Number(c.req.param('id'))).first<{ collab_id: number;step:string }>();
  if (!a) return back(c, '/kol/approvals', '审批不存在', true);
  if (a.step==='script' || a.step==='draft') {
    try {
      await reviewContent(c.env,u,Number(c.req.param('id')),f.decision==='approve',String(f.comment??''),String(f.content_due??''));
      return back(c, `/kol/c/${a.collab_id}#content`, '已处理');
    } catch(e) {
      return back(c, `/kol/c/${a.collab_id}#approve`, (e as Error).message, true);
    }
  }
  try {
    await decide(c.env, u, Number(c.req.param('id')), f.decision === 'approve', String(f.comment ?? ''), String(f.revision_due ?? ''),f);
    return back(c, `/kol/c/${a.collab_id}`, '已处理');
  } catch (e) {
    return back(c, `/kol/c/${a.collab_id}`, (e as Error).message, true);
  }
});

// ---------- 合作详情 ----------
kol.get('/c/:id', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  let col: Collab;
  try {
    col = await getCollab(c.env, Number(c.req.param('id')));
  } catch {
    return c.notFound();
  }
  if (!canView(u, col)) return c.html(page(u, L, '/kol', '403', `<div class="card">没有权限查看这个合作</div>`), 403);
  // 一次往返取完页面要的基础数据（D1 每次查询都要走一趟网络，逐条 await 会让页面慢好几秒）
  const DB = c.env.DB;
  const [batch, names] = await Promise.all([
    DB.batch([
      DB.prepare(`SELECT cr.*,(SELECT open_id FROM kol_creator_accounts WHERE creator_id=cr.id AND shop_id=? AND handle=cr.handle) scoped_id,
        (SELECT effective FROM kol_contact_rules WHERE id=cr.id) contact_state
        FROM creators cr WHERE cr.id=?`).bind(col.shop_id,col.creator_id),
      DB.prepare('SELECT name FROM shops WHERE id = ?').bind(col.shop_id),
      // 按审批编号匹配说明，退回当天重提或时间线超过 100 条仍显示正确版本。
      DB.prepare(`SELECT a.*,CASE WHEN a.step='list' THEN (
        SELECT json_extract(e.text,'$.note') FROM kol_events e WHERE e.collab_id=a.collab_id
          AND e.kind='proposal_note' AND CASE WHEN json_valid(e.text) THEN json_extract(e.text,'$.approval_id')=a.id END
        ORDER BY e.at DESC,e.id DESC LIMIT 1) END proposal_note
        FROM kol_approvals a WHERE a.collab_id=? ORDER BY a.id DESC`).bind(col.id),
      DB.prepare('SELECT p.*,(SELECT reason FROM kol_video_final_gate WHERE id=p.id) final_hold FROM kol_payments p WHERE collab_id = ? ORDER BY seq').bind(col.id),
      DB.prepare('SELECT * FROM kol_events WHERE collab_id = ? ORDER BY at DESC LIMIT 100').bind(col.id),
      DB.prepare('SELECT * FROM kol_versions WHERE collab_id = ? ORDER BY kind, version DESC').bind(col.id),
      DB.prepare('SELECT * FROM kol_deliverables WHERE collab_id = ? ORDER BY seq').bind(col.id),
      DB.prepare('SELECT * FROM kol_sample_plans WHERE collab_id = ? ORDER BY id DESC').bind(col.id),
      DB.prepare('SELECT ch.*,g.basis,g.tz_wait FROM kol_changes ch LEFT JOIN kol_change_tz g ON ch.id=g.id WHERE ch.collab_id = ? ORDER BY ch.id DESC').bind(col.id),
    ]),
    userNames(c.env),
  ]);
  const rows = batch.map((r) => r.results as any[]);
  const cr = rows[0][0];
  cr.open_id=cr.scoped_id;
  const shop = rows[1][0] as { name: string } | undefined;
  cr.showContactLink=contactLinkAllowed(u,cr.owner_user_id,col);
  const [approvals, payments, events, versions, delivs, plans, changes] = rows.slice(2);

  const vShow = (v: any) =>
    `${v.body ? `<div style="white-space:pre-wrap;max-height:180px;overflow:auto">${esc(v.body)}</div>` : ''}${v.link ? `<div><a href="${esc(v.link)}" target="_blank" rel="noopener">${esc(v.link)}</a></div>` : ''}${v.file_key ? `<div><a href="/kol/c/${col.id}/vfile/${v.id}">${esc(String(v.file_key).split('/').pop())}</a></div>` : ''}`;
  const op = canOperate(u, col.bd_user_id);

  // 我能处理的待审批
  const hold=(p:any)=>paymentHold(L,col,p,payments,changes);
  const mine = approvals.filter(a => !col.is_koc?currentVote(col,a) && mayReview(u,a,approvals) &&
    (a.step!=='change'||!changes.some(x=>x.id===a.ref_id&&x.tz_wait))&&
    (a.step!=='payment'||payments.some(p=>p.id===a.ref_id&&p.status==='pending_approval'&&!hold(p))):a.status==='pending' && canActAs(u,a.role) && (isTZ(u)||!['list','sample'].includes(a.step)) &&
    (a.step!=='contract' || (a.ref_id && !approvals.some(x=>x.step==='contract' && x.ref_id===a.ref_id && x.decided_by===u.id))));
  // 合同审批时给审批人看项目预算：已占用 + 本单 → 通过后剩余
  const pb = mine.some((a) => a.step === 'contract') && col.project_id ? await projectBudget(c.env, col.project_id, u.shop_scope) : null;
  const budgetLine = pb
    ? (() => {
        const thisOne = Number(col.gross_minor ?? col.quote_minor ?? 0);
        const after = pb.budget_minor != null ? pb.budget_minor - pb.used - thisOne : null;
        return `<div class="card" style="background:var(--hover)">${k(L, 'project')}：<b>${esc(pb.name)}</b> · ${k(L, 'pb_budget')} ${pb.budget_minor != null ? money(pb.budget_minor, 'IDR') : '—'} · ${k(L, 'pb_used')} ${money(pb.used, 'IDR')} · ${k(L, 'pb_this')} ${money(thisOne, 'IDR')}${
          after != null ? ` · <span class="${after < 0 ? 'bad' : ''}">${k(L, after < 0 ? 'pb_over' : 'pb_after')} ${money(Math.abs(after), 'IDR')}</span>` : ''
        }</div>`;
      })()
    : '';
  const [review, contractVersions, revision] = await Promise.all([
    latestReview(c.env, col.id),
    DB.prepare('SELECT id,created_at,created_by,terms_json,creator_snapshot,signed_key FROM kol_reviews WHERE collab_id=? AND terms_json IS NOT NULL ORDER BY id DESC').bind(col.id).all<any>(),
    contractStamp(col),
  ]);
  const approveBox = mine.length
    ? `<div class="card" id="approve" style="border-color:var(--accent)"><h2>${k(L, 'pending')}</h2>${mine
        .map((a) => {
          const pay = a.step === 'payment' ? payments.find((p) => p.id === a.ref_id) : null;
          const ver = a.step === 'script' || a.step === 'draft' ? versions.find((v) => v.id === a.ref_id) : null;
          const dv = a.step === 'publish' && a.ref_id ? delivs.find((d) => d.id === a.ref_id) : null;
          const pl = a.step === 'sample' ? plans.find((p) => p.id === a.ref_id) : null;
          const detail =
            a.step === 'publish'
              ? `<div class="card" style="background:var(--hover)">${dv ? `${k(L, 'deliverable')} #${dv.seq} · ` : ''}<a href="${esc(dv?.publish_url ?? col.publish_url ?? '')}" target="_blank" rel="noopener">${esc(dv?.publish_url ?? col.publish_url ?? '')}</a><br>${k(L, 'ad_code')}：${(dv?.ad_code ?? col.ad_code) ? esc(dv?.ad_code ?? col.ad_code) : `<span class="${col.need_ad_code ? 'bad' : 'muted'}">${k(L, 'none')}${col.need_ad_code ? ` · ${k(L, 'need_ad_code')}` : ''}</span>`}<br><span class="muted">${k(L, 'publish_check_items')}</span></div>`
              : pl
                ? `<div class="card" style="background:var(--hover);white-space:pre-wrap">${pl.planned_lines?'':productPicture(col.shop_id,null,null,36,pl.items)}${esc(pl.items)}${showItems(L,pl.planned_lines,true,col.shop_id)}${pl.note ? `<div class="muted">${esc(pl.note)}</div>` : ''}</div>`
                : a.step === 'change'
                ? `<div class="card" style="background:var(--hover)">${k(L, 'see_change_below')}</div>`
                : a.step === 'contract'
                ? `${budgetLine}<p>${k(L,'contract_version')} #${a.ref_id} · ${k(L,'contract_proxy')}</p>`
                : '';
          const queued=!col.is_koc&&a.step==='list'&&cr.enrich_pending!=null&&cr.enrich_shop===col.shop_id;
          return `<div id="vote-${a.id}">${queued?`<p class="muted">${k(L,'enrich_pending')}</p>`:''}${proposalBlock(L,a)}${ver ? `<div class="card" style="background:var(--hover)">${ver.delivery_seq?'#'+ver.delivery_seq+' · ':''}${esc(k(L, a.step))} v${ver.version}${vShow(ver)}</div>` : ''}${detail}<form method="post" action="/kol/approvals/${a.id}" ${pay?`data-review="#${pay.id} · ${esc(pay.label)} · ${esc(money(pay.amount_minor,col.currency))}"`:''} class="inline" style="margin-bottom:8px">${a.step==='contract'?inspection(L,col,a.ref_id,review):''}${ver?`<label>${k(L,'contentDue')}<input type="date" name="content_due" value="${esc(col.delivery_date||'')}"></label>`:''}<b>${esc(stepLabel(L, a.step))}${pay ? ` · ${esc(pay.label)} ${money(pay.amount_minor, col.currency)}` : ''}</b>
<span class="muted">（${esc(col.is_koc&&a.status==='pending'&&['list','sample'].includes(a.step)?'TZ':roleNames[a.role]?.[L] ?? a.role)}）</span><input name="comment" placeholder="${esc(k(L, 'comment'))}" style="min-width:260px">
${a.delivery_key ? `<label>${k(L,'deliveryDue')}<input type="date" name="revision_due" value="${esc(col.delivery_date||'')}"></label>` : ''}
<button name="decision" value="approve">${k(L, 'approve')}</button><button name="decision" value="reject" ${a.step==='contract'?'formnovalidate':''} class="ghost">${k(L, 'reject')}</button></form></div>`;
        })
        .join('')}<p class="muted">${k(L, 'comment_required')}</p></div>`
    : '';

  const products: Array<{ product_id: string; commission_bp: number }> = col.products ? JSON.parse(col.products) : [];
  const revisionField = `<input type="hidden" name="revision" value="${revision}">`;
  const rf: ReviewResult['fields'] | undefined = review?.parsed?.fields;
  // 系统里还没填合同要点时，用 AI 提取的值预填表单（BD 核对后保存）
  const prefill = !col.quote_minor && rf ? rf : null;
  const pv = <T,>(own: T | null | undefined, ai: T | null | undefined) => (own != null && own !== ('' as any) ? own : prefill ? ai ?? null : null);
  const fieldsEditable = op && col.stage==='negotiating'&&!intentMissing(col);
  const fileLink = (which: 'contract' | 'invoice', key: string | null) =>
    key ? `<a href="/kol/c/${col.id}/file/${which}">${esc(key.split('/').pop())}</a>` : `<span class="muted">${k(L, 'none')}</span>`;
  const ACC = '.pdf,.doc,.docx,.jpg,.jpeg,.png';
  const uploadBoth = fieldsEditable
    ? `<form method="post" action="/kol/c/${col.id}/upload" enctype="multipart/form-data" class="inline" style="margin-top:10px">${revisionField}
<label>${k(L, 'contract')}<input type="file" name="contract" accept="${ACC}"></label><label>${k(L, 'invoice')}<input type="file" name="invoice" accept="${ACC}"></label>
<label>${k(L, 'invoice_amount')}<input name="invoice_amount" placeholder="5000000" size="12"></label><button>${k(L, 'upload_and_review')}</button></form>`
    : '';

  // 付款节点编辑行：已有的未付节点 + 空行，合计 4 行起
  const projects = await listProjects(c.env);
  const payRows = () => {
    const src: Array<{ label: string; pct: number | string; trigger: string; due_mode: string | null; due_days: number | null; due_date: string | null }> = payments.length
      ? payments.filter((p) => p.status === 'waiting').map((p) => ({ label: p.label, pct: p.percent_bp / 100, trigger: p.trigger, due_mode: p.due_mode, due_days: p.due_days, due_date: p.due_date }))
      : (prefill?.payments ?? []).map((p: any) => ({ label: String(p.label), pct: p.percent, trigger: p.trigger, due_mode: null, due_days: null, due_date: null }));
    while (src.length < 4) src.push({ label: '', pct: '', trigger: src.length ? 'published' : 'signing', due_mode: null, due_days: null, due_date: null });
    return src
      .map(
        (r, i) => `<tr><td><input name="pay_label_${i}" value="${esc(r.label)}" placeholder="${i === 0 ? '头款 / DP' : i === 1 ? '尾款 / Pelunasan' : ''}" style="width:130px"></td>
<td><input name="pay_pct_${i}" value="${esc(String(r.pct))}" inputmode="decimal" style="width:70px"></td>
<td><select name="pay_trig_${i}">${TRIGGERS.map((t) => `<option value="${t}" ${t === r.trigger ? 'selected' : ''}>${k(L, `trig_${t}` as any)}</option>`).join('')}</select></td>
<td><select name="pay_due_${i}"><option value=""></option>${DUE_MODES.map((m) => `<option value="${m}" ${m === r.due_mode ? 'selected' : ''}>${k(L, `due_${m}` as any)}</option>`).join('')}</select></td>
<td><input name="pay_dv_${i}" value="${esc(r.due_mode === 'date' ? r.due_date ?? '' : r.due_days != null ? String(r.due_days) : '')}" placeholder="2026-12-20 / 7" style="width:120px"></td></tr>`,
      )
      .join('');
  };
  const contractCard =
    ['draft', 'list_review'].includes(col.stage) || (col as any).is_koc
      ? ''
      : `<div class="card" id="terms"><h2>${k(L, 'contract_fields')}</h2>
<div class="grid"><div><div class="muted">${k(L, 'contract')}</div>${fileLink('contract', col.contract_key)}</div>
<div><div class="muted">${k(L, 'invoice')}</div>${fileLink('invoice', col.invoice_key)}</div></div>${uploadBoth}
<div id="signature">${contractHistory(L,col,contractVersions.results,approvals,op,revision,names)}</div>
${commercialPanel(L,col,u,op,revision,delivs.length,payments,cr.handle,shop?.name||'')}
${
  fieldsEditable
    ? `<form method="post" action="/kol/c/${col.id}/fields" style="margin-top:14px">${revisionField}<div class="grid">
${prefill ? `<p class="flash" style="grid-column:1/-1">${k(L, 'ai_prefilled')}</p>` : ''}
<label>${k(L, 'quote')} (IDR)<br><input name="quote" value="${col.quote_minor ? col.quote_minor / 100 : prefill?.quote_idr ?? ''}" placeholder="5000000 / 5jt" required></label>
<label>${k(L, 'quote_note')}<br><input name="quote_note" value="${esc(col.quote_note ?? '')}"></label>
<label>${k(L, 'project')}<br><select name="project_id"><option value="">${k(L, 'project_pick')}</option>${projects
  .filter((p) => p.status === 'active' || p.id === col.project_id)
  .filter((p) => p.shop_id == null || p.shop_id === col.shop_id)
  .map((p) => `<option value="${p.id}" ${p.id === col.project_id ? 'selected' : ''}>${esc(p.name)}</option>`)
  .join('')}</select></label>
<label>${k(L, 'gross')}<br><input name="gross" value="${col.gross_minor ? col.gross_minor / 100 : ''}" placeholder="5550000 / 5.55jt" inputmode="decimal"><span class="muted" style="font-size:12px">${k(L, 'gross_hint')}</span></label>
<label>${k(L, 'delivery_date')}<br><input type="date" name="delivery_date" ${col.kind==='video'?'readonly':''} value="${esc(pv(col.delivery_date, rf?.delivery_date) ?? '')}"></label>
<label>${k(L, 'script_rounds')}<br><input type="number" min="0" name="script_rounds" value="${pv(col.script_rounds, rf?.script_rounds) ?? ''}"></label>
<label>${k(L, 'draft_rounds')}<br><input type="number" min="0" name="draft_rounds" value="${pv(col.draft_rounds, rf?.draft_rounds) ?? ''}"></label>
${col.kind === 'video' ? `<label>${k(L, 'video_count')}<br><input type="number" min="1" max="20" name="video_count" value="${delivs.length || 1}"></label>` : ''}
<label><input type="checkbox" name="need_ad_code" value="1" ${col.need_ad_code || (prefill && rf?.need_ad_code) ? 'checked' : ''}> ${k(L, 'need_ad_code')}</label>
${
  col.kind === 'live'
    ? `<label>${k(L, 'live_sessions')}<br><input type="number" min="0" name="live_sessions" value="${pv(col.live_sessions, rf?.live_sessions) ?? ''}"></label>
<label>${k(L, 'live_minutes')}<br><input type="number" min="0" name="live_minutes" value="${pv(col.live_minutes, rf?.live_minutes) ?? ''}"></label>
<label>${k(L, 'live_requirement')}<br><input name="live_requirement" value="${esc(pv(col.live_requirement, rf?.live_requirement) ?? '')}"></label>`
    : ''
}</div>
${editScope(L,col,delivs.length||1)}
<label style="display:block;margin-top:10px">${k(L, 'products')}<br><textarea name="products" style="min-height:70px" placeholder="${esc(k(L, 'products_hint'))}">${esc(products.map((p) => `${p.product_id} ${p.commission_bp / 100}`).join('\n'))}</textarea></label>
<div style="margin-top:12px"><div class="muted" style="margin-bottom:6px">${k(L, 'payments')}</div>${col.kind==='video'?`<p class="muted">${boostWord(L,'rule')}</p>`:''}<div style="overflow-x:auto"><table><thead><tr><th>${k(L, 'pay_name')}</th><th>${k(L, 'pay_pct')}</th><th>${k(L, 'pay_trigger')}</th><th>${k(L, 'pay_due')}</th><th>${k(L, 'due_value')}</th></tr></thead><tbody>${payRows()}</tbody></table></div>
<span class="muted" style="font-size:12px">${k(L, 'pay_rows_hint')}</span></div>
<p><button>${k(L, 'save_fields')}</button></p></form>
${col.stage === 'negotiating'&&!termsMissing(col) ? `<form id="send-contract" method="post" action="/kol/c/${col.id}/submit-contract">${revisionField}<button>${k(L, 'submit_contract')}</button></form>` : ''}`
    : `<table style="margin-top:10px"><tr><th>${k(L, 'quote')}</th><td>${money(col.quote_minor, col.currency)}${col.quote_note ? ` · ${esc(col.quote_note)}` : ''}</td></tr>
<tr><th>${k(L, 'delivery_date')}</th><td>${esc(col.delivery_date ?? '—')}</td></tr>
<tr><th>${k(L, 'script_rounds')} / ${k(L, 'draft_rounds')}</th><td>${col.script_rounds ?? '—'} / ${col.draft_rounds ?? '—'}</td></tr>
<tr><th>${k(L, 'need_ad_code')}</th><td>${col.need_ad_code ? '✓' : '—'}</td></tr>
${col.kind === 'live' ? `<tr><th>${k(L, 'live_sessions')}</th><td>${col.live_sessions ?? '—'} × ${col.live_minutes ?? '—'} min ${esc(col.live_requirement ?? '')}</td></tr>` : ''}
<tr><th>${k(L, 'products')}</th><td>${products.map((p) => `${productPicture(col.shop_id,p.product_id,null,36)}${esc(p.product_id)} · ${p.commission_bp / 100}%`).join('<br>') || '—'}</td></tr></table>`
}</div>`;

  const signedAt = payments.length ? (await signedAtMap(c.env, [col.id])).get(col.id) ?? null : null;
  const dueCell = (p: any) => {
    const d = dueOf(p, signedAt, col.published_at,col.accepted_at);
    const rule = ['signing','published','accepted'].includes(p.due_mode) ? `<div class="muted" style="font-size:12px">${k(L, `due_${p.due_mode}` as any).replace('N', String(p.due_days))}</div>` : '';
    const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
    return d ? `<span class="${p.status !== 'paid' && d < today ? 'bad' : ''}">${esc(d)}</span>${rule}` : p.due_mode ? `<span class="muted">${k(L, 'due_pending')}</span>${rule}` : '—';
  };
  const taxLine =
    col.gross_minor != null && col.quote_minor != null
      ? `<p class="muted" style="font-size:13px">${k(L, 'gross')}：${money(col.gross_minor, col.currency)} · ${k(L, 'tax')} ${money(col.gross_minor - col.quote_minor, col.currency)}${col.tax_unverified ? ` · <span class="bad">${k(L, 'tax_unverified')}</span>` : ''}</p>`
      : '';
  const resubmit = (p:any) => {
    const previous=approvals.find(x=>x.step==='payment' && x.ref_id===p.id);
    if (!op || previous?.status!=='rejected' || p.status!=='waiting' || ['cancelled','closed','rejected'].includes(col.stage)) return '';
    if(hold(p))return `<p class="muted">${esc(hold(p))}</p>`;
    return `<p class="bad">${k(L,'payment_returned')} · ${esc(previous.comment??'')}</p>
      <form method="post" class="inline" action="/kol/payments/${p.id}/resubmit">
      <input type="hidden" name="prior" value="${previous.id}"><label>${k(L,'payment_addendum')}<input name="note" required maxlength="500"></label>
      <button>${k(L,'payment_resubmit')}</button></form>`;
  };
  const proofHistory = (p:any) => events.filter(e=>e.payment_id===p.id && e.proof_key && e.proof_key!==p.proof_key)
    .map(e=>`<div><a href="/kol/payments/${p.id}/proof?event=${e.id}">${k(L,'proof')} · ${ts(e.at)}</a></div>`).join('');
  const payCard = payments.length
    ? `<div id="debt" class="card"><h2>${k(L, 'payments')}</h2>${taxLine}<table><tr><th>#</th><th>${k(L, 'payments')}</th><th>%</th><th>${k(L, 'amount')}</th><th>${k(L, 'due_at')}</th><th>${k(L, 'status')}</th><th></th></tr>
${payments
  .map(
    (p) => `<tr id="pay-${p.id}"><td>${p.seq}</td><td>${esc(p.label)} <span class="muted">${k(L, `trig_${p.trigger}` as any)}</span></td><td>${p.percent_bp / 100}%</td><td>${money(p.amount_minor, col.currency)}</td><td>${dueCell(p)}</td>
<td>${esc(k(L, p.status))}${p.final_hold&&['waiting','pending_approval'].includes(p.status)?`<div class="muted">${esc(hold(p))}</div>`:''}${resubmit(p)}${proofHistory(p)}${p.status==='paid'&&p.transfer_ref?`<div>${esc(p.transfer_ref)}</div>`:''}${p.paid_at ? `<div class="muted">${ts(p.paid_at)} ${esc(p.paid_note ?? '')}</div>` : ''}</td>
<td>${
      p.status === 'paid'
        ? `${p.proof_key ? `<a href="/kol/payments/${p.id}/proof" target="_blank">${k(L, 'proof')}</a> · ` : ''}${esc(p.paid_date ?? '')} ${esc(p.payee_name ?? '')}${p.paid_by ? ` <span class="muted">(${esc(names.get(p.paid_by) ?? '')})</span>` : ''}`
        : ['approved','proof_submitted'].includes(p.status)&&hold(p)
          ? `<span class="muted">${esc(hold(p))}</span>`
        : p.status === 'proof_submitted'
          ? `${p.proof_key ? `<a href="/kol/payments/${p.id}/proof" target="_blank">${k(L, 'proof')}</a> · ` : ''}${esc(p.paid_date ?? '')} ${esc(p.payee_name ?? '')}${p.paid_by ? ` <span class="muted">(${esc(names.get(p.paid_by) ?? '')})</span>` : ''}${
              u.role === 'admin' || u.role === 'supervisor'
                ? paymentConfirmForm(L,u,p,col.currency)
                : `<div class="muted">${k(L, 'wait_supervisor_confirm')}</div>`
            }`
          : p.status === 'approved' && op
            ? `${p.reject_note ? `<div class="bad">${k(L, 'proof_returned')}：${esc(p.reject_note)}</div>` : ''}<form method="post" action="/kol/payments/${p.id}/paid" enctype="multipart/form-data" class="inline">
<input type="hidden" name="stamp" value="${esc(paymentStamp(p))}">
<label><input type="checkbox" name="verified" value="1" required> ${k(L,'check_amount')} · ${money(p.amount_minor,col.currency)}</label>
<label>${k(L,'transfer_ref')}<input name="transfer" maxlength="96" required autocomplete="off"></label><label>${k(L, 'proof')}<input type="file" name="proof" accept=".pdf,.jpg,.jpeg,.png" required></label>
<label>${k(L, 'paid_date')}<input type="date" name="paid_date" value="${new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10)}" required></label>
<label>${k(L, 'payee_name')}<input name="payee_name" value="${esc(payments.find((x) => x.payee_name)?.payee_name ?? '')}" required></label><label>${k(L, 'paid_note')}<input name="note"></label><button>${k(L, 'submit_proof')}</button></form>`
            : p.status === 'approved'
              ? `<span class="muted">${k(L, 'wait_bd_proof')}</span>`
              : ''
    }</td></tr>`,
  )
  .join('')}</table></div>`
    : '';

  let reviewCard = '';
  if (['negotiating', 'contract_review', 'contracted'].includes(col.stage) && col.contract_key) {
    const sevName = (x: string) => k(L, (`sev_${x}` as any));
    const sevColor: Record<string, string> = { high: 'var(--bad-bg)', medium: 'var(--heat-bg)', low: 'var(--track)' };
    let result = '';
    if (review?.status === 'done' && review.parsed) {
      const pr: ReviewResult = review.parsed;
      const issues = [...(pr.issues ?? [])].sort((a, b) => ['high', 'medium', 'low'].indexOf(a.severity) - ['high', 'medium', 'low'].indexOf(b.severity));
      result = `<p><b>${esc(pr.summary_zh ?? '')}</b><br><span class="muted">${esc(pr.summary_id ?? '')}</span></p>
${(pr.notes ?? []).map((n) => `<p class="muted">· ${esc(n)}</p>`).join('')}
${
  issues.length
    ? `<table><tr><th>${k(L, 'severity')}</th><th>${k(L, 'problem')}</th><th>${k(L, 'suggestion')}</th></tr>${issues
        .map(
          (i) => `<tr><td><span class="pill" style="background:${sevColor[i.severity] ?? 'var(--track)'}">${esc(sevName(i.severity))}</span><div class="muted">${esc(i.category ?? '')}</div></td>
<td>${i.clause ? `<div class="muted" style="font-style:italic">“${esc(i.clause)}”</div>` : ''}${esc(i.problem_zh ?? '')}<div class="muted">${esc(i.problem_id ?? '')}</div></td>
<td>${esc(i.suggestion_zh ?? '')}<div class="muted">${esc(i.suggestion_id ?? '')}</div></td></tr>`,
        )
        .join('')}</table>`
    : `<p class="ok">${k(L, 'no_issues')}</p>`
}
<p class="muted">${esc(review.provider ?? '')}/${esc(review.model ?? '')} · ${ts(review.finished_at)} · <a href="/kol/c/${col.id}/review/${review.id}/print" target="_blank">${k(L, 'print_report')}</a></p>`;
    } else if (review?.status === 'error') {
      result = `<p class="bad">${k(L, 'review_failed')}：${esc(trMsg(L,reviewNotice(review.error)))}</p>`;
    } else if (review?.status === 'running') {
      result = `<p class="muted">${k(L, 'reviewing')}</p>`;
    }
    reviewCard = `<section class="card" id="ai"><h2>${k(L, 'ai_review')}</h2><p class="muted">${k(L, 'ai_review_hint')}</p>${result}
${
  op && ['negotiating', 'contract_review'].includes(col.stage)
    ? `<form method="post" action="/kol/c/${col.id}/review" class="inline"><label>${k(L, 'invoice_amount')}<input name="invoice_amount" placeholder="5000000"></label><button class="ghost">${k(L, review ? 'rerun_review' : 'run_review')}</button></form>`
    : ''
}${col.is_koc?'':`<p>${review?.status==='error'?k(L,'reviewFollow')+' ':''}<a href="#terms">${k(L,'contract_fields')}</a> · <a href="#journey">${jt(L,'flow')}</a></p>`}</section>`;
  }

  let contentCard = '';
  const liveCard=liveCardFor(u);
  let recoverCard = '';
  let recovery:Recovery|undefined;
  let slots=delivs;
  const isKoc = !!(col as any).is_koc;
  (col as any)._plans = plans.length;
  const samplePlanCard = (await samplePlansCard(c.env, L, col, plans, op)) + await parcelHistory(c.env,L,col,op,canActAs(u,'supervisor'));
  if (['invited', 'content', 'published', 'accepted', 'closed'].includes(col.stage)) {
    const headUnpaid = payments.some((p) => p.trigger === 'signing' && p.status !== 'paid' && !p.final_hold);
    const canSubmit = op && ['invited', 'content'].includes(col.stage) && !pendingExecution(col,payments);
    const checks = new Map<number, any>();
    if (seesPrecheck(u) && versions.some(v=>v.kind==='script')) {
      const latest=await DB.prepare(`SELECT * FROM kol_ai_checks WHERE id IN
        (SELECT MAX(id) FROM kol_ai_checks WHERE collab_id=? GROUP BY version_id)`).bind(col.id).all<any>();
      for (const ch of latest.results) checks.set(ch.version_id,ch);
    }
    // 打开旧档不能据链接补造逐条交付。现有收片、评价等人工操作仍通过原路由核验。
    const archivedPost=!isKoc&&!delivs.length&&['accepted','closed'].includes(col.stage);
    const contentSlots = delivs.length||archivedPost ? delivs : await deliverablesOf(c.env,col);
    slots=contentSlots;
    const section = (kind: 'brief' | 'script' | 'draft') => {
      const list = versions.filter((v) => v.kind === kind);
      const rounds = kind === 'script' ? col.script_rounds : kind === 'draft' ? col.draft_rounds : null;
      const locked = kind !== 'brief' && headUnpaid;
      const choices:(number|null)[]=kind==='brief'?[null]:contentSlots.filter(d=>d.status==='pending').map(d=>d.seq);
      const form=!canSubmit || locked?'':choices.map(seq=>{
        const last=list.find(v=>v.delivery_seq===seq);
        const label=seq?'#'+seq+' · ':'';
        if (seq && versions.some(v=>v.status==='submitted' && (v.delivery_seq===seq || v.delivery_seq==null))) {
          return `<p class="muted">${label}${k(L,'submitted')}</p>`;
        }
        return `<details><summary>${label}${k(L,'submit_version')} ${k(L,kind)}</summary>
        <form id="${kind}-form${seq?'-'+seq:''}" method="post" action="/kol/c/${col.id}/version" enctype="multipart/form-data">
          <input type="hidden" name="kind" value="${kind}"><input type="hidden" name="delivery_seq" value="${seq??''}">
          <input type="hidden" name="previous_id" value="${last?.id??0}">
          <label>${k(L,'text_or_link')}<textarea name="body" rows="3"></textarea></label>
          <div class="inline"><label>${k(L,'link')}<input type="url" name="link"></label><label>${k(L,kind)}<input type="file" name="file"></label>
          <button class="ghost">${label}${k(L,'submit_version')} ${k(L,kind)}</button></div></form></details>`;
      }).join('');
      const history=(v:any)=>{
        const decisions=approvals.filter(a=>a.step===kind && a.ref_id===v.id && a.decided_by);
        return `<div class="muted">${v.delivery_seq?'#'+v.delivery_seq+' · '+k(L,'contentRound')+' '+v.round_no:''}
          ${v.parent_script?' · '+k(L,'script')+' v'+(versions.find(x=>x.id===v.parent_script)?.version??'—'):''}</div>
          ${vShow(v)}${decisions.map(a=>`<div>${esc(names.get(a.decided_by)??'')} · ${ts(a.decided_at)} · ${esc(a.comment||k(L,a.status))}</div>`).join('')}
          ${v.revision_due?`<div class="bad">${k(L,'contentDue')} · ${esc(v.revision_due)}</div>`:''}`;
      };
      return `<div style="margin-bottom:14px"><h3 style="margin:6px 0">${k(L, kind)}${rounds != null ? ` <span class="muted" style="font-weight:400;font-size:13px">${k(L, 'rounds_left')} ${rounds}</span>` : ''}</h3>
${list.length ? `<table>${list.map((v) => `<tr><td style="width:60px">v${v.version}</td><td>${history(v)}</td><td style="width:90px">${esc(k(L, v.status))}</td><td class="muted" style="width:150px">${ts(v.created_at)}</td></tr>${kind === 'script' && seesPrecheck(u) ? `<tr><td></td><td colspan="3">${precheckHtml(L, col.id, v, checks.get(v.id))}</td></tr>` : ''}`).join('')}</table>` : `<span class="muted">${k(L, 'none')}</span>`}
${locked && canSubmit ? `<p class="bad">${k(L, 'head_unpaid')}</p>` : ''}${form}</div>`;
    };
    // KOC 不走 brief / 脚本 / 初稿审批
    if (!isKoc) contentCard = `<div id="content" class="card"><h2>${k(L, 'content')}</h2>${pendingExecution(col,payments)?`<p class="muted">${contractWord(L,'wait')}</p>`:''}${section('brief')}${col.script_rounds === 0 ? '' : section('script')}${col.draft_rounds === 0 ? '' : section('draft')}</div>`;
    const ds = contentSlots;
    contentCard += archivedPost?previousPost(L,col):await deliverablesCard(c.env, L, col, ds, approvals, op&&!pendingExecution(col,payments), versions, c.req.query('claim'));
    if (col.kind === 'live') contentCard = (await liveCard(c.env, L, col, op)) + contentCard;
    if ((archivedPost&&col.publish_url&&col.accepted_at) || ds.some((d:any) => d.status !== 'pending')) {
      const data=await buildRecoverCard(c.env, L, u, col, ds, op);
      recoverCard=data.html;
      recovery=data.recovery;
    }
  }
  // 合同通过、还没发邀约时就可以先排直播
  if (col.kind === 'live' && col.stage === 'contracted') contentCard += await liveCard(c.env, L, col, op);
  let inviteCard = '';
  const ticket:InviteDeal=col;
  if (col.stage==='contracted' && op && ['sending','unknown'].includes(ticket.invite_state??'')) {
    const review=canActAs(u,'supervisor') && canReconcile(ticket);
    inviteCard=`<div class="card"><h2>${k(L,'ivCheck')}</h2><p>${k(L,'ivHold')} · ${ts(ticket.invite_started??0)}</p>
    ${review?`<form method="post" action="/kol/c/${col.id}/invite-record" class="inline">
    <input type="hidden" name="attempt" value="${esc(ticket.invite_attempt??'')}">
    <label>${k(L,'ivProof')}<input name="reason" maxlength="250" required></label>
    <label>${k(L,'target_collab')}<input name="target_collab_id" pattern="[0-9]{6,30}"></label>
    <button name="decision" value="sent">${k(L,'record_invite')}</button>
    <button class="ghost" name="decision" value="release">${k(L,'ivRelease')}</button></form>`:''}</div>`;
  } else if (col.stage==='contracted' && op && pendingExecution(col,payments)) {
    inviteCard=`<div class="card"><a href="#journey">${contractWord(L,'wait')}</a></div>`;
  } else if (col.stage === 'contracted' && op) {
    let quotaText: string = k(L, 'quota_unknown');
    try {
      const q = await getQuota(c.env, col.shop_id);
      quotaText = q.unlimited ? '∞' : `${q.left} / ${q.sum}`;
    } catch {
      /* 配额查不到不影响页面 */
    }
    const endDay = new Date((inviteEndTime(col.delivery_date) + 7 * 3600) * 1000).toISOString().slice(0, 10);
    inviteCard = `<div class="card" style="border-color:var(--accent)"><h2>${k(L, 'invite_send')}</h2><p class="muted">${k(L, 'invite_preview')}</p>
<table><tr><th>${k(L, 'handle')}</th><td>${portrait(cr.handle,col.shop_id,{creator:col.creator_id})}@${esc(cr.handle)} ${cr.open_id ? '' : `<span class="bad">· ${k(L, 'enrich')}</span>`}</td></tr>
<tr><th>${k(L, 'products')}</th><td>${products.map((p) => `${productPicture(col.shop_id,p.product_id,null,36)}${esc(p.product_id)} · ${p.commission_bp / 100}%`).join('<br>') || '<span class="bad">—</span>'}</td></tr>
<tr><th>${k(L, 'invite_end')}</th><td>${endDay}</td></tr><tr><th>${k(L, 'quota_left')}</th><td>${esc(quotaText)}</td></tr></table>
<form method="post" action="/kol/c/${col.id}/invite" style="margin-top:10px"><label>${k(L, 'invite_message')}<textarea name="message" style="min-height:60px" maxlength="500"></textarea></label>
<input type="hidden" name="reviewed" value="${await inviteReview(col,cr.open_id)}"><label><input type="checkbox" name="confirm" value="1" required> ${k(L, 'confirm_invite')}</label> <button>${k(L, 'invite_send')}</button></form>
<details style="margin-top:12px"><summary class="muted">${k(L, 'manual_record')}</summary><form method="post" action="/kol/c/${col.id}/invite-record" class="inline" style="margin-top:8px">
<input type="hidden" name="attempt" value="${esc(ticket.invite_attempt??'')}"><label>${k(L, 'target_collab')}<input name="target_collab_id" required pattern="[0-9]{6,30}"></label><button class="ghost">${k(L, 'record_invite')}</button></form></details></div>`;
  } else if (col.target_collab_id) {
    inviteCard = `<div class="card"><b>${k(L, 'target_collab')}</b>：${esc(col.target_collab_id)} · ${ts(col.invited_at)}</div>`;
  }

  if (isKoc) inviteCard += await kocCard(c.env,u,L,col,op);

  // 右栏：审批记录、进度记录做成紧凑列表（原来是整宽表格）
  const reviewLink=reviewer(u)&&col.published_at?`<p><a href="/kol/reviews/${col.id}">${k(L,'rv_title')} →</a></p>`:'';
  const approvalHistory = reviewLink+(approvals.length
    ? `<div class="card"><h3>${k(L, 'approvers')}</h3>${approvals
        .map(
          (a) => `<div class="li"><div><b>${esc(stepLabel(L, a.step))}</b> <span class="muted">${esc(col.is_koc&&a.status==='pending'&&['list','sample'].includes(a.step)?'TZ':roleNames[a.role]?.[L] ?? a.role)}</span> <span class="pill${a.status === 'approved' ? ' ok' : a.status === 'rejected' ? ' bad' : ''}">${esc(k(L, a.status))}</span></div>${proposalBlock(L,a)}${a.comment ? `<div>${esc(a.comment)}</div>` : ''}<div class="muted" style="font-size:12px">${esc(names.get(a.decided_by) ?? '')} ${a.decided_at ? ts(a.decided_at) : ts(a.created_at)}</div></div>`,
        )
        .join('')}</div>`
    : '');

  const evHtml = (e: any) => {
    if (e.review_origin) return `<div class="li">${k(L,'rv_title')} · ${ts(e.at)}</div>`;
    let text = e.kind==='proposal_note'?k(L,'proposalNote'):e.text??'';
    if (String(e.kind).startsWith('settle_')) text = k(L,'adj_title')+' #'+e.id;
    if (e.kind === 'stage') text = text.replace(/^(\w+) → (\w+)/, (_m: string, a: string, b: string) => `${stageName(L, a)} → ${stageName(L, b)}`);
    return `<div class="li"><div>${esc(text)}</div><div class="muted" style="font-size:12px">${esc(names.get(e.user_id) ?? k(L, 'system'))} · ${ts(e.at)}</div></div>`;
  };
  const SHOW_EV = 5;
  const renewal=investor(u) && col.published_at && !['cancelled','rejected'].includes(col.stage)?
    `<div class="card"><a href="/kol/renewal/${col.id}">${k(L,'rn_title')} →</a></div>`:'';
  const timeline = renewal+(events.length
    ? `<div class="card"><h3>${k(L, 'timeline')}</h3>${events.slice(0, SHOW_EV).map(evHtml).join('')}${
        events.length > SHOW_EV ? `<details><summary class="muted" style="font-size:13px;padding:6px 0">${esc(k(L, 'older_n').replace('{n}', String(events.length - SHOW_EV)))}</summary>${events.slice(SHOW_EV).map(evHtml).join('')}</details>` : ''
      }</div>`
    : '');

  const ended = ['accepted', 'closed', 'cancelled', 'rejected'].includes(col.stage);
  const changePlan = (x:any) => {
    if (!x.plan_json || x.kind!=='quote') return '';
    const plan=JSON.parse(x.plan_json);
    return `<div>${k(L,'gross')} ${money(x.new_gross_minor,col.currency)} · ${k(L,'paid')} ${money(plan.paid,col.currency)} · ${k(L,'change_balance')} ${money(plan.balance,col.currency)}</div>
      ${plan.changes.map((p:any)=>`<div class="muted">#${p.id} ${esc(payments.find(r=>r.id===p.id)?.label??'')} ${money(p.old,col.currency)} → ${money(p.amount,col.currency)}</div>`).join('')}`;
  };
  const reopen = canActAs(u,'supervisor') && (!ended || col.stage==='accepted') ? payments.filter(p=>p.status==='approved' && !p.proof_key && !p.paid_at)
    .map(p=>`<details class="card"><summary>${k(L,'reopen_payment')} · ${esc(p.label)} ${money(p.amount_minor,col.currency)}</summary>
      <form method="post" action="/kol/c/${col.id}/reopen/${p.id}" class="inline"><input type="hidden" name="amount" value="${p.amount_minor}">
      <label><input type="checkbox" name="verified" required> ${k(L,'verify_unpaid')}</label><label>${k(L,'reason')}<input name="reason" required></label>
      <button class="ghost">${k(L,'reopen_payment')}</button></form></details>`).join('') : '';
  const changeList = changes.length
    ? `<table style="margin-bottom:10px">${changes
        .map(
          (x) => `<tr><td>${esc(k(L, x.kind==='quote' && x.plan_json && JSON.parse(x.plan_json).repair ? 'repair_plan' : ('chg_' + x.kind) as any))}</td><td>${x.kind === 'quote' ? `${money(Number(x.old_value) || null, col.currency)} → ${money(x.new_quote_minor, col.currency)}${changePlan(x)}` : x.kind === 'delivery' ? `${esc(x.old_value ?? '—')} → ${esc(x.new_delivery_date)}` : ''}</td><td>${esc(x.reason)}${changeHistory(x)}</td><td>${esc(k(L, x.status))}</td><td class="muted">${esc(names.get(x.created_by) ?? '')} · ${ts(x.created_at)}</td></tr>`,
        )
        .join('')}</table>`
    : '';
  // 验收后不能改合同价。只有无凭证的待付项可按原合同送审纠错，金额按最小单位原样复核。
  const planSum = payments.reduce((sum,p)=>sum+p.amount_minor,0);
  const repair = op && col.stage==='accepted' && !col.is_koc && col.quote_minor && col.gross_minor &&
    planSum!==col.gross_minor && !changes.some(x=>x.status==='pending') &&
    payments.some(p=>p.status==='waiting') && payments.every(p=>p.status==='paid'||(p.status==='waiting'&&!p.proof_key&&!p.paid_at)) &&
    payments.reduce((sum,p)=>sum+(p.status==='paid'?p.amount_minor:0),0)<col.gross_minor
    ? `<details class="card" id="repair" open><summary>${k(L,'repair_plan')}</summary>
      <p>${k(L,'gross')} ${money(col.gross_minor,col.currency)} · ${k(L,'plan_sum')} ${money(planSum,col.currency)}</p>
      <p class="muted">${k(L,'repair_help')}</p>
      <form method="post" action="/kol/c/${col.id}/change" class="inline">
      <input type="hidden" name="kind" value="repair"><input type="hidden" name="total" value="${planSum}">
      <input type="hidden" name="quote" value="${col.quote_minor}"><input type="hidden" name="gross" value="${col.gross_minor}">
      <label>${k(L,'reason')}<input name="reason" maxlength="500" required autocomplete="off"></label>
      <button class="ghost">${k(L,'submit_change')}</button></form></details>` : '';
  const cancelBox = (await changeCheck(L,col,u,changes.find(x=>x.tz_wait))) + reopen + repair + (
    op && !ended && col.stage!=='contract_review'
      ? DIRECT_CANCEL_STAGES.includes(col.stage)
        ? `<details class="card"><summary>${k(L, 'cancel')}</summary><form method="post" action="/kol/c/${col.id}/cancel" class="inline" style="margin-top:8px"><input name="reason" required placeholder="${esc(k(L, 'reason'))}"><button class="ghost">${k(L, 'cancel')}</button></form></details>`
        : `<details class="card" ${changes.some((x) => x.status === 'pending') ? 'open' : ''}><summary>${k(L, 'change_or_cancel')}</summary><div style="margin-top:8px">${changeList}
<form method="post" action="/kol/c/${col.id}/change" class="inline"><label>${k(L, 'change_kind')}<select name="kind">${col.stage === 'negotiating' ? '' : `<option value="quote">${k(L, 'chg_quote')}</option><option value="delivery">${k(L, 'chg_delivery')}</option>`}<option value="cancel">${k(L, 'chg_cancel')}</option></select></label>
${col.stage === 'negotiating' ? '' : `<label>${k(L, 'new_quote')}<input name="quote" placeholder="5jt"></label><label>${k(L, 'change_gross')}<input name="gross"></label>${editSchedule(L,col,delivs)}`}
<label>${k(L, 'reason')}<input name="reason" required style="min-width:220px"></label><button class="ghost">${k(L, 'submit_change')}</button></form>
<p class="muted">${k(L, 'change_hint')}</p></div></details>`
      : changeList
        ? `<div class="card"><h2>${k(L, 'change_or_cancel')}</h2>${changeList}</div>`
        : '');


  // 标题行（整宽）+ 右栏概况
  const canMessage=cr.open_id && u.role!=='brand_manager' && !['stop','later'].includes(cr.contact_state)
    && (u.role!=='bd' || cr.owner_user_id==null || cr.owner_user_id===u.id);
  const messageButton=canMessage ? `<form method="post" action="/kol/inbox/open" style="display:inline"><input type="hidden" name="shop_id" value="${col.shop_id}"><input type="hidden" name="open_id" value="${esc(cr.open_id)}"><button class="ghost">${k(L, 'message_creator')}</button></form>` : '';
  const head = `<p><a href="/kol/identities/${col.creator_id}?shop=${col.shop_id}">${k(L,'idTitle')} →</a> ${topicButton(L,{kind:'deal',shop_id:col.shop_id,ref:String(col.id)})}</p><div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0 0 16px"><h1 style="margin:0"><a href="https://www.tiktok.com/@${encodeURIComponent(cr.handle)}" target="_blank" rel="noopener" style="color:inherit">${portrait(cr.handle,col.shop_id,{creator:col.creator_id,large:true})}@${esc(cr.handle)} ↗</a></h1><span class="pill">${esc(stageName(L, col.stage))}</span>${cr.open_id ? `<a href="/kol/market/creator/${encodeURIComponent(cr.open_id)}?shop=${col.shop_id}" style="font-size:14px">${k(L, 'creator_detail')}</a>${messageButton}` : ''}</div>`;
  const dl = (label: string, v: string) => `<div class="kv"><span class="muted">${label}</span><span>${v}</span></div>`;
  const fx = await usdIdr(c.env);
  const lastList=col.is_koc?null:approvals.find(a=>a.step==='list')??null;
  const summary = `<div class="card" id="proposal"><h3>${k(L, 'summary')}</h3>${col.stage!=='draft'?proposalBlock(L,lastList):''}${canFollow(u) && (!cr.owner_user_id || cr.owner_user_id===u.id || u.role!=='bd')?`<p><a href="/kol/follow/${col.shop_id}/${encodeURIComponent(cr.handle)}">${k(L,'fu_title')} →</a></p>`:''}${dl(k(L, 'shop'), esc(shop?.name ?? ''))}${dl(k(L, 'kind'), k(L, col.kind === 'live' ? 'kind_live' : 'kind_video'))}${dl(k(L, 'owner'), esc(names.get(col.bd_user_id ?? 0) ?? '—'))}${dl(k(L, 'followers'), cr.follower_count?.toLocaleString(numLocale()) ?? '—')}${dl(k(L, 'gmv30'), money(toIdrMinor(cr.gmv_minor, cr.gmv_currency, fx), 'IDR'))}${dl(k(L, 'quote'), money(col.quote_minor, col.currency))}${col.delivery_date ? dl(k(L, 'delivery_date'), esc(col.delivery_date)) : ''}
${col.stage === 'draft' && op ? `<form method="post" action="/kol/submit-list" style="margin-top:10px"><input type="hidden" name="ids" value="${col.id}">${col.is_koc?'':proposalEditor(L,lastList)}<button>${k(L, 'submit_list')}</button></form>` : ''}</div>`;

  const sc = (await latestScores(c.env, [col.creator_id])).get(col.creator_id);
  const archive=await archiveCard(c.env,L,u,col);
  const scoreBox = archive + (['draft', 'list_review', 'negotiating', 'contract_review'].includes(col.stage) || sc ? scoreCard(L, sc, `/kol/c/${col.id}/score`) : '');
  // 两栏：左边是要做的事（待审批、合同、付款、内容、回收），右边固定看概况、合同要点（只读时）、打分、审批和进度记录
  const {html:settlement,canReview}=await settlementSection(c.env,u,L,col,payments,changes,names);
  const guide=isKoc?'':journeyCard(L,u,col,{
    approvals,payments,versions,delivs:slots,plans,changes,recovery,owner:names.get(col.bd_user_id??0),
    settlement:!!settlement,archive:!!archive,repair:!!repair,
    activeProject:projects.some(p=>p.id===col.project_id&&p.status==='active'&&(p.shop_id===null||p.shop_id===col.shop_id)),
    noProjects:!projects.some(p=>p.status==='active'&&(p.shop_id===null||p.shop_id===col.shop_id)),
    contactHold:op&&['later','stop'].includes(cr.contact_state),hasAccount:op?!!cr.open_id:undefined,
    verifyAdjustment:canReview,
  });
  const notice=isKoc&&canFollow(u)?(await careMarks(c.env,u,col.shop_id,
    [{shop_id:col.shop_id,handle:cr.handle,creator_id:col.creator_id}])).marks.get(0):undefined;
  const initial=isKoc&&canFollow(u)?(await planScores(c.env,u,[{shop_id:col.shop_id,handle:cr.handle,bd_user_id:col.bd_user_id}],fx)).get(col.shop_id+':'+cr.handle):null;
  const main = `${initial?`<style>${scoreStyles}</style><section class="card">${initialScore(L,initial)}${careBadge(L,notice,true)}</section>`:''}${isKoc?nextStepBanner(L, col, approvals, payments, versions):''}${approveBox}${fieldsEditable ? contractCard : ''}${reviewCard}${payCard}${settlement}${inviteCard?`<div id="invite">${inviteCard}</div>`:''}${samplePlanCard}${contentCard}${recoverCard}${cancelBox}`;
  const contactCard = contactBox(L, col.id, cr, names);
  const aside = `${summary}${contactCard}${fieldsEditable ? '' : contractCard}${scoreBox}<div id="decisions">${approvalHistory}</div><div id="timeline">${timeline}</div>`;
  return c.html(page(u, L, '/kol', `@${cr.handle}`, `${subnav(L, '', menuFor(u))}${head}${guide}<div class="split"><div class="split-main">${main}</div><aside class="split-aside">${aside}</aside></div>`, flashOf(c)));
});

async function loadForOp(c: any) {
  const u = c.get('user')!;
  const col = await getCollab(c.env, Number(c.req.param('id')));
  if (!canView(u, col) || !canOperate(u, col.bd_user_id)) throw new KolError('没有权限操作这个合作');
  return { u, col };
}

// ---------- 达人广场 ----------
const GMV_RANGES = ['GMV_RANGE_0_100', 'GMV_RANGE_100_1000', 'GMV_RANGE_1000_10000', 'GMV_RANGE_10000_AND_ABOVE'];
kol.get('/market', async (c) => {
  // 新的筛选页条件更全，还能批量；旧链接直接转过去
  if (c.req.query('go') !== '1') return c.redirect(searchUrl('market',c.req.query()));
  const u = c.get('user')!;
  const L = c.get('lang');
  const shops = await visibleShops(c.env, u);
  const shopId = Number(c.req.query('shop') ?? shops[0]?.id ?? 0);
  const q = {
    keyword: (c.req.query('keyword') ?? '').trim(),
    fmin: c.req.query('fmin') ?? '',
    fmax: c.req.query('fmax') ?? '',
    gmv: c.req.query('gmv') ?? '',
    page: c.req.query('page') ?? '',
    sk: c.req.query('sk') ?? '',
  };
  const searched = c.req.query('go') === '1';
  let results = '';
  if (searched && shops.some((s) => s.id === shopId)) {
    try {
      const r = await searchMarketplace(
        c.env,
        shopId,
        { keyword: q.keyword || undefined, follower_ge: Number(q.fmin) || undefined, follower_le: Number(q.fmax) || undefined, gmv_ranges: GMV_RANGES.includes(q.gmv) ? [q.gmv] : undefined },
        q.page || undefined,
        q.sk || undefined,
      );
      const handles = r.creators.map((x) => x.username.toLowerCase());
      const have = new Set(
        handles.length
          ? (await allIn<{ handle: string }>(c.env.DB, handles, (ph) => `SELECT handle FROM creators WHERE handle IN (${ph})`)).map((x) => x.handle)
          : [],
      );
      const nextQs = new URLSearchParams({ shop: String(shopId), keyword: q.keyword, fmin: q.fmin, fmax: q.fmax, gmv: q.gmv, go: '1', page: r.next ?? '', sk: r.searchKey ?? '' });
      results = r.creators.length
        ? `<form method="post" action="/kol/market/add"><input type="hidden" name="shop_id" value="${shopId}"><table>
<tr><th></th><th>${k(L, 'handle')}</th><th>${k(L, 'followers')}</th><th>${k(L, 'gmv30')}</th><th>短视频 / 直播 GMV</th><th>${k(L, 'level')}</th><th>MCN</th></tr>
${r.creators
  .map((x) => {
    const h = x.username.toLowerCase();
    return `<tr><td>${have.has(h) ? `<span class="pill">${k(L, 'in_library')}</span>` : `<input type="checkbox" name="pick" value="${esc(x.username)}">`}</td>
<td>${portrait(x.username,shopId,{open:x.creator_open_id,url:x.avatar?.url})}${
      x.creator_open_id ? `<a href="/kol/market/creator/${encodeURIComponent(x.creator_open_id)}?shop=${shopId}"><b>@${esc(x.username)}</b></a>` : `<b>@${esc(x.username)}</b>`
    } <a href="https://www.tiktok.com/@${encodeURIComponent(x.username)}" target="_blank" rel="noopener" title="${esc(k(L, 'open_tiktok'))}" aria-label="TikTok">↗</a><div class="muted">${esc(x.nickname ?? '')}</div></td><td>${x.follower_count?.toLocaleString(numLocale()) ?? '—'}</td>
<td>${x.gmv ? `${esc(x.gmv.currency)} ${Number(x.gmv.amount).toLocaleString(numLocale())}` : '—'}</td>
<td>${x.video_gmv ? Number(x.video_gmv.amount).toLocaleString(numLocale()) : '—'} / ${x.live_gmv ? Number(x.live_gmv.amount).toLocaleString(numLocale()) : '—'}</td>
<td>${x.creator_profile?.creator_level ?? '—'}</td><td>${esc(x.creator_profile?.creator_bind_mcn_name ?? '')}</td></tr>`;
  })
  .join('')}</table><p><button>${k(L, 'add_selected')}</button>${r.next ? ` <a href="/kol/market?${nextQs}">${k(L, 'next_page')} →</a>` : ''}</p></form>`
        : `<p class="muted">${k(L, 'none')}</p>`;
    } catch (e) {
      results = `<div class="flash err">${esc((e as Error).message)}</div>`;
    }
  }
  const body = `${subnav(L, 'creators', menuFor(u))}<div class="card"><h2>${k(L, 'market_search')}</h2>
<form method="get" class="inline"><input type="hidden" name="go" value="1">
<label>${k(L, 'shop')}<select name="shop">${shops.map((s) => `<option value="${s.id}" ${s.id === shopId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
<label>${k(L, 'keyword')}<input name="keyword" value="${esc(q.keyword)}"></label>
<label>${k(L, 'followers_min')}<input name="fmin" type="number" min="0" value="${esc(q.fmin)}" style="width:110px"></label>
<label>${k(L, 'followers_max')}<input name="fmax" type="number" min="0" value="${esc(q.fmax)}" style="width:110px"></label>
<label>${k(L, 'gmv_range')}<select name="gmv"><option value="">—</option>${GMV_RANGES.map((g) => `<option value="${g}" ${g === q.gmv ? 'selected' : ''}>${g.replace('GMV_RANGE_', '').replace('_AND_ABOVE', '+').replace('_', '–')} USD</option>`).join('')}</select></label>
<button>${k(L, 'search')}</button></form>${results ? `<div style="margin-top:14px">${results}</div>` : ''}</div>`;
  return c.html(page(u, L, '/kol', k(L, 'market_search'), body, flashOf(c)));
});

kol.get('/market/creator/:openId', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const shops = await visibleShops(c.env, u);
  const shopId = Number(c.req.query('shop') ?? shops[0]?.id ?? 0);
  if (!shops.some((s) => s.id === shopId)) return back(c, '/kol/market', '没有这个店铺的权限', true);
  let x: any;
  try {
    x = await getMarketCreator(c.env, shopId, c.req.param('openId'));
  } catch (e) {
    return c.html(page(u, L, '/kol', k(L, 'creator_detail'), `<div class="card bad">${esc((e as Error).message)}</div><a href="javascript:history.back()">←</a>`));
  }
  if (!x?.username) return c.html(page(u, L, '/kol', k(L, 'creator_detail'), `<div class="card">${k(L, 'none')}</div>`));
  const handle = String(x.username).toLowerCase();
  const inLib = await c.env.DB.prepare('SELECT id FROM creators WHERE handle = ?').bind(handle).first<{ id: number }>();
  // 金额：印尼盾取整；原币另附一小行（非印尼盾保留 2 位小数）；达人没公开的显示灰色小字
  const fx = await usdIdr(c.env);
  const NA = Symbol('na');
  type V = string | typeof NA;
  const amt = (o: any): V => {
    if (o?.amount == null) return NA;
    const idr = Math.round(amountIdr(o, fx) ?? 0) * 100;
    const curr = String(o.currency ?? '');
    return `${money(idr, 'IDR')}${curr && curr !== 'IDR' ? `<small>${esc(curr)} ${Number(o.amount).toLocaleString(numLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</small>` : ''}`;
  };
  const num = (v: any): string => (v == null || v === '' ? '—' : Number(v).toLocaleString(numLocale()));
  const bp = (v: any): string => (v == null || v === '' ? '—' : `${(Number(v) / 100).toFixed(2)}%`);
  const pctOf = (v: number) => v; // 比例统一在 bars() 里按整组判断（全 ≤ 1 视为小数）
  const genderName = (g: string) => (({ male: ['男', 'Male', 'Pria'], female: ['女', 'Female', 'Wanita'], other: ['其他', 'Other', 'Lainnya'] }) as Record<string, string[]>)[g.toLowerCase()]?.[L === 'en' ? 1 : L === 'id' ? 2 : 0] ?? g;
  const bars = (raw: Array<{ k: string; v: number }>) => {
    const scale = raw.length && Math.max(...raw.map((e) => e.v)) <= 1.0001 ? 100 : 1;
    const items = raw.map((e) => ({ k: e.k, v: e.v * scale }));
    return items.length
      ? `<div class="bars">${items
          .sort((a, b) => b.v - a.v)
          .slice(0, 8)
          .map((e) => `<div><span>${esc(e.k)}</span><b>${e.v.toFixed(1)}%</b><div class="bar"><i style="width:${Math.min(e.v, 100).toFixed(1)}%"></i></div></div>`)
          .join('')}</div>`
      : '<p class="empty" style="text-align:left">—</p>';
  };
  const kvBars = (list: any[] | undefined, label: (s: string) => string = (s) => s) =>
    bars((list ?? []).map((e) => ({ k: label(String(e.key ?? e.name ?? e.range ?? e.location ?? e.gender ?? '')), v: pctOf(Number(e.value ?? e.percentage ?? 0)) })));
  const pr = x.product_original_price_range;
  const stat = ([l, v]: [string, V]) => `<div><div class="l">${esc(l)}</div><div class="v${v === NA ? ' na' : ''}">${v === NA ? esc(k(L, 'na_short')) : v}</div></div>`;
  const group = (title: string, items: Array<[string, V]>) => `<h3 style="margin:18px 0 0">${esc(title)}</h3><div class="stats">${items.map(stat).join('')}</div>`;
  const G = (zh: string, en: string, id: string) => (L === 'en' ? en : L === 'id' ? id : zh);
  const sales: Array<[string, V]> = [
    [k(L, 'gmv30'), amt(x.gmv)],
    [k(L, 'video_gmv'), amt(x.video_gmv)],
    [k(L, 'live_gmv'), amt(x.live_gmv)],
    [k(L, 'units_sold'), x.units_sold != null ? num(x.units_sold) : esc(x.units_sold_range?.formatted_range ?? '—')],
    [k(L, 'gpm'), amt(x.gpm)],
    [k(L, 'price_range'), pr ? `${esc(pr.currency)} ${Number(pr.minimum_amount).toFixed(2)}–${Number(pr.maximum_amount).toFixed(2)}` : '—'],
  ];
  const content: Array<[string, V]> = [
    [k(L, 'followers'), num(x.follower_count)],
    [k(L, 'ec_videos'), num(x.ec_video_count)],
    [k(L, 'avg_views'), num(x.avg_ec_video_play_count)],
    [k(L, 'engagement'), bp(x.ec_video_engagement_rate)],
    [k(L, 'ec_lives'), num(x.ec_live_count)],
    [k(L, 'avg_live_views'), num(x.avg_ec_live_view_count)],
  ];
  const coop: Array<[string, V]> = [
    [k(L, 'products_promoted'), num(x.promoted_product_num)],
    [k(L, 'brands'), num(x.brand_collaboration_count)],
    [k(L, 'post_rate'), bp(x.post_rate)], // 接口给的是万分比（8039 = 80.39%）
    [k(L, 'avg_commission'), x.avg_commission_rate != null ? bp(x.avg_commission_rate) : x.avg_commission_rate_range ? `${bp(x.avg_commission_rate_range.minimum_amount)}–${bp(x.avg_commission_rate_range.maximum_amount)}` : '—'],
    [k(L, 'level'), esc(x.creator_profile?.creator_level ?? '—')],
    [k(L, 'rating'), esc(x.rating ?? '—')],
    ['PPS', esc(x.pps ?? x.creator_profile?.pps_score ?? '—')],
  ];
  const bio = String(x.bio_description ?? '').trim();
  const body = `${subnav(L, 'creators', menuFor(u))}
<div class="card"><div style="display:flex;gap:18px;align-items:flex-start;flex-wrap:wrap">
${portrait(x.username,shopId,{open:x.creator_open_id,url:x.avatar?.url,large:true})}
<div style="flex:1;min-width:240px"><h1 style="margin:0 0 2px;font-size:26px">@${esc(x.username)}</h1>${x.nickname && String(x.nickname).toLowerCase() !== String(x.username).toLowerCase() ? `<div class="muted" style="font-size:14px">${esc(x.nickname)}</div>` : ''}
${bio ? `<div style="margin-top:10px;white-space:pre-line;font-size:13.5px;color:var(--text-body);line-height:1.55;max-width:560px">${esc(bio.replace(/\n{2,}/g, '\n'))}</div>` : ''}
<div class="meta" style="margin-top:10px"><a href="https://www.tiktok.com/@${encodeURIComponent(x.username)}" target="_blank" rel="noopener">${k(L, 'open_tiktok')} ↗</a>
${x.creator_profile?.creator_bind_mcn_name ? ` · MCN ${esc(x.creator_profile.creator_bind_mcn_name)}` : ''}${x.creator_profile?.has_collaborated ? ` · <span class="pill">${G('合作过', 'Worked with us', 'Pernah kerja sama')}</span>` : ''}</div></div>
<div style="display:flex;flex-direction:column;gap:8px;align-items:flex-end">${
    inLib
      ? `<span class="pill ok">${k(L, 'in_library')}</span>`
      : `<form method="post" action="/kol/market/add"><input type="hidden" name="shop_id" value="${shopId}"><input type="hidden" name="pick" value="${esc(x.username)}"><button>${k(L, 'add_selected')}</button></form>`
  }${
    u.role !== 'brand_manager'
      ? `<form method="post" action="/kol/inbox/open"><input type="hidden" name="shop_id" value="${shopId}"><input type="hidden" name="open_id" value="${esc(c.req.param('openId'))}"><button class="ghost">${k(L, 'message_creator')}</button></form>`
      : ''
  }</div></div></div>
<div class="card"><h2 style="margin-bottom:0">${k(L, 'last30')}</h2>
${group(G('带货成交', 'Sales', 'Penjualan'), sales)}${group(G('内容与粉丝', 'Content & audience', 'Konten & audiens'), content)}${group(G('合作表现', 'Collaboration', 'Kolaborasi'), coop)}</div>
<div class="card"><h2>${k(L, 'followers_by')}</h2><div class="grid" style="gap:28px"><div><h3>${k(L, 'gender')}</h3>${kvBars(x.follower_gender, genderName)}</div><div><h3>${k(L, 'age')}</h3>${kvBars(x.follower_age)}</div><div><h3>${k(L, 'location')}</h3>${kvBars(x.follower_location)}</div></div></div>
<div class="card"><div class="grid" style="gap:28px"><div><h2>${k(L, 'content_mix')}</h2>${bars((x.content_gmv_distribution ?? []).map((d: any) => ({ k: (({ video_gmv: G('短视频', 'Short video', 'Video'), live_gmv: G('直播', 'LIVE', 'LIVE'), showcase_gmv: G('橱窗', 'Showcase', 'Etalase'), product_card_gmv: G('商品卡', 'Product card', 'Kartu produk') }) as Record<string, string>)[String(d.content_type)] ?? String(d.content_type ?? ''), v: pctOf(Number(d.value ?? 0)) })))}</div>
<div><h2>${k(L, 'category_mix')}</h2>${bars((x.category_gmv_distribution ?? []).map((d: any) => ({ k: d.category_id === '-1' ? G('其他', 'Other', 'Lainnya') : String(d.category_id), v: pctOf(Number(d.value ?? 0)) })))}</div></div></div>
<p><a href="javascript:history.back()">← ${k(L, 'market_search')}</a></p>`;
  return c.html(page(u, L, '/kol', `@${x.username}`, body, flashOf(c)));
});

import { reviewer,reviewResult } from '../kol/result_windows';
import { resultsPanel } from './kol_results';
kol.get('/reviews/:id',async c=>{
  const u=c.get('user')!,L=c.get('lang');
  try {
    const panel=await resultsPanel(c.env,u,L,Number(c.req.param('id')),Number(c.req.query('day'))===7?7:30);
    return c.html(page(u,L,'/kol',k(L,'rv_title'),subnav(L,'roi',menuFor(u))+panel,flashOf(c)));
  } catch(e) {
    if(e instanceof KolError) return c.notFound();
    throw e;
  }
});
kol.post('/reviews/:id',async c=>{
  const id=Number(c.req.param('id')),path='/kol/reviews/'+id;
  const form=await c.req.parseBody();
  try {
    await reviewResult(c.env,c.get('user')!,id,Number(form.snapshot),String(form.choice??''),String(form.note??''));
    return back(c,path,k(c.get('lang'),'rv_saved'));
  } catch(e) {
    if(e instanceof KolError) return back(c,path,e.message,true);
    throw e;
  }
});

// ---------- 寄样（KOL-11） ----------
const SAMPLE_TABS: Record<string, { statuses?: string[]; label: KKey }> = {
  pending: { statuses: ['PENDING'], label: 'sm_pending' },
  to_ship: { statuses: ['AWAITING_SHIPMENT'], label: 'sm_to_ship' },
  shipped: { statuses: ['SHIPPED'], label: 'sm_shipped' },
  content: { statuses: ['CONTENT_PENDING'], label: 'sm_content' },
  missing: { label: 'sm_missing' },
  late: { label: 'sm_late' },
  done: { statuses: ['COMPLETED', 'OPS_COMPLETED'], label: 'sm_done' },
  closed: {
    statuses: ['REJECT_CANCELLED', 'OVERDUE_CANCELLED', 'UNFULFILL_CANCELLED', 'DEL_OPEN_COLLAB', 'SELLER_NOT_SHIP_CANCELLED', 'WITHDRAW_CANCELLED', 'UNFULFILLABLE_CANCELLED', 'OPS_CANCELLED', 'OPS_FAILED'],
    label: 'sm_closed',
  },
  all: { label: 'sm_all' },
};
// 仅一对一的状态使用本地化名称。取消、异常等多状态分组保留平台原因。
const sampleLabels = new Map<string,KKey>();
for(const {statuses,label} of Object.values(SAMPLE_TABS)){
  if(statuses?.length===1) sampleLabels.set(statuses[0],label);
}

// 审核页只代表一家店。跳转地址只取已验证的数字和固定标签。
function batchLink(shop:unknown,tab:'pending'|'shipped'='pending',page?:unknown){
  const s=typeof shop==='string'||typeof shop==='number'?String(shop):'';
  const id=/^[1-9]\d*$/.test(s)&&Number.isSafeInteger(Number(s))?'&shop='+s:'';
  const pg=typeof page==='string'&&/^[1-9]\d{0,5}$/.test(page)?'&pg='+page:'';
  return '/kol/work/batch?tab='+tab+id+pg;
}

kol.on('GET',['/samples','/work/samples','/work/batch'], async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const archive=c.req.path.endsWith('/work/samples');
  const listPath=archive?'/kol/work/samples':'/kol/work/batch';
  const asked=c.req.query('tab')==='stuck'?'missing':c.req.query('tab') ?? ''; // 旧书签「寄了样没出内容」
  const tab = Object.hasOwn(SAMPLE_TABS,asked) ? asked : archive?'all':'pending';
  const shops = await visibleShops(c.env, u);
  const rawShop=c.req.query('shop');
  const shop=Number(rawShop);
  const scopedShop=Number.isSafeInteger(shop) && shop>0 ? shop : archive?null:shops[0]?.id??null;
  if(!archive && rawShop!=null && (c.req.queries('shop')?.length!==1||
    !/^[1-9]\d*$/.test(rawShop)||!shops.some(s=>s.id===shop)))return c.notFound();
  const shopIds = shops.map(s=>s.id).filter(id=>scopedShop===null || id===scopedShop);
  if (!shopIds.length) return c.html(page(u, L, '/kol', k(L, 'samples'), `${subnav(L, 'samples', 0)}<div class="card">${k(L, 'none')}</div>`));
  const sample=scopedShop&&rawShop?c.req.query('sample'):undefined;
  const shopName=esc(shops.find(s=>s.id===scopedShop)?.name??'');
  const choose=archive?'':`<nav class="inline" aria-label="${k(L,'shop')}" data-batch-shops>
    ${shops.map(s=>`<a class="pill${s.id===scopedShop?' on':''}" href="${listPath}?tab=${tab}&amp;shop=${s.id}"${s.id===scopedShop?' aria-current="page"':''}>${esc(s.name)}</a>`).join('')}
    <a href="/kol/work/koc?store=${scopedShop}">KOC →</a></nav>`;
  const statuses=SAMPLE_TABS[tab].statuses;
  const cutoff=now()-POST_DAYS*86400;
  // 互斥的状态组允许分别按索引范围取页，包括少数超期样品；标签总数仍覆盖所有可见状态。
  const filters:{sql:string;args:(string|number)[]}[]=tab==='late'||tab==='missing'?lateFilters(tab,cutoff)
    :statuses?[{sql:`s.status IN (${statuses.map(()=>'?').join(',')})`,args:statuses}]:[{sql:'1',args:[]}];
  const clauses=filters.map(f=>sample?{sql:'s.id=? AND '+f.sql,args:[sample,...f.args]}:f);
  const hit=clauses.map(f=>'('+f.sql+')').join(' OR ');
  const scope=seesAllCollabs(u)?'':' AND '+sampleScope(await scopedSamples(c.env));
  const permitted=scope?[u.id,u.id,u.id]:[];
  const access=`s.shop_id IN (SELECT value FROM json_each(?)) AND s.source IN ('tiktok','manual')${scope}`;
  const allowed=[JSON.stringify(shopIds),...permitted];
  const requested=listPage(c.req.query(),Number.MAX_SAFE_INTEGER,50);
  // 全部记录首屏按时间归并各店铺两种来源的有序键，只读取本页正文。超过两店时
  // 改用上面的 JSON 列表，使 UNION ALL 每层最多四支，符合 D1 限制。每个分支都带相同的权限条件。
  const keys='SELECT s.shop_id,s.id,s.status_changed_at FROM kol_samples s';
  const parts=tab==='all' && !sample && shopIds.length<=2
    ?shopIds.flatMap(id=>['tiktok','manual'].map(source=>({
      sql:`${keys} INDEXED BY kol_sample_changed WHERE s.shop_id=? AND s.source=?${scope}`,
      args:[id,source,...permitted],
    })))
    :clauses.map(f=>({sql:`${keys} WHERE ${access} AND ${f.sql}`,args:[...allowed,...f.args]}));
  const result=await c.env.DB.prepare(`WITH totals AS MATERIALIZED (
    SELECT json_group_object(status,n) status_totals,COALESCE(SUM(hits),0) matched
    FROM (SELECT status,SUM(items) n,SUM(matching) hits
      FROM (SELECT s.status,COUNT(*) items,SUM(CASE WHEN ${hit} THEN 1 ELSE 0 END) matching
        FROM kol_samples s INDEXED BY kol_sample_grid WHERE ${access} GROUP BY s.shop_id,s.source,s.status)
      GROUP BY status)
  ), picked AS MATERIALIZED (
    ${parts.map(p=>p.sql).join(' UNION ALL ')}
    ORDER BY status_changed_at DESC,shop_id,id DESC
    LIMIT CASE WHEN (SELECT matched FROM totals)>0 THEN ? ELSE 0 END
    OFFSET MIN(?,(SELECT CAST(MAX(0,matched-1)/? AS INTEGER)*? FROM totals))
  )
  SELECT s.*,sh.name shop_name,cr.owner_user_id,${sampleBd} follow_id,t.matched,t.status_totals
    FROM totals t LEFT JOIN picked p ON 1
    LEFT JOIN kol_samples s ON s.shop_id=p.shop_id AND s.id=p.id
    LEFT JOIN shops sh ON sh.id=s.shop_id
    LEFT JOIN creators cr ON cr.id=COALESCE(s.creator_id,(SELECT id FROM creators WHERE handle=s.creator_username))
    ORDER BY p.status_changed_at DESC,p.shop_id,p.id DESC`)
    .bind(...clauses.flatMap(f=>f.args),...allowed,...parts.flatMap(p=>p.args),
      requested.per,requested.offset,requested.per,requested.per).all<any>();
  const total:number=result.results[0].matched;
  // 两类逾期分开计数。当前标签直接用列表总数，只补查另一类。
  const overdue=new Map<string,number>();
  if(!archive)await Promise.all((['missing','late'] as const).map(async key=>{
    if(key===tab&&!sample){overdue.set(key,total);return}
    const parts=lateFilters(key,cutoff);
    overdue.set(key,await c.env.DB.prepare(`SELECT COUNT(*) n FROM kol_samples s WHERE ${access} AND (${parts.map(f=>'('+f.sql+')').join(' OR ')})`)
      .bind(...allowed,...parts.flatMap(f=>f.args)).first<number>('n')??0);
  }));
  const counts=new Map(Object.entries<number>(JSON.parse(result.results[0].status_totals)));
  const paging=listPage(c.req.query(),total,requested.per);
  const nav=listPager(L,total,paging,n=>listLink(listPath,{...c.req.query(),tab,...(!archive?{shop:String(scopedShop)}:{})},n,['tab','sample','shop']));
  const rows=total?result.results:[];
  const tabCount = (key: string) => (SAMPLE_TABS[key].statuses ?? []).reduce((s, st) => s + (counts.get(st) ?? 0), 0);
  const tabTitle=(key:string)=>{
    const label=k(L,SAMPLE_TABS[key].label);
    // 单笔跳转时标签仍统计本店整组。两类逾期是跨状态的时限筛选，单独计数。
    if(!archive && key==='all')return label+' '+[...counts.values()].reduce((a,b)=>a+b,0);
    if(overdue.has(key))return label+' '+overdue.get(key);
    const n=tabCount(key);
    return n || (!archive && key===tab && SAMPLE_TABS[key].statuses) ? label+' '+n : label;
  };
  const tabs = Object.keys(SAMPLE_TABS)
    .map((key) => {
      return `<a href="${listPath}?tab=${key}${scopedShop?`&amp;shop=${scopedShop}`:''}" class="pill${key === tab ? ' on' : ''}"${key===tab?' aria-current="page"':''}>${tabTitle(key)}</a>`;
    })
    .join(' ');
  const names = await userNames(c.env);
  const days = (sec: number) => Math.floor((now() - sec) / 86400);
  const canWrite = !archive && u.role !== 'brand_manager';
  const notices=canFollow(u)&&rows.length?await careMarks(c.env,u,scopedShop??0,rows):null;
  const fx = await usdIdr(c.env);
  const grades=canWrite?await sampleScores(c.env,u,rows,fx):null;
  const reviewing=tab==='pending'&&canWrite&&isTZ(u),clock=now();
  const handlerChoices=reviewing?(u.role==='bd'?[{id:u.id,name:u.display_name}]:await careOwners(c.env,u,scopedShop!)):[];
  const evidence=canWrite&&isTZ(u)?await Promise.all(rows.map(r=>r.status==='PENDING'?batchStamp(r):'')):[];
  const lateTab=tab==='late'||tab==='missing',lates=lateTab&&rows.length?await lateInfo(c.env,rows):null;
  const lateCell=(r:any)=>{
    const x=lates?.get(r.shop_id+':'+r.id),d=(sec:number)=>Math.max(1,Math.ceil(sec/86400));
    if(!x)return '—';
    if(tab==='late')return `${x.due!=null&&x.posted!>x.due?k(L,'sm_late_days').replace('{n}',String(d(x.posted!-x.due))):k(L,'sm_late_check')}<div class="muted">${ts(x.posted)}</div>`;
    return x.due!=null&&x.due<clock?`${k(L,'sm_over_days').replace('{n}',String(d(clock-x.due)))}<div class="muted">${k(L,'deadline')} ${ts(x.due)}</div>`:'—';
  };
  const head = `<tr><th>${k(L, 'handle')}</th><th>${k(L, 'product')}</th><th>${k(L, 'followers')}</th><th>${k(L, 'gmv30')}</th><th>${k(L, 'fulfil_rate')}</th><th>${k(L, 'status')}</th><th>${tab === 'pending' ? k(L, 'deadline') : lateTab ? k(L, 'sm_overdue') : k(L, 'days_waiting')}</th><th></th></tr>`;
  const body = rows
    .map((r,i) => {
      const flag=careBadge(L,notices?.marks.get(i),reviewing);
      const handleCell = r.creator_username
        ? `<b>${portrait(r.creator_username,r.shop_id,{sample:r.id})}@${esc(r.creator_username)}</b> ${canFollow(u)?`<a href="/kol/follow/${r.shop_id}/${encodeURIComponent(r.creator_username)}">${k(L,'fu_title')}</a>`:''} <a href="https://www.tiktok.com/@${encodeURIComponent(r.creator_username)}" target="_blank" rel="noopener" aria-label="TikTok">↗</a>${r.creator_open_id ? ` <a href="/kol/market/creator/${encodeURIComponent(r.creator_open_id)}?shop=${r.shop_id}">${k(L, 'creator_detail')}</a>` : ''}`
        : '—';
      const actions =
        r.source === 'tiktok' && r.status === 'PENDING' && canWrite
          ? r.review_started!=null || r.reviewed_at!=null ? `<span class="bad">${k(L,'srCheck')}</span>
              ${r.review_started!=null?`<p>${k(L,r.review_intent==='reject'?'reject':'approve')} · ${ts(r.review_started)}</p>`:''}
              ${r.review_started!=null && canActAs(u,'supervisor') && r.review_started<=now()-sampleQuiet?`
              <form method="post" action="/kol/samples/${r.shop_id}/${encodeURIComponent(r.id)}/release">
                <input type="hidden" name="attempt" value="${esc(r.review_token)}">
                <label>${k(L,'srNote')}<input name="note" required maxlength="250"></label>
                <label><input type="checkbox" name="confirm" value="1" required> ${k(L,'srConfirm')}</label>
                <button class="ghost">${k(L,'srRelease')}</button></form>`:''}`
            : !isTZ(u)?`<span class="muted">${k(L,'tzSample')}</span>`
            : r.is_approvable === 0
            ? `<span class="bad">${k(L, 'not_approvable')}</span><div class="muted">${esc(r.disapprovable ?? '')}</div>`
            : `<form method="post" action="/kol/samples/${r.shop_id}/${encodeURIComponent(r.id)}/reject" class="inline"><input type="hidden" name="token" value="${esc(r.review_token??'')}"><input type="hidden" name="stamp" value="${esc(evidence[i])}"><select name="reason" required><option value="">${k(L, 'reject_reason')}</option>${REJECT_REASONS.map((x) => `<option value="${x}">${esc(k(L, ('rr_' + x) as any))}</option>`).join('')}</select><label><input type="checkbox" name="confirm" value="1" required> ${k(L,'confirm_tiktok')}</label><button class="ghost">${k(L, 'reject')}</button></form>`
          : r.source === 'manual' && ['SHIPPED', 'CONTENT_PENDING'].includes(r.status) && canWrite
            ? `<form method="post" action="/kol/samples/${r.shop_id}/${encodeURIComponent(r.id)}/manual" class="inline">${r.status==='SHIPPED'?receiveFields(L):''}<button class="ghost" name="status" value="${r.status === 'SHIPPED' ? 'CONTENT_PENDING' : 'COMPLETED'}">${k(L, r.status === 'SHIPPED' ? 'mark_received' : 'mark_completed')}</button></form>`
            : r.reject_reason
              ? esc(k(L, ('rr_' + r.reject_reason) as any))
              : '';
      const expired=r.approve_deadline!=null&&r.approve_deadline<=clock;
      const selectable=reviewing&&!expired&&r.source==='tiktok'&&r.status==='PENDING'
        && r.review_started==null && r.reviewed_at==null && r.is_approvable!==0;
      const pick = reviewing ? `<td class="ks-pick">${selectable ? `<label><input class="sp" type="checkbox" form="sampleApproval" aria-label="${esc(r.shop_name)} #${esc(r.id)}" name="ids" value="${r.shop_id}:${esc(r.id)}${r.review_token?`:${esc(r.review_token)}`:''}"></label>` : ''}</td>` : '';
      const wa=selectable?`<input type="hidden" form="sampleApproval" name="stamp:${r.shop_id}:${esc(r.id)}" value="${esc(evidence[i])}">`+bdField(L,handlerChoices,r.follow_id,r.shop_id+':'+r.id)+waFields(L,r.shop_id+':'+r.id):'';
      const kocLink=canFollow(u)?`<a href="/kol/koc/${r.shop_id}/${encodeURIComponent(r.id)}">${kocText(L,'title')} →</a>`:'';
      if(reviewing){
        const locked=r.review_started!=null||r.reviewed_at!=null;
        const decision=locked?actions:expired?`<span class="bad">${kocText(L,'expired')}</span>`:
          selectable?`<details><summary>${kocText(L,'reject')}</summary>${actions}</details>`:actions;
        return `<tr>${pick}
          <td class="ks-person"><div class="ks-primary">
            <a href="/kol/koc/${r.shop_id}/${encodeURIComponent(r.id)}">${r.creator_username?portrait(r.creator_username,r.shop_id,{sample:r.id})+'@'+esc(r.creator_username):'#'+esc(r.id)}</a>
            ${grades?initialScore(L,grades.get(scoreKey(r))):''}${flag}</div>
            ${!selectable&&r.follow_id?`<div class="muted">${k(L,'owner')} · ${esc(names.get(r.follow_id)??'')}</div>`:''}
            <details class="ks-profile"><summary>${k(L,'creator_detail')}</summary>
              ${handleCell}<div>${k(L,'followers')} ${r.follower_count?.toLocaleString(numLocale())??'—'}
              · ${k(L,'gmv30')} ${money(toIdrMinor(r.gmv_minor,r.gmv_currency,fx),'IDR')}
              · ${k(L,'fulfil_rate')} ${r.fulfillment_pct!=null?esc(r.fulfillment_pct)+'%':'—'}</div>
              ${esc(r.shop_name)} · #${esc(r.id)}</details>
          </td>
          <td class="ks-product"><div>${parcelPictures(r,46)}<span>${esc(r.product_title??r.product_id??'—')}
            <small>${esc(r.sku_name??'')} ${esc(r.sku_id??'')}</small></span></div></td>
          <td class="ks-due"><small>${k(L,'deadline')}</small>${ts(r.approve_deadline)}
            ${r.fulfillment_status?`<small>${esc(r.fulfillment_status)}</small>`:''}</td>
          <td class="ks-review">${decision}</td>
          <td class="ks-contact">${wa}</td></tr>`;
      }
      const label=sampleLabels.get(r.status);
      return `<tr><td>${handleCell}<div class="muted">${esc(r.shop_name)}${r.source === 'manual' ? ` · ${k(L, 'manual_tag')}` : ''}${r.owner_user_id ? ` · ${esc(names.get(r.owner_user_id) ?? '')}` : ''}</div>${grades?initialScore(L,grades.get(scoreKey(r))):''}${flag}${kocLink}</td>
<td>${parcelPictures(r,42)}${esc(r.product_title ?? '')}${r.sku_name ? `<div class="muted">${esc(r.sku_name)}</div>` : ''}${r.tracking_number ? `<div class="muted">${esc(r.courier ?? '')} ${esc(r.tracking_number)}</div>` : ''}</td>
<td>${r.follower_count?.toLocaleString(numLocale()) ?? '—'}</td><td>${money(toIdrMinor(r.gmv_minor, r.gmv_currency, fx), 'IDR')}</td><td>${r.fulfillment_pct ? `${esc(r.fulfillment_pct)}%` : '—'}</td>
<td><span class="pill long" title="${esc(r.status)}">${esc(label?k(L,label):r.status)}</span>${r.fulfillment_status ? `<div class="muted">${esc(r.fulfillment_status)}</div>` : ''}</td>
<td>${tab === 'pending' ? ts(r.approve_deadline) : lateTab ? lateCell(r) : days(r.status_changed_at)}</td><td>${actions}</td></tr>`;
    })
    .join('');
  const table = rows.length
    ? reviewing
      ? `<div class="ks-selection">
           <label><input type="checkbox" data-sample-all aria-label="${k(L,'klSelect')}"> ${k(L,'klSelect')}</label>
           <span aria-live="polite">${kocText(L,'selectHint')} <b data-picked>0</b></span>
           <a href="#sampleApproval">${k(L,'approve_samples')} ↓</a>
         </div>
         <details class="ks-help"><summary>${kocText(L,'waBatch')}</summary>
           <p>${kocText(L,'oneShop')}</p><p>${kocText(L,'waGuide')}</p></details>
         <table class="ks-approvals" aria-label="${shopName} · ${kocText(L,'batch')}"><tbody>${body}</tbody></table>${waControls}${batchControls}
         <form id="sampleApproval" method="post" action="/kol/samples/approve" data-review="TikTok · ${shopName}" data-review-items><input type="hidden" name="shop" value="${scopedShop}"><input type="hidden" name="pg" value="${paging.pg}"><p><b>${shopName}</b> · <label><input type="checkbox" name="confirm" value="1" required> ${k(L, 'confirm_tiktok')}</label> <button>${k(L, 'approve_samples')}</button></p></form>`
      : `<div class="tbl-scroll"><table style="min-width:840px" data-cards="samples">${head}${body}</table></div>`
    : `<p class="empty">${k(L, 'none')}</p>`;
  const shopOpts = shops.filter(s=>s.id===scopedShop).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  const manual = canWrite
    ? `<details class="card"><summary><b>${k(L, 'manual_sample')}</b></summary><form method="post" action="/kol/samples/manual" class="inline" style="margin-top:10px">
<label>${k(L, 'shop')}<select name="shop_id">${shopOpts}</select></label><label>${k(L, 'handle')}<input name="handle" required placeholder="@username"></label>
${scorePreview(L)}<label>${k(L, 'product')}<input name="product" required></label><label>${k(L, 'courier')}<input name="courier" placeholder="J&T / JNE / SiCepat"></label>
<label>${k(L, 'tracking')}<input name="tracking" required></label><label>${k(L, 'collab_no')}<input name="collab_id" type="number" min="1" style="width:90px"></label>
${parcelFields(L,'ship')}<label>${k(L, 'notes')}<input name="note"></label><button>${k(L, 'manual_sample')}</button></form></details>`
    : '';
  const syncBtn = !archive && (u.role === 'admin' || u.role === 'supervisor') ? `<form method="post" action="/kol/samples/sync" style="display:inline"><input type="hidden" name="shop" value="${scopedShop}"><button class="ghost" aria-label="${k(L,'sync_samples')}"><span class="ks-sync-full">${k(L,'sync_samples')}</span><span class="ks-sync-short">${actionText(L,'sync_now')}</span></button></form>` : '';
  const links=archive?tabs:`<button type="button" class="ks-toggle" hidden aria-expanded="false" aria-controls="ks-stage-options"
      aria-label="${kocText(L,'stage')} · ${tabTitle(tab)}">${tabTitle(tab)}</button>
    <nav class="ks-states" id="ks-stage-options" aria-label="${kocText(L,'stage')}">${tabs}</nav>${syncBtn}${stageControls}${await sampleSyncNote(c.env,L,scopedShop!)}`;
  return c.html(
    page(u, L, '/kol', k(L, archive?'wd_archive':tab==='pending'?'wd_bulkSamples':'samples'), `${subnav(L,archive?'samples':'batch',menuFor(u),scopedShop??undefined)}
      <style>${scoreStyles}${archive?'':batchCSS}</style><div class="card${archive?'':' ks-bulk'}">${choose}
      <div class="ks-tabs" style="line-height:2;margin-bottom:10px">${links}</div>${table}${nav}</div>${manual}`, flashOf(c)),
  );
});

kol.post('/samples/approve', async (c) => {
  const u = c.get('user')!;
  if (!isTZ(u)||u.role === 'brand_manager') return back(c, '/kol/samples', k(c.get('lang'),'tzSample'), true);
  const f = await c.req.parseBody({ all: true });
  const ret=batchLink(f.shop,'pending',f.pg);
  if (f.confirm !== '1') return back(c,ret,'请勾选确认',true);
  if(typeof f.shop!=='string'||!inShopScope(u.shop_scope,Number(f.shop))||
    !sameBatchShop(f))return back(c,ret,kocText(c.get('lang'),'mixedShops'),true);
  let batch:ReturnType<typeof checkApprovalBatch>;
  try {batch=checkApprovalBatch(f);}
  catch {return back(c,ret,kocText(c.get('lang'),'waInvalid'),true);}
  if(batch.some(x=>!inShopScope(u.shop_scope,x.shop))) return back(c,ret,kocText(c.get('lang'),'invalid'),true);
  let facts:Awaited<ReturnType<typeof batchReviewFacts>>;
  try {
    facts=await batchReviewFacts(c.env,u,Number(f.shop),batch.map(({id,token,shop})=>({id,token,stamp:f['stamp:'+shop+':'+id],bd:readBd(f['handler:'+shop+':'+id])})),true);
  } catch {return back(c,ret,kocText(c.get('lang'),'bdStale'),true);}
  let ok = 0;
  const errs: string[] = [];
  for (const {shop,id,token,contact} of batch) {
    try {
      await reviewSample(c.env,u,shop,id,true,null,token,facts.get(id)!,contact,facts.get(id)!.chosen!);
      ok++;
    } catch (e) {
      errs.push(`${id} · ${e instanceof KolError?e.message:kocText(c.get('lang'),'failed')}`);
    }
  }
  return back(c, ret, `已通过 ${ok} 个${errs.length ? `；失败 ${errs.length} 个：${errs.slice(0, 3).join('；')}` : ''}`, errs.length > 0 && ok === 0);
});

kol.post('/samples/:shop/:id/release', async (c) => {
  const f=await c.req.parseBody();
  if(f.confirm!=='1') return back(c,batchLink(c.req.param('shop')),'请勾选确认',true);
  try {
    await releaseReview(c.env,c.get('user')!,Number(c.req.param('shop')),c.req.param('id'),String(f.attempt??''),String(f.note??''));
    return back(c,batchLink(c.req.param('shop')),'已解锁，请重新核对再操作');
  } catch(e) { return back(c,batchLink(c.req.param('shop')),(e as Error).message,true); }
});

kol.post('/samples/:shop/:id/reject', async (c) => {
  const u = c.get('user')!;
  const shopId = Number(c.req.param('shop'));
  if (!isTZ(u)||u.role === 'brand_manager' || !inShopScope(u.shop_scope, shopId)) return back(c, batchLink(shopId), k(c.get('lang'),'tzSample'), true);
  const f = await c.req.parseBody({all:true});
  if(f.confirm!=='1'||typeof f.reason!=='string')return back(c,batchLink(shopId),'请勾选确认',true);
  try {
    const id=c.req.param('id'),token=String(f.token??'');
    const facts=await batchReviewFacts(c.env,u,shopId,[{id,token,stamp:f.stamp}],false);
    await reviewSample(c.env,u,shopId,id,false,f.reason as RejectReason,token,facts.get(id)!);
    return back(c, batchLink(shopId), '已拒绝');
  } catch (e) {
    return back(c, batchLink(shopId), (e as Error).message, true);
  }
});

kol.post('/samples/manual', async (c) => {
  const u = c.get('user')!;
  const f = await c.req.parseBody();
  const shopId = Number(f.shop_id);
  if (u.role === 'brand_manager' || !inShopScope(u.shop_scope, shopId)) return back(c, batchLink(shopId), '没有权限', true);
  try {
    const collabId = Number(f.collab_id) || null;
    if (collabId) {
      const col = await getCollab(c.env, collabId);
      if (!canView(u, col)) throw new KolError('没有这个合作的权限');
    }
    await recordManualSample(c.env, u, { ...parcelInput(f),shop_id: shopId, handle: String(f.handle ?? ''), product: String(f.product ?? ''), courier: String(f.courier ?? ''), tracking: String(f.tracking ?? ''), collab_id: collabId, note: String(f.note ?? '') });
    return back(c, batchLink(shopId,'shipped'), '已登记');
  } catch (e) {
    return back(c, batchLink(shopId), (e as Error).message, true);
  }
});

kol.post('/samples/:shop/:id/manual', async (c) => {
  const u = c.get('user')!;
  const shopId = Number(c.req.param('shop'));
  if (u.role === 'brand_manager' || !inShopScope(u.shop_scope, shopId)) return back(c, batchLink(shopId), '没有权限', true);
  const f = await c.req.parseBody();
  try {
    await setManualStatus(c.env, u, shopId, c.req.param('id'), f.status === 'COMPLETED' ? 'COMPLETED' : 'CONTENT_PENDING',receiptInput(f));
    return back(c, batchLink(shopId,'shipped'), '已更新');
  } catch (e) {
    return back(c, batchLink(shopId), (e as Error).message, true);
  }
});

kol.post('/samples/sync', async (c) => {
  const u = c.get('user')!;
  if (!(u.role === 'admin' || u.role === 'supervisor')) return back(c, '/kol/samples', '没有权限', true);
  const f=await c.req.parseBody();
  const shops=(await visibleShops(c.env,u)).filter(s=>String(s.id)===f.shop);
  if(shops.length!==1)return c.notFound();
  c.executionCtx.waitUntil(
    (async () => {
      for (const s of shops) await syncSamples(c.env, s.id, true, 25_000).catch(() => false);
    })(),
  );
  return back(c,batchLink(f.shop),'已开始同步，稍后刷新');
});

// ---------- 私信（KOL-10） ----------
function renderMsg(type: string, raw: string | null,shop:number) {
  let c: any = {};
  try {
    c = raw ? JSON.parse(raw) : {};
  } catch {
    c = { content: raw };
  }
  switch (type) {
    case 'TEXT':
    case 'NOTIFICATION':
    case 'SYSTEM':
      return `<div style="white-space:pre-wrap">${esc(c.content ?? '')}</div>`;
    case 'IMAGE':
    case 'EMOTICONS':
      return c.url ? `<img src="${esc(c.url)}" alt="" style="max-width:220px;max-height:220px;border-radius:6px" referrerpolicy="no-referrer">` : '[图片]';
    case 'PRODUCT_CARD':
      return `${productPicture(shop,c.product_id)}商品 / Produk ${esc(c.product_id ?? '')}`;
    case 'TARGET_COLLABORATION_CARD':
      return `🤝 定向邀约 / Undangan ${esc(c.invitation_group_id ?? c.target_collaboration_id ?? '')}`;
    case 'FREE_SAMPLE_CARD':
      return `📦 样品申请 / Sampel ${esc(c.apply_id ?? '')}`;
    case 'CRM_TEXT_WITH_IMAGE_CARD':
    case 'CRM_TEXT_WITH_PRODUCTS_CARD':
      return `<b>${esc(c.title ?? '')}</b><div style="white-space:pre-wrap">${esc(c.content ?? '')}</div>${c.url ? `<img src="${esc(c.url)}" style="max-width:200px" referrerpolicy="no-referrer">` : ''}`;
    default:
      return `<span class="muted">[${esc(type)}]</span>`;
  }
}

async function inboxOwners(env: Env, u: SessionUser, shop: number, ids: string[]) {
  const r = await env.DB.prepare(`SELECT cv.id AS cid,cr.id,cr.owner_user_id ${await inboxJoin(env)}
    JOIN shops s ON s.id=cv.shop_id AND s.status='active' WHERE cv.shop_id=? AND cv.id IN (SELECT value FROM json_each(?))
    AND (? OR cr.owner_user_id IS NULL OR cr.owner_user_id=?)`)
    .bind(shop, JSON.stringify(ids), Number(seesAllCollabs(u)), u.id).all<{cid:string; id:number|null; owner_user_id:number|null}>();
  return new Map(r.results.map(x => [x.cid,x.id ? x : null]));
}

async function canSeeConversation(env: Env, u: SessionUser, shopId: number, convId: string) {
  return canReadInbox(u) && inShopScope(u.shop_scope, shopId) && /^[\w-]{1,128}$/.test(convId)
    && (await inboxOwners(env, u, shopId, [convId])).has(convId);
}

kol.on('GET',['/inbox','/work/inbox'], async (c) => {
  const u = c.get('user')!;
  if (!canReadInbox(u)) return c.text('forbidden',403);
  c.header('Cache-Control','private, no-store');
  c.header('Referrer-Policy','no-referrer');
  const L = c.get('lang');
  const shops = await visibleShops(c.env, u);
  const shopId = Number(c.req.query('shop') ?? shops[0]?.id ?? 0);
  const status = (['UNREAD', 'UNREPLIED', 'ALL'].includes(c.req.query('status') ?? '') ? c.req.query('status') : 'UNREPLIED') as 'UNREAD' | 'UNREPLIED' | 'ALL';
  let listHtml = '';
  let syncHtml = '';
  let live: {unread:number;unreplied:number}|undefined; // 全店总数，只给能看全部会话的人
  if (shops.some((s) => s.id === shopId)) {
    const sync = await unreadSync(c.env, shopId);
    if (seesAllCollabs(u)) live = sync?.counts;
    syncHtml = `<p class="muted" role="status">${k(L,'inbox_sync')} · ${ts(sync?.at)}
      ${sync?.state === 'error' ? `<span class="bad">${k(L,'inbox_failed')}</span>` : sync?.state === 'running' ? k(L,'inbox_running') : ''}</p>`;
    try {
      const r = await listConversations(c.env, shopId, status, c.req.query('page') || undefined);
      const lib = await inboxOwners(c.env, u, shopId, r.list.map(x => x.id));
      const names = await userNames(c.env);
      const rows = r.list.filter(x => lib.has(x.id));
      const nextQs = new URLSearchParams({ shop: String(shopId), status, page: r.next ?? '' });
      listHtml = rows.length
        ? `<table>${rows
            .map((x) => {
              const cr = lib.get(x.id);
              return `<tr><td style="width:44px">${portrait(x.username,shopId,{url:x.avatar})}</td>
<td><a href="/kol/inbox/${shopId}/${encodeURIComponent(x.id)}"><b>@${esc(x.username ?? '')}</b></a> <a href="https://www.tiktok.com/@${encodeURIComponent(x.username ?? '')}" target="_blank" rel="noopener" aria-label="TikTok">↗</a>
${cr ? `<div class="muted">${k(L, 'in_library')}${cr.owner_user_id ? ` · ${esc(names.get(cr.owner_user_id) ?? '')}` : ''}</div>` : ''}</td>
<td>${x.unread_count ? `<span class="pill" style="background:var(--bad-bg)">${k(L, 'unread')} ${x.unread_count}</span>` : ''}</td></tr>`;
            })
            .join('')}</table>`
        : `<p class="empty">${k(L, 'none')}</p>`;
      if (r.next) listHtml += `<p><a href="/kol/inbox?${esc(nextQs.toString())}">${k(L, 'more')} →</a></p>`;
    } catch {
      listHtml = `<div class="flash err">${k(L,'inbox_live_err')}</div>`;
    }
  }
  const tabs = (['UNREPLIED', 'UNREAD', 'ALL'] as const)
    .map((st) => `<a class="pill${st === status ? ' on' : ''}" href="/kol/inbox?shop=${shopId}&status=${st}">${k(L, st === 'UNREAD' ? 'unread' : st === 'UNREPLIED' ? 'unreplied' : 'all_conv')}${st === 'UNREAD' && live?.unread ? ` ${live.unread}` : st === 'UNREPLIED' && live?.unreplied ? ` ${live.unreplied}` : ''}</a>`)
    .join(' ');
  const shopSel = shops.length > 1 ? shops.map((s) => `<a class="pill${s.id === shopId ? ' on' : ''}" href="/kol/inbox?shop=${s.id}&status=${status}">${esc(s.name)}</a>`).join(' ') + ' · ' : '';
  return c.html(page(u, L, '/kol', k(L, 'inbox'), `${subnav(L, 'inbox', menuFor(u))}<div class="card"><div style="line-height:2;margin-bottom:8px">${shopSel}${tabs} <a class="pill" href="/kol/inbox/triage?shop=${shopId}">${k(L, 'triage')}</a></div>${syncHtml}${listHtml}</div>`, flashOf(c)));
});

function normHandleSafe(h: unknown) {
  return h ? String(h).trim().replace(/^@/, '').toLowerCase() : null;
}

// 待回复整理：只读拉最近消息（不调 markRead），关键词分类 + 等待时长排序，不用 AI
const TRIAGE_TAGS: Array<[string, RegExp]> = [
  ['complaint', /di ?tolak|ditolak|nolak|kocak|kecewa|komplain|complain|rusak|bocor|pecah|palsu|refund|retur|tidak sesuai|ga sesuai|gak sesuai|kurang|salah kirim|tolong dong|kok belum/i],
  ['shipping', /resi|paket|pengiriman|ongkir|kurir|belum (sampai|datang|nyampe|diterima|terima)|sudah (sampai|diterima|terima)|alamat/i],
  ['sample', /sampel|sample|sempel|kirimin|kirim(kan)? produk|free produk|produk gratis|boleh minta|mau coba/i],
  ['deal', /rate ?card|ratecard|harga|fee|biaya|tarif|kerja ?sama|kolab|collab|endorse|paid|berbayar|budget|price|slot/i],
  ['commission', /komisi|commission|persen|%/i],
  ['content', /video|posting|upload|konten|content|draft|link|live|spill/i],
];
const TAG_ORDER = ['complaint', 'shipping', 'sample', 'deal', 'commission', 'content', 'other'];

// 平台自动提示（如 im_threshold_seller_five_before_respond_taco），不是达人说的话
function isSystemMsg(type: string, raw: string | null) {
  if (type === 'SYSTEM' || type === 'NOTIFICATION') return true;
  return /^im_[a-z0-9_]+$/i.test(msgPlain(type, raw).trim());
}

function msgPlain(type: string, raw: string | null): string {
  let c: any = {};
  try {
    c = raw ? JSON.parse(raw) : {};
  } catch {
    c = { content: raw };
  }
  if (type === 'FREE_SAMPLE_CARD') return '📦 样品申请卡';
  if (type === 'IMAGE' || type === 'EMOTICONS') return '[图片]';
  if (type === 'PRODUCT_CARD') return '🛍 商品卡';
  if (type === 'TARGET_COLLABORATION_CARD') return '🤝 邀约卡';
  return String(c.content ?? c.title ?? `[${type}]`);
}

kol.on('GET',['/inbox/triage','/work/triage'], async (c) => {
  const u = c.get('user')!;
  if (!canReadInbox(u)) return c.text('forbidden',403);
  c.header('Cache-Control','private, no-store');
  c.header('Referrer-Policy','no-referrer');
  const L = c.get('lang');
  const shops = await visibleShops(c.env, u);
  const shopId = Number(c.req.query('shop') ?? shops[0]?.id ?? 0);
  const nav = subnav(L, 'inbox', menuFor(u));
  if (!shops.some((s) => s.id === shopId)) return c.html(page(u, L, '/kol', k(L, 'triage'), `${nav}<div class="card">${k(L, 'none')}</div>`));
  let err = '';
  let nextPage: string | undefined;
  const convs: any[] = [];
  let lib = new Map<string, {owner_user_id:number|null}|null>();
  try {
    // 一次处理一页（最多 50 个会话），避免请求超时；并发 8 个拉消息（GET，不标已读）
    const r = await listConversations(c.env, shopId, 'UNREPLIED', c.req.query('page') || undefined);
    lib = await inboxOwners(c.env, u, shopId, r.list.map(x => x.id));
    convs.push(...r.list.filter(x => lib.has(x.id)));
    nextPage = r.next;
    const ids = convs.map((x) => String(x.id ?? x.conversation_id));
    for (let i = 0; i < ids.length; i += 8) {
      await Promise.all(ids.slice(i, i + 8).map((id) => fetchMessages(c.env, shopId, id).catch(() => null)));
    }
  } catch {
    err = k(L,'inbox_live_err');
  }
  const recent = convs.length ? await c.env.DB.batch(convs.map(x => c.env.DB.prepare(
    'SELECT type, content, from_creator, create_time FROM kol_messages WHERE shop_id=? AND conversation_id=? ORDER BY create_time DESC LIMIT 20'
  ).bind(shopId, x.id))) : [];
  const names = await userNames(c.env);
  const nowS = now();
  const rows: Array<{ id: string; h: string; cr: any; unread: number; text: string; tags: string[]; rank: number; wait: number; n: number }> = [];
  for (const [index, cv] of convs.entries()) {
    const id = cv.id;
    const h = normHandleSafe(cv.username) ?? '';
    const cr = lib.get(id);
    const msgs = (recent[index].results as any[]).filter(m => !isSystemMsg(m.type, m.content));
    // 我方最后一条之后、达人发来的消息
    const waiting = [];
    for (const m of msgs) {
      if (!m.from_creator) break;
      waiting.push(m);
    }
    const pool = waiting.length ? waiting : msgs.filter((m) => m.from_creator).slice(0, 3);
    const text = pool.map((m) => msgPlain(m.type, m.content)).reverse().join(' / ');
    const tags = TRIAGE_TAGS.filter(([, re]) => re.test(text)).map(([t]) => t);
    if (pool.some((m) => m.type === 'FREE_SAMPLE_CARD') && !tags.includes('sample')) tags.push('sample');
    if (!tags.length) tags.push('other');
    const firstWait = Math.min(nowS, ...pool.map((m) => Number(m.create_time) || nowS));
    rows.push({ id, h, cr, unread: cv.unread_count ?? 0, text, tags, rank: Math.min(...tags.map((t) => TAG_ORDER.indexOf(t))), wait: nowS - firstWait, n: waiting.length });
  }
  rows.sort((a, b) => a.rank - b.rank || b.wait - a.wait);
  const dur = (sec: number) => (sec >= 86400 ? `${Math.floor(sec / 86400)} 天` : sec >= 3600 ? `${Math.floor(sec / 3600)} 小时` : `${Math.max(1, Math.floor(sec / 60))} 分钟`);
  const counts = TAG_ORDER.map((t) => [t, rows.filter((r) => r.tags.includes(t)).length] as const).filter(([, n]) => n);
  const shopSel = shops.map((s) => `<a class="pill${s.id === shopId ? ' on' : ''}" href="/kol/inbox/triage?shop=${s.id}">${esc(s.name)}</a>`).join(' ');
  const table = rows.length
    ? `<table><tr><th>${k(L, 'triage_tag')}</th><th>${k(L, 'handle')}</th><th>${k(L, 'triage_last')}</th><th>${k(L, 'triage_wait')}</th></tr>${rows
        .map(
          (r) => `<tr><td>${r.tags.map((t) => `<span class="pill"${t === 'complaint' ? ' style="background:var(--bad-bg)"' : ''}>${k(L, ('tag_' + t) as any)}</span>`).join(' ')}</td>
<td><b>${portrait(r.h,shopId)}@${esc(r.h)}</b> <a href="https://www.tiktok.com/@${encodeURIComponent(r.h)}" target="_blank" rel="noopener" aria-label="TikTok">↗</a>${r.cr ? `<div class="muted">${k(L, 'in_library')}${r.cr.owner_user_id ? ` · ${esc(names.get(r.cr.owner_user_id) ?? '')}` : ''}</div>` : ''}</td>
<td style="max-width:520px">${esc(r.text.slice(0, 280)) || '<span class="muted">—</span>'}${r.n > 1 ? ` <span class="muted">(${r.n})</span>` : ''}<div><a href="/kol/inbox/${shopId}/${encodeURIComponent(r.id)}">${k(L, 'reply_open')}</a></div></td>
<td${r.wait > 86400 ? ' class="bad"' : ''}>${dur(r.wait)}</td></tr>`,
        )
        .join('')}</table>`
    : `<p class="empty">${k(L, 'none')}</p>`;
  return c.html(
    page(
      u,
      L,
      '/kol',
      k(L, 'triage'),
      `${nav}<div class="card"><div style="line-height:2;margin-bottom:8px">${shopSel} · ${(['UNREPLIED', 'UNREAD', 'ALL'] as const).map((st) => `<a class="pill" href="/kol/inbox?shop=${shopId}&status=${st}">${k(L, st === 'UNREAD' ? 'unread' : st === 'UNREPLIED' ? 'unreplied' : 'all_conv')}</a>`).join(' ')} <span class="pill on">${k(L, 'triage')}</span></div><p class="muted">${k(L, 'triage_hint')}</p>
${err ? `<div class="flash err">${esc(err)}</div>` : ''}<p>${counts.map(([t, n]) => `<span class="pill">${k(L, ('tag_' + t) as any)} ${n}</span>`).join(' ')}</p>${table}${nextPage ? `<p><a href="/kol/inbox/triage?shop=${shopId}&page=${encodeURIComponent(nextPage)}">${k(L, 'more')} →</a></p>` : ''}</div>`,
    ),
  );
});

kol.get('/inbox/:shop/:id', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const shopId = Number(c.req.param('shop'));
  const convId = c.req.param('id');
  if (!(await canSeeConversation(c.env, u, shopId, convId))) return c.text('forbidden', 403);
  let next: string | undefined;
  let err = '';
  try {
    // 查看和翻页只同步消息，不能通过 GET 请求修改平台已读状态。
    const r = await fetchMessages(c.env, shopId, convId, c.req.query('page') || undefined);
    next = r.next;
  } catch {
    err = k(L,'inbox_live_err');
  }
  c.header('Cache-Control','private, no-store');
  c.header('Referrer-Policy','no-referrer');
  const conv = await c.env.DB.prepare('SELECT * FROM kol_conversations WHERE shop_id = ? AND id = ?').bind(shopId, convId).first<any>();
  const msgs = (
    await c.env.DB.prepare(`SELECT * FROM kol_messages WHERE shop_id = ? AND conversation_id = ? ORDER BY IFNULL(create_time, 0) DESC LIMIT 200`).bind(shopId, convId).all<any>()
  ).results.reverse();
  const names = await userNames(c.env);
  const tpl = ((await c.env.DB.prepare(`SELECT value FROM settings WHERE key = 'kol_msg_templates'`).first<{ value: string }>())?.value ?? '')
    .split('\n')
    .map((l) => l.split('|'))
    .filter((p) => p.length >= 2 && p[1].trim());
  const bubbles = msgs
    .map((m) => {
      const mine = !m.from_creator;
      return `<div style="display:flex;justify-content:${mine ? 'flex-end' : 'flex-start'};margin:6px 0"><div style="max-width:72%;padding:8px 12px;border-radius:12px;background:${mine ? 'var(--sel)' : 'var(--track)'}">
${renderMsg(m.type, m.content,shopId)}<div class="muted" style="font-size:11px;margin-top:2px">${mine ? esc(m.sent_by ? names.get(m.sent_by) ?? k(L, 'from_us') : k(L, 'from_us')) : k(L, 'from_creator')} · ${ts(m.create_time)}</div></div></div>`;
    })
    .join('');
  const canSend = u.role !== 'brand_manager';
  const form = canSend
    ? `<form method="post" action="/kol/inbox/${shopId}/${encodeURIComponent(convId)}/send" style="margin-top:12px">
${tpl.length ? `<label class="muted">${k(L, 'templates')} <select onchange="if(this.value){this.form.value.value=this.value;this.form.type.value='TEXT'}"><option value="">—</option>${tpl.map((p) => `<option value="${esc(p.slice(1).join('|').replace(/\\n/g, '\n'))}">${esc(p[0])}</option>`).join('')}</select></label>` : ''}
<div style="display:flex;gap:8px;align-items:flex-start;margin-top:6px"><select name="type"><option value="TEXT">${k(L, 'msg_text')}</option><option value="PRODUCT_CARD">${k(L, 'msg_product')}</option><option value="TARGET_COLLABORATION_CARD">${k(L, 'msg_invite')}</option><option value="FREE_SAMPLE_CARD">${k(L, 'msg_sample')}</option></select>
<textarea name="value" required maxlength="2000" style="min-height:70px;flex:1"></textarea><button>${k(L, 'send')}</button></div></form>`
    : '';
  const read=conv?.unread_count>0 && !err && !c.req.query('page') ? `<form method="post" class="inline"
    action="/kol/inbox/${shopId}/${encodeURIComponent(convId)}/read">
    <input type="hidden" name="version" value="${esc(readVersion(conv))}">
    <button name="confirm" value="1" class="ghost">${k(L,'inbox_mark')} (${esc(conv.unread_count)})</button>
    <span class="muted">${k(L,'inbox_mark_note')}</span></form>`:'';
  const handle = conv?.username ?? '';
  const body = `${subnav(L, 'inbox', menuFor(u))}<div class="card">${read}<h2>${portrait(handle,shopId,{url:conv?.avatar,large:true})}@${esc(handle)} <a href="https://www.tiktok.com/@${encodeURIComponent(handle)}" target="_blank" rel="noopener" style="font-weight:400;font-size:14px">${k(L, 'open_tiktok')} ↗</a></h2>
${err ? `<div class="flash err">${esc(err)}</div>` : ''}${next ? `<p><a href="/kol/inbox/${shopId}/${encodeURIComponent(convId)}?page=${encodeURIComponent(next)}">↑ ${k(L, 'earlier')}</a></p>` : ''}
${canFollow(u)&&handle?`<p><a href="/kol/follow/${shopId}/${encodeURIComponent(handle)}">${k(L,'fu_title')} →</a></p>`:''}
<div style="max-height:60vh;overflow:auto" id="msgs">${bubbles || `<p class="muted">${k(L, 'none')}</p>`}</div>${form}</div>
<script>var m=document.getElementById('msgs');m.scrollTop=m.scrollHeight</script>`;
  return c.html(page(u, L, '/kol', `@${handle}`, body, flashOf(c)));
});

kol.post('/inbox/:shop/:id/read', async (c) => {
  const u=c.get('user')!, shopId=Number(c.req.param('shop')), id=c.req.param('id');
  const path=`/kol/inbox/${shopId}/${encodeURIComponent(id)}`;
  const f=await c.req.parseBody();
  if(f.confirm!=='1') return back(c,path,'请勾选确认',true);
  if(!await canSeeConversation(c.env,u,shopId,id)) return c.text('forbidden',403);
  try {
    await markRead(c.env,shopId,id,String(f.version??''));
    await audit(c.env,{actor_type:'user',actor_id:u.id,action:'kol.inbox.read',target:id,shop_id:shopId});
    return back(c,path,'已标记为已读');
  } catch(e) {
    return back(c,path,e instanceof KolError?e.message:'未能确认已读结果，请同步后核对',true);
  }
});

kol.post('/inbox/:shop/:id/send', async (c) => {
  const u = c.get('user')!;
  const shopId = Number(c.req.param('shop'));
  const convId = c.req.param('id');
  const path = `/kol/inbox/${shopId}/${encodeURIComponent(convId)}`;
  if (u.role === 'brand_manager' || !(await canSeeConversation(c.env, u, shopId, convId))) return back(c, path, '没有权限', true);
  const f = await c.req.parseBody();
  const type = (['TEXT', 'PRODUCT_CARD', 'TARGET_COLLABORATION_CARD', 'FREE_SAMPLE_CARD'].includes(String(f.type)) ? String(f.type) : 'TEXT') as MsgType;
  try {
    await sendMessage(c.env, u, shopId, convId, type, String(f.value ?? ''));
    return c.redirect(path);
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.post('/inbox/open', async (c) => {
  const u = c.get('user')!;
  const f = await c.req.parseBody();
  const shopId = Number(f.shop_id);
  if (u.role === 'brand_manager' || !inShopScope(u.shop_scope, shopId)) return back(c, '/kol/inbox', '没有权限', true);
  const valid = await checkRecipient(c.env,shopId,String(f.open_id??'').trim(),undefined,u).then(()=>true,()=>false);
  if (!valid) return back(c,'/kol/inbox','联系受限或身份待核实',true);
  try {
    const oid = String(f.open_id ?? '').trim();
    if (!oid || (!seesAllCollabs(u) && await c.env.DB.prepare('SELECT 1 FROM creators WHERE open_id=? AND owner_user_id IS NOT NULL AND owner_user_id<>?').bind(oid,u.id).first())) {
      return back(c, '/kol/inbox', '没有权限', true);
    }
    const id = await openConversation(c.env, shopId, oid);
    return c.redirect(`/kol/inbox/${shopId}/${encodeURIComponent(id)}`);
  } catch (e) {
    return back(c, '/kol/inbox', (e as Error).message, true);
  }
});

// ---------- AI 打分 ----------
kol.post('/creators/:id/score', async (c) => {
  const u = c.get('user')!;
  try {
    await scoreCreator(c.env, u, Number(c.req.param('id')), null);
    return back(c, '/kol/creators', '已处理');
  } catch (e) {
    return back(c, '/kol/creators', (e as Error).message, true);
  }
});

kol.post('/c/:id/score', async (c) => {
  const u = c.get('user')!;
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const col = await getCollab(c.env, Number(c.req.param('id')));
    if (!canView(u, col)) throw new KolError('没有这个合作的权限');
    await scoreCreator(c.env, u, col.creator_id, col.id);
    return back(c, path, '已处理');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

// 批量打分：逐个调用，边打边输出进度，避免超时
kol.post('/score-batch', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const f = await c.req.parseBody({ all: true });
  const ids = ([] as unknown[]).concat(f.ids ?? []).map(Number).filter(Boolean).slice(0, 20);
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter();
  const enc = new TextEncoder();
  const work = (async () => {
    await w.write(enc.encode(`<!doctype html><html><head><meta charset="utf-8">${reportTheme}</head><body style="font:15px sans-serif;padding:40px"><p>${esc(k(L, 'scoring'))}</p>`));
    let ok = 0;
    let lastErr = '';
    for (const id of ids) {
      try {
        const r = await scoreCreator(c.env, u, id, null);
        ok++;
        await w.write(enc.encode(`<div>#${id} → ${r.total ?? '—'}</div>`));
      } catch (e) {
        lastErr = (e as Error).message;
        await w.write(enc.encode(`<div style="color:var(--bad)">#${id} ✗ ${esc(lastErr)}</div>`));
        if (/HTTP 4\d\d|Key|数据分级/.test(lastErr)) break; // 配置问题不再继续
      }
    }
    const msg = ok ? `已通过 ${ok} 个` : lastErr || '已处理';
    await w.write(enc.encode(`<script>setTimeout(()=>location.replace(${JSON.stringify(`/kol/creators?m=${encodeURIComponent(ok ? `已打分 ${ok} 个` : msg)}${ok ? '' : '&err=1'}`)}),1200)</script></body></html>`));
    await w.close().catch(() => {});
  })();
  c.executionCtx.waitUntil(work);
  return new Response(readable, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
});

kol.post('/market/add', async (c) => {
  const u = c.get('user')!;
  const f = await c.req.parseBody({ all: true });
  const picks = ([] as unknown[]).concat(f.pick ?? []).slice(0, 20);
  const shopId = Number(f.shop_id);
  if (!inShopScope(u.shop_scope, shopId)) return back(c, '/kol/market', '没有这个店铺的权限', true);
  let n = 0;
  for (const p of picks) {
    try {
      const r = await upsertCreator(c.env, u, { handle: String(p), source: 'marketplace' });
      // 档案数据由服务端重新从达人广场取，不用页面传来的数据
      await enrichOrQueue(c.env, shopId, r.id).catch(() => 'missing');
      if (r.created) n++;
    } catch {
      /* 单条失败跳过 */
    }
  }
  return back(c, '/kol/creators', `已加入 ${n} 个达人`);
});

kol.post('/creators/:id/enrich', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const shop = (await visibleShops(c.env, u))[0];
  if (!shop) return back(c, '/kol/creators', '没有可用店铺', true);
  try {
    const r = await enrichOrQueue(c.env, shop.id, Number(c.req.param('id')));
    if (r === 'queued') return back(c, '/kol/creators', k(L, 'enrich_queued'));
    return back(c, '/kol/creators', k(L, r === 'found' ? 'enriched' : 'not_in_market'), r !== 'found');
  } catch (e) {
    return back(c, '/kol/creators', (e as Error).message, true);
  }
});

kol.post('/c/:id/invite', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    const f = await c.req.parseBody();
    if (f.confirm !== '1') throw new KolError('请勾选确认');
    const r = await sendTargetInvite(c.env, u, col.id, String(f.message ?? '').trim().slice(0, 500),String(f.reviewed??''));
    return back(c, path, `已发出定向邀约 ${r.id}${r.conflicts ? `，${r.conflicts} 个商品有冲突` : ''}`);
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.post('/c/:id/precheck/:vid', async (c) => {
  const u = c.get('user')!;
  const path = `/kol/c/${c.req.param('id')}#content`;
  const col = await getCollab(c.env, Number(c.req.param('id')));
  if (!col || !canView(u, col) || !seesPrecheck(u)) return back(c, path, '没有权限', true);
  const v = await c.env.DB.prepare(`SELECT id FROM kol_versions WHERE id = ? AND collab_id = ? AND kind = 'script'`).bind(Number(c.req.param('vid')), col.id).first<{ id: number }>();
  if (!v) return back(c, path, '找不到这一版脚本', true);
  await runScriptPrecheck(c.env, v.id, u.id);
  return back(c, path, 'AI 初审已更新');
});

kol.post('/c/:id/version', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    const f = await c.req.parseBody();
    const kind = ['brief', 'script', 'draft'].includes(String(f.kind)) ? (String(f.kind) as 'brief' | 'script' | 'draft') : null;
    if (!kind) throw new KolError('类型不对');
    const link = String(f.link ?? '').trim();
    if (link && !/^https?:\/\//i.test(link)) throw new KolError('链接要以 http 开头');
    let fileKey: string | null = null;
    const file = f.file as File;
    if (file instanceof File && file.size) {
      if (file.size > 100 * 1024 * 1024) throw new KolError('文件不能超过 100MB，视频请用链接');
      const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-80);
      fileKey = `kol/${col.id}/${kind}-${crypto.randomUUID()}-${safe}`;
      await c.env.RAW.put(fileKey, file.stream(), { httpMetadata: { contentType: file.type || 'application/octet-stream' } });
    }
    const r = await submitVersion(c.env, u, col, kind, {
      delivery_seq:Number(f.delivery_seq)||null, previous_id:f.previous_id==null?undefined:Number(f.previous_id), body: String(f.body ?? '').trim() || null, link: link || null, file_key: fileKey });
    // 脚本提交后后台跑 AI 初审（KOL-13），结果给审批人参考
    if (kind === 'script') c.executionCtx.waitUntil(runScriptPrecheck(c.env, r.id, u.id).catch(() => null));
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: `kol.version.${kind}`, target: String(col.id), shop_id: col.shop_id, after: { version: r.version } });
    return back(c, path, `已提交第 ${r.version} 版`);
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.get('/c/:id/vfile/:vid', async (c) => {
  const u = c.get('user')!;
  const col = await getCollab(c.env, Number(c.req.param('id'))).catch(() => null);
  if (!col || !canView(u, col)) return c.text('forbidden', 403);
  const v = await c.env.DB.prepare('SELECT file_key FROM kol_versions WHERE id = ? AND collab_id = ?').bind(Number(c.req.param('vid')), col.id).first<{ file_key: string | null }>();
  if (!v?.file_key) return c.notFound();
  const obj = await c.env.RAW.get(v.file_key);
  if (!obj) return c.notFound();
  return new Response(obj.body, {
    headers: { ...previewHeaders(obj.httpMetadata?.contentType, v.file_key.split('/').pop() ?? 'file'), 'cache-control': 'private, no-store' },
  });
});

kol.post('/c/:id/publish', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    const f = await c.req.parseBody();
    await publish(c.env, u, col, {
      claim:String(f.claim??''),published_at:String(f.published_at??''),authorization_ref:String(f.authorization_ref??''),
      product_id:String(f.product_id??''),draft_id:Number(f.draft_id)||undefined,script_id:Number(f.script_id)||undefined,
      revision:String(f.delivery_revision??''), deliverable_id: Number(f.deliverable_id) || null, url: String(f.url ?? ''), ad_code: String(f.ad_code ?? ''), matches_draft: f.matches_draft === '1', product_ok: f.product_ok === '1' });
    const live = col.kind === 'live';
    return back(c, path, live ? '已登记发布，等审核人核对' : '已登记发布，等审核人核对；曲线追踪已开始');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.post('/c/:id/request-check', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    await requestPublishCheck(c.env, u, col);
    return back(c, path, '已提交发布核对');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.post('/c/:id/purpose', async (c) => {
  const path = `/kol/c/${c.req.param('id')}#recover`;
  try {
    const { u, col } = await loadForOp(c);
    const f = await c.req.parseBody();
    const v = f.purpose === 'seeding' || f.purpose === 'sales' ? f.purpose : null;
    await c.env.DB.prepare('UPDATE kol_collabs SET purpose = ?, updated_at = ? WHERE id = ?').bind(v, Math.floor(Date.now() / 1000), col.id).run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.purpose', target: String(col.id), shop_id: col.shop_id, after: { purpose: v } });
    return back(c, path, '已保存');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.post('/c/:id/boost-check',async c=>{
  const path=`/kol/c/${c.req.param('id')}#codes`;
  try{
    const {u,col}=await loadForOp(c);
    const f=await c.req.parseBody();
    await verifyBoost(c.env,u,col,Number(f.deliverable_id),{until:String(f.until??''),scope:String(f.scope??''),
      stamp:String(f.stamp??''),confirmed:f.confirm==='1'});
    return back(c,path,boostWord(c.get('lang'),'active'));
  }catch(e){return back(c,path,(e as Error).message,true)}
});

kol.post('/c/:id/adcode', async (c) => {
  const path = `/kol/c/${c.req.param('id')}#recover`;
  try {
    const { u, col } = await loadForOp(c);
    const f = await c.req.parseBody();
    await setAdCode(c.env, u, col, String(f.ad_code ?? ''), Number(f.deliverable_id) || null, String(f.stamp??''));
    return back(c, path, '已保存广告码');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

// 合同 AI 审核：先把页面头部发出去，再等 DeepSeek（30–90 秒），完成后跳回合作页，避免网关超时
// 合同 AI 审核（流式页面，避免网关超时）；上传合同后也直接走这里
function streamReview(c: any, ctx: { u: SessionUser; col: Collab }, inv: number | null, uploaded=false) {
  const path = `/kol/c/${ctx.col.id}`;
  const L = c.get('lang');
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter();
  const enc = new TextEncoder();
  const go = (msg: string, err: boolean) =>
    `<script>addEventListener("pageshow",function(){
       function done(){location.replace(${JSON.stringify(`${path}?m=${encodeURIComponent(uploaded?k(L,'reviewSaved')+trMsg(L,msg):msg)}${err ? '&err=1' : ''}#ai`)})}
       var v=document.activeViewTransition;if(v)v.finished.then(done,done);else done();
    },{once:true})</script></body></html>`;
  const work = (async () => {
    await w.write(enc.encode(reviewProgress(L)));
    const tick = setInterval(() => w.write(enc.encode(' ')).catch(() => {}), 15000);
    try {
      await runContractReview(c.env, ctx.u, ctx.col.id, inv);
      await w.write(enc.encode(go('AI 审核完成', false)));
    } catch (e) {
      await w.write(enc.encode(go(reviewNotice(e), true)));
    } finally {
      clearInterval(tick);
      await w.close().catch(() => {});
    }
  })();
  c.executionCtx.waitUntil(work);
  return new Response(readable, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

kol.post('/c/:id/review', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  let ctx: { u: SessionUser; col: Collab };
  try {
    ctx = await loadForOp(c);
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
  const f = await c.req.parseBody();
  return streamReview(c, ctx, parseIdr(f.invoice_amount));
});

kol.get('/c/:id/review/:rid/print', async (c) => {
  const u = c.get('user')!;
  const col = await getCollab(c.env, Number(c.req.param('id'))).catch(() => null);
  if (!col || !canView(u, col)) return c.text('forbidden', 403);
  const r = await c.env.DB.prepare('SELECT * FROM kol_reviews WHERE id = ? AND collab_id = ?').bind(Number(c.req.param('rid')), col.id).first<any>();
  if (!r?.result) return c.notFound();
  const pr: ReviewResult = JSON.parse(r.result);
  const cr = await c.env.DB.prepare('SELECT handle FROM creators WHERE id = ?').bind(col.creator_id).first<{ handle: string }>();
  const sev: Record<string, string> = { high: '高 / Tinggi', medium: '中 / Sedang', low: '低 / Rendah' };
  const issues = [...(pr.issues ?? [])].sort((a, b) => ['high', 'medium', 'low'].indexOf(a.severity) - ['high', 'medium', 'low'].indexOf(b.severity));
  return c.html(`<!doctype html><html><head><meta charset="utf-8"><title>合同审核 · @${esc(cr?.handle)}</title>
${reportTheme}<style>${portraitCss}body{font:13px/1.6 -apple-system,"PingFang SC","Noto Sans",sans-serif;max-width:900px;margin:30px auto;padding:0 20px;color:var(--text)}
table{width:100%;border-collapse:collapse}td,th{border:1px solid var(--hairline);padding:6px 8px;vertical-align:top;text-align:left}th{background:var(--track)}.m{color:var(--text-2)}
@media print{.np{display:none}}</style></head><body>
<p class="np"><button onclick="print()">打印 / 存为 PDF · Cetak / simpan PDF</button></p>
<h2>达人合同审核报告 · Laporan Tinjauan Kontrak Kreator</h2>
<p>达人 Kreator：${portrait(cr?.handle,col.shop_id,{creator:col.creator_id})}@${esc(cr?.handle)} · 合作 #${col.id} · ${ts(r.finished_at)} · ${esc(r.provider)}/${esc(r.model)}</p>
<p><b>${esc(pr.summary_zh)}</b><br>${esc(pr.summary_id)}</p>${(pr.notes ?? []).map((n) => `<p class="m">· ${esc(n)}</p>`).join('')}
<table><tr><th style="width:80px">级别 Tingkat</th><th>问题 Masalah</th><th>建议 Saran</th></tr>
${issues
  .map(
    (i) => `<tr><td>${esc(sev[i.severity] ?? i.severity)}<div class="m">${esc(i.category ?? '')}</div></td><td>${i.clause ? `<div class="m"><i>“${esc(i.clause)}”</i></div>` : ''}${esc(i.problem_zh)}<div class="m">${esc(i.problem_id)}</div></td>
<td>${esc(i.suggestion_zh)}<div class="m">${esc(i.suggestion_id)}</div></td></tr>`,
  )
  .join('')}</table></body></html>`);
});

kol.get('/contacts/:id',async c=>{
  const L=c.get('lang'),u=c.get('user')!,creator=Number(c.req.param('id'));
  const deal=c.req.query('deal')?Number(c.req.query('deal')):null;
  try {
    const cr=await revealContact(c.env,u,creator,deal);
    const link=deal?'/kol/c/'+deal:'/kol/creators';
    c.header('Cache-Control','private, no-store');
    c.header('Referrer-Policy','no-referrer');
    return c.html(page(u,L,'/kol',k(L,'ct_title'),`<p><a href="${link}">← ${portrait(cr.handle,0,{creator})}@${esc(cr.handle)}</a></p>
      <p class="muted">${k(L,'contactAudit')}</p>${contactBox(L,deal,cr,await userNames(c.env),true)}`,flashOf(c)));
  } catch {return c.notFound();}
});

async function editContact(c:any,creator:number,deal:number|null) {
  const path=`/kol/contacts/${creator}${deal?'?deal='+deal:''}`;
  try {
    const u=c.get('user') as SessionUser;
    const f=await c.req.parseBody();
    const rawWa=String(f.whatsapp??'').trim(),rawEmail=String(f.email??'').trim();
    const whatsapp=normWa(rawWa),email=normEmail(rawEmail);
    if(rawWa&&!whatsapp) throw new KolError('WhatsApp 号码认不出来：写成 08xx… 或 +62 8xx… 都行');
    if(rawEmail&&!email) throw new KolError('邮箱格式不对');
    if(typeof f.revision!=='string') throw new KolError('联系方式已变化或没有权限，请重新查看');
    await updateContact(c.env,u,creator,deal,f.revision,{whatsapp,email,other:String(f.other??'').trim().slice(0,300)||null});
    return back(c,path,'联系方式已保存');
  } catch(e) {return back(c,path,e instanceof KolError?e.message:'联系方式已变化或没有权限，请重新查看',true);}
}
kol.post('/contacts/:id',c=>editContact(c,Number(c.req.param('id')),null));
kol.post('/c/:id/contact',async c=>{
  const op=await loadForOp(c).catch(()=>null);
  if(!op) return c.notFound();
  return editContact(c,op.col.creator_id,op.col.id);
});

kol.post('/c/:id/tz',async c=>{
  const path=`/kol/c/${c.req.param('id')}#commercial`;
  try{
    const u=c.get('user')!,col=await getCollab(c.env,Number(c.req.param('id')));
    if(!canView(u,col))throw new KolError('没有权限');
    const f=await c.req.parseBody();
    await confirmCommercial(c.env,u,col,String(f.step) as TzAction,String(f.choice),String(f.revision??''),String(f.note??''));
    return back(c,f.step==='intent'&&f.choice==='return'?path.replace('#commercial','#proposal'):path,'已记录本次商务处理');
  }catch(e){return back(c,path,(e as Error).message,true)}
});

kol.post('/c/:id/fields', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    const f = await c.req.parseBody();
    if (f.revision!==await contractStamp(col)) throw new KolError(staleContract);
    const quote = parseIdr(f.quote);
    if (!quote) throw new KolError('税前报价格式不对，例如 5000000 或 5jt');
    const int = (v: unknown) => (v === undefined || v === '' ? null : Math.max(0, Math.round(Number(v))));
    const count=int(f.video_count)??1;
    const times=Array.from({length:Number.isSafeInteger(count)&&count>0&&count<=20?count:0},(_,i)=>String(f['publish_'+(i+1)]??'').trim());
    await saveContractFields(c.env, u, col, {
      sow:String(f.sow??''),slots:times.some(Boolean)?times:[],
      quote_minor: quote,
      quote_note: String(f.quote_note ?? '').trim() || null,
      script_rounds: int(f.script_rounds),
      draft_rounds: int(f.draft_rounds),
      need_ad_code: f.need_ad_code === '1',
      delivery_date: /^\d{4}-\d{2}-\d{2}$/.test(String(f.delivery_date ?? '')) ? String(f.delivery_date) : null,
      live_sessions: int(f.live_sessions),
      live_minutes: int(f.live_minutes),
      live_requirement: String(f.live_requirement ?? '').trim() || null,
      video_count: int(f.video_count),
      products: parseProducts(String(f.products ?? '')),
      payments: f.payments !== undefined ? parsePayments(String(f.payments ?? '')).map((p) => ({ ...p, due_mode: null, due_days: null, due_date: null })) : parsePayRows(f),
      project_id: f.project_id ? Number(f.project_id) : null,
      gross_minor: String(f.gross ?? '').trim() ? (parseIdr(f.gross) ?? (() => { throw new KolError('含税总额格式不对，例如 5550000 或 5.55jt'); })()) : null,
    });
    return back(c, path, '已保存');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

const MAX_FILE = 20 * 1024 * 1024;
// 合同和发票一起传（也兼容只传一个）；传了合同就自动开始 AI 审核
kol.post('/c/:id/upload', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    if (col.stage!=='negotiating' || col.is_koc) throw new KolError('只有谈判阶段可以上传合同和发票');
    if(intentMissing(col))throw new KolError(confirmIntent);
    const f = await c.req.parseBody();
    if (f.revision!==await contractStamp(col)) throw new KolError(staleContract);
    const files: Array<['contract' | 'invoice', File]> = [];
    for (const which of ['contract', 'invoice'] as const) {
      const v = f[which] ?? (f.which === which ? f.file : undefined);
      if (v instanceof File && v.size) files.push([which, v]);
    }
    if (!files.length) throw new KolError('请选择合同或发票文件');
    if (files.some(([,file])=>file.size>MAX_FILE)) throw new KolError('文件不能超过 20MB');
    const keys: {contract?:string; invoice?:string} = {};
    for (const [which, file] of files) {
      const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-80);
      const key = `kol/${col.id}/${which}-${crypto.randomUUID()}-${safe}`;
      await c.env.RAW.put(key, file.stream(), { httpMetadata: { contentType: file.type || 'application/octet-stream' } });
      keys[which] = key;
    }
    await attachContract(c.env,u,col,keys);
    if (col.contract_key) return streamReview(c, { u, col }, parseIdr(f.invoice_amount),true);
    return back(c, path, '已上传；传了合同后会自动开始 AI 审核');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.get('/c/:id/file/:which', async (c) => {
  const u = c.get('user')!;
  const col = await getCollab(c.env, Number(c.req.param('id'))).catch(() => null);
  if (!col || !canView(u, col)) return c.text('forbidden', 403);
  const version = c.req.query('version');
  const source = version ? await c.env.DB.prepare('SELECT contract_key,invoice_key,signed_key FROM kol_reviews WHERE id=? AND collab_id=? AND terms_json IS NOT NULL')
    .bind(Number(version)||0,col.id).first<{contract_key:string; invoice_key:string|null}>() : col;
  if (!source) return c.notFound();
  const key = c.req.param('which')==='signed' ? (version?(source as {signed_key?:string}).signed_key:null) : c.req.param('which') === 'invoice' ? source.invoice_key : source.contract_key;
  if (!key) return c.notFound();
  const obj = await c.env.RAW.get(key);
  if (!obj) return c.notFound();
  return new Response(obj.body, {
    headers: {
      'content-type': ['application/pdf','image/png','image/jpeg'].includes(obj.httpMetadata?.contentType??'') ? obj.httpMetadata!.contentType! : 'application/octet-stream',
      'x-content-type-options':'nosniff',
      'content-disposition': `inline; filename="${key.split('/').pop()?.replace(/[^\w.-]/g,'_')}"`,
      'cache-control': 'private, no-store',
    },
  });
});

for (const action of ['withdraw-contract','sign-contract'] as const) {
  kol.post(`/c/:id/${action}`,async c=>{
    const path=`/kol/c/${c.req.param('id')}`;
    try {
      const {u,col}=await loadForOp(c);
      const f=await c.req.parseBody();
      if (f.revision!==await contractStamp(col)) throw new KolError(staleContract);
      if (action==='withdraw-contract') await withdrawContract(c.env,u,col,String(f.reason??'').trim().slice(0,500));
      else await recordSigning(c.env,u,col,String(f.day??''),{file:f.signed,matches:f.matches==='1'});
      return back(c,path,action==='withdraw-contract'?'已撤回合同审批':'已登记签署日期');
    } catch(e) { return back(c,path,(e as Error).message,true); }
  });
}

kol.post('/c/:id/submit-contract', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    const f=await c.req.parseBody();
    if (f.revision!==await contractStamp(col)) throw new KolError(staleContract);
    await submitContract(c.env, u, col);
    return back(c, path, '已提交合同审批');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.post('/c/:id/invite-record', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    if (col.stage !== 'contracted') throw new KolError('合同审批通过后才能登记邀约');
    const f = await c.req.parseBody();
    const id = String(f.target_collab_id ?? '').trim();
    if (f.attempt && f.decision!=='sent' && f.decision!=='release') return back(c,path,actionText(c.get('lang'),'flow_conflict'),true);
    await reconcileInvite(c.env,u,col.id,String(f.attempt??''),id,String(f.reason??''),f.decision==='release');
    return back(c, path, '已登记');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.post('/c/:id/cancel', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    const f = await c.req.parseBody();
    if (DIRECT_CANCEL_STAGES.includes(col.stage)) {
      await cancelCollab(c.env, u, col, String(f.reason ?? ''));
      return back(c, path, '已取消');
    }
    await requestChange(c.env, u, col, { kind: 'cancel', reason: String(f.reason ?? '') });
    return back(c, path, '取消申请已提交，等审核人审批');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

import { reopenUnpaid,checkChange } from '../kol/reprice';
kol.post('/c/:id/change-check',async c=>{
  const path=`/kol/c/${c.req.param('id')}#journey`;
  try{
    const u=c.get('user')!,col=await getCollab(c.env,Number(c.req.param('id')));
    if(!canView(u,col))throw new KolError('没有权限');
    const f=await c.req.parseBody();
    await checkChange(c.env,u,col,Number(f.id),String(f.revision??''),String(f.choice??''),String(f.note??''));
    return back(c,path,'已记录本次商务处理');
  }catch(e){return back(c,path,(e as Error).message,true)}
});
kol.post('/c/:id/reopen/:payment',async c=>{
  const path=`/kol/c/${c.req.param('id')}`;
  try {
    const {u,col}=await loadForOp(c);
    const f=await c.req.parseBody();
    await reopenUnpaid(c.env,u,col,Number(c.req.param('payment')),Number(f.amount),f.verified==='on',String(f.reason??''));
    return back(c,path,'已撤销放行，付款前需重新审批');
  } catch(e) { return back(c,path,(e as Error).message,true); }
});

kol.post('/c/:id/change', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    const f = await c.req.parseBody();
    const kind = f.kind === 'delivery' ? 'delivery' : f.kind === 'cancel' ? 'cancel' : 'quote';
    if (f.kind==='repair') {
      await requestChange(c.env,u,col,{kind:'quote',quote_minor:Number(f.quote),gross_minor:Number(f.gross),
        repair_total:Number(f.total),reason:String(f.reason??'').slice(0,500)});
    } else await requestChange(c.env, u, col, { kind,slots:publishSlots(col.publish_plan).map((_,i)=>String(f['replan_'+i]??'')),gross_minor: kind==='quote'?parseIdr(f.gross):null, quote_minor: kind === 'quote' ? parseIdr(f.quote) : null, delivery_date: kind === 'delivery' ? String(f.delivery_date ?? '') : null, reason: String(f.reason ?? '') });
    return back(c, path, '变更申请已提交，等审核人审批');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.post('/payments/:id/resubmit',async c=>{
  const u=c.get('user')!;
  const id=Number(c.req.param('id'));
  const p=await c.env.DB.prepare('SELECT collab_id FROM kol_payments WHERE id=?').bind(id).first<{collab_id:number}>();
  if (!p) return c.notFound();
  const path=`/kol/c/${p.collab_id}`;
  try {
    const f=await c.req.parseBody();
    await resubmitPayment(c.env,u,id,Number(f.prior),String(f.note??''));
    return back(c,path,'付款申请已重新提交');
  } catch(e) { return back(c,path,(e as Error).message,true); }
});

kol.post('/payments/:id/paid', async (c) => {
  const u = c.get('user')!;
  const p = await c.env.DB.prepare('SELECT collab_id FROM kol_payments WHERE id = ?').bind(Number(c.req.param('id'))).first<{ collab_id: number }>();
  if (!p) return c.notFound();
  const path = `/kol/c/${p.collab_id}`;
  try {
    const col = await getCollab(c.env, p.collab_id);
    if (!canView(u, col) || !canOperate(u, col.bd_user_id)) throw new KolError('只有负责的 BD、电商主管和管理员能登记付款');
    const f = await c.req.parseBody();
    if (f.verified!=='1') throw new KolError('请先核对付款金额');
    await submitPaymentProof(c.env,u,Number(c.req.param('id')),{
      file:f.proof as File,stamp:String(f.stamp??''),transfer:String(f.transfer??''),
      paid_date:String(f.paid_date??''),payee_name:String(f.payee_name??''),note:String(f.note??''),
    });
    return back(c, path, '已上传凭证，等电商主管确认');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.post('/payments/:id/confirm', async (c) => {
  const u = c.get('user')!;
  const p = await c.env.DB.prepare('SELECT collab_id FROM kol_payments WHERE id = ?').bind(Number(c.req.param('id'))).first<{ collab_id: number }>();
  if (!p) return c.notFound();
  const f = await c.req.parseBody();
  const ref = c.req.header('referer') ?? '';
  const path = ref.includes('/kol/approvals') ? '/kol/approvals' : `/kol/c/${p.collab_id}`;
  try {
    const col = await getCollab(c.env, p.collab_id);
    if (!canView(u, col)) throw new KolError('没有权限');
    const ok = f.decision === 'approve';
    if (!ok && f.decision!=='reject') throw new KolError('请核对银行流水号');
    await confirmPayment(c.env,u,Number(c.req.param('id')),ok,String(f.comment??''),String(f.stamp??''),String(f.transfer??''),f.history_checked==='1');
    return back(c, path, ok ? '付款已确认' : '已退回凭证');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.get('/payments/:id/proof', async (c) => {
  const u = c.get('user')!;
  const p = await c.env.DB.prepare('SELECT collab_id, proof_key FROM kol_payments WHERE id = ?').bind(Number(c.req.param('id'))).first<{ collab_id: number; proof_key: string | null }>();
  if (!p?.proof_key) return c.notFound();
  const col = await getCollab(c.env, p.collab_id).catch(() => null);
  if (!col || !canView(u, col)) return c.text('forbidden', 403);
  const eid=c.req.query('event');
  const old=eid?await c.env.DB.prepare("SELECT proof_key FROM kol_events WHERE id=? AND collab_id=? AND payment_id=? AND kind='payment_proof'")
    .bind(Number(eid)||0,p.collab_id,Number(c.req.param('id'))).first<{proof_key:string|null}>():null;
  const key=eid?old?.proof_key:p.proof_key;
  if (!key) return c.notFound();
  const obj=await c.env.RAW.get(key);
  if (!obj) return c.notFound();
  const mime=obj.httpMetadata?.contentType??'';
  return new Response(obj.body,{headers:{'Content-Type':['application/pdf','image/png','image/jpeg'].includes(mime)?mime:'application/octet-stream',
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
});

// Lark 报价表：只读预览（主管 / 品牌经理 / 管理员）
kol.get('/quotes', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const nav = subnav(L, 'collabs', menuFor(u));
  const wrap = (html: string) => c.html(page(u, L, '/kol', k(L, 'quotes'), `${nav}${html}`, flashOf(c)));
  if (!seesAllCollabs(u)) return wrap(`<div class="card">${esc(k(L, 'no_kol_access'))}</div>`);
  const sheets = await quoteSheets(c.env);
  if (!sheets.length) return wrap(`<div class="card">${esc(k(L, 'quotes_none'))}</div>`);
  const si = Math.min(Math.max(0, Number(c.req.query('s') ?? 0) || 0), sheets.length - 1);
  const sheetSel = sheets
    .map((s, i) => `<a class="pill${i === si ? ' on' : ''}" href="/kol/quotes?s=${i}">${esc(s.name)}</a>`)
    .join(' ');
  try {
    const { token, sheetId } = await resolveSheet(c.env, sheets[si].url);
    const tabs = await listTabs(c.env, token);
    if (!tabs.length) throw new LarkError('表格里没有工作表');
    const want = c.req.query('tab') ?? sheetId;
    const tab = tabs.find((t) => t.sheet_id === want) ?? tabs[0];
    const rows = await readTab(c.env, token, tab);
    const width = Math.max(0, ...rows.map((r) => r.length));
    const tabLinks = tabs
      .map((t) => `<a href="/kol/quotes?s=${si}&tab=${encodeURIComponent(t.sheet_id)}" ${t.sheet_id === tab.sheet_id ? 'style="font-weight:600"' : ''}>${esc(t.title)}</a>`)
      .join(' · ');
    // 列对应：表头行默认第 1 行，按表头猜账号 / 报价 / 备注列，可手动改
    const headerRow = Math.max(1, Number(c.req.query('hrow') ?? 1) || 1);
    const guess = guessMapping(rows[headerRow - 1] ?? []);
    const num = (q: string, d: number | null) => c.req.query(q) == null ? d : c.req.query(q) === '' ? null : Number(c.req.query(q));
    const m: Mapping = {
      mode: c.req.query('mode') === 'koc' ? 'koc' : c.req.query('mode') === 'quote' ? 'quote' : guess.mode,
      headerRow,
      handleCol: num('hc', guess.handleCol) ?? 0,
      quoteCol: num('qc', guess.quoteCol) ?? 1,
      noteCol: num('nc', guess.noteCol),
      bdCol: num('bc', guess.bdCol),
      linkCol: num('lc', guess.linkCol),
      approvalCol: num('ac', guess.approvalCol),
      sampleCol: num('spc', guess.sampleCol),
      waCol: num('wc', guess.waCol ?? null),
      openCol: num('oc', guess.openCol ?? null),
      emailCol: num('ec', guess.emailCol ?? null),
    };
    const shops = await visibleShops(c.env, u);
    const shopId = Number(c.req.query('shop') || shops[0]?.id);
    if (!shops.some(x => x.id === shopId)) return wrap(`<div class="card">${k(L,'no_kol_access')}</div>`);
    const projects = (await listProjects(c.env,true)).filter(p => p.shop_id===null || p.shop_id===shopId);
    const scope: QuoteScope = {
      shopId, kind: m.mode==='quote' && c.req.query('kind')==='live' ? 'live' : 'video',
      projectId: projects.find(x => x.id===Number(c.req.query('project')))?.id ?? null, sheet: JSON.stringify([token,tab.sheet_id]),
    };
    const scopeName = [shops.find(s => s.id===shopId)?.name, m.mode==='koc'?'KOC':k(L,scope.kind==='live'?'kind_live':'kind_video'),
      projects.find(x => x.id===scope.projectId)?.name || k(L,'q_no_project')].join(' · ');
    const head = rows[headerRow - 1] ?? [];
    const colOpts = (sel: number | null, allowNone = false) =>
      `${allowNone ? `<option value="">—</option>` : ''}${Array.from({ length: width }, (_, i) => `<option value="${i}" ${sel === i ? 'selected' : ''}>${colLetter(i)} · ${esc((head[i] ?? '').slice(0, 24))}</option>`).join('')}`;
    const mapForm = `<form class="inline" method="get" action="/kol/quotes"><input type="hidden" name="s" value="${si}"><input type="hidden" name="tab" value="${esc(tab.sheet_id)}">
<label>${k(L,'shop')}<select name="shop">${shops.map(x => `<option value="${x.id}" ${x.id===shopId?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label>
<label>${k(L,'kind')}<select name="kind"><option value="video">${k(L,'kind_video')}</option><option value="live" ${scope.kind==='live'?'selected':''}>${k(L,'kind_live')}</option></select></label>
<label>${k(L,'project')}<select name="project"><option value="">${k(L,'q_no_project')}</option>${projects.map(p => `<option value="${p.id}" ${p.id===scope.projectId?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label>
<label>${k(L, 'q_mode')}<select name="mode"><option value="quote" ${m.mode === 'quote' ? 'selected' : ''}>${k(L, 'q_mode_quote')}</option><option value="koc" ${m.mode === 'koc' ? 'selected' : ''}>${k(L, 'q_mode_koc')}</option></select></label>
<label>${k(L, 'q_header_row')}<input name="hrow" value="${headerRow}" size="3" inputmode="numeric"></label>
<label>${k(L, 'q_handle_col')}<select name="hc">${colOpts(m.handleCol)}</select></label>
${m.mode === 'koc' ? `<label>${k(L, 'q_approval_col')}<select name="ac">${colOpts(m.approvalCol, true)}</select></label><label>${k(L, 'q_sample_col')}<select name="spc">${colOpts(m.sampleCol, true)}</select></label>` : `<label>${k(L, 'q_quote_col')}<select name="qc">${colOpts(m.quoteCol)}</select></label>`}
<label>${k(L, 'q_note_col')}<select name="nc">${colOpts(m.noteCol, true)}</select></label>
<label>${k(L, 'q_bd_col')}<select name="bc">${colOpts(m.bdCol, true)}</select></label><label>${k(L, 'q_link_col')}<select name="lc">${colOpts(m.linkCol, true)}</select></label>
<label>Open ID<select name="oc">${colOpts(m.openCol ?? null,true)}</select></label>
<label>WhatsApp<select name="wc">${colOpts(m.waCol ?? null, true)}</select></label><label>${k(L, 'ct_email')}<select name="ec">${colOpts(m.emailCol ?? null, true)}</select></label><button class="ghost">${k(L, 'q_preview')}</button></form>`;
    const pv = await previewImport(c.env, u, rows, m, scope);
    const stamp = await importStamp(u,scope,m,pv);
    const shown = pv.filter(p => !['empty','no_handle','not_approved'].includes(p.status));
    const pg = quotePage(c.req.query(),shown.length,IMPORT_PAGE);
    const slice = shown.slice(pg.offset,pg.offset+pg.per);
    const navPages = quotePager(L,shown.length,pg,n => '/kol/quotes?'+new URLSearchParams({...c.req.query(),pg:String(n)}));
    const counts = new Map<string, number>();
    for (const p of pv) counts.set(p.status, (counts.get(p.status) ?? 0) + 1);
    const canImport = slice.some((p) => IMPORTABLE.includes(p.status));
    const pvTable = pv.length
      ? `<form method="post" action="/kol/quotes/import"><input type="hidden" name="s" value="${si}"><input type="hidden" name="tab" value="${esc(tab.sheet_id)}">
<input type="hidden" name="hrow" value="${m.headerRow}"><input type="hidden" name="hc" value="${m.handleCol}"><input type="hidden" name="qc" value="${m.quoteCol}"><input type="hidden" name="nc" value="${m.noteCol ?? ''}">
<input type="hidden" name="bc" value="${m.bdCol ?? ''}"><input type="hidden" name="lc" value="${m.linkCol ?? ''}">
<input type="hidden" name="mode" value="${m.mode}"><input type="hidden" name="ac" value="${m.approvalCol ?? ''}"><input type="hidden" name="spc" value="${m.sampleCol ?? ''}">
<input type="hidden" name="stamp" value="${stamp}"><input type="hidden" name="pg" value="${pg.pg}">
<input type="hidden" name="shop" value="${shopId}"><input type="hidden" name="project" value="${scope.projectId ?? ''}">
<input type="hidden" name="kind" value="${scope.kind}"><input type="hidden" name="oc" value="${m.openCol ?? ''}">
<input type="hidden" name="wc" value="${m.waCol ?? ''}"><input type="hidden" name="ec" value="${m.emailCol ?? ''}">
<p>${[...counts].map(([st, n]) => `<span class="pill"${['ok', 'change', 'new', 'new_collab', 'new_koc'].includes(st) ? ' style="background:var(--ok-bg)"' : ''}>${k(L, ('qs_' + st) as any)} ${n}</span>`).join(' ')}</p>
<div style="overflow:auto;max-height:60vh"><table><tr><th></th><th>#</th><th>${k(L, 'handle')}</th><th>${m.mode === 'koc' ? 'APPROVAL' : k(L, 'quote')}</th><th>${k(L, 'q_current')}</th><th>${k(L, 'status')}</th></tr>
${slice
  .map((p) => {
    const can = IMPORTABLE.includes(p.status) && u.role!=='brand_manager';
    const choose = p.status==='ambiguous' ? `<select aria-label="${k(L,'qs_ambiguous')} #${p.row}" name="target_${p.row}">
      <option value="">${k(L,'qs_ambiguous')}</option>${p.candidates.map(x => `<option value="${x.id}" ${IMPORT_STAGES.includes(x.stage)&&x.quote_minor!==p.quote?'':'disabled'}>#${x.id} · ${esc(stageName(L,x.stage as any))} · ${money(x.quote_minor,'IDR')}</option>`).join('')}</select>` : '';
    return `<tr><td>${can ? `<input type="checkbox" name="row" value="${p.row}" aria-label="${k(L,'q_import')} #${p.row}">` : ''}</td><td class="muted">${p.row}</td>
<td>${p.handle ? (p.collabId ? `<a href="/kol/c/${p.collabId}">${portrait(p.handle)}@${esc(p.handle)}</a>` : `${portrait(p.handle)}@${esc(p.handle)}`) : '<span class="muted">—</span>'}<div class="muted">${esc(scopeName)}${p.stage ? ` · #${p.collabId} ${esc(stageName(L,p.stage as any))}` : ''}</div>${p.wa || p.email ? `<small>${k(L,'q_fill')} · ${[p.wa?'WhatsApp':'',p.email?k(L,'ct_email'):''].filter(Boolean).join(' / ')}</small>` : ''}</td>
<td>${m.mode === 'koc' ? `${esc(p.rawQuote)}${p.sample ? `<div class="muted" style="font-size:12px">${k(L, 'sample_items')}：${esc(p.sample.slice(0, 60))}</div>` : ''}` : p.quote != null ? money(p.quote, 'IDR') : `<span class="bad">${esc(p.rawQuote) || '—'}</span>`}${p.bdName ? `<div class="muted" style="font-size:12px">BD：${esc(p.bdName)}</div>` : ''}${p.note ? `<div class="muted" style="font-size:12px">${esc(p.note.slice(0, 80))}</div>` : ''}</td>
<td>${choose || (p.current != null ? money(p.current,'IDR') : '<span class="muted">—</span>')}</td><td${p.status === 'change' ? ' class="bad"' : can ? ' class="ok"' : ' class="muted"'}>${k(L, ('qs_' + p.status) as any)}</td></tr>`;
  })
  .join('')}</table></div>
<p class="muted">${k(L, 'q_hidden')}。${k(L, 'q_import_hint')}</p>${
        canImport && u.role !== 'brand_manager'
          ? `<p><button>${k(L, 'q_import')}</button> · ${esc(scopeName)}</p>`
          : ''
      }</form>`
      : `<p class="muted">${k(L, 'none')}</p>`;
    return wrap(`<div class="card"><p>${sheetSel}</p><p>${esc(k(L, 'quotes_tab'))}：${tabLinks}</p><p class="muted">${esc(tab.title)} · ${Math.max(0, rows.length - headerRow)} ${esc(k(L, 'quotes_rows'))}</p>${mapForm}</div>
<div class="card"><h2>${k(L, 'q_preview')}</h2><p>${esc(scopeName)} · ${k(L,'q_confirm_scope')}</p>${pvTable}${navPages}</div>`);
  } catch (e) {
    const msg = e instanceof LarkError ? e.message : `Lark 读取出错：${(e as Error).message}`;
    return wrap(`<div class="card"><p>${sheetSel}</p><p class="bad">${esc(msg)}</p></div>`);
  }
});

kol.post('/quotes/import', async (c) => {
  const u = c.get('user')!;
  const f = await c.req.parseBody({ all: true });
  const one = (k2: string) => String(Array.isArray(f[k2]) ? (f[k2] as any[])[0] : f[k2] ?? '');
  const qs = new URLSearchParams({ s: one('s'), tab: one('tab'), mode: one('mode'), hrow: one('hrow'), hc: one('hc'), qc: one('qc'), nc: one('nc'), bc: one('bc'), lc: one('lc'), ac: one('ac'), spc: one('spc'), wc: one('wc'), ec: one('ec'), oc:one('oc'), shop:one('shop'), project:one('project'), kind:one('kind'), pg:one('pg') });
  const path = `/kol/quotes?${qs}`;
  try {
    if (!seesAllCollabs(u) || u.role === 'brand_manager') throw new KolError('没有权限导入报价');
    const sheets = await quoteSheets(c.env);
    const sheet = sheets[Number(one('s')) || 0];
    if (!sheet) throw new KolError('报价表不存在');
    const { token } = await resolveSheet(c.env, sheet.url);
    const tab = (await listTabs(c.env, token)).find((t) => t.sheet_id === one('tab'));
    if (!tab) throw new KolError('工作表不存在');
    const rows = await readTab(c.env, token, tab);
    const opt = (k2: string) => (one(k2) === '' ? null : Number(one(k2)));
    const m: Mapping = {
      mode: one('mode') === 'koc' ? 'koc' : 'quote',
      headerRow: Math.max(1, Number(one('hrow')) || 1),
      handleCol: Number(one('hc')) || 0,
      quoteCol: Number(one('qc')) || 0,
      noteCol: opt('nc'),
      bdCol: opt('bc'),
      linkCol: opt('lc'),
      approvalCol: opt('ac'),
      sampleCol: opt('spc'),
      waCol: opt('wc'),
      openCol: opt('oc'),
      emailCol: opt('ec'),
    };
    const shopId = Number(one('shop'));
    if (!(await visibleShops(c.env, u)).some((x) => x.id === shopId)) throw new KolError('请选择店铺');
    const scope: QuoteScope = {
      shopId, kind: m.mode==='quote' && one('kind')==='live' ? 'live' : 'video',
      projectId: opt('project'), sheet: JSON.stringify([token,tab.sheet_id]),
    };
    const pv = await previewImport(c.env, u, rows, m, scope);
    if (one('stamp')!==await importStamp(u,scope,m,pv)) throw new KolError('导入内容或目标已变化，请重新预览');
    const sel = new Set((Array.isArray(f.row) ? f.row : f.row != null ? [f.row] : []).map((x) => Number(x)));
    const shown = pv.filter(p => !['empty','no_handle','not_approved'].includes(p.status));
    const pg = quotePage({pg:one('pg')},shown.length,IMPORT_PAGE);
    const targets = new Map([...sel].map(x => [x,Number(one('target_'+x))]));
    const r = await applyImport(c.env, u, shown.slice(pg.offset,pg.offset+pg.per), sel, `${sheet.name===sheet.url ? 'Lark' : sheet.name}/${tab.title}`, scope,targets);
    const L = c.get('lang');
    return back(c, path, `${k(L,'imported')} · ${k(L,'qs_new_collab')} ${r.created} · ${k(L,'quote')} ${r.updated} · ${k(L,'q_fill')} ${r.contacts}`);
  } catch (e) {
    return back(c, path, e instanceof LarkError || e instanceof KolError ? e.message : `导入出错：${(e as Error).message}`, true);
  }
});

function colLetter(i: number) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// ---------- KOL-14 视频曲线 ----------
const fmtN = (v: number | null | undefined) => (v == null ? '-' : Number(v).toLocaleString(numLocale()));

async function trackCard(env: Env, L: Lang, tr: Track, canOp: boolean) {
  const ss = await samplesOf(env, tr.id).catch(()=>null);
  if(!ss)return `<p class="card bad" role="alert">${esc(archiveT(L,'curve_offline'))}</p>`;
  const last = ss[ss.length - 1];
  const ended = tr.track_until <= Math.floor(Date.now() / 1000);
  const state = tr.paused ? k(L, 'curve_paused') : ended ? k(L, 'curve_ended') : `${k(L, 'curve_until')} ${ts(tr.track_until)}`;
  const g = (key: 'views' | 'likes' | 'comments') => {
    const v = lastHourGain(ss, key);
    return v == null ? '' : `<div class="muted" style="font-size:12px">${k(L, 'curve_1h')} +${fmtN(v)}</div>`;
  };
  const kpis = last
    ? `<div class="stats" style="margin-bottom:14px">${(['views', 'likes', 'comments'] as const)
        .map((key, i) => `<div><div class="l"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${['var(--accent)', 'var(--heat)', 'var(--ok)'][i]};margin-right:6px"></span>${k(L, key)}</div><div class="v">${fmtN(last[key])}</div>${g(key)}</div>`)
        .join('')}</div>`
    : '';
  const acts = canOp
    ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${tr.potential ? '' : `<form method="post" action="/kol/track/${tr.id}/potential"><button class="ghost">${k(L, 'mark_potential')}</button></form>`}
<form method="post" action="/kol/track/${tr.id}/${tr.paused ? 'resume' : 'pause'}"><button class="ghost">${k(L, tr.paused ? 'resume' : 'pause')}</button></form></div>`
    : '';
  return `<div class="card"><h2>${k(L, 'videos')} ${tr.potential ? `<span class="pill ok">🌟 ${k(L, 'potential')}</span>` : ''}</h2>
<p class="muted">${state}${tr.last_sample_at ? ` · ${k(L, 'last_sample')} ${ts(tr.last_sample_at)}` : ''}${tr.last_error ? ` · <span class="bad">${esc(tr.last_error)}</span>` : ''}</p>
${kpis}${ss.length > 1 ? curveSvg(ss, [k(L, 'views'), k(L, 'likes'), k(L, 'comments')]) : `<p class="muted">${k(L, 'curve_none')}</p>`}${acts}</div>`;
}

async function loadTrackForOp(c: any) {
  const u = c.get('user')!;
  const tr = await getTrack(c.env, Number(c.req.param('id')));
  if (!tr) throw new KolError('找不到这条追踪');
  if (tr.collab_id) {
    const col = await getCollab(c.env, tr.collab_id);
    if (!canView(u, col) || !canOperate(u, col.bd_user_id)) throw new KolError('没有权限操作');
  } else if (!seesAllCollabs(u)) throw new KolError('没有权限操作');
  return { u, tr, path: tr.collab_id ? `/kol/c/${tr.collab_id}` : '/kol/videos' };
}

kol.post('/track/:id/potential', async (c) => {
  try {
    const { u, tr, path } = await loadTrackForOp(c);
    await markPotential(c.env, u, tr);
    return back(c, path, '已标记潜力：追踪延到发布后 7 天，已发通知');
  } catch (e) {
    return back(c, '/kol/videos', (e as Error).message, true);
  }
});
for (const [act, paused] of [['pause', true], ['resume', false]] as const) {
  kol.post(`/track/:id/${act}`, async (c) => {
    try {
      const { tr, path } = await loadTrackForOp(c);
      await setPaused(c.env, tr, paused);
      return back(c, path, paused ? '已暂停追踪' : '已继续追踪');
    } catch (e) {
      return back(c, '/kol/videos', (e as Error).message, true);
    }
  });
}

kol.get('/videos', (c) => c.redirect('/video?src=kol'));
kol.get('/videos-old', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const nav = subnav(L, 'videos', menuFor(u));
  const rows = (
    await c.env.DB.prepare(
      `SELECT t.*, c.bd_user_id, c.shop_id AS c_shop,
         (SELECT views FROM video_samples s WHERE s.track_id = t.id ORDER BY at DESC LIMIT 1) AS v,
         (SELECT likes FROM video_samples s WHERE s.track_id = t.id ORDER BY at DESC LIMIT 1) AS l,
         (SELECT comments FROM video_samples s WHERE s.track_id = t.id ORDER BY at DESC LIMIT 1) AS cm,
         (SELECT views FROM video_samples s WHERE s.track_id = t.id AND s.at <= IFNULL(t.last_sample_at, 0) - 3600 ORDER BY at DESC LIMIT 1) AS v1h
       FROM video_tracks t LEFT JOIN kol_collabs c ON c.id = t.collab_id WHERE t.source != 'monitor'
       ORDER BY (t.track_until > strftime('%s','now') AND t.paused = 0) DESC, t.potential DESC, t.started_at DESC LIMIT 200`,
    ).all<any>()
  ).results.filter((r) => (r.collab_id ? inShopScope(u.shop_scope, r.c_shop) && (seesAllCollabs(u) || r.bd_user_id === u.id) : seesAllCollabs(u)));
  const nowS = Math.floor(Date.now() / 1000);
  const table = rows.length
    ? `<table><tr><th>${k(L, 'handle')}</th><th>${k(L, 'views')}</th><th>${k(L, 'curve_1h')}</th><th>${k(L, 'likes')}</th><th>${k(L, 'comments')}</th><th>${k(L, 'status')}</th></tr>${rows
        .map((r) => {
          const state = r.paused ? k(L, 'curve_paused') : r.track_until <= nowS ? k(L, 'curve_ended') : `${k(L, 'curve_until')} ${ts(r.track_until)}`;
          const link = r.collab_id ? `/kol/c/${r.collab_id}` : esc(r.url);
          return `<tr><td><a href="${link}">${portrait(r.creator_handle,r.shop_id??0)}@${esc(r.creator_handle ?? '?')}</a> <a href="${esc(r.url)}" target="_blank" rel="noopener" aria-label="TikTok">↗</a>${r.potential ? ' <span class="pill ok">🌟</span>' : ''}</td>
<td>${fmtN(r.v)}</td><td>${r.v != null && r.v1h != null ? `+${fmtN(r.v - r.v1h)}` : '-'}</td><td>${fmtN(r.l)}</td><td>${fmtN(r.cm)}</td>
<td class="muted">${state}${r.last_error ? ` <span class="bad" title="${esc(r.last_error)}">⚠</span>` : ''}</td></tr>`;
        })
        .join('')}</table>`
    : `<p class="muted">${k(L, 'none')}</p>`;
  return c.html(page(u, L, '/kol', k(L, 'videos'), `${nav}${seesAllCollabs(u) ? `<div class="card"><a href="/kol/videos/monitor"><b>${L === 'en' ? 'Video monitor (22 videos, every 15 min) →' : L === 'id' ? 'Pemantauan video (22 video, tiap 15 menit) →' : '视频监测（22 条，每 15 分钟）→'}</b></a></div>` : ''}<div class="card"><h2>${k(L, 'videos')}</h2><p class="muted">${k(L, 'videos_hint')}</p>${table}</div>`, flashOf(c)));
});

// ---------- 合作投入产出 ----------
const fmtRoi = (v: number | null) => (v == null ? '-' : v.toFixed(2));

function roiKpis(L: Lang, r: Roi, cur: string) {
  const kp = (v: string, l: string, sub = '') => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div>${sub ? `<div class="muted" style="font-size:12px">${sub}</div>` : ''}</div>`;
  return `<div class="grid">
${kp(
  money(r.cost, cur),
  k(L, r.complete?'roi_cost':'roi_subtotal'),
  `${k(L, r.feeIsGross ? 'roi_fee_gross' : 'roi_fee')} ${money(r.fee, cur)} · ${k(L, 'roi_samples')} ${money(r.samples, cur)}${r.sampleMissing ? ` <span class="bad">(${r.sampleMissing} ${k(L, 'roi_no_cost')})</span>` : ''} · ${k(L, 'shipping')} ${r.shipping == null ? '—' : money(r.shipping, cur)} · ${k(L, 'roi_ad')} ${money(r.ad, cur)} · ${k(L, 'roi_commission')} ${money(r.commission, cur)}`,
)}
${kp(money(r.gmv, cur), k(L, 'roi_gmv'), `${k(L, 'orders_n')} ${r.orders} · ${k(L, 'roi_net_gmv')} ${money(r.netGmv, cur)}`)}
${kp(fmtRoi(r.netRoi), k(L, 'roi_net_ratio'), `${k(L, 'roi_ratio')} ${fmtRoi(r.roi)}`)}
${kp(money(r.perOrder, cur), k(L, 'roi_per_order'), `${k(L, 'roi_valid_orders')} ${r.validOrders}`)}
${kp(r.views == null ? '-' : fmtN(r.views), k(L, 'views'), r.viewsSource ? k(L, r.viewsSource === 'track' ? 'roi_views_track' : 'roi_views_manual') : '')}
${kp(money(r.cpm, cur), k(L, 'roi_cpm'))}
</div>`;
}

async function roiCard(env: Env, L: Lang, col: any, canOp: boolean) {
  const r = await collabRoi(env, col);
  const form = canOp
    ? `<form method="post" action="/kol/c/${col.id}/roi" class="inline" style="margin-top:12px"><label>${k(L, 'roi_ad')}<input name="ad" value="${col.ad_spend_minor != null ? col.ad_spend_minor / 100 : ''}" placeholder="例如 500k / 1,5jt"></label>
<label>${k(L, 'roi_views_manual_label')}<input name="views" value="${col.views_manual ?? ''}" inputmode="numeric"></label><label>${k(L, 'shipping')}<input name="shipping" value="${col.shipping_minor != null ? col.shipping_minor / 100 : ''}" placeholder="25000"></label><button class="ghost">${k(L, 'roi_edit')}</button></form>`
    : '';
  return `<div class="card"><h2>${k(L, 'roi')}</h2>${roiKpis(L, r, col.currency)}${coverageNote(L,r)}
<p class="muted" style="margin-top:10px">${k(L, r.scope==='live'?'roi_scope_live':r.scope === 'video' ? 'roi_scope_video' : 'roi_scope_creator')} · ${k(L, 'roi_paid')} ${money(r.paid, col.currency)}<br>${k(L, 'roi_note')}</p><a href="/kol/roi?detail=${col.id}#credited">${k(L,'orders_n')} · ${r.orders} →</a>${form}</div>`;
}

kol.post('/c/:id/roi', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    const f = await c.req.parseBody();
    const adRaw = String(f.ad ?? '').trim();
    const viewsRaw = String(f.views ?? '').replace(/[.,\s]/g, '');
    const ad = adRaw ? parseIdr(adRaw) : null;
    if (adRaw && ad == null) throw new KolError('广告费格式不对，例如 500000、500k、1,5jt');
    if (viewsRaw && !/^\d+$/.test(viewsRaw)) throw new KolError('播放量请填数字');
    const shipRaw = String(f.shipping ?? '').trim();
    const ship = shipRaw ? parseIdr(shipRaw) : null;
    if (shipRaw && ship == null) throw new KolError('运费格式不对，例如 25000 或 25k');
    await c.env.DB.prepare('UPDATE kol_collabs SET ad_spend_minor = ?, views_manual = ?, shipping_minor = ?, updated_at = ? WHERE id = ?')
      .bind(ad, viewsRaw ? Number(viewsRaw) : null, ship, Math.floor(Date.now() / 1000), col.id)
      .run();
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.roi', target: String(col.id), after: { ad, views: viewsRaw || null, shipping: ship } });
    return back(c, path, '已保存');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.on('GET',['/roi','/results'], async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const nav = subnav(L, 'roi', menuFor(u));
  return c.html(page(u,L,'/kol',k(L,'effects'),nav+await roiReport(c.env,u,L,c.req.query(),c.req.path.endsWith('/results')),flashOf(c)));
});

// ---------- KOL-16 素材库 ----------
const ASSET_MAX = 100 * 1024 * 1024; // Workers 单次请求体上限
const fmtSize = (n: number | null) => (n == null ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

function assetRows(L: Lang, u: SessionUser, list: any[], names: Map<number, string>, withCollab: boolean) {
  return list
    .map(
      (a) => `<tr><td>${a.kind === 'file' ? `📹 <a href="/kol/assets/${a.id}">${esc(a.name)}</a>` : `🔗 <a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.name)}</a>`}
${a.note ? `<div class="muted">${esc(a.note)}</div>` : ''}</td>
${withCollab ? `<td><a href="/kol/c/${a.collab_id}">${portrait(a.handle,a.shop_id)}@${esc(a.handle ?? '')}</a></td>` : ''}<td class="muted">${fmtSize(a.size)}</td><td class="muted">${esc(names.get(a.uploaded_by) ?? '')} · ${ts(a.created_at)}</td>
<td>${assetTools(L,u,{...a,source:'kol'})}</td></tr>`,
    )
    .join('');
}

import { archiveCard,archiveFile,issueResolution } from './kol_closure';
import { agree,archiveDecision,resolveIssue,verifyOriginal } from '../kol/closure';

kol.post('/c/:id/archive',async c=>{
  const id=Number(c.req.param('id')),path=`/kol/c/${id}`;
  try {
    const {u,col}=await loadForOp(c);
    const f=await c.req.parseBody(),key=String(f.key||''),reason=String(f.reason||'');
    switch(f.op) {
      case 'terms':
        await agree(c.env,u,col,{raw:Number(f.raw),rights:['edit','post','ads'].filter(x=>f[x]==='1'),note:reason,previous:key});
        break;
      case 'file':
        if (f.checked!=='1') throw new KolError('请核对原片数量、授权约定和处理依据');
        await verifyOriginal(c.env,u,col,Number(f.asset));break;
      case 'resolve': await resolveIssue(c.env,u,col,Number(f.issue),reason);break;
      default: await archiveDecision(c.env,u,col,{item:String(f.op||''),reason,key,proof:String(f.proof||'')});
    }
    return back(c,path+(f.op==='resolve'||f.op==='file'?'#recover':'#archive'),'已记录');
  } catch(e) { return back(c,path,(e as Error).message,true); }
});

async function assetsCard(env: Env, L: Lang, u: SessionUser, col: any) {
  const list = (await env.DB.prepare(`SELECT a.*,CASE WHEN ${pendingOriginalSql} THEN 1 ELSE 0 END awaiting
    FROM kol_assets a WHERE a.collab_id=? ORDER BY a.id DESC`).bind(col.id).all<any>()).results;
  const names = await userNames(env);
  const canOp = canOperate(u, col.bd_user_id);
  const saved=`/kol/c/${col.id}?m=${encodeURIComponent(jt(L,'rawSaved'))}#originals`;
  const forms = canOp
    ? `<div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:10px">
<form id="assetUp" class="inline"><label>${k(L, 'asset_upload')}<input type="file" name="file" accept="video/*,image/*" required></label><label>${k(L, 'asset_note')}<input name="note"></label><button>${k(L, 'asset_upload')}</button></form>
<form method="post" action="/kol/c/${col.id}/assets/link" class="inline"><label>${k(L, 'asset_link')}<input name="url" type="url" required placeholder="https://"></label><label>${k(L, 'asset_note')}<input name="note"></label><button class="ghost">${k(L, 'asset_add_link')}</button></form></div>
<p id="assetMsg" class="muted" role="status" aria-live="polite"></p>${BIG_UPLOAD_JS}
<script>(function(){var f=document.getElementById('assetUp');f.addEventListener('submit',function(e){e.preventDefault();var file=f.file.files[0];if(!file)return;
var b=f.querySelector('button');b.disabled=true;document.getElementById('assetMsg').textContent='${k(L, 'uploading')}';
bigPut(file,'/kol/c/${col.id}/assets?name='+encodeURIComponent(file.name)+'&note='+encodeURIComponent(f.note.value),'kol',function(x){document.getElementById('assetMsg').textContent='${k(L, 'uploading')} '+x})
.then(function(j){
  if(!j.ok){document.getElementById('assetMsg').textContent=j.error;b.disabled=false;return}
  var saved=${JSON.stringify(saved)};
  try{history.replaceState(history.state,'',saved)}catch(e){location.replace(saved);return}
  location.reload()
})
.catch(function(err){document.getElementById('assetMsg').textContent=String(err);b.disabled=false})})})()</script>`
    : '';
  return {pendingFiles:list.filter(a=>a.awaiting).length,html:`<div class="card"><h2>${k(L, 'assets')}</h2><p class="muted">${k(L, 'assets_hint')}</p>
${list.length ? `<table>${assetRows(L, u, list, names, false)}</table>` : `<p class="muted">${k(L, 'none')}</p>`}${list.map(a=>archiveFile(L,u,col,a)).join('')}${forms}</div>`};
}

// 直接把请求体流进 R2（不经 multipart，省内存）
kol.put('/c/:id/assets', async (c) => {
  try {
    const { u, col } = await loadForOp(c);
    const staged = await takeStaged(c.env, u, c.req.query('staged'), 'kol').catch(() => {
      throw new KolError(k(c.get('lang'), 'asset_failed'));
    });
    const len = staged?.size ?? Number(c.req.header('content-length') ?? 0);
    if (!len) throw new KolError('请选择文件');
    if (!staged && len > ASSET_MAX) throw new KolError('文件超过 100MB，请重新选择（大文件会自动分片上传）');
    const name = (c.req.query('name') ?? 'file').slice(0, 200);
    // 同秒上传、同名或中文名清洗后相同，都不能覆盖另一份已登记的原片。
    const key = staged?.key ?? `assets/${col.creator_id}/${col.id}/${crypto.randomUUID()}`;
    const mime = staged?.mime ?? c.req.header('content-type') ?? 'application/octet-stream';
    if (!staged) {
      const saved = await c.env.RAW.put(key, c.req.raw.body!, { httpMetadata: { contentType: mime }, onlyIf: { etagDoesNotMatch: '*' } });
      if (!saved || saved.size !== len) throw new KolError(k(c.get('lang'), 'asset_failed'));
    }
    const ins = await c.env.DB.prepare('INSERT INTO kol_assets (collab_id, creator_id, kind, r2_key, name, size, mime, note, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(col.id, col.creator_id, 'file', key, name, len, mime, (c.req.query('note') ?? '').slice(0, 300) || null, u.id, now())
      .run();
    await ensureFootage(c.env, 'kol', Number(ins.meta.last_row_id)); // 进可追溯素材库：标记行 + 整段镜头
    await event(c.env, col.id, u.id, 'file', `上传素材：${name}`);
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.asset.upload', target: String(col.id), shop_id: col.shop_id, after: { key, size: len } });
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ ok: false, error: (e as Error).message }, 400);
  }
});

kol.post('/c/:id/assets/link', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    const f = await c.req.parseBody();
    const url = String(f.url ?? '').trim();
    if (!/^https:\/\//i.test(url)) throw new KolError('请贴 https 开头的链接');
    let host = url;
    try {
      host = new URL(url).hostname;
    } catch {
      throw new KolError('链接格式不对');
    }
    await c.env.DB.prepare('INSERT INTO kol_assets (collab_id, creator_id, kind, url, name, note, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(col.id, col.creator_id, 'link', url, host, String(f.note ?? '').slice(0, 300) || null, u.id, now())
      .run();
    await event(c.env, col.id, u.id, 'file', `添加素材链接：${host}`);
    return back(c, path, '已添加');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

async function loadAsset(c: any) {
  const u = c.get('user')!;
  const a = await c.env.DB.prepare('SELECT * FROM kol_assets WHERE id = ?').bind(Number(c.req.param('aid'))).first();
  if (!a) return null;
  const col = await getCollab(c.env, a.collab_id).catch(() => null);
  if (!col || !canView(u, col)) return null;
  return { u, a, col };
}

kol.get('/assets/:aid{[0-9]+}', async (c) => {
  const x = await loadAsset(c);
  if (!x || x.a.kind !== 'file') return c.text('forbidden', 403);
  const obj = await c.env.RAW.get(x.a.r2_key);
  if (!obj) return c.notFound();
  return new Response(obj.body, {
    headers: {
      'Content-Type': x.a.mime ?? 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(x.a.name)}`,
      'Content-Length': String(obj.size),
    },
  });
});

kol.post('/assets/:aid{[0-9]+}/delete', async (c) => {
  const x = await loadAsset(c);
  if (!x || !canDeleteAsset(x.u, x.a)) return back(c, '/kol/assets', '没有权限删除', true);
  // 先在 D1 的同一条语句中复核原片、授权和用料，再处理对象，防止先删文件后发现仍需留存。
  const deleted=await c.env.DB.prepare(`DELETE FROM kol_assets WHERE id=? AND collab_id=?
    AND NOT EXISTS(SELECT 1 FROM cut_assets WHERE source='kol' AND asset_id=?)
    AND NOT EXISTS(SELECT 1 FROM audit_log WHERE action='media.rights.grant' AND target=?)
    AND NOT EXISTS(SELECT 1 FROM kol_events WHERE collab_id=? AND kind='archive_file' AND json_extract(text,'$.asset')=?)`)
    .bind(x.a.id,x.col.id,x.a.id,'kol:'+x.a.id,x.col.id,x.a.id).run();
  if (!deleted.meta.changes) return back(c,`/kol/c/${x.col.id}`,'授权或已使用的素材需保留存档',true);
  if (x.a.r2_key) await c.env.RAW.delete(x.a.r2_key);
  await event(c.env, x.col.id, x.u.id, 'file', `删除素材：${x.a.name}`);
  await audit(c.env, { actor_type: 'user', actor_id: x.u.id, action: 'kol.asset.delete', target: String(x.col.id), shop_id: x.col.shop_id, before: { name: x.a.name, key: x.a.r2_key, url: x.a.url } });
  const ref = c.req.header('referer') ?? '';
  return back(c, ref.includes('/kol/c/') ? `/kol/c/${x.col.id}` : '/kol/assets', '已删除');
});

kol.get('/assets', async (c) => {
  const u = c.get('user')!;
  const L = c.get('lang');
  const [{list,text:q,n,bytes,nav},names]=await Promise.all([assetPage(c.env,u,L,c.req.query()),userNames(c.env)]);
  return c.html(
    page(
      u,
      L,
      '/kol',
      k(L, 'assets'),
      `${subnav(L, 'assets', menuFor(u))}<div class="card"><h2>${k(L, 'assets')}</h2><p class="muted">${k(L, 'assets_hint')}</p>
<form class="inline" style="margin-bottom:10px"><label>${k(L, 'handle')}<input name="q" value="${esc(q)}"></label><button class="ghost">${k(L,'search')}</button></form>
${list.length ? `<div class="tbl-scroll"><table>${assetRows(L, u, list, names, true)}</table></div><p class="muted">${n} · ${fmtSize(bytes)}</p>` : `<p class="muted">${k(L, 'none')}</p>`}${nav}</div>`,
      flashOf(c),
    ),
  );
});

// ---------- 寄样计划卡 ----------
import { parcelFields,parcelHistory,parcelPictures,receiveFields,showItems } from './kol_shipments';
import { adjustShipment } from '../kol/shipments';
function parcelInput(f:Record<string,unknown>) {
  return {lines:String(f.lines??''),sent:String(f.sent??''),freight:String(f.freight??'')};
}
function receiptInput(f:Record<string,unknown>) {
  return {day:String(f.received??''),note:String(f.receipt??'')};
}

kol.post('/c/:id/parcels/:sample/:act',async c=>{
  const path=`/kol/c/${Number(c.req.param('id'))}#parcels`;
  try {
    const {u,col}=await loadForOp(c);
    const f=await c.req.parseBody(), id=c.req.param('sample');
    if (c.req.param('act')==='adjust') {
      await adjustShipment(c.env,u,col,id,{...parcelInput(f),action:String(f.action??''),reason:String(f.reason??''),revision:String(f.revision??'')});
    } else if (c.req.param('act')==='reship') {
      const handle=await c.env.DB.prepare('SELECT handle FROM creators WHERE id=?').bind(col.creator_id).first<string>('handle');
      if (!String(f.note??'').trim()) throw new KolError('请填写原因');
      await recordManualSample(c.env,u,{...parcelInput(f),shop_id:col.shop_id,collab_id:col.id,parent:id,handle:handle??'',
        product:String(f.product??''),tracking:String(f.tracking??''),courier:String(f.courier??''),note:String(f.note)});
    } else return c.notFound();
    return back(c,path,'已保存');
  } catch(e) { return back(c,path,(e as Error).message,true); }
});

async function samplePlansCard(env: Env, L: Lang, col: any, plans: any[], op: boolean) {
  const can = ['negotiating', 'contract_review', 'contracted', 'invited', 'content'].includes(col.stage) && !['self','waived'].includes(col.koc_mode);
  if (!can && !plans.length) return '';
  const rows = plans
    .map((p) => {
      let act = '';
      if (op && p.status === 'approved')
        act = `<form method="post" action="/kol/c/${col.id}/sample-plan/${p.id}/ship" class="inline"><input name="courier" placeholder="${esc(k(L, 'courier'))}" size="10" required><input name="tracking" placeholder="${esc(k(L, 'tracking_no'))}" required>${parcelFields(L,'ship',p.planned_lines)}<button class="ghost">${k(L, 'record_ship')}</button></form>`;
      else if (op && p.status === 'shipped') act = `<form method="post" action="/kol/c/${col.id}/sample-plan/${p.id}/receive">${receiveFields(L)}<button class="ghost">${k(L, 'mark_received')}</button></form>`;
      return `<tr id="sample-${p.id}"><td style="white-space:pre-wrap">${p.planned_lines?'':productPicture(col.shop_id,null,null,36,p.items)}${esc(p.items)}${showItems(L,p.planned_lines,true,col.shop_id)}${p.ship_by?`<div>${k(L,'parcel_by')} ${esc(p.ship_by)}</div>`:''}${p.note ? `<div class="muted">${esc(p.note)}</div>` : ''}</td><td>${esc(k(L, ('sp_' + p.status) as any))}</td><td class="muted">${ts(p.created_at)}</td><td>${act}</td></tr>`;
    })
    .join('');
  const form =
    op && can
      ? `<form method="post" action="/kol/c/${col.id}/sample-plan" class="inline" style="margin-top:10px"><label>${k(L, 'sample_items')}<textarea name="items" required style="min-height:50px;width:320px" placeholder="21 Neon Sweetheart 10mL × 2"></textarea></label>${parcelFields(L,'plan')}<label>${k(L, 'notes')}<input name="note"></label><button class="ghost">${k(L, 'submit_sample_plan')}</button></form>`
      : '';
  return `<div class="card" id="sample-plan"><h2>${k(L, 'sample_plan')}</h2>${plans.length ? `<table>${rows}</table>` : `<p class="muted">${k(L, 'none')}</p>`}${form}</div>`;
}

// ---------- 交付卡：每条视频 / 直播单独贴链接、单独核对 ----------
import { claimList, eligibleVersions, type Slot } from '../kol/publication';
function previousPost(L:Lang,c:Collab){
  const url=c.publish_url??'';
  const link=/^https:\/\/(?:[a-z0-9-]+\.)?tiktok\.com\//i.test(url)?
    `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>`:esc(url);
  return `<div class="card" id="deliverables" style="overflow-wrap:anywhere"><h2>${k(L,'deliverables')}</h2>
    <p class="muted">${jt(L,url?'oldLink':'noLink')}</p>${link}${c.published_at?' · '+ts(c.published_at):''}</div>`;
}

async function deliverablesCard(env:Env,L: Lang, col: Collab, ds: Slot[], approvals: any[], op: boolean, versions:any[], selected?:string) {
  const pendingCheck = (d: Slot) => approvals.some((a) => a.step === 'publish' && a.status === 'pending' && a.ref_id === d.id);
  const rows = ds.map(d => {
    const ref = (id?:number|null)=>id ? ' v'+(versions.find(v=>v.id===id)?.version??'—') : ' —';
    return `<tr><td>#${d.seq} ${k(L, d.kind === 'live' ? 'kind_live' : 'kind_video')}
      <div class="muted">${k(L,'script')}${esc(ref(d.script_ref))} · ${k(L,'draft')}${esc(ref(d.draft_ref))}</div></td>
      <td>${d.publish_url?`<a href="${esc(d.publish_url)}" target="_blank" rel="noopener">${esc(d.platform_video_id||d.publish_url)}</a> · ${ts(d.published_at)}`:'—'}
        <div class="muted">${d.product_id?productPicture(col.shop_id,d.product_id,null,36):''}${esc(d.product_id??'')} ${esc(d.authorization_ref??'')}</div></td>
      <td>${d.ad_code?esc(d.ad_code):d.kind==='video' && d.status!=='pending' && col.need_ad_code?`<span class="bad">${k(L,'none')}</span>`:'—'}</td>
      <td>${esc(k(L, ('dv_' + d.status) as any))}${d.status==='published' && !pendingCheck(d)?` <span class="bad">${k(L, 'no_check_yet')}</span>`:''}
        ${d.return_note?`<div class="bad">${esc(d.return_note)} · ${esc(d.revision_due||'')}</div>`:''}</td></tr>`;
  }).join('');
  const pending = op && col.stage==='content' ? ds.filter(d=>d.status==='pending'&&(col.is_koc||!shortLive(d))) : [];
  const claims = pending.length && col.kind==='video' ? await claimList(env,col,selected) : [];
  const items = (col.products?JSON.parse(col.products):[]) as {product_id:string}[];
  const forms=pending.map((d,i)=>{
    const select=(kind:'script'|'draft',current?:number|null)=>{
      const options=eligibleVersions(versions,ds,d,kind);
      return !options.length?'':`<label>${k(L,kind)}<select name="${kind}_id"><option value="">—</option>${options.map(v=>
        `<option value="${v.id}" ${v.id===current||options.length===1?'selected':''}>v${v.version}</option>`).join('')}</select></label>`;
    };
    return `<details ${i===0?'open':''}><summary>${k(L,'publish')} #${d.seq}</summary>
      <form id="delivery-${d.id}" method="post" action="/kol/c/${col.id}/publish">
        <input type="hidden" name="deliverable_id" value="${d.id}"><input type="hidden" name="delivery_revision" value="${esc(d.delivery_key||'')}">
        <div class="inline">
          ${claims.length?`<label>${k(L,'deliveryClaim')}<select name="claim"><option value="">—</option>${claims.map(v=>
            `<option value="${esc(v.video_id)}" ${v.video_id===selected && i===0?'selected':''}>${ts(v.post_time)} · ${esc(v.video_id)} ${esc((v.title||'').slice(0,24))}</option>`).join('')}</select></label>`:''}
          <label>${k(L,'publish_url')}<input type="url" name="url" value="${esc(i===0&&selected?'':d.publish_url||'')}" placeholder="https://www.tiktok.com/@…/${d.kind==='live'?'live':'video/…'}" ${claims.length?'':'required'}></label>
          <label>${k(L,'deliveryAt')}<input type="datetime-local" name="published_at"></label>
        </div>
        <div class="inline">${select('script',d.script_ref)}${select('draft',d.draft_ref)}
        <label>${k(L,'product')}${items.length?`<select name="product_id"><option value="">—</option>${items.map(p=>`<option ${p.product_id===d.product_id || items.length===1?'selected':''}>${esc(p.product_id)}</option>`).join('')}</select><span data-mg-picks="" hidden>${items.map(p=>`<span hidden data-pick="${esc(p.product_id)}">${productPicture(col.shop_id,p.product_id,null,36)}</span>`).join('')}</span>`:'<input name="product_id" maxlength="80">'}</label>
        <label>${k(L,'deliveryRights')}<input name="authorization_ref" maxlength="300" value="${esc(d.authorization_ref||'')}"></label>
        ${d.kind==='video'?`<label>${k(L,'ad_code')}<input name="ad_code" maxlength="512" value="${esc(d.ad_code||'')}"></label>`:''}
        </div>
        <label><input type="checkbox" name="matches_draft" value="1" required> ${k(L,col.is_koc?'matches_brief_koc':'matches_draft')}</label>
        <label><input type="checkbox" name="product_ok" value="1" required> ${k(L,'product_ok')}</label>
        <p class="muted">${k(L,'deliveryHint')}</p><button>${k(L,'publish')} #${d.seq}</button>
      </form></details>`;
  }).join('');
  const recheck=op && ds.some(d=>d.status==='published' && !d.delivery_key && !pendingCheck(d)) ? `<form method="post" action="/kol/c/${col.id}/request-check"><button class="ghost">${k(L,'request_publish_check')}</button></form>`:'';
  return `<div class="card" id="deliverables"><h2>${k(L,'deliverables')} <span class="muted">${ds.filter(d=>d.status==='accepted').length}/${ds.length}</span></h2>
    <table><tr><th>#</th><th>${k(L,'publish_url')}</th><th>${k(L,'ad_code')}</th><th>${k(L,'status')}</th></tr>${rows}</table>${forms}${recheck}</div>`;
}

async function purposeBox(L: Lang, col: any, op: boolean) {
  const lab = { seeding: { zh: '种草', en: 'Seeding', id: 'Seeding' }, sales: { zh: '带货', en: 'Sales', id: 'Jualan' } } as const;
  const name = (v: 'seeding' | 'sales') => lab[v][L];
  const title = L === 'en' ? 'Purpose' : L === 'id' ? 'Tujuan' : '种草 / 带货';
  const cur = col.purpose as 'seeding' | 'sales' | null;
  return `<div style="margin-top:6px"><b>${title}</b>：${cur ? esc(name(cur)) : '<span class="muted">—</span>'}${
    op
      ? ` <form method="post" action="/kol/c/${col.id}/purpose" class="inline" style="display:inline-flex"><select name="purpose"><option value="">—</option>${(['seeding', 'sales'] as const)
          .map((v) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${esc(name(v))}</option>`)
          .join('')}</select><button class="ghost">${k(L, 'save')}</button></form>`
      : ''
  }</div>`;
}

// ---------- 回收卡：链接和广告码、曲线、投入产出、素材、问题记录、配合度评价、完成合作 ----------
async function buildRecoverCard(env: Env, L: Lang, u: SessionUser, col: any, ds: Deliverable[], op: boolean) {
  const parts: string[] = [];
  // 广告码（每条视频一个）
  const vids = ds.filter((d) => d.kind === 'video' && d.status !== 'pending');
  if(!ds.length&&col.kind==='video'&&col.publish_url&&col.accepted_at){
    parts.push(`<div id="codes"><h3>${k(L,'ad_code')}</h3>${esc(col.ad_code||k(L,'none'))}
      ${op?`<form method="post" action="/kol/c/${col.id}/adcode" class="inline">
        <label>${k(L,'ad_code')}<input name="ad_code" value="${esc(col.ad_code??'')}" required></label>
        <button class="ghost">${k(L,'save')}</button></form>`:''}</div>`);
  }
  if (vids.length)
    parts.push(
      `<div id="codes"><h3 style="margin:0 0 8px">${k(L, 'ad_code')}</h3><table>${(await Promise.all(vids.map(d=>boostRow(L,col,u,d,op)))).join('')}</table></div>`,
    );
  // 每条视频的曲线
  const tracks = (await env.DB.prepare('SELECT * FROM video_tracks WHERE collab_id = ? ORDER BY id').bind(col.id).all<Track>()).results;
  for (const tr of tracks)
    parts.push(
      asSection(
        `<h3 style="margin:0 0 6px">${k(L, 'videos')} · #${ds.find((d) => d.id === (tr as any).deliverable_id)?.seq ?? ''}</h3>` +
          (await watchCard(env, L, u, tr as unknown as WatchTrack, { back: `/kol/c/${col.id}`, bd: col.bd_user_id, title: false })),
      ),
    );
  parts.push(asSection(await purposeBox(L, col, op)));
  parts.push(asSection(await roiCard(env, L, col, op)));
  const assets=await assetsCard(env,L,u,col);
  parts.push(`<div id="originals">${asSection(assets.html)}</div>`);
  // 问题记录
  const issues = (await env.DB.prepare('SELECT * FROM kol_issues WHERE collab_id = ? ORDER BY id DESC').bind(col.id).all<any>()).results;
  const names = await userNames(env);
  const canNote = op || seesAllCollabs(u);
  parts.push(`<div id="issues" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)"><h3 style="margin:0 0 8px">${k(L, 'issues')}</h3>
${issues.length ? `<table>${issues.map((i) => `<tr><td style="width:110px"><span class="pill">${esc(k(L, ('iss_' + i.category) as any))}</span></td><td>${esc(i.text)}${issueResolution(L,u,col,i)}</td><td class="muted" style="width:170px">${esc(names.get(i.created_by) ?? '')} · ${ts(i.created_at)}</td></tr>`).join('')}</table>` : `<p class="muted">${k(L, 'none')}</p>`}
${canNote ? `<form method="post" action="/kol/c/${col.id}/issue" class="inline"><select name="category">${ISSUE_CATEGORIES.map((x) => `<option value="${x}">${k(L, ('iss_' + x) as any)}</option>`).join('')}</select><input name="text" required placeholder="${esc(k(L, 'issue_ph'))}"><label><input type="checkbox" name="serious" value="1"> ${k(L,'arSerious')}</label><button class="ghost">${k(L, 'add_issue')}</button></form>` : ''}</div>`);
  // 配合度评价
  const rs = await ratingsOf(env, col.id);
  const done = new Set(rs.map((r) => r.role));
  const asRole = ['published', 'accepted'].includes(col.stage) ? rateAs(u, col, done) : null;
  const need = raterRoles(col);
  const sel = (n: string) => `<select name="${n}" required><option value="">—</option>${[5, 4, 3, 2, 1].map((v) => `<option>${v}</option>`).join('')}</select>`;
  parts.push(`<div id="ratings" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)"><h3 style="margin:0 0 8px">${k(L, 'ratings')} <span class="muted" style="font-weight:400;font-size:13px">${need.map((r) => `${r === 'bd' ? 'BD' : roleNames[r]?.[L] ?? r}${done.has(r) ? ' ✓' : ' ○'}`).join(' · ')}</span></h3>
${rs.length ? `<table><tr><th></th><th>${k(L, 'r_coop')}</th><th>${k(L, 'r_quality')}</th><th>${k(L, 'r_punct')}</th><th>${k(L, 'r_rehire')}</th><th></th></tr>${rs.map((r) => `<tr><td>${esc(names.get(r.user_id) ?? '')}</td><td>${r.cooperation}</td><td>${r.quality}</td><td>${r.punctuality}</td><td>${esc(k(L, ('rh_' + r.rehire) as any))}</td><td>${esc(r.comment ?? '')}</td></tr>`).join('')}</table>` : ''}
${asRole ? `<form method="post" action="/kol/c/${col.id}/rate" class="inline"><label>${k(L, 'r_coop')}${sel('cooperation')}</label><label>${k(L, 'r_quality')}${sel('quality')}</label><label>${k(L, 'r_punct')}${sel('punctuality')}</label>
<label>${k(L, 'r_rehire')}<select name="rehire" required><option value="">—</option><option value="yes">${k(L, 'rh_yes')}</option><option value="maybe">${k(L, 'rh_maybe')}</option><option value="no">${k(L, 'rh_no')}</option></select></label>
<label>${k(L, 'comment')}<input name="comment" style="min-width:220px"></label><button class="ghost">${k(L, 'submit_rating')}</button></form>` : ''}</div>`);
  // 完成合作
  const needs=col.stage==='accepted'?await closeNeeds(env,col,L,rs):[];
  if(col.stage==='accepted'&&!ds.length&&col.kind==='video'&&col.need_ad_code&&!col.ad_code?.trim()){
    needs.push({reason:'code',text:k(L,'need_ad_code')});
  }
  if (col.stage === 'accepted') {
    const b = needs.map(n=>!col.is_koc && n.reason==='file' && n.missingFiles && assets.pendingFiles>=n.missingFiles
      ? jt(L,'rawReview') : n.text);
    parts.push(`<div id="close" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)">${
      b.length ? `<p class="muted">${k(L, 'close_blocked')}：${esc(b.join('；'))}</p>` : op ? `<form method="post" action="/kol/c/${col.id}/close"><button>${k(L, 'close_collab')}</button></form>` : ''
    }</div>`);
  }
  return {html:`<div class="card" id="recover"><h2>${k(L, 'recover')}</h2>${parts.join('')}</div>`,recovery:{needs,ratings:rs,pendingFiles:assets.pendingFiles}};
}

kol.post('/c/:id/sample-plan', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    const f = await c.req.parseBody();
    await createSamplePlan(c.env, u, col, String(f.items ?? ''), String(f.note ?? ''),String(f.lines??''),String(f.ship_by??''));
    return back(c, path, '寄样计划已提交审批');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});
for (const act of ['ship', 'receive'] as const) {
  kol.post(`/c/:id/sample-plan/:pid/${act}`, async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      const f = await c.req.parseBody();
      if (act === 'ship') await shipSamplePlan(c.env, u, col, Number(c.req.param('pid')), String(f.courier ?? ''), String(f.tracking ?? ''),parcelInput(f));
      else await receiveSamplePlan(c.env, u, col, Number(c.req.param('pid')),receiptInput(f));
      return back(c, path, act === 'ship' ? '已登记快递' : '已确认签收');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });
}

kol.post('/c/:id/issue', async (c) => {
  const path = `/kol/c/${c.req.param('id')}#recover`;
  const u = c.get('user')!;
  try {
    const col = await getCollab(c.env, Number(c.req.param('id')));
    if (!canView(u, col) || !(canOperate(u, col.bd_user_id) || seesAllCollabs(u))) throw new KolError('没有权限');
    const f = await c.req.parseBody();
    await addIssue(c.env, u, col, String(f.category ?? ''), String(f.text ?? ''),f.serious==='1');
    return back(c, path, '已记录');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.post('/c/:id/rate', async (c) => {
  const path = `/kol/c/${c.req.param('id')}#recover`;
  const u = c.get('user')!;
  try {
    const col = await getCollab(c.env, Number(c.req.param('id')));
    if (!canView(u, col)) throw new KolError('没有权限');
    const f = await c.req.parseBody();
    await rate(c.env, u, col, { cooperation: Number(f.cooperation), quality: Number(f.quality), punctuality: Number(f.punctuality), rehire: String(f.rehire ?? ''), comment: String(f.comment ?? '') });
    return back(c, path, '已评价');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

kol.post('/c/:id/close', async (c) => {
  const path = `/kol/c/${c.req.param('id')}`;
  try {
    const { u, col } = await loadForOp(c);
    await closeCollab(c.env, u, col);
    return back(c, path, '合作已完成');
  } catch (e) {
    return back(c, path, (e as Error).message, true);
  }
});

import { assessmentPage,portfolio } from './kol_renewal';
import { evaluate,investor } from '../kol/reinvestment';
kol.on('GET',['/renewal','/results/renewal'],async c=>{
  const u=c.get('user')!,L=c.get('lang');
  if(!investor(u)) return c.notFound();
  try {
    const panel=await portfolio(c.env,u,L,await visibleShops(c.env,u),c.req.query());
    return c.html(page(u,L,'/kol',k(L,'rn_title'),subnav(L,'renewal',menuFor(u))+panel,flashOf(c)));
  } catch(e) {
    if(e instanceof KolError) return back(c,'/kol/analytics',k(L,'rn_filter'),true);
    throw e;
  }
});
kol.on(['GET','POST'],'/renewal/:id',async c=>{
  const u=c.get('user')!,L=c.get('lang'),id=Number(c.req.param('id'));
  if(!investor(u)||!Number.isSafeInteger(id)||id<1) return c.notFound();
  const f:Record<string,string>={};
  try {
    let preview;
    if(c.req.method==='POST'){
      const data=await c.req.parseBody();
      for(const [key,value] of Object.entries(data)) if(typeof value==='string') f[key]=value;
      preview=await evaluate(c.env,u,id,f);
      if(f.commit) return back(c,'/kol/renewal/'+id,k(L,'rn_saved'));
    }
    const panel=await assessmentPage(c.env,u,L,id,f,preview);
    return c.html(page(u,L,'/kol',k(L,'rn_title'),subnav(L,'renewal',menuFor(u))+panel,flashOf(c)));
  } catch(e) {
    if(e instanceof KolError && c.req.method==='POST') return back(c,'/kol/renewal/'+id,e.message,true);
    if(e instanceof KolError) return c.notFound();
    throw e;
  }
});
