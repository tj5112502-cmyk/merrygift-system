// 邀约清理（2026-12-27 机主定，两店都开，各店名单和进度分开）：读出有效邀约，扣掉已有达人接受的，人确认后后台逐个移除。
// 移除前每个都重新查一次：已有人接受、已有人申样、正式合作在用的一律保留。平台写接口不自动重试，结果不明的停下等人核对。
import {now,type Env,type SessionUser} from '../env';
import {audit,getSetting,inShopScope} from '../lib/db';
import {loadShopCtx,ttsCall,ttsCooling,TtsError} from '../lib/tts';
import {KolError} from './service';
import {activeShops} from '../hub/sync';

export const CLEAN_DAYS=[3,7,14,30];
export const JOB_MAX=500;
const SCAN_TTL=86400, LEASE=900;
const SEARCH='/affiliate_seller/202508/target_collaborations/search';
const OPEN_DEAL="stage NOT IN ('closed','cancelled','rejected')";

export type Invite={id:string;name:string;created:number;end:number;invited:number;products:number;sample:boolean};
export type Scan={at:number;phase:'accept'|'all'|'done';token:string;accepted:string[];list:Invite[];total:number};
export type JobState='pending'|'sending'|'removed'|'accepted'|'sample'|'deal'|'gone'|'failed'|'unknown';
export type Job={token:string;by:number;at:number;lease:number;stop?:boolean;finished?:number;items:{id:string;name:string;invited:number;s:JobState;code?:string}[]};
type Row={id?:string|number;name?:string;create_time?:number|string;end_time?:number|string;creator_inivited_count?:number|string;
  showcase_creator_count?:number|string;content_creator_count?:number|string;product_count?:number|string;type?:string;
  free_sample_rule?:{has_free_sample?:boolean}};
type Page={target_collaborations?:Row[];next_page_token?:string;total_count?:number|string};

const scanKey=(s:number)=>'invite_clean_scan:'+s, jobKey=(s:number)=>'invite_clean_job:'+s;
const parse=<T>(v:string|null|undefined)=>{try{return JSON.parse(v??'null') as T|null}catch{return null}};
export const readScan=async(env:Env,shop:number)=>parse<Scan>(await getSetting(env,scanKey(shop)));
export const readJob=async(env:Env,shop:number)=>parse<Job>(await getSetting(env,jobKey(shop)));
const put=(env:Env,key:string,v:unknown)=>env.DB.prepare(`INSERT INTO settings(key,value,encrypted,updated_at) VALUES(?,?,0,?)
  ON CONFLICT(key) DO UPDATE SET value=excluded.value,encrypted=0,updated_at=excluded.updated_at`).bind(key,JSON.stringify(v),now()).run();

const n=(v:unknown)=>Number(v??0)||0;
const rowsOf=(d:Page)=>{
  const list=d.target_collaborations;
  if(!Array.isArray(list)){
    if(n(d.total_count)>0||d.next_page_token)throw new KolError('TikTok 返回的邀约列表不完整，请稍后再读');
    return [];
  }
  if(list.some(x=>!/^\d{6,25}$/.test(String(x?.id??''))))throw new KolError('TikTok 返回的邀约列表不完整，请稍后再读');
  return list;
};
const accepted=(x:Row)=>n(x.showcase_creator_count)>0||n(x.content_creator_count)>0;

/** 读一遍有效邀约。fresh = 从头读；否则接着上次断点。到时间就停，返回是否读完 */
export async function scanInvites(env:Env,shop:number,fresh:boolean,budgetMs:number){
  const until=Date.now()+budgetMs, old=fresh?null:await readScan(env,shop);
  const st:Scan=old&&old.phase!=='done'&&old.at>now()-3600?old:{at:now(),phase:'accept',token:'',accepted:[],list:[],total:0};
  const ctx=await loadShopCtx(env,shop);
  try{
    while(st.phase!=='done'){
      if(Date.now()>=until)break;
      const d=await ttsCall<Page>(env,ctx,SEARCH,{method:'POST',query:{page_size:100,page_token:st.token||undefined},
        body:{collaboration_status:'VALID',creator_accept_status:st.phase==='accept'?'ACCEPT':'ALL'}});
      const rows=rowsOf(d),next=d.next_page_token||'';
      if(next&&next===st.token)throw new KolError('TikTok 返回的邀约列表不完整，请稍后再读');
      if(st.phase==='accept')st.accepted.push(...rows.map(x=>String(x.id)));
      else{
        st.total+=rows.length;
        const yes=new Set(st.accepted),have=new Set(st.list.map(x=>x.id));
        for(const x of rows){
          const id=String(x.id);
          // 平台活动的邀约（TOP_CREATOR_PROGRAM 等）不是我们建的，不列。没给创建时间的无法判断天数，也不列
          if(yes.has(id)||have.has(id)||accepted(x)||(x.type&&x.type!=='STANDARD')||!n(x.create_time))continue;
          st.list.push({id,name:String(x.name??'').slice(0,120),created:n(x.create_time),end:n(x.end_time),invited:n(x.creator_inivited_count),
            products:n(x.product_count),sample:!!x.free_sample_rule?.has_free_sample});
        }
      }
      st.token=next;
      if(!next)st.phase=st.phase==='accept'?'all':'done';
    }
  }catch(e){
    if(!(e instanceof TtsError&&e.isRateLimited))st.phase='accept',st.token='',st.accepted=[],st.list=[],st.total=0; // 断点失效就从头读
    await put(env,scanKey(shop),st);
    throw e;
  }
  if(st.phase==='done')st.at=now();
  await put(env,scanKey(shop),st);
  return st;
}

