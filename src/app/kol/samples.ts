// 寄样列表、批量审核、寄送和手动同步。
import { now } from '../../env';
import { canFollow } from '../../kol/followups';
import { careMarks, careOwners } from '../../kol/koc_care';
import { sampleScores, scoreKey } from '../../kol/koc_score';
import { canActAs, seesAllCollabs } from '../../kol/rules';
import { readBd, sampleBd } from '../../kol/sample_bd';
import { POST_DAYS, lateFilters, lateInfo } from '../../kol/sample_late';
import {
  batchReviewFacts,
  batchStamp,
  releaseReview,
  sampleQuiet,
  sampleScope,
  scopedSamples,
} from '../../kol/sample_review';
import { syncSamples } from '../../kol/sample_sync';
import { checkApprovalBatch, sameBatchShop } from '../../kol/sample_whatsapp';
import {
  REJECT_REASONS,
  recordManualSample,
  reviewSample,
  setManualStatus,
  type RejectReason,
} from '../../kol/samples';
import { KolError, getCollab } from '../../kol/service';
import { isTZ } from '../../kol/tz';
import { inShopScope } from '../../lib/db';
import { numLocale } from '../../lib/fmt';
import { toIdrMinor, usdIdr } from '../../lib/fx';
import { t as actionText } from '../i18n';
import { bdField } from '../koc_bd';
import { careBadge } from '../koc_care';
import { batchCSS, batchControls, stageControls } from '../koc_desk_style';
import { kocText } from '../koc_i18n';
import { scoreCard as initialScore, scorePreview, scoreStyles } from '../koc_score';
import { k, type KKey } from '../kol_i18n';
import { listLink } from '../kol_lists';
import { waControls, waFields } from '../kol_sample_whatsapp';
import { parcelFields, parcelPictures, receiveFields } from '../kol_shipments';
import { esc, pageOf as listPage, pager as listPager, money, page, ts } from '../layout';
import { portrait } from '../portraits';
import { sampleSyncNote } from '../sample_note';
import { back, canView, flashOf, userNames, visibleShops, type KolRouter } from './context';
import { parcelInput, receiptInput } from './forms';
import { menuFor, subnav } from './navigation';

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

export function registerSamples(kol: KolRouter) {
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
    if (!shopIds.length) return c.html(page(u, L, '/kol', k(L, 'samples'), `${subnav(L,archive?'samples':'batch',menuFor(u))}<div class="card">${k(L, 'none')}</div>`));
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
              ? r.status==='SHIPPED'
                ? `<form method="post" action="/kol/samples/${r.shop_id}/${encodeURIComponent(r.id)}/manual" class="inline">${receiveFields(L)}<button class="ghost" name="status" value="CONTENT_PENDING">${k(L,'mark_received')}</button></form>`
                : `<a href="/kol/koc/${r.shop_id}/${encodeURIComponent(r.id)}#acceptance">${kocText(L,'stagePosting')} →</a>`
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
}
