import {hasFootage} from './sample_discovery';
import {sampleBd} from './sample_bd';
import {isTZ} from './tz';
import {workReady} from './contract_evidence';
// 队列由当前业务状态推导，不复制一份能被手动误关的审批、应付、交付或跟进状态。
import type {Env,SessionUser} from '../env';
import {canActAs,canSeeKol,JT} from './rules';
import {importedSql} from './imported_deals';
import {sampleScope} from './sample_review';
import {careQueue} from './care_query';
import {progressKey,progressFor} from './koc_samples';

export type Work={
  area:string;task:string;shop_id:number;owner_id:number|null;deal:number|null;handle:string|null;
  ref:string|number|null;due:number|null;detail:string|null;note:string|null;
  owner:string|null;shop:string;total:number;koc?:number;
  product_id?:string|null;sku_id?:string|null;shipment_lines?:string|null;
};
const end=(day:string)=>`unixepoch((${day})||'T23:59:59+07:00')`;
const roleDue='a.created_at+172800';
const openDeal="k.stage NOT IN ('closed','cancelled','rejected')";
const returned=`(SELECT a.comment FROM kol_approvals a WHERE a.collab_id=k.id AND a.status='rejected'
  AND a.step IN ('list','contract') AND a.id=(SELECT MAX(x.id) FROM kol_approvals x WHERE x.collab_id=k.id AND x.step=a.step
    AND (k.is_koc=1 OR x.status<>'void'))
  ORDER BY a.id DESC LIMIT 1)`;
export const deskFilters=['priority','later','signals','all','kolWork','rating','kocTasks','applications','expired','verifySample','dispatch','sampleVisit','sampleCare','sampleChecks',
  'leadChat','leadSample','leadBoth','approval','replies','visits','overdue','soon','duePay','free','returned','follow','delivery','samples','payment','risk','review'] as const;
export type DeskSummary={priority:number;later:number;signals:number;koc:number};
export const deskSize=50;
export const deskTypes=['approval','samples','replies','visits','payment','kolWork','rating','kocTasks'] as const;
type Totals=Record<typeof deskTypes[number],number>;
const blankTypes=():Totals=>({approval:0,samples:0,replies:0,visits:0,payment:0,kolWork:0,rating:0,kocTasks:0});

async function features(env:Env) {
  // 分支可独立审核。只从静态清单选已启用的业务来源，不把缺失的字段当成金额或日期。
  const items=(await env.DB.prepare(`SELECT name,sql FROM sqlite_schema WHERE name IN (
    'kol_events','kol_collabs','kol_change_tz','kol_deliverables','kol_approvals','kol_ratings','kol_versions','kol_samples','kol_sample_plans','kol_issues',
    'kol_intake','kol_follow_queue','kol_koc_gate','kol_usage_rights','kol_review_due','kol_contact_rules','outreach_items','kol_sample_assignment','kol_sample_progress_cache','kol_sample_care_events','kol_care_receipts')`)
    .all<{name:string;sql:string}>()).results;
  const found=new Map(items.map(x=>[x.name,x.sql]));
  return (name:string,key='')=>!!found.get(name)?.includes(key);
}

