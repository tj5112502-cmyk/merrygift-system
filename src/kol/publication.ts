import {checkedCover,needPack,readPack} from './post_pack';
import {external} from './content_exchange';
import {assertExecution,workReady} from './contract_evidence';
import {releaseFinal} from './boost';
// 一条交付、一份审过的初稿、一个平台 ID。原监测周期和采样永远保留。
import { now, jakartaDay, type Env, type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { resolveUrl } from '../hub/video_watch';
import { approverRoles, canOperate, canActAs, type Stage } from './rules';
import { KolError, normHandle, type Collab, type Deliverable } from './service';

type Fields = { post_pack?:string|null;platform_video_id?:string|null; delivery_key?:string|null; registered_at?:number;
  product_id?:string|null; authorization_ref?:string|null; draft_ref?:number|null; script_ref?:number|null;
  return_note?:string|null; revision_due?:string|null; actual_start?:number|null; room_id?:string|null };
export type Slot = Deliverable & Fields;
type Version = {id:number;kind:string;status:string;version:number;delivery_seq?:number|null;parent_script?:number|null;brief_ref?:number|null;exchange?:string|null;feedback?:string|null;submitted_by?:number|null};
export type PublicationForm = {
  deliverable_id?:number|null; url:string; ad_code?:string|null; matches_draft:boolean; product_ok:boolean;
  claim?:string; published_at?:string; product_id?:string; authorization_ref?:string;
  draft_id?:number; script_id?:number; revision?:string;post_revision?:string;matches_post?:boolean;
};

const stale = '交付、商品或视频归属有变化，请刷新核对';
const invalid = '请使用这个达人的完整 TikTok 链接，核对店铺和商品';
const versionError = '请为这条交付选择已批准且未占用的版本';
const badTime = '请核对实际发布时间，不能晚于现在';
const staleVote = '这条审批已处理或不存在';

function products(json:string|null|undefined,key:string) {
  if (!json) return [];
  try {
    const list:Record<string,string>[] = JSON.parse(json);
    return [...new Set(list.map(v=>String(v[key]??'')).filter(Boolean))];
  } catch { throw new KolError(invalid); }
}

export async function claimList(env:Env,c:Collab,selected?:string) {
  return (await env.DB.prepare(`SELECT v.video_id,v.title,v.post_time FROM creator_videos v
    JOIN creators u ON u.id=? AND LOWER(LTRIM(v.username,'@'))=LOWER(u.handle)
    WHERE v.shop_id=? AND (v.creator_id IS NULL OR v.creator_id=u.id) AND v.kind='kol'
      AND (v.collab_id IS NULL OR v.collab_id=?) AND NOT EXISTS(
        SELECT 1 FROM kol_deliverables d WHERE d.platform_video_id=v.video_id AND d.status!='pending')
    ORDER BY v.video_id=? DESC,v.post_time DESC LIMIT 30`)
    .bind(c.creator_id,c.shop_id,c.id,selected||'').all<{video_id:string;title:string|null;post_time:number|null}>()).results;
}

export function eligibleVersions(list:Version[],ds:Slot[],d:Slot,kind:'script'|'draft') {
  const latest=list.filter(v=>v.kind===kind && v.delivery_seq===d.seq).sort((a,b)=>b.id-a.id)[0];
  const brief=list.filter(v=>v.kind==='brief').sort((a,b)=>b.id-a.id)[0];
  const available = list.filter(v=>v.status==='approved' && v.kind===kind
    && (!v.brief_ref||v.brief_ref===brief?.id)
    && (latest ? v.id===latest.id : v.delivery_seq==null)
    && (kind!=='draft' || !ds.some(x=>x.id!==d.id && x.draft_ref===v.id)));
  // 旧版本没有逐条绑定，不能把已发视频原来使用的份额再次用掉。
  const reserved = kind==='draft' ? ds.filter(x=>x.kind==='video' && x.id!==d.id && x.status!=='pending' && !x.draft_ref).length : 0;
  const old = available.filter(v=>v.delivery_seq==null).sort((a,b)=>a.version-b.version).slice(0,reserved);
  return available.filter(v=>!old.includes(v));
}

function choose(list:Version[],id:number|undefined,required:boolean) {
  const found=id ? list.find(v=>v.id===id) : list.length===1 ? list[0] : null;
  if (!found && (required || id)) throw new KolError(versionError);
  return found ?? null;
}

function actualTime(raw:string|undefined,t:number,known?:number|null) {
  const parsed = raw && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(raw) ? Date.parse(raw+':00+07:00')/1000 : NaN;
  if (raw && (!Number.isInteger(parsed) || new Date((parsed+25200)*1000).toISOString().slice(0,16)!==raw)) throw new KolError(badTime);
  if (known && raw && Math.floor(known/60)!==Math.floor(parsed/60)) throw new KolError(badTime);
  const at = known || parsed;
  if (!Number.isSafeInteger(at) || at<=0 || at>t) throw new KolError(badTime);
  return at;
}

type Found = {kind:string;username:string;creator_id:number|null;collab_id:number|null;products_json:string|null;post_time:number|null;track_id:number|null};
async function content(env:Env,c:Collab,d:Slot,f:PublicationForm,handle:string,t:number) {
  const claim=f.claim?.trim();
  if (claim && (f.url.trim() || d.kind!=='video' || !/^\d{8,25}$/.test(claim))) throw new KolError(invalid);
  const raw=claim ? `https://www.tiktok.com/@${handle}/video/${claim}` : f.url.trim();
  if (!/^https:\/\/(?:(?:www|vt|vm|m)\.)?tiktok\.com\//i.test(raw)) throw new KolError(invalid);
  if (d.kind==='live') {
    const match=raw.match(/^https:\/\/(?:(?:www|m)\.)?tiktok\.com\/@([\w.]+)\/live\/?(?:[?#].*)?$/i);
    if (!match || normHandle(match[1])!==handle) throw new KolError(invalid);
    return {url:raw,vid:null,at:actualTime(f.published_at,t,d.actual_start),source:'live',v:null};
  }
  const resolved=await resolveUrl(raw);
  if (!resolved || resolved.handle!==handle || !/^https:\/\/www\.tiktok\.com\/@[\w.]+\/video\/\d{8,25}$/.test(resolved.url)) throw new KolError(invalid);
  const vid=resolved.videoId;
  const v=await env.DB.prepare('SELECT * FROM creator_videos WHERE shop_id=? AND video_id=?').bind(c.shop_id,vid).first<Found>();
  if ((claim && !v) || (v && (v.kind!=='kol' || normHandle(v.username||'')!==handle ||
    (v.creator_id!=null && v.creator_id!==c.creator_id) || (v.collab_id!=null && v.collab_id!==c.id)))) throw new KolError(invalid);
  // 平台发布时间优先。完整链接没有采集记录时可手填，时间戳推断单独标记来源。
  const embedded=Number(BigInt(vid)>>32n);
  const known=v?.post_time || (!f.published_at && embedded>=1451606400 ? embedded : null);
  const at=actualTime(f.published_at,t,known);
  if (c.invited_at && at<c.invited_at) throw new KolError(badTime);
  return {url:`https://www.tiktok.com/@${handle}/video/${vid}`,vid,at,source:v?.post_time?'platform':f.published_at?'manual':'video_id',v};
}

async function transact(env:Env,sql:D1PreparedStatement[],message:string) {
  try { return await env.DB.batch(sql); }
  catch(e) {
    if (/NOT NULL constraint failed: kol_events.collab_id|UNIQUE constraint failed: (kol_deliverables|video_tracks|kol_approvals)|KOC sample unresolved|content review pending|final artwork review required|live evidence unresolved/i.test(String(e))) throw new KolError(message);
    throw e;
  }
}

export async function register(env:Env,user:SessionUser,c:Collab,ds:Slot[],d:Slot,f:PublicationForm) {
  if (!canOperate(user,c.bd_user_id) || !inShopScope(user.shop_scope,c.shop_id)) throw new KolError('没有权限');
  await assertExecution(env,c);
  if (!f.matches_draft || !f.product_ok) throw new KolError('请确认：按审过的初稿发布、挂车商品正确');
  if (d.kind!==c.kind || (f.revision!=null && f.revision!==(d.delivery_key??''))) throw new KolError(stale);
  const db=env.DB;
  const [creator,versions]=await Promise.all([
    db.prepare('SELECT handle FROM creators WHERE id=?').bind(c.creator_id).first<{handle:string}>(),
    db.prepare('SELECT * FROM kol_versions WHERE collab_id=?').bind(c.id).all<Version>(),
  ]);
  const handle=normHandle(creator?.handle||'');
  const t=now(),key=crypto.randomUUID();
  const {url,vid,at,source,v}=await content(env,c,d,f,handle,t);
  const paidVideo=!c.is_koc && d.kind==='video';
  const latest=Math.max(0,...versions.results.map(v=>v.id));
  if (versions.results.some(v=>v.status==='submitted' && (v.delivery_seq==null || v.delivery_seq===d.seq))) {
    throw new KolError('上一版还在审批中');
  }
  const strict=external(c);
  const draft=choose(eligibleVersions(versions.results,ds,d,'draft'),f.draft_id,paidVideo && (strict||c.draft_rounds!==0));
  const script=choose(eligibleVersions(versions.results,ds,d,'script'),f.script_id || draft?.parent_script || undefined,
    paidVideo && (strict||(c.script_rounds??0)>0));
  if(strict&&(!draft?.exchange||!script?.exchange||!draft.brief_ref||draft.brief_ref!==script.brief_ref||
    draft.parent_script!==script.id||draft.delivery_seq!==d.seq||script.delivery_seq!==d.seq))throw new KolError(versionError);
  if (draft?.parent_script && draft.parent_script!==script?.id) throw new KolError(versionError);
  const agreed=products(c.products,'product_id'), seen=products(v?.products_json,'id');
  const matching=agreed.length ? agreed.filter(id=>!seen.length || seen.includes(id)) : seen;
  const product=f.product_id?.trim() || (matching.length===1?matching[0]:null);
  if (d.kind==='video' && (agreed.length || seen.length) && (!product || !matching.includes(product))) throw new KolError(invalid);
  if (d.kind==='live' && product && agreed.length && !agreed.includes(product)) throw new KolError(invalid);
  const pack=readPack(d);
  if(strict){
    if(!pack||pack.state!=='approved'||pack.slot!==d.id||pack.draft!==draft?.id||pack.product!==product||
      !f.matches_post||f.post_revision!==pack.revision)throw new KolError(needPack);
    await checkedCover(env,c.id,pack);
  }
  const rights=f.authorization_ref?.trim()||null, code=f.ad_code?.trim()||null;
  if ((product?.length||0)>80 || (rights?.length||0)>300 || (code?.length||0)>512 || url.length>500) throw new KolError(invalid);
  const snapshot=JSON.stringify({slot:d.id,seq:d.seq,key,previous:d.delivery_key??null,vid,url,at,source,product,rights,
    post:pack?.revision??null,script:script?.id??null,draft:draft?.id??null,adCode:code,room:d.room_id??null});
  // 若交付已变，标量子查询为空，事件的非空约束令整批回滚。重新检查操作者、审批档位和监测归属。
  const sql=[db.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text,delivery_json)
    VALUES((SELECT c.id FROM kol_collabs c JOIN kol_deliverables d ON d.collab_id=c.id JOIN creators cr ON cr.id=c.creator_id
      WHERE c.id=? AND c.shop_id=? AND c.creator_id=? AND c.bd_user_id IS ? AND c.stage='content' AND c.kind=d.kind AND ${workReady.replaceAll('kol_collabs.','c.')}
        AND c.content_flow IS ? AND c.quote_minor IS ? AND c.products IS ? AND cr.handle=? AND d.id=? AND d.status='pending' AND d.delivery_key IS ? AND d.post_pack IS ?
        AND COALESCE((SELECT MAX(v.id) FROM kol_versions v WHERE v.collab_id=c.id),0)=?
        AND NOT EXISTS(SELECT 1 FROM kol_deliverables other WHERE other.id<>d.id AND (
          (other.publish_url=? AND (? IS NOT NULL OR ? IS NULL))
          OR (? IS NOT NULL AND (other.platform_video_id=? OR (other.platform_video_id IS NULL
            AND instr(replace(replace(other.publish_url,'?','/'),'#','/')||'/', '/video/'||?||'/')>0)))))
        AND (? IS NULL OR (
          (?=0 OR EXISTS(SELECT 1 FROM creator_videos cv WHERE cv.shop_id=c.shop_id AND cv.video_id=?))
          AND NOT EXISTS(SELECT 1 FROM creator_videos v WHERE v.video_id=? AND
            (v.kind='own' OR (v.shop_id=c.shop_id AND (v.collab_id IS NOT NULL AND v.collab_id<>c.id
               OR v.creator_id IS NOT NULL AND v.creator_id<>c.creator_id OR LOWER(LTRIM(v.username,'@'))<>LOWER(cr.handle)
               OR v.products_json IS NOT ? OR v.post_time IS NOT ?))))
          AND (SELECT COUNT(*) FROM video_tracks WHERE video_id=? OR url=?)<=1
          AND NOT EXISTS(SELECT 1 FROM video_tracks x WHERE (x.video_id=? OR x.url=?) AND (
            x.shop_id IS NOT NULL AND x.shop_id<>c.shop_id OR x.source='own' OR x.kind='own' OR
            x.video_id IS NOT NULL AND x.video_id<>? OR x.deliverable_id IS NOT NULL AND x.deliverable_id<>d.id OR
            x.collab_id IS NOT NULL AND x.collab_id<>c.id OR
            LOWER(LTRIM(COALESCE(x.account,x.creator_handle,cr.handle),'@'))<>LOWER(cr.handle)))
          AND (? IS NULL OR EXISTS(SELECT 1 FROM video_tracks x WHERE x.id=? AND x.video_id=?))
        ))),?,?,'publish',?,?)`)
    .bind(c.id,c.shop_id,c.creator_id,c.bd_user_id,c.content_flow??null,c.quote_minor,c.products,creator!.handle,d.id,d.delivery_key??null,d.post_pack??null,latest,
      url,vid,d.room_id??null,vid,vid,vid,vid,Number(!!v),vid,vid,v?.products_json??null,v?.post_time??null,vid,url,vid,url,vid,v?.track_id??null,v?.track_id??null,vid,
      t,user.id,`#${d.seq} · ${url}`,snapshot)];
  if (vid) {
    // 换链后原曲线仍保留在原交付历史里，退出当期归因，不可挪给另一条。
    sql.push(
      db.prepare('UPDATE video_stats SET collab_id=NULL WHERE track_id IN (SELECT id FROM video_tracks WHERE deliverable_id=? AND video_id<>?)').bind(d.id,vid),
      db.prepare('UPDATE creator_videos SET collab_id=NULL WHERE track_id IN (SELECT id FROM video_tracks WHERE deliverable_id=? AND video_id<>?)').bind(d.id,vid),
      db.prepare('UPDATE video_tracks SET collab_id=NULL WHERE deliverable_id=? AND video_id<>?').bind(d.id,vid),
      db.prepare(`INSERT INTO video_tracks(shop_id,collab_id,source,url,video_id,creator_handle,started_at,track_until,created_by,
        created_at,kind,origin,account,collect_url,cycle_start,cycle_days,product_id,deliverable_id)
        SELECT ?,?,'kol',?,?,?,?,?,?,?,'kol','auto',?,?,?,7,?,? WHERE NOT EXISTS(SELECT 1 FROM video_tracks WHERE video_id=? OR url=?)`)
        .bind(c.shop_id,c.id,url,vid,handle,t,t+7*86400,user.id,t,handle,url,t,product,d.id,vid,url),
      db.prepare(`UPDATE video_tracks SET collab_id=?,shop_id=?,deliverable_id=?,video_id=?,product_id=COALESCE(?,product_id),
        account=COALESCE(account,?),creator_handle=COALESCE(creator_handle,?),collect_url=COALESCE(collect_url,?)
        WHERE video_id=? OR url=?`).bind(c.id,c.shop_id,d.id,vid,product,handle,handle,url,vid,url),
      db.prepare(`UPDATE creator_videos SET collab_id=?,creator_id=?,track_id=(SELECT id FROM video_tracks WHERE video_id=?)
        WHERE shop_id=? AND video_id=?`).bind(c.id,c.creator_id,vid,c.shop_id,vid),
      db.prepare('UPDATE video_stats SET collab_id=?,shop_id=? WHERE video_id=?').bind(c.id,c.shop_id,vid)
    );
  }
  sql.push(
    db.prepare(`UPDATE kol_deliverables SET status='published',publish_url=?,published_at=?,registered_at=?,ad_code=?,
      delivery_key=?,platform_video_id=?,product_id=?,authorization_ref=?,draft_ref=?,script_ref=?,return_note=NULL,revision_due=NULL,updated_at=? WHERE id=?`)
      .bind(url,at,t,code,key,vid,product,rights,draft?.id??null,script?.id??null,t,d.id),
    ...approverRoles('publish',c.quote_minor).map(role=>db.prepare(`INSERT INTO kol_approvals(collab_id,step,ref_id,role,delivery_key,created_at)
      VALUES(?,'publish',?,?,?,?)`).bind(c.id,d.id,role,key,t)),
    db.prepare(`UPDATE kol_collabs SET stage=CASE WHEN EXISTS(SELECT 1 FROM kol_deliverables WHERE collab_id=? AND status='pending') THEN 'content' ELSE 'published' END,
      (publish_url,published_at,ad_code)=(SELECT publish_url,published_at,ad_code FROM kol_deliverables
       WHERE collab_id=? AND status!='pending' ORDER BY published_at,seq LIMIT 1),updated_at=? WHERE id=?`).bind(c.id,c.id,t,c.id),
    db.prepare('SELECT * FROM kol_collabs WHERE id=?').bind(c.id)
  );
  const results=await transact(env,sql,stale);
  Object.assign(c,results.at(-1)!.results[0]);
}

type Vote = {id:number;role:string;collab_id:number;ref_id:number;delivery_key:string;status:string};
export async function voteDelivery(env:Env,u:SessionUser,a:Vote,approve:boolean,note:string,revisionDue?:string|null):Promise<Stage> {
  const db=env.DB;
  const c=await db.prepare('SELECT * FROM kol_collabs WHERE id=?').bind(a.collab_id).first<Collab>();
  if (!c || !inShopScope(u.shop_scope,c.shop_id) || !canActAs(u,a.role)) throw new KolError('没有这一步的审批权限');
  if (a.status!=='pending') throw new KolError(staleVote);
  const comment=note.trim(),t=now(),key=a.delivery_key;
  if ((!approve || u.role==='admin') && !comment) throw new KolError('退回和代审请填写意见');
  const due=approve?null:revisionDue?.trim() || c.delivery_date;
  if (!approve && (!due || !/^\d{4}-\d\d-\d\d$/.test(due) || due<jakartaDay(t)! ||
    jakartaDay(Date.parse(due+'T00:00:00+07:00')/1000)!==due)) throw new KolError('退回请填写有效的下次交付日期');
  const sql=[
    db.prepare(`INSERT INTO kol_events(collab_id,at,user_id,kind,text,delivery_json)
      VALUES((SELECT c.id FROM kol_collabs c JOIN kol_deliverables d ON d.collab_id=c.id
        JOIN kol_approvals a ON a.ref_id=d.id AND a.delivery_key=d.delivery_key AND a.collab_id=c.id
        WHERE c.id=? AND c.shop_id=? AND c.stage IN ('content','published') AND d.status='published'
          AND a.id=? AND a.status='pending' AND a.delivery_key=? AND a.role=? AND a.step='publish'
          AND NOT EXISTS(SELECT 1 FROM kol_approvals prev WHERE prev.delivery_key=a.delivery_key AND prev.decided_by=?)
          AND NOT EXISTS(SELECT 1 FROM kol_changes ch WHERE ch.collab_id=c.id AND ch.status='pending' AND ch.kind IN ('quote','cancel'))
      ),?,?,'approval',?,?)`).bind(c.id,c.shop_id,a.id,key,a.role,u.id,t,u.id,
        `#${a.ref_id} · ${approve?'✓':'↩'} ${comment} ${due||''}`,JSON.stringify({slot:a.ref_id,key,approve,comment,due})),
    db.prepare(`UPDATE kol_approvals SET status=?,decided_by=?,comment=?,decided_at=? WHERE id=?`)
      .bind(approve?'approved':'rejected',u.id,comment||null,t,a.id),
    db.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id,after_json)
      VALUES(?,'user',?,'kol.approve.publish',?,?,?)`).bind(t,String(u.id),String(c.id),c.shop_id,JSON.stringify({slot:a.ref_id,key,approve,due})),
  ];
  if (!approve) sql.push(
    db.prepare(`UPDATE kol_approvals SET status='void' WHERE delivery_key=? AND status='pending'`).bind(key),
    db.prepare(`UPDATE kol_deliverables SET status='pending',return_note=?,revision_due=?,updated_at=? WHERE id=?`)
      .bind(comment,due,t,a.ref_id),
    db.prepare(`UPDATE kol_collabs SET stage='content',updated_at=?,(publish_url,published_at,ad_code)=
      (SELECT publish_url,published_at,ad_code FROM kol_deliverables WHERE collab_id=? AND status!='pending' ORDER BY published_at,seq LIMIT 1) WHERE id=?`).bind(t,c.id,c.id)
  );
  else sql.push(
    db.prepare(`UPDATE kol_deliverables SET status='accepted',accepted_at=?,updated_at=? WHERE id=?
      AND NOT EXISTS(SELECT 1 FROM kol_approvals WHERE delivery_key=? AND status!='approved')`).bind(t,t,a.ref_id,key),
    db.prepare(`UPDATE kol_collabs SET stage='accepted',accepted_at=?,updated_at=? WHERE id=?
      AND NOT EXISTS(SELECT 1 FROM kol_deliverables WHERE collab_id=? AND status!='accepted')`).bind(t,t,c.id,c.id),
    ...releaseFinal(env,c.id)
  );
  sql.push(db.prepare('SELECT stage FROM kol_collabs WHERE id=?').bind(c.id));
  const results=await transact(env,sql,'审批有变化或需要另一位审核人，请刷新核对');
  return (results.at(-1)!.results[0] as {stage:Stage}).stage;
}