/** 建好满 days 天、没人接受、也不属于正式合作或已处理过的 */
export async function candidates(env:Env,shop:number,scan:Scan,days:number){
  const deals=new Set((await env.DB.prepare(`SELECT target_collab_id id FROM kol_collabs WHERE shop_id=? AND target_collab_id IS NOT NULL AND ${OPEN_DEAL}`)
    .bind(shop).all<{id:string}>()).results.map(x=>x.id));
  const job=await readJob(env,shop);
  // 移除可能第二天才生效，已移除的不再列；结果不明的要重新读一遍 TikTok 才会再出现
  const hide=new Set((job?.items??[]).filter(x=>x.s==='removed'||(scan.at<=job!.at&&x.s!=='pending')).map(x=>x.id));
  const before=now()-days*86400;
  return scan.list.filter(x=>x.created<=before&&!deals.has(x.id)&&!hide.has(x.id)).sort((a,b)=>a.created-b.created);
}
export const jobOpen=(j:Job|null)=>!!j&&!j.finished;

/** 人确认后排队。scanAt 是他看到的那份名单，名单变了就要重新看 */
export async function confirmCleanup(env:Env,u:SessionUser,shop:number,o:{scanAt:number;days:number;ids:string[]|'all';expect?:number}){
  if(!['admin','supervisor'].includes(u.role)||!inShopScope(u.shop_scope,shop))throw new KolError('只有管理员和电商主管能清理邀约');
  if(!CLEAN_DAYS.includes(o.days))throw new KolError('天数不对');
  const scan=await readScan(env,shop);
  if(!scan||scan.phase!=='done'||scan.at!==o.scanAt||scan.at<now()-SCAN_TTL)throw new KolError('名单已更新或超过 24 小时，请重新读取后再确认');
  const old=await readJob(env,shop);
  if(jobOpen(old))throw new KolError('上一批还在移除，请等它结束');
  const list=await candidates(env,shop,scan,o.days);
  if(o.ids==='all'&&o.expect!==list.length)throw new KolError('名单已变化，请刷新后再确认');
  const want=o.ids==='all'?null:new Set(o.ids);
  const picked=want?list.filter(x=>want.has(x.id)):list;
  if(!picked.length)throw new KolError('请先勾选要移除的邀约');
  if(want&&picked.length!==want.size)throw new KolError('名单已变化，请刷新后再确认');
  if(picked.length>JOB_MAX)throw new KolError(`一次最多移除 ${JOB_MAX} 个，请分批勾选`);
  const job:Job={token:crypto.randomUUID(),by:u.id,at:now(),lease:0,items:picked.map(x=>({id:x.id,name:x.name,invited:x.invited,s:'pending'}))};
  // 两个人同时确认时只收一份
  const r=await env.DB.prepare(`INSERT INTO settings(key,value,encrypted,updated_at) VALUES(?1,?2,0,?3)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at WHERE IFNULL(json_extract(settings.value,'$.token'),'')=?4`)
    .bind(jobKey(shop),JSON.stringify(job),now(),old?.token??'').run();
  if((r.meta.changes??0)!==1)throw new KolError('上一批还在移除，请等它结束');
  await audit(env,{actor_type:'user',actor_id:u.id,action:'kol.outreach.cleanup.confirm',target:job.token,shop_id:shop,
    after:{days:o.days,count:picked.length,ids:picked.map(x=>x.id)}});
  return picked.length;
}

export async function stopCleanup(env:Env,u:SessionUser,shop:number){
  if(!['admin','supervisor'].includes(u.role)||!inShopScope(u.shop_scope,shop))throw new KolError('只有管理员和电商主管能清理邀约');
  await env.DB.prepare(`UPDATE settings SET value=json_set(value,'$.stop',json('true')) WHERE key=? AND json_extract(value,'$.finished') IS NULL`).bind(jobKey(shop)).run();
  await audit(env,{actor_type:'user',actor_id:u.id,action:'kol.outreach.cleanup.stop',target:jobKey(shop),shop_id:shop});
}