// 所有分组先限定店铺、负责人或审批角色，再统计及分页。
function sources(has:Awaited<ReturnType<typeof features>>,u:SessionUser,priorityOnly:boolean,escalation:boolean,shared:boolean) {
  const manager=canActAs(u,'supervisor'),brand=u.role==='brand_manager';
  const arms:string[]=[];
  const add=(area:string,key:string,from:string,ref='NULL',due='NULL',detail='NULL',note='NULL',
    fields='k.shop_id,k.bd_user_id,k.id,k.handle')=>{
    arms.push(`SELECT '${area}',${key.startsWith('CASE')?key:"'"+key+"'"},${fields},${ref},${due},${detail},${note} FROM ${from}`);
  };
  // 正式合作与详情的 currentVote / mayReview 一致。双审按同一版本或本轮发布，不依赖两票恰好同秒。
  const current=has('kol_approvals','delivery_key')
    ?"CASE WHEN a.delivery_key IS NOT NULL THEN prev.delivery_key=a.delivery_key ELSE prev.ref_id IS a.ref_id AND prev.created_at=a.created_at END"
    :"prev.ref_id IS a.ref_id AND prev.created_at=a.created_at";
  const noChange="NOT EXISTS(SELECT 1 FROM kol_changes z WHERE z.collab_id=k.id AND z.status='pending' AND z.kind IN ('quote','cancel'))";
  const boost=has('kol_deliverables','boost_by');
  const execution=boost?workReady.replaceAll('kol_collabs.','k.'):'1';
  const ready="(p.trigger<>'published' OR k.accepted_at IS NOT NULL)"+(boost?
    " AND NOT EXISTS(SELECT 1 FROM kol_video_final_gate g WHERE g.id=p.id AND g.reason IS NOT NULL)":"");
  const changeGate=has('kol_change_tz');
  if(changeGate&&isTZ(u))add('approval','tzChange',`deals k JOIN kol_change_tz g ON g.collab_id=k.id CROSS JOIN who w
    WHERE g.tz_wait=1 AND (w.role<>'bd' OR k.bd_user_id=w.uid)`,'g.id','g.created_at+172800');
  if(manager||brand) add('approval','vote',`deals k JOIN kol_approvals a ON a.collab_id=k.id CROSS JOIN who w
    WHERE a.status='pending' AND (w.role='admin' OR w.role=a.role) AND (
      (k.is_koc=1 ${isTZ(u)?'':"AND a.step NOT IN ('list','sample')"} AND NOT EXISTS(SELECT 1 FROM kol_approvals prev WHERE prev.collab_id=a.collab_id AND prev.step=a.step
        AND prev.ref_id IS a.ref_id AND prev.created_at=a.created_at AND prev.decided_by=w.uid AND prev.status='approved'))
      OR (k.is_koc=0 AND (a.step<>'list' OR k.stage='list_review')
        ${changeGate?`AND (a.step<>'change' OR NOT EXISTS(SELECT 1 FROM kol_change_tz g WHERE g.id=a.ref_id AND g.collab_id=k.id AND g.tz_wait=1))`:''}
        AND (a.step<>'contract' OR (k.stage='contract_review' AND a.ref_id>0))
        ${has('kol_versions','exchange')?`AND (a.step NOT IN ('script','draft') OR NOT EXISTS(SELECT 1 FROM kol_versions n
          WHERE n.id=a.ref_id AND n.collab_id=k.id AND n.exchange IS NOT NULL AND n.submitted_by=w.uid))`:''}
        AND (a.step<>'payment' OR (${noChange} AND EXISTS(SELECT 1 FROM kol_payments p
          WHERE p.collab_id=k.id AND p.id=a.ref_id AND p.status='pending_approval' AND ${ready})))
        AND (a.step NOT IN ('contract','script','draft','change','publish') OR NOT EXISTS(
          SELECT 1 FROM kol_approvals prev WHERE prev.collab_id=a.collab_id AND prev.step=a.step AND prev.decided_by=w.uid
            AND (a.step<>'change' OR prev.status='approved')
            AND CASE WHEN a.step='publish' THEN ${current} ELSE prev.ref_id IS a.ref_id END))))`,
    'a.id',roleDue,'a.step','a.role');
  // 仅当前应评价人收到提醒。未分配 BD 时主管按 rateAs 先完成本职，再代 BD。
  // 管理员可在详情代评，不为每个角色生成平行代办。旧导入不主动催评，合同、款项等独立任务保留。
  const past=has('kol_collabs','history_key')&&has('kol_collabs','contract_nonce')?importedSql:'0';
  const missing=(role:string)=>`NOT EXISTS(SELECT 1 FROM kol_ratings r WHERE r.collab_id=k.id AND r.role='${role}')`;
  const needsSupervisor=`(COALESCE(k.quote_minor,0)<=${JT} OR k.quote_minor>=${5*JT}) AND ${missing('supervisor')}`;
  const rater=u.role==='bd'?`k.bd_user_id=w.uid AND ${missing('bd')}`:
    brand?`k.quote_minor>${JT} AND ${missing('brand_manager')}`:
    u.role==='supervisor'?`(${needsSupervisor}) OR (k.bd_user_id IS NULL AND ${missing('bd')})`:'';
  const rating=has('kol_ratings')&&rater?`k.is_koc=0 AND k.stage IN ('published','accepted') AND NOT ${past}
    AND (EXISTS(SELECT 1 FROM kol_deliverables d WHERE d.collab_id=k.id AND d.status<>'pending') OR
      (k.stage='accepted' AND COALESCE(k.accepted_at,0)>0 AND COALESCE(length(k.publish_url),0)>0 AND NOT EXISTS(
        SELECT 1 FROM kol_deliverables d WHERE d.collab_id=k.id))) AND (${rater})`:'';
  if(rating)add('rating','rate',`deals k CROSS JOIN who w WHERE ${rating}`,'k.id','NULL',
    u.role==='supervisor'?`CASE WHEN ${needsSupervisor} THEN 'supervisor' ELSE 'bd' END`:'w.role');
  const artwork=has('kol_deliverables','post_pack');
  if(artwork&&(manager||brand))add('approval','checkArt',`deals k JOIN kol_deliverables d ON d.collab_id=k.id
    CROSS JOIN who w WHERE d.status='pending' AND k.stage='content' AND k.content_flow=1
      AND d.post_pack->>'state'='pending' AND d.post_pack->>'by'<>w.uid
      AND EXISTS(SELECT 1 FROM json_each(d.post_pack,'$.roles') x WHERE w.role='admin' OR x.value=w.role)
      AND NOT EXISTS(SELECT 1 FROM json_each(d.post_pack,'$.votes') x
        WHERE x.value->>'by'=w.uid OR x.value->>'role'=w.role)`,'d.id',"(d.post_pack->>'at')+172800",'CAST(d.seq AS TEXT)');
  if(brand) return arms;
  const signing=has('kol_collabs','contract_nonce')?`CASE WHEN k.contract_nonce IS NOT NULL THEN k.contract_signed_at ELSE
    (SELECT MAX(a.decided_at) FROM kol_approvals a WHERE a.collab_id=k.id AND a.step='contract' AND a.status='approved') END`:
    `(SELECT MAX(a.decided_at) FROM kol_approvals a WHERE a.collab_id=k.id AND a.step='contract' AND a.status='approved')`;
  const anchor=`CASE p.due_mode WHEN 'published' THEN k.published_at WHEN 'accepted' THEN k.accepted_at WHEN 'signing' THEN ${signing} END`;
  const due=`CASE WHEN p.due_mode='date' THEN ${end('p.due_date')} WHEN p.due_days IS NOT NULL THEN
    ${end("date(("+anchor+")+p.due_days*86400,'unixepoch','+7 hours')")} END`;
  if(boost&&manager)add('payment','boost',`work k WHERE k.stage='accepted' AND k.need_ad_code=1 AND k.kind='video' AND k.is_koc=0
    AND EXISTS(SELECT 1 FROM kol_payments p JOIN kol_video_final_gate g ON g.id=p.id WHERE p.collab_id=k.id AND g.reason='boost')
    AND EXISTS(SELECT 1 FROM kol_deliverables d WHERE d.collab_id=k.id AND d.status='accepted' AND length(trim(d.ad_code))>0
      AND (d.boost_at IS NULL OR d.boost_until<date('now','+7 hours')))`,'k.id','k.accepted_at');
  const payment="work k JOIN kol_payments p ON p.collab_id=k.id";
  const active="k.stage IN ('contracted','invited','content','published','accepted') AND k.is_koc=0";
  add('payment',"CASE WHEN p.reject_note IS NOT NULL THEN 'fixProof' ELSE 'pay' END",
    `${payment} WHERE p.status='approved' AND ${active} AND ${noChange} AND ${ready}`,'p.id',due,'p.label','p.reject_note');
  add('payment','resubmit',`${payment} JOIN kol_approvals a ON a.id=(SELECT MAX(x.id) FROM kol_approvals x
    WHERE x.collab_id=k.id AND x.step='payment' AND x.ref_id=p.id) WHERE p.status='waiting'
    AND a.status='rejected' AND ${active} AND ${noChange} AND ${ready}`,'p.id',due,'p.label','a.comment');
  if(manager) {
    add('payment','verify',`${payment} CROSS JOIN who w WHERE p.status='proof_submitted' AND p.paid_by IS NOT w.uid AND ${active} AND ${noChange}`,
      'p.id','p.updated_at+172800','p.label');
    if(has('kol_events','settlement_status')) add('payment','adjustment',
      `all_deals k JOIN kol_events e ON e.collab_id=k.id CROSS JOIN who w
        WHERE e.kind='settle_request' AND e.user_id IS NOT w.uid AND e.settlement_status='pending'`,'e.id','e.at+172800');
  }
  const tz=has('kol_collabs','tz_revision');
  const tzWait=tz?"k.kind='video' AND k.is_koc=0 AND k.stage='negotiating' AND (k.tz_intent_by IS NULL OR k.tz_state IS 'pending')":'0';
  if(tz&&isTZ(u))add('approval',`CASE WHEN k.tz_intent_by IS NULL THEN 'tzIntent' ELSE 'tzTerms' END`,
    `deals k CROSS JOIN who w WHERE ${tzWait} AND (w.role<>'bd' OR k.bd_user_id=w.uid)`,'k.id','k.updated_at+172800');
  const invitation=has('kol_collabs','invite_state')?"k.invite_state IN ('sending','unknown')":'0';
  const sign=has('kol_collabs','contract_nonce')?"k.contract_nonce IS NOT NULL AND k.contract_signed_at IS NULL":'0';
  add('delivery',`CASE WHEN k.stage='draft' THEN 'list' WHEN k.stage='negotiating' THEN 'terms'
      WHEN k.stage='accepted' THEN 'close' WHEN ${invitation} THEN 'checkInvite' WHEN ${sign} THEN 'sign' ELSE 'invite' END`,
    `work k CROSS JOIN who w WHERE k.stage IN ('draft','negotiating','accepted','contracted')
      AND NOT (${tzWait})
      AND (k.stage<>'contracted' OR ${sign} OR ${invitation} OR ${execution})
      AND (k.stage<>'accepted' OR (NOT ${past}${rating?' AND NOT ('+rating+')':''}))`,'k.id','NULL','NULL',returned);
  add('delivery','contractReturn',`work k WHERE k.is_koc=0 AND k.stage='contract_review'
    AND NOT EXISTS(SELECT 1 FROM kol_approvals a WHERE a.collab_id=k.id AND a.step='contract' AND a.status='pending'
      AND a.ref_id>0)`,'k.id');
  if(has('kol_collabs','contract_nonce')) add('delivery','sign',
    `work k WHERE k.stage IN ('invited','content','published','accepted') AND k.is_koc=0 AND ${sign}`,'k.id');
  const seq=has('kol_versions','delivery_seq');
  const slots=has('kol_deliverables','return_note');
  const fix=slots?'d.return_note':'NULL';
  const version=`v.id=(SELECT MAX(x.id) FROM kol_versions x WHERE x.collab_id=k.id AND x.kind IN ('script','draft')
    ${seq?'AND (x.delivery_seq=d.seq OR x.delivery_seq IS NULL)':''})`;
  const dueDay=`COALESCE(${slots?'d.revision_due,':''}${seq?"CASE WHEN v.status='rejected' THEN v.revision_due END,":''}k.delivery_date,'')`;
  const tracked=has('kol_samples','received_at');
  const confirmed=`y.collab_id=k.id AND y.shop_id=k.shop_id AND y.received_at IS NOT NULL AND y.incident IS NULL
      AND y.status IN ('CONTENT_PENDING','COMPLETED','OPS_COMPLETED')`;
  const receipt=tracked?`EXISTS(SELECT 1 FROM kol_samples y WHERE ${confirmed})`:
    "EXISTS(SELECT 1 FROM kol_sample_plans y WHERE y.collab_id=k.id AND y.status='received')";
  const gate=has('kol_koc_gate');
  const received=tracked?`(SELECT MAX(y.received_at) FROM kol_samples y JOIN kol_koc_gate g ON g.id=k.id
    WHERE ${confirmed} AND (g.sample_id IS NULL OR g.sample_id IN (y.id,y.parent_sample)))`:'NULL';
  const kocDue=gate?end(`COALESCE(k.koc_next,date(COALESCE(${received},k.koc_receipt)+86400*k.koc_days,'unixepoch','+7 hours'))`):'NULL';
  const kocFilter=gate?`AND NOT EXISTS(SELECT 1 FROM kol_koc_gate g WHERE g.id=k.id AND
    (g.blocker IS NOT NULL OR g.koc_disposition='stop' OR g.koc_next>date('now','+7 hours')))`:'';
  // 直播场次按原有排期、实播与少播核对条件分工。自动升级提醒继续使用原来源。
  const live=!escalation&&has('kol_deliverables','live_remedy');
  const formalLive="k.is_koc=0 AND k.kind='live' AND d.kind='live'";
  if(live){
    // Brief 属于整笔合作，不能随场次数重复，也不能因排期已就绪而消失。
    add('delivery','liveBrief',`work k WHERE k.kind='live' AND k.is_koc=0 AND k.stage='invited'
      AND EXISTS(SELECT 1 FROM kol_deliverables d WHERE d.collab_id=k.id AND d.kind='live')`,'k.id');
    const short="length(d.live_revision)>0 AND d.actual_minutes<d.live_required AND d.live_remedy IS NULL";
    add('delivery',`CASE WHEN ${short} THEN 'shortLive'
        WHEN d.actual_minutes IS NOT NULL THEN CASE WHEN ${fix} IS NOT NULL THEN 'fixDelivery' ELSE 'postLive' END
        WHEN d.live_start IS NULL THEN CASE WHEN d.makeup_for IS NULL THEN 'planLive' ELSE 'makeupLive' END
        WHEN d.live_start<unixepoch() THEN 'actualLive' ELSE 'prepareLive' END`,
      `work k JOIN kol_deliverables d ON d.collab_id=k.id CROSS JOIN who w
        WHERE ${formalLive} AND d.status='pending' AND k.stage IN ('contracted','invited','content')
        AND CASE WHEN ${short} THEN w.manager AND d.live_recorded_by<>w.uid AND d.live_checked_by IS NULL
          AND NOT EXISTS(SELECT 1 FROM kol_changes z WHERE z.collab_id=k.id AND z.status='pending')
        WHEN d.actual_minutes IS NOT NULL THEN k.stage='content'
        ELSE d.live_start IS NULL OR d.live_start<unixepoch() OR d.sample_ok_at IS NULL OR d.cart_ok_at IS NULL END`,
      'd.id','CASE WHEN d.actual_minutes IS NULL THEN d.live_start END','CAST(d.seq AS TEXT)',fix);
  }
  const prepared=artwork?`k.content_flow=1 AND v.kind='draft' AND v.status='approved'
    AND v.brief_ref=(SELECT MAX(b.id) FROM kol_versions b WHERE b.collab_id=k.id AND b.kind='brief')`:'0';
  const editArt=artwork?"d.post_pack->>'state'='returned'":'0';
  add('delivery',`CASE
    ${artwork?`WHEN ${editArt} THEN 'redoArt' WHEN ${prepared} AND d.post_pack IS NULL THEN 'submitArt'
      WHEN d.post_pack->>'state'='approved' THEN 'registerPost'`:''}
    WHEN ${fix} IS NOT NULL THEN 'fixDelivery'
    ${has('kol_versions','exchange')?"WHEN v.status='rejected' AND v.exchange IS NOT NULL AND v.feedback IS NULL THEN 'relayContent'":''}
    WHEN v.status='rejected' THEN 'fixContent'
    WHEN d.kind='live' THEN 'live' WHEN k.is_koc=1 THEN 'koc'
    WHEN (v.id IS NULL OR v.kind<>'draft') AND ${receipt} THEN 'received' ELSE 'content' END`,
    `work k JOIN kol_deliverables d ON d.collab_id=k.id LEFT JOIN kol_versions v ON ${version}
      WHERE d.status='pending' AND k.stage IN ('invited','content') ${live?'AND NOT ('+formalLive+')':''} AND (v.id IS NULL OR v.status<>'submitted' OR ${fix} IS NOT NULL)
      ${artwork?"AND d.post_pack->>'state' IS NOT 'pending'":''}
      ${kocFilter}`,'d.id',
    `COALESCE(${artwork?end("d.post_pack->>'due'")+',':''}${kocDue},d.live_start,${end(dueDay)})`,'CAST(d.seq AS TEXT)',
    `COALESCE(${artwork?`CASE WHEN ${editArt} THEN d.post_pack->>'$.votes[#-1].note' END,`:''}${fix},CASE WHEN v.status='rejected' THEN (SELECT a.comment FROM kol_approvals a WHERE a.collab_id=k.id AND a.step=v.kind
      AND a.ref_id=v.id AND a.status='rejected' ORDER BY a.id DESC LIMIT 1) END)`);
  add('delivery','content',`work k WHERE k.stage IN ('invited','content')
    AND NOT EXISTS(SELECT 1 FROM kol_deliverables d WHERE d.collab_id=k.id) ${kocFilter}`,'NULL',`COALESCE(${kocDue},${end('k.delivery_date')})`);
  const acceptance=has('kol_deliverables','delivery_key')?
    "CASE WHEN k.is_koc=0 AND d.delivery_key IS NOT NULL THEN 'verifyPost' ELSE 'accept' END":'accept';
  add('delivery',acceptance,`work k JOIN kol_deliverables d ON d.collab_id=k.id WHERE d.status='published'
    AND NOT EXISTS(SELECT 1 FROM kol_approvals a WHERE a.collab_id=k.id AND a.step='publish'
    AND a.status='pending' AND (a.ref_id IS NULL OR a.ref_id=d.id))`,'d.id',end('k.delivery_date'),'CAST(d.seq AS TEXT)');
  if(gate) add('samples','kocPlan',`work k JOIN kol_koc_gate g ON g.id=k.id WHERE k.stage='content'
      AND g.blocker IN ('choose','plan') AND IFNULL(g.koc_disposition,'')<>'stop'`,'k.id',end('k.koc_next'));
  add('samples',"CASE p.status WHEN 'rejected' THEN 'fixSample' WHEN 'approved' THEN 'ship' ELSE 'receipt' END",
    `work k JOIN kol_sample_plans p ON p.collab_id=k.id WHERE p.status IN ('approved','shipped') OR
      (p.status='rejected' AND (k.is_koc=1 OR k.stage IN ('negotiating','contract_review','contracted','invited','content'))
        AND p.id=(SELECT MAX(x.id) FROM kol_sample_plans x WHERE x.collab_id=k.id))`,
    'p.id',has('kol_sample_plans','ship_by')?`CASE WHEN p.status='approved' THEN ${end('p.ship_by')} END`:'NULL','NULL',
    `(SELECT a.comment FROM kol_approvals a WHERE a.collab_id=k.id AND a.step='sample' AND a.ref_id=p.id AND a.status='rejected' ORDER BY a.id DESC LIMIT 1)`);
  const assigned=has('kol_samples','assigned_bd_id'),progressOwner=progressFor(assigned);
  // 仅经办 BD 和管理者有本单催办。未分配由主管处理。普通备注或阅读不会消掉这项任务。
  if(!escalation&&!brand&&has('kol_care_receipts')&&has('kol_sample_care_events')) {
    const allowed='r.shop_id IN (SELECT id FROM allowed)';
    const scoped=manager?allowed:allowed+' AND '+sampleScope(true,assigned).replaceAll('?','(SELECT uid FROM who)');
    const care=careQueue(shared?'1':scoped,assigned,has('kol_samples','video_step'),shared);
    add('samples','sampleCare',`(${care}) t CROSS JOIN who w
      WHERE NOT t.reported AND (w.manager OR w.uid=t.owner_id)`,'t.id','t.received_at+604800',
      't.product_title','NULL','t.shop_id,t.owner_id,t.collab_id,t.creator_username');
  }
  // 普通寄样验收留在站内。待审交给主管，退回按 WIB 复交日回到本单 BD。正式合作仍只走发布核对。
  if(!escalation&&!brand&&has('kol_samples','video_step')) {
    const mine=manager?'1':`${sampleBd}=w.uid AND ${sampleScope(true).replaceAll('?','w.uid')}`;
    const readyFrom=shared?'receipts r':'allowed sh CROSS JOIN kol_care_receipts r ON r.shop_id=sh.id';
    const readyOwner=shared&&!manager?sampleBd+'=w.uid':mine;
    add('samples','sampleReady',`${readyFrom}
        CROSS JOIN kol_samples s ON s.shop_id=r.shop_id AND s.id=r.sample_id CROSS JOIN who w
        WHERE s.status IN ('SHIPPED','CONTENT_PENDING') AND s.video_step IS NULL AND s.collab_id IS NULL
          AND (s.status='CONTENT_PENDING' OR r.received_at BETWEEN 1 AND unixepoch())
          AND ${hasFootage} AND ${readyOwner}`,'s.id','NULL','s.product_title','NULL',`s.shop_id,${sampleBd},NULL,s.creator_username`);
    add('samples',`CASE WHEN s.video_step='requested' THEN 'sampleWaive' WHEN s.video_step='submitted'
      THEN 'sampleVerify' ELSE 'sampleRedo' END`,
      `allowed sh CROSS JOIN kol_samples s INDEXED BY kol_sample_check_queue ON s.shop_id=sh.id AND s.video_step IS NOT NULL
        JOIN kol_sample_records check_event ON check_event.id=s.video_check_id AND check_event.shop_id=s.shop_id AND check_event.sample_id=s.id
        CROSS JOIN who w WHERE s.collab_id IS NULL AND s.incident IS NULL
        AND (s.video_step='returned' AND ${mine}${manager?" OR s.video_step IN ('submitted','requested') AND check_event.user_id<>w.uid":''})`,
      's.id',`CASE WHEN s.video_step='returned' THEN ${end("check_event.acceptance->>'due'")} END`,'s.product_title',
      "CASE WHEN s.video_step='returned' THEN check_event.summary END",`s.shop_id,${sampleBd},NULL,s.creator_username`);
  }
  const held=has('kol_samples','review_started')?'(s.review_started IS NOT NULL OR s.reviewed_at IS NOT NULL)':'0';
  // 只展示经办人明确安排且已到日期的回访。跟随合作或达人交接，无负责人时归安排人，不进入升级通知。
  if(has('kol_sample_progress_cache')||has('kol_sample_assignment')) {
    const scope=sampleScope(has('kol_contact_rules'),assigned).replaceAll('?','w.uid');
    // 0090 起只查当前到期的回访，旧日期和已清除的安排不会再按历史记录逐笔排除。
    // 负责人和可见范围仍随合作、达人及账号交接实时判断。
    if(has('kol_sample_progress_cache')) {
      add('samples','sampleVisit',`allowed b
        CROSS JOIN kol_sample_progress_cache p INDEXED BY kol_sample_progress_visit ON p.shop_id=b.id
        CROSS JOIN kol_samples s ON ${progressKey} CROSS JOIN who w
        WHERE p.next_on IS NOT NULL AND p.next_on<=date('now','+7 hours')
          ${manager?'':`AND ${progressOwner}=w.uid AND ${scope}`}`,
        's.id',end('p.next_on'),'s.product_title','NULL',`s.shop_id,${progressOwner},s.collab_id,s.creator_username`);
    } else add('samples','sampleVisit',`kol_sample_assignment p JOIN allowed b ON b.id=p.shop_id
      JOIN kol_samples s ON s.shop_id=p.shop_id AND s.id=p.sample_id
      CROSS JOIN who w WHERE p.kind='remind' AND p.next_on<=date('now','+7 hours')
        AND NOT EXISTS(SELECT 1 FROM kol_sample_records newer WHERE newer.shop_id=p.shop_id AND newer.sample_id=p.sample_id
          AND newer.kind IN ('remind','clear') AND newer.id>p.id)
        AND (w.manager OR (p.owner_id=w.uid AND ${scope}))`,
      's.id',end('p.next_on'),'s.product_title','NULL','s.shop_id,p.owner_id,s.collab_id,s.creator_username');
  }
  // 申请已限定活动店铺。按合作主键核对 deals 的相同条件，避免为每笔未关联申请扫描活动合作。
  add('samples',`CASE WHEN s.status<>'PENDING' THEN 'dispatch' WHEN ${held} THEN 'verifySample' ELSE 'application' END`,`kol_samples s
    JOIN allowed b ON b.id=s.shop_id LEFT JOIN kol_collabs k ON k.id=s.collab_id AND k.shop_id=s.shop_id
       AND ${openDeal} AND EXISTS(SELECT 1 FROM creators rel WHERE rel.id=k.creator_id)
    LEFT JOIN creators c ON c.id=COALESCE(s.creator_id,${assigned?'(SELECT creator_id FROM kol_creator_accounts WHERE shop_id=s.shop_id AND open_id=s.creator_open_id),':''}(SELECT id FROM creators WHERE handle=s.creator_username)) CROSS JOIN who w
    WHERE s.source='tiktok' AND s.status IN ('PENDING','AWAITING_SHIPMENT')
    ${isTZ(u)?'':`AND (s.status<>'PENDING' OR (w.manager AND ${held}))`}
    ${manager?'':'AND '+sampleScope(has('kol_contact_rules'),assigned).replaceAll('?','w.uid')}`,'s.id',
    "CASE WHEN s.status='PENDING' THEN s.approve_deadline ELSE s.ship_deadline END",'s.product_title','NULL',
    `s.shop_id,COALESCE(k.bd_user_id,c.owner_user_id${assigned?',s.assigned_bd_id':''}),k.id,COALESCE(c.handle,s.creator_username)`);
  // 无负责人、没登记跟进、没有实际入站回复的自动信号待核实。未读同步时间不能充当回复时间。
  const lead='f.owner_id IS NULL AND f.followup_id IS NULL AND f.reply_key IS NULL';
  if(has('kol_follow_queue')) add('follow',`CASE WHEN ${lead} THEN
      CASE WHEN f.sample_key IS NULL THEN 'leadChat' WHEN f.unread_key IS NULL THEN 'leadSample' ELSE 'leadBoth' END
    WHEN f.reply_key>COALESCE((SELECT json_extract(z.seen,'$[1]') FROM kol_followups z WHERE z.id=f.followup_id),'') THEN 'reply'
    WHEN f.state='revisit' THEN 'revisit' WHEN f.state='creator' THEN 'creator'
    WHEN f.state='team' THEN 'team' ELSE 'follow' END`,`kol_follow_queue f JOIN allowed a ON a.id=f.shop_id CROSS JOIN who w
    WHERE f.state NOT IN ('done','stop') AND (w.manager OR f.owner_id=w.uid OR f.owner_id IS NULL)
      ${priorityOnly?'AND (f.owner_id IS NOT NULL OR f.followup_id IS NOT NULL OR f.reply_key IS NOT NULL)':''}`,'f.followup_id',
    `CASE WHEN ${lead} THEN NULL WHEN f.fresh=1 THEN f.last_at+172800 ELSE f.due END`,'f.next_step','NULL','f.shop_id,f.owner_id,NULL,f.handle');
  if(has('kol_review_due')) add('review','review',`kol_review_due r JOIN allowed a ON a.id=r.shop_id CROSS JOIN who w
    WHERE (w.manager OR r.bd_user_id=w.uid)`,'r.window_days','r.due_at','NULL','NULL','r.shop_id,r.bd_user_id,r.collab_id,r.handle');
  if(has('kol_issues','serious')) add('risk','issue',`work k JOIN kol_issues i ON i.collab_id=k.id
    WHERE i.serious=1 AND i.resolved_at IS NULL`,'i.id','i.created_at+172800');
  if(manager && has('kol_intake')) add('risk','intake',`kol_intake i JOIN allowed a ON a.id=i.shop_id
    WHERE i.void_at IS NULL AND i.verified_at IS NULL`,'i.id','NULL','i.document','NULL','i.shop_id,i.created_by,NULL,i.handle');
  // 合作可早于素材使用期结束。结案不移除仍需核对的授权提醒，保持店铺和 BD 边界。
  if(has('kol_usage_rights')) add('risk','renew',`kol_usage_rights r JOIN all_deals k ON r.collab_id=k.id
    CROSS JOIN who w WHERE r.source='kol' AND r.shop_id=k.shop_id AND (w.manager OR k.bd_user_id=w.uid)
    AND r.end_day BETWEEN date('now','+7 hours','-7 day') AND date('now','+7 hours','+7 day')`,'r.asset_id',end('r.end_day'),'r.purpose');
  if(manager && has('kol_contact_rules')) add('risk','conflict',`work k WHERE k.id=(SELECT MIN(x.id) FROM work x WHERE x.creator_id=k.creator_id)
    AND EXISTS(SELECT 1 FROM work other WHERE other.creator_id=k.creator_id AND other.bd_user_id IS NOT k.bd_user_id)`,'k.creator_id');
  const interrupted=has('outreach_items','claimed_at')?"OR (i.status='sending' AND i.claimed_at<unixepoch()-960)":'';
  add('risk','batch',`outreach_batches b JOIN allowed a ON a.id=b.shop_id CROSS JOIN who w
    WHERE (w.manager OR b.created_by=w.uid) AND EXISTS(SELECT 1 FROM outreach_items i WHERE i.batch_id=b.id
      AND (i.status IN ('unknown','partial') OR (i.status='failed' AND b.status<>'cancelled') ${interrupted}))`,
    'b.id','NULL','b.name','NULL','b.shop_id,b.created_by,NULL,NULL');
  return arms;
}

