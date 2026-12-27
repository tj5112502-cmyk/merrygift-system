// 样品申请同步（2026-12-27）：平时只取有更新的申请，每天按状态核对平台总数，对不上的状态才补读。
// 进度存 settings，时间或额度用完就停，下一轮从断点接着读，不再因为限页而永远读不完。
import {now,type Env} from '../env';
import {getSetting,setSetting} from '../lib/db';
import {loadShopCtx,ttsCall,TtsError} from '../lib/tts';
import {rememberAvatars} from './avatars';
import {observeSamples} from './sample_status';
import {scopedSamples} from './sample_review';
import {upsertSample} from './samples';

const ACTIVE=['PENDING','AWAITING_SHIPMENT','SHIPPED','CONTENT_PENDING'];
// 核对顺序：先进行中，再已完成和未履约，最多的「逾期未审」放最后
const STATUSES=[...ACTIVE,'COMPLETED','OPS_COMPLETED','UNFULFILL_CANCELLED','SELLER_NOT_SHIP_CANCELLED','UNFULFILLABLE_CANCELLED',
  'WITHDRAW_CANCELLED','REJECT_CANCELLED','DEL_OPEN_COLLAB','OPS_CANCELLED','OPS_FAILED','OVERDUE_CANCELLED'];
const PAGE=50, OVERLAP=600, LOCK=300;
// 平台规定 页码 × 每页条数 不能到 10,000
const CAP=9500;

type Todo={status:string;remote:number;token:string;seen:string[];listed:boolean};
type State={
  since:number|null; win:{ge:number;lt:number;token:string}|null;
  todo:Todo[]; tried:Record<string,string>; audited:number; byTime?:boolean;
  bad?:string[]; err?:string; // bad = 上次没查到总数的状态；err = 出错步骤和错误码，不存平台原文
};
type Page={sample_applications?:any[];next_page_token?:string;total_count?:number|string};
const stateKey=(shop:number)=>'kol_sample_sync:'+shop;
const lockKey=(shop:number)=>'kol_sample_lock:'+shop;
const codeOf=(e:unknown)=>e instanceof TtsError?String(e.code||e.httpStatus||''):e instanceof Error&&/^sample /.test(e.message)?e.message:'internal';
export const sampleStateKey=stateKey;
const blank=():State=>({since:null,win:null,todo:[],tried:{},audited:0});

async function readState(env:Env,shop:number):Promise<State>{
  try{return {...blank(),...JSON.parse(await getSetting(env,stateKey(shop))??'{}')}}
  catch{return blank()}
}
// 手动同步和定时同步不同时跑，避免互相覆盖断点。中断后 5 分钟自动失效。
async function lock(env:Env,shop:number){
  const t=now();
  const r=await env.DB.prepare(`INSERT INTO settings(key,value,encrypted,updated_at) VALUES(?,'1',0,?)
    ON CONFLICT(key) DO UPDATE SET updated_at=excluded.updated_at WHERE settings.updated_at<=?`).bind(lockKey(shop),t,t-LOCK).run();
  return (r.meta.changes??0)===1;
}