const BUSY=[600001001,600001002]; // 平台明确说太频繁 / 没拿到锁 = 没有执行
const later=(e:unknown)=>e instanceof TtsError&&(e.isRateLimited||BUSY.includes(e.code));

/** 后台逐个移除。确认后马上跑一段，剩下的每 10 分钟接着跑 */
export async function runCleanup(env:Env,budgetMs:number){
  const until=Date.now()+budgetMs;
  for(const {id:shop} of await activeShops(env)){
    const head=await readJob(env,shop);
    if(!head||head.finished||await ttsCooling(env))continue;
    const t=now();
    const got=await env.DB.prepare(`UPDATE settings SET value=json_set(value,'$.lease',?1) WHERE key=?2 AND json_extract(value,'$.token')=?3
      AND json_extract(value,'$.finished') IS NULL AND json_extract(value,'$.lease')<=?4 RETURNING value`)
      .bind(t,jobKey(shop),head.token,t-LEASE).first<{value:string}>();
    if(!got)continue;
    try{await work(env,shop,JSON.parse(got.value) as Job,until)}
    catch(e){console.warn('[invite_cleanup]',shop,e instanceof TtsError?e.code:'failed')} // 一家店授权出错，不挡住另一家
  }
}

async function work(env:Env,shop:number,job:Job,until:number){
  // 只写自己这一批；停止标记由页面写，保存时不覆盖
  const save=()=>env.DB.prepare(`UPDATE settings SET value=json_set(?1,'$.stop',json(IIF(json_extract(value,'$.stop'),'true','false'))),updated_at=?2
    WHERE key=?3 AND json_extract(value,'$.token')=?4`).bind(JSON.stringify({...job,stop:false}),now(),jobKey(shop),job.token).run();
  const stopped=async()=>!!await env.DB.prepare("SELECT json_extract(value,'$.stop') s FROM settings WHERE key=?").bind(jobKey(shop)).first<number>('s');
  // 上次中断时正在移除的：不知道成没成功，不自动再发
  for(const x of job.items)if(x.s==='sending')x.s='unknown';
  try{
    const ctx=await loadShopCtx(env,shop);
    const find=async(id:string,status:'ACCEPT'|'ALL')=>rowsOf(await ttsCall<Page>(env,ctx,SEARCH,{method:'POST',query:{page_size:20},
      body:{collaboration_status:'VALID',creator_accept_status:status,search_param:{keyword_type:'TARGET_COLLABORATION_ID',keyword:id}}})).find(x=>String(x.id)===id);
    for(const x of job.items){
      if(x.s!=='pending')continue;
      if(Date.now()>=until)break;
      if(await stopped())break;
      job.lease=now();
      try{
        const row=await find(x.id,'ALL');
        if(!row)x.s='gone';
        else if(accepted(row)||await find(x.id,'ACCEPT'))x.s='accepted';
        else if(await env.DB.prepare(`SELECT 1 FROM kol_collabs WHERE shop_id=? AND target_collab_id=? AND ${OPEN_DEAL}`).bind(shop,x.id).first())x.s='deal';
        else{
          const s=await ttsCall<{sample_applications?:unknown[];total_count?:number|string}>(env,ctx,'/affiliate_seller/202508/sample_applications/search',
            {method:'POST',query:{page_size:1},body:{target_collabration_id:x.id}});
          if(n(s.total_count)>0||s.sample_applications?.length)x.s='sample';
        }
      }catch(e){
        if(later(e))break;
        x.s='failed';x.code=e instanceof TtsError?String(e.code):'check';
      }
      if(x.s!=='pending'){await save();continue}
      x.s='sending';await save();
      let wait=false;
      try{
        await ttsCall(env,ctx,`/affiliate_seller/202409/target_collaborations/${x.id}`,{method:'DELETE',retries:0});
        x.s='removed';
      }catch(e){
        if(later(e)){x.s='pending';wait=true}
        else if(e instanceof TtsError&&e.code>0&&(e.httpStatus??0)<500){x.s='failed';x.code=String(e.code)}
        else x.s='unknown';
      }
      await save();
      if(wait)break;
      await new Promise(r=>setTimeout(r,env.TTS_API_BASE.includes('invalid')?0:600));
    }
  }finally{
    job.lease=0;
    const end=await stopped();
    if(end||!job.items.some(x=>x.s==='pending')){
      job.finished=now();
      const sum:Record<string,number>={};
      for(const x of job.items)sum[x.s]=(sum[x.s]??0)+1;
      await audit(env,{actor_type:'system',action:'kol.outreach.cleanup.done',target:job.token,shop_id:shop,after:{by:job.by,stopped:end,...sum}});
    }
    await save();
  }
}