const filters:Record<string,string>={
  priority:"q.bucket='priority'",later:"q.bucket='later'",signals:"q.bucket='signals'",
  leadChat:"q.task='leadChat'",leadSample:"q.task='leadSample'",leadBoth:"q.task='leadBoth'",
  kolWork:"q.deal IS NOT NULL AND q.koc=0 AND q.task NOT IN ('application','verifySample','dispatch','sampleVisit','sampleCare')",
  kocTasks:'q.koc=1',applications:"q.task IN ('application','verifySample')",
  expired:"q.task='application' AND q.due<unixepoch()",verifySample:"q.task='verifySample'",dispatch:"q.task='dispatch'",
  replies:"q.task='reply'",visits:"q.task IN ('sampleVisit','sampleCare','revisit')",sampleCare:"q.task='sampleCare'",
  sampleVisit:"q.task='sampleVisit'",sampleChecks:"q.task IN ('sampleVerify','sampleWaive','sampleRedo','sampleReady')",
  approval:"(q.area='approval' OR q.task IN ('sampleVerify','sampleWaive'))",
  escalate:`q.bucket='priority' AND q.task<>'sampleVisit' AND ((q.area IN ('follow','samples','review') OR q.task IN ('fixDelivery','fixContent','verify','adjustment','issue'))
      AND q.due<unixepoch() OR q.owner_id IS NULL AND q.area IN ('follow','samples','delivery')
      OR q.task IN ('resubmit','fixProof','fixSample','verifySample'))`,
  all:"q.bucket<>'signals'",free:"q.bucket<>'signals' AND q.owner_id IS NULL",overdue:'q.due<unixepoch()',
  follow:"q.area='follow' AND q.bucket<>'signals'",
  duePay:"q.area='payment' AND q.task IN ('pay','fixProof') AND q.due<=unixepoch()+172800",
  soon:'q.due BETWEEN unixepoch() AND unixepoch()+172800',
  returned:"q.task IN ('fixProof','resubmit','fixSample','relayContent','fixContent','fixDelivery','sampleRedo','redoArt') OR (q.task IN ('list','terms') AND q.note IS NOT NULL)",
};
export async function desk(env:Env,u:SessionUser,opts:{count?:boolean;today?:boolean;filter?:string;shop?:number;page?:number}={}) {
  const types=blankTypes();
  const empty:DeskSummary={priority:0,later:0,signals:0,koc:0};
  if(!canSeeKol(u)) return {total:0,types,summary:empty,items:[] as Work[],links:{follow:false,handover:false}};
  const filter=opts.filter==='escalate' && u.role==='admin'?'escalate':deskFilters.find(x=>x===opts.filter)??'priority';
  const where=(f:typeof deskFilters[number]|'escalate')=>filters[f]??`q.area='${f}'`;
  const match=where(filter);
  const breakdown=deskTypes.map(f=>`COUNT(*) FILTER(WHERE ${where(f)}) OVER () AS ${f}`).join(',');
  const has=await features(env);
  // 只有导航的独立计数可以预先排除线索，页面仍需对全部分类计数。
  const priorityOnly=!!opts.count && filter==='priority';
  // 签收视图涉及订单、档案和合作。催片与候选送审只展开一次，先按活动店铺、BD 可见范围过滤。
  // 负责人仍由各任务按照当前归属判断。升级提醒、品牌账号和旧库不增加这次查询。
  const shared=filter!=='escalate'&&u.role!=='brand_manager'&&has('kol_care_receipts')&&has('kol_sample_care_events')
    &&has('kol_samples','video_step')&&has('kol_samples','assigned_bd_id');
  const receipts=shared?`receipts AS MATERIALIZED (
    SELECT r.* FROM allowed sh CROSS JOIN kol_care_receipts r ON r.shop_id=sh.id
      ${canActAs(u,'supervisor')?'':`CROSS JOIN kol_samples s ON s.shop_id=r.shop_id AND s.id=r.sample_id
      CROSS JOIN who w WHERE ${sampleScope(true).replaceAll('?','w.uid')}`}),`:'';
  const arms=sources(has,u,priorityOnly,filter==='escalate',shared);
  const links={follow:has('kol_follow_queue'),handover:has('kol_collabs','assignment_revision')};
  const fields='area,task,shop_id,owner_id,deal,handle,ref,due,detail,note';
  const bucket=`CASE WHEN q.task IN ('leadChat','leadSample','leadBoth') THEN 'signals'
        WHEN q.task='application' AND q.due>unixepoch()+172800 THEN 'later' ELSE 'priority' END`;
  const digest=opts.today&&priorityOnly?
    `,COUNT(*) FILTER(WHERE ${where('approval')}) approvals,COUNT(*) FILTER(WHERE ${where('duePay')}) duePay`:'';
  // 导航及今日摘要先在每个权限来源内计数，避免复制全部行及备注后才统计。
  // D1 每层复合查询最多五个 SELECT。分组不强制物化，普通列表也免去中间复制。
  const groups:string[]=[];
  let level=priorityOnly?arms.map(arm=>`SELECT COUNT(*) n${digest}
    FROM (WITH ready(${fields}) AS (${arm}) SELECT * FROM ready) q
    CROSS JOIN allowed sh ON sh.id=q.shop_id WHERE (${bucket})='priority'`):arms;
  do {
    const next:string[]=[];
    for(let i=0;i<level.length;i+=5) {
      const name='part'+groups.length;
      groups.push(`${name} AS (${level.slice(i,i+5).join(' UNION ALL ')})`);
      next.push('SELECT * FROM '+name);
    }
    level=next;
  } while(level.length>5);
  const union=level.join(' UNION ALL ');
  // 先按权限分组。每个申请独立审核，只有未进入人工处理的远期申样推迟展示。
  // 统计和当前页共用一次查询，空筛选也保留三个分组的数量。
  const order='q.due IS NULL,q.due,q.area,q.shop_id,q.deal,q.task,q.ref,q.handle';
  // 带权限的队列只在语法树里展开一次。窗口同时给出当前筛选和各分类总数，
  // 首屏用 LIMIT，空筛选保留统计，深页按实际匹配数回到末页。
  const requested=Math.max(0,Number.isSafeInteger(opts.page)?opts.page!-1:0);
  const ranking=`q.matched DESC,${order}`;
  const pageRows=requested
    ?`SELECT * FROM (SELECT q.*,ROW_NUMBER() OVER (ORDER BY ${ranking}) pos FROM scored q)
        WHERE (pos-1)/${deskSize}=MIN(?,MAX(0,total-1)/${deskSize}) AND (matched OR total=0 AND pos=1)`
    :`SELECT * FROM scored q ORDER BY ${ranking} LIMIT ${deskSize}`;
  const pictures=has('kol_samples','shipment_lines')&&filter!=='escalate';
  const totals=`counts AS (${union})
    SELECT SUM(n) total${digest?',SUM(approvals) approvals,SUM(duePay) duePay':''} FROM counts`;
  const query=`WITH who AS (SELECT ? uid,? role,? manager),allowed AS (
      SELECT id,name FROM shops WHERE status='active' AND (? OR id IN (SELECT value FROM json_each(?))) AND (?=0 OR id=?)),
    all_deals AS (SELECT k.*,c.handle FROM kol_collabs k JOIN creators c ON c.id=k.creator_id JOIN allowed sh ON sh.id=k.shop_id),
    deals AS (SELECT * FROM all_deals k WHERE ${openDeal}),
    work AS (SELECT k.* FROM deals k CROSS JOIN who w WHERE w.manager OR k.bd_user_id=w.uid),
    ${receipts}${groups.join(',')},
    ${priorityOnly?totals:`queue(${fields}) AS (${union}),
    scoped AS (
      SELECT q.*,COALESCE(k.is_koc,0) koc,${bucket} bucket
      FROM queue q CROSS JOIN allowed sh ON sh.id=q.shop_id LEFT JOIN kol_collabs k ON k.id=q.deal AND k.shop_id=q.shop_id)
    ${opts.count?`SELECT COUNT(*) total FROM scoped q WHERE ${match}`:`,
    scored AS (SELECT q.*,CASE WHEN ${match} THEN 1 ELSE 0 END matched,
      COUNT(*) FILTER(WHERE ${match}) OVER () total,COUNT(*) FILTER(WHERE bucket='priority') OVER () priority,
      COUNT(*) FILTER(WHERE bucket='later') OVER () later,COUNT(*) FILTER(WHERE bucket='signals') OVER () signals,
      ${breakdown} FROM scoped q),
    current_page AS (${pageRows})
    SELECT q.*,sh.name shop,us.display_name owner
        ${pictures?",pic.product_id,pic.sku_id,CASE WHEN pic.source='manual' THEN pic.shipment_lines END shipment_lines":''}
      FROM current_page q
      ${pictures?`LEFT JOIN kol_samples pic ON q.task IN ('application','dispatch','sampleVisit','sampleCare','verifySample','sampleVerify','sampleWaive','sampleRedo','sampleReady')
        AND pic.shop_id=q.shop_id AND pic.id=q.ref`:''}
      LEFT JOIN allowed sh ON sh.id=q.shop_id LEFT JOIN users us ON us.id=q.owner_id WHERE q.matched OR q.total=0 ORDER BY ${order}`}`}`;
  const rows=await env.DB.prepare(query).bind(u.id,u.role,Number(canActAs(u,'supervisor')),Number(u.shop_scope==='*'),
    JSON.stringify(u.shop_scope.split(',').map(Number).filter(Number.isSafeInteger)),opts.shop||0,opts.shop||0,
    ...(opts.count||!requested?[]:[requested])).all<Work & DeskSummary & Totals & {matched?:number;approvals?:number;duePay?:number}>();
  const first=rows.results[0];
  const summary=opts.count||!first?empty:{priority:first.priority,later:first.later,signals:first.signals,koc:first.kocTasks};
  if(!opts.count&&first) for(const key of deskTypes)types[key]=first[key];
  const home=digest&&opts.count?{today:{approval:first?.approvals??0,duePay:first?.duePay??0}}:{};
  return {...home,links,summary,types,total:first?.total??0,items:opts.count?[]:rows.results.filter(t=>t.matched)};
}