/** 返回 false = 另一轮正在同步。check = 顺带按状态核对平台总数 */
export async function syncSamples(env:Env,shop:number,check:boolean,budgetMs:number){
  if(!await lock(env,shop))return false;
  const until=Date.now()+budgetMs, st=await readState(env,shop);
  const save=()=>setSetting(env,stateKey(shop),JSON.stringify(st));
  try{
    const ctx=await loadShopCtx(env,shop), accounts=await scopedSamples(env);
    const search=(body:object,token='',size=PAGE)=>ttsCall<Page>(env,ctx,'/affiliate_seller/202508/sample_applications/search',
      {method:'POST',query:{page_size:size,page_token:token||undefined},body});
    // onlyDiff：补读时只写本地没有或状态不同的，几千条旧记录不逐条重写
    const store=async(list:any[],onlyDiff:boolean)=>{
      let rows=list;
      if(onlyDiff&&list.length){
        const local=new Map((await env.DB.prepare('SELECT id,status FROM kol_samples WHERE shop_id=? AND id IN (SELECT value FROM json_each(?))')
          .bind(shop,JSON.stringify(list.map(a=>String(a.id)))).all<{id:string;status:string}>()).results.map(r=>[r.id,r.status]));
        rows=list.filter(a=>local.get(String(a.id))!==a.status);
      }
      for(const a of rows)await upsertSample(env,shop,a,accounts);
      if(rows.length)await rememberAvatars(env,shop,rows.map(a=>a.creator),'sample');
    };
    const listOf=(d:Page)=>{
      if(!Array.isArray(d.sample_applications)&&Number(d.total_count??0)>0)throw new Error('sample list missing');
      return d.sample_applications??[];
    };
    // 断点失效（令牌过期等）时从头读这一段；限流则保留断点
    const guard=async<T>(run:()=>Promise<T>,reset:()=>void)=>{
      try{return await run()}
      catch(e){if(!(e instanceof TtsError&&e.isRateLimited)){reset();await save()}throw e}
    };

    const changed=async()=>{
      const start=now();
      if(st.byTime===undefined){
        // 先确认平台认「更新时间」条件：最近半分钟不可能有上千条变化
        try{st.byTime=Number((await search({update_time_ge:start-30,update_time_lt:start},'',1)).total_count??0)<1000}
        catch(e){if(!(e instanceof TtsError)||e.isRateLimited||(e.httpStatus??0)>=500)throw e;st.byTime=false} // 只有平台明确拒绝才退回
        await save();
      }
      if(!st.byTime){
        for(const status of ACTIVE){
          let token='';
          do{
            if(Date.now()>=until)return false;
            const d=await search({status},token);
            await store(listOf(d),false);token=d.next_page_token||'';
          }while(token);
        }
        return true;
      }
      if(st.since===null){st.since=start;await save();return true} // 首轮：之前的由核对补齐
      st.win??={ge:st.since-OVERLAP,lt:start,token:''};
      const w=st.win;
      return guard(async()=>{
        for(;;){
          if(Date.now()>=until)return false;
          const d=await search({update_time_ge:w.ge,update_time_lt:w.lt},w.token);
          await store(listOf(d),false);
          w.token=d.next_page_token||'';
          if(!w.token)break;
          await save();
        }
        st.since=w.lt;st.win=null;await save();
        return true;
      },()=>{w.token=''});
    };

    const count=async(status:string)=>await env.DB.prepare("SELECT COUNT(*) n FROM kol_samples WHERE shop_id=? AND source='tiktok' AND status=?")
      .bind(shop,status).first<number>('n')??0;
    const audit=async()=>{
      const todo:Todo[]=[],bad:string[]=[];
      for(const status of STATUSES){
        if(Date.now()>=until)return false;
        let remote:number;
        try{
          const d=await search({status},'',1);
          // 平台会省略值为 0 的字段：没有总数、没有记录、也没有下一页 = 0 条
          remote=d.total_count===undefined&&!d.sample_applications?.length&&!d.next_page_token?0:Number(d.total_count);
          if(!Number.isFinite(remote))throw new Error('sample total missing');
        }catch(e){
          if(e instanceof TtsError&&e.isRateLimited)throw e;
          bad.push(status);st.err='total '+status+' '+codeOf(e);continue; // 一个状态查不到，不影响其他状态
        }
        const local=await count(status);
        if(remote===local)delete st.tried[status];
        else if(remote<CAP&&st.tried[status]!==remote+':'+local&&!(remote>1000&&Math.abs(remote-local)<=5))
          todo.push({status,remote,token:'',seen:[],listed:false});
      }
      st.todo=todo;st.bad=bad;st.audited=now();await save();
      return true;
    };
    const repair=async()=>{
      while(st.todo.length){
        const j=st.todo[0],active=ACTIVE.includes(j.status);
        // 前面的状态修好后，这个状态可能已经对上，不再花调用
        if(!j.listed&&!j.token&&await count(j.status)===j.remote){st.todo.shift();await save();continue}
        const done=await guard(async()=>{
          while(!j.listed){
            if(Date.now()>=until)return false;
            const d=await search({status:j.status},j.token),rows=listOf(d);
            await store(rows,true);
            if(active)j.seen.push(...rows.map(a=>String(a.id)));
            j.token=d.next_page_token||'';j.listed=!j.token;
            await save();
          }
          if(active){
            // 本地还停在这个状态、平台名单里却没有的，按编号查真实状态。只写平台明确返回的结果。
            const left=(await env.DB.prepare(`SELECT id FROM kol_samples WHERE shop_id=? AND source='tiktok' AND status=?
              AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY id`).bind(shop,j.status,JSON.stringify(j.seen)).all<{id:string}>()).results.map(r=>r.id);
            for(let i=0;i<left.length;i+=PAGE){
              if(Date.now()>=until)return false;
              const ids=left.slice(i,i+PAGE),rows=listOf(await search({application_ids:ids}));
              if(rows.some(a=>!ids.includes(String(a.id))))throw new Error('sample id filter ignored');
              await store(rows,true);
              j.seen.push(...ids);await save();
            }
          }
          return true;
        },()=>{j.token='';j.seen=[];j.listed=false});
        if(!done)return false;
        const local=await count(j.status);
        if(local===j.remote)delete st.tried[j.status];else st.tried[j.status]=j.remote+':'+local; // 平台查不到的差额，不每晚重读
        st.todo.shift();await save();
      }
      return true;
    };

    let fresh=false;
    await observeSamples(env,shop,'active',1,async done=>{fresh=await changed();if(fresh)done()});
    const due=check||!st.audited||!!st.bad?.length;
    if(fresh&&(due||st.todo.length))await observeSamples(env,shop,'full',1,async done=>{
      if(due&&!st.todo.length&&!await audit())return;
      if(await repair()&&!st.bad?.length){done();if(st.err){delete st.err;await save()}}
    });
    return true;
  }catch(e){
    st.err='sync '+codeOf(e);await save().catch(()=>{});
    throw e;
  }finally{
    await env.DB.prepare('UPDATE settings SET updated_at=0 WHERE key=?').bind(lockKey(shop)).run().catch(()=>{});
  }
}