// 仅页面使用精确表单地址。提醒消息仍用原来的通用链接，KOC、跨业务入口不变。
export function deskActionUrl(t:Work) {
  if(!t.deal||t.koc!==0)return taskUrl(t);
  const deal='/kol/c/'+t.deal+'#',ref=Number(t.ref);
  if(t.task==='vote')return deal+'vote-'+ref;
  if(['checkArt','submitArt','redoArt'].includes(t.task))return deal+'art-'+ref;
  if(t.task==='registerPost')return deal+'delivery-'+ref;
  if(t.task==='rate')return deal+'ratings';
  if(t.task==='liveBrief')return deal+'brief-form';
  if(t.task==='postLive')return deal+'delivery-'+ref;
  if(['planLive','makeupLive','prepareLive','actualLive','shortLive'].includes(t.task))return deal+'live-'+ref;
  if(t.area==='payment'&&t.task!=='adjustment')return deal+'pay-'+ref;
  if(t.task==='ship'||t.task==='receipt')return deal+'sample-'+ref;
  const section:Record<string,string>={
    tzChange:'change-check',tzIntent:'commercial',tzTerms:'commercial',list:'proposal',terms:'terms',sign:'signature',contractReturn:'signature',invite:'invite',checkInvite:'invite',
    close:'journey',accept:'deliverables',verifyPost:'deliverables',live:'lives',fixSample:'sample-plan',issue:'journey',
    content:'journey',received:'journey',fixDelivery:'journey',fixContent:'journey',relayContent:'journey',
  };
  return section[t.task]?deal+section[t.task]:taskUrl(t);
}