export async function syncAllSamples(env:Env,check:boolean){
  const shops=(await env.DB.prepare("SELECT id FROM shops WHERE status='active'").all<{id:number}>()).results;
  for(const s of shops){
    try{await syncSamples(env,s.id,check,60_000)}
    catch(e){console.error('sample sync',s.id,e)}
  }
}

// ---------- 56 号推送：样品申请状态变化 ----------
const rank=(s:string)=>{const i=ACTIVE.indexOf(s);return i<0?ACTIVE.length:i};
const SENT=['SHIPPED','CONTENT_PENDING','COMPLETED','OPS_COMPLETED'];

/** 每日备份在雅加达 03:35 跑，期间改状态会让备份作废。这段时间收到的先留着，备份后由补处理任务写入 */
export const holdSamples=(at=now())=>{const m=Math.floor(((at+7*3600)%86400)/60);return m>=210&&m<250};

/** 已有申请直接改状态，不调接口。本地没有的新申请、第一次发货（要固定商品和成本）交给按更新时间的同步 */
export async function applySampleEvent(env:Env,shop:number,d:any,at:number){
  const id=String(d?.application_id??''),status=String(d?.new_status??'');
  if(!/^\d{6,25}$/.test(id)||!STATUSES.includes(status))return false;
  const s=await env.DB.prepare("SELECT status,status_changed_at FROM kol_samples WHERE shop_id=? AND id=? AND source='tiktok'")
    .bind(shop,id).first<{status:string;status_changed_at:number}>();
  if(!s||s.status===status)return false;
  if(rank(s.status)<2&&SENT.includes(status))return false;
  const time=Math.min(Number.isSafeInteger(at)&&at>0?at:now(),now());
  // 推送可能乱序到达：不允许倒退，结束后的更正只认更晚的
  if(rank(status)<rank(s.status)||(rank(status)===rank(s.status)&&time<s.status_changed_at))return false;
  const r=await env.DB.prepare(`UPDATE kol_samples SET status=?,status_changed_at=?,updated_at=? WHERE shop_id=? AND id=? AND source='tiktok' AND status=?`)
    .bind(status,time,now(),shop,id,s.status).run();
  return (r.meta.changes??0)===1;
}