export function taskUrl(t:Work){
  if(t.area==='follow') return `/kol/follow/${t.shop_id}/${encodeURIComponent(t.handle??'')}`;
  if(t.task==='intake') return `/kol/intake/${Number(t.ref)}`;
  if(['sampleVerify','sampleWaive','sampleRedo','sampleReady'].includes(t.task))return `/kol/koc/${t.shop_id}/${encodeURIComponent(String(t.ref))}#acceptance`;
  if(t.task==='sampleCare') return `/kol/koc/${t.shop_id}/${encodeURIComponent(String(t.ref))}#care`;
  if(t.task==='sampleVisit') return `/kol/koc/${t.shop_id}/${encodeURIComponent(String(t.ref))}#tracking`;
  if(t.task==='batch') return `/kol/outreach/${Number(t.ref)}`;
  if(t.task==='conflict') return `/kol/identities/${Number(t.ref)}?shop=${t.shop_id}`;
  if(t.area==='review') return `/kol/reviews/${t.deal}?day=${Number(t.ref)}`;
  if(['application','verifySample','dispatch'].includes(t.task)) return `/kol/samples?tab=${t.task==='dispatch'?'to_ship':'pending'}&shop=${t.shop_id}&sample=${encodeURIComponent(String(t.ref))}`;
  if(t.task==='renew') return `/own/assets/kol/${Number(t.ref)}#rights`;
  const anchor=t.task==='boost'?'#codes':t.task==='vote'?'#approve':t.task==='adjustment'?'#settlement':t.task==='live'?'#lives':t.task==='fixContent'?'#content':
    t.task.startsWith('koc')?'#koc':t.area==='payment'?'#debt':t.area==='delivery'&&t.ref&&t.detail?'#delivery-'+Number(t.ref):'';
  return `/kol/c/${t.deal}${anchor}`;
}
