// 邀约清理页：/kol/outreach/cleanup。只读列出没人接受的邀约，管理员 / 主管确认后才移除
import type {Hono} from 'hono';
import type {Env,SessionUser} from '../env';
import {now} from '../env';
import {inShopScope} from '../lib/db';
import {candidates,CLEAN_DAYS,confirmCleanup,JOB_MAX,jobOpen,readJob,readScan,runCleanup,scanInvites,stopCleanup,type JobState} from '../kol/invite_cleanup';
import {activeShops} from '../hub/sync';
import {canAuto} from '../kol/outreach';
import {KolError} from '../kol/service';
import type {Lang} from './i18n';
import {esc,pageOf,pager,ts} from './layout';

const W={
  title:['邀约清理','Clean up invites','Bersihkan undangan'],
  note:['列出发出后一直没有达人接受的定向邀约。移除前系统会逐个再查一次，已有人接受、已有人申样或正式合作在用的会自动保留。',
    'Target invites no creator has accepted. Each one is checked again before removal; invites that were accepted, have a sample request or belong to a deal are kept.',
    'Undangan yang belum diterima kreator. Setiap undangan dicek lagi sebelum dihapus; yang sudah diterima, ada permintaan sampel, atau dipakai kerja sama tetap disimpan.'],
  perm:['只有管理员和电商主管能清理邀约。','Only admins and supervisors can clean up invites.','Hanya admin dan supervisor.'],
  scan:['读取 TikTok 邀约','Read invites from TikTok','Baca undangan TikTok'],
  rescan:['重新读取','Read again','Baca ulang'],
  more:['接着读','Continue reading','Lanjut membaca'],
  partial:['还没读完，点「接着读」。','Not finished yet. Press Continue reading.','Belum selesai. Tekan Lanjut membaca.'],
  never:['还没读取过。读取只查看，不会改动邀约。','Not read yet. Reading does not change anything.','Belum dibaca. Membaca tidak mengubah apa pun.'],
  sum:['{t} 读取：有效邀约 {a} 个，没人接受 {b} 个','Read {t}: {a} valid invites, {b} not accepted','Dibaca {t}: {a} undangan aktif, {b} belum diterima'],
  old:['名单超过 24 小时，移除前要重新读取。','This list is over 24 hours old. Read again before removing.','Daftar lebih dari 24 jam. Baca ulang sebelum menghapus.'],
  days:['发出满 {n} 天','Sent {n}+ days ago','Dikirim {n}+ hari lalu'],
  name:['邀约','Invite','Undangan'], created:['发出时间','Sent','Dikirim'], end:['到期','Ends','Berakhir'],
  invited:['邀请达人','Creators','Kreator'], products:['商品','Products','Produk'],
  none:['没有符合的邀约','No matching invites','Tidak ada undangan yang cocok'],
  pick:['移除勾选的','Remove selected','Hapus yang dipilih'],
  all:['移除全部 {n} 个','Remove all {n}','Hapus semua {n}'],
  warn:['移除后不能恢复','This cannot be undone','Tidak bisa dikembalikan'],
  toomany:['一次最多移除 {n} 个，请在页内勾选分批处理。','Up to {n} per run. Select in batches.','Maks {n} per proses. Pilih per bagian.'],
  queued:['已确认，开始移除 {n} 个','Confirmed. Removing {n}','Dikonfirmasi. Menghapus {n}'],
  done_read:['读取完成','Finished reading','Selesai membaca'],
  job:['移除进度','Removal progress','Progres penghapusan'], stop:['停止移除','Stop removing','Hentikan'],
  stopped:['已停止，没处理的不再移除','Stopped. The rest will not be removed','Dihentikan. Sisanya tidak dihapus'],
  running:['正在移除，每 10 分钟接着处理，不用开着页面。','Removing in the background every 10 minutes.','Diproses di latar belakang tiap 10 menit.'],
  finished:['已结束','Finished','Selesai'],
  verify:['「结果不明」的不会自动再发，请重新读取核对。','Unclear results are never resent automatically. Read again to verify.','Hasil tidak jelas tidak dikirim ulang. Baca ulang untuk memeriksa.'],
  s_pending:['待处理','Waiting','Menunggu'], s_sending:['处理中','In progress','Diproses'], s_removed:['已移除','Removed','Dihapus'],
  s_accepted:['已有人接受，保留','Accepted, kept','Sudah diterima, disimpan'], s_sample:['已有人申样，保留','Sample requested, kept','Ada permintaan sampel, disimpan'],
  s_deal:['正式合作在用，保留','Used by a deal, kept','Dipakai kerja sama, disimpan'], s_gone:['已经失效','Already inactive','Sudah tidak aktif'],
  s_failed:['移除失败','Failed','Gagal'], s_unknown:['结果不明','Unclear','Tidak jelas'],
} as const;
const w=(L:Lang,k:keyof typeof W,v:Record<string,string|number>={})=>
  (W[k][L==='en'?1:L==='id'?2:0] as string).replace(/\{(\w+)\}/g,(_,x)=>String(v[x]??''));
export const cleanupTitle=(L:Lang)=>w(L,'title');
export const canClean=(u:SessionUser)=>canAuto(u);
const PATH='/kol/outreach/cleanup';
const ORDER:JobState[]=['removed','pending','sending','accepted','sample','deal','gone','failed','unknown'];

export function registerCleanup(kol:Hono<{Bindings:Env;Variables:any}>,render:(c:any,title:string,body:string)=>Promise<Response>,tabs:(L:Lang,u:SessionUser)=>string){
  const back=(c:any,msg:string,err=false,days='')=>c.redirect(`${PATH}?${c.get('clean_shop')?`shop=${c.get('clean_shop')}&`:''}${days?`days=${days}&`:''}m=${encodeURIComponent(msg)}${err?'&err=1':''}`);
  const daysOf=(v:unknown)=>CLEAN_DAYS.includes(Number(v))?Number(v):7;
  // 只认有权限的在营店铺；没带店铺时用第一家
  const pick=async(c:any,want:unknown)=>{
    const u=c.get('user') as SessionUser,shops=(await activeShops(c.env)).filter(s=>inShopScope(u.shop_scope,s.id));
    const id=want===undefined||want===''?shops[0]?.id:shops.find(s=>s.id===Number(want))?.id;
    return {shops,SHOP:id};
  };

  kol.get('/outreach/cleanup',async c=>{
    const u=c.get('user') as SessionUser,L=c.get('lang') as Lang;
    if(!canClean(u))return render(c,w(L,'title'),`<div class="card">${esc(w(L,'perm'))}</div>`);
    const {shops,SHOP}=await pick(c,c.req.query('shop'));
    if(!SHOP)return render(c,w(L,'title'),`<div class="card">${esc(w(L,'perm'))}</div>`);
    const url=`${PATH}?shop=${SHOP}`,days=daysOf(c.req.query('days')),scan=await readScan(c.env,SHOP),job=await readJob(c.env,SHOP),open=jobOpen(job);
    const names=new Map((await c.env.DB.prepare('SELECT id,name FROM shops').all<{id:number;name:string}>()).results.map(s=>[s.id,s.name]));
    const shopTabs=shops.length>1?`<div class="seg sub" role="group">${shops.map(s=>`<a href="${PATH}?shop=${s.id}"${s.id===SHOP?' class="on" aria-current="true"':''}>${esc(names.get(s.id)??'')}</a>`).join('')}</div>`:'';
    const field=`<input type="hidden" name="shop" value="${SHOP}">`;
    const read=(label:string,ghost:boolean,go=false)=>`<form method="post" action="${PATH}/scan" class="inline">${field}${go?'<input type="hidden" name="go" value="1">':''}<button${ghost?' class="ghost"':''}>${esc(label)}</button></form>`;
    let list='';
    if(scan?.phase==='done'){
      const all=await candidates(c.env,SHOP,scan,days),p=pageOf(c.req.query(),all.length),rows=all.slice(p.offset,p.offset+p.per);
      const stale=scan.at<now()-86400,can=!stale&&!open;
      const hidden=`${field}<input type="hidden" name="at" value="${scan.at}"><input type="hidden" name="days" value="${days}">`;
      list=`<div class="seg sub" role="group">${CLEAN_DAYS.map(d=>`<a href="${url}&days=${d}"${d===days?' class="on" aria-current="true"':''}>${esc(w(L,'days',{n:d}))}</a>`).join('')}</div>
${stale?`<p class="bad">${esc(w(L,'old'))}</p>`:''}
${rows.length?`${can?`<div class="page-tools"><form id="cln" method="post" action="${PATH}/remove" data-review="${esc(w(L,'warn'))}" data-review-items>${hidden}<button>${esc(w(L,'pick'))}</button></form>
${all.length<=JOB_MAX?`<form method="post" action="${PATH}/remove" data-review="${esc(w(L,'warn'))}">${hidden}<input type="hidden" name="all" value="${all.length}"><button class="ghost">${esc(w(L,'all',{n:all.length}))}</button></form>`:`<span class="muted f12">${esc(w(L,'toomany',{n:JOB_MAX}))}</span>`}</div>`:''}
<table><thead><tr>${can?'<th></th>':''}<th>${esc(w(L,'name'))}</th><th>${esc(w(L,'created'))}</th><th>${esc(w(L,'end'))}</th><th>${esc(w(L,'invited'))}</th><th>${esc(w(L,'products'))}</th></tr></thead><tbody>
${rows.map(x=>`<tr>${can?`<td><input type="checkbox" form="cln" name="ids" value="${esc(x.id)}" aria-label="${esc(x.name||x.id)}"></td>`:''}<td>${esc(x.name||'—')}<div class="muted f12">${esc(x.id)}</div></td><td>${ts(x.created)}</td><td>${x.end?ts(x.end):'—'}</td><td>${x.invited}</td><td>${x.products}</td></tr>`).join('')}</tbody></table>
${pager(L,all.length,p,pg=>`${url}&days=${days}&pg=${pg}`)}`:`<p class="empty">${esc(w(L,'none'))}</p>`}`;
    }
    const half=scan&&scan.phase!=='done'&&scan.at>now()-3600;
    let progress='';
    if(job){
      const by=(s:JobState)=>job.items.filter(x=>x.s===s);
      const bad=job.items.filter(x=>x.s==='failed'||x.s==='unknown');
      progress=`<div class="card"><h2>${esc(w(L,'job'))}</h2><p>${ORDER.filter(s=>by(s).length).map(s=>`<span class="pill${s==='removed'?' ok':s==='failed'||s==='unknown'?' bad':''}">${esc(w(L,`s_${s}`))} ${by(s).length}</span>`).join(' ')}</p>
<p class="muted f12">${ts(job.at)} · ${esc(open?w(L,'running'):w(L,'finished')+' '+ts(job.finished))}</p>
${bad.length?`<p class="f12">${bad.some(x=>x.s==='unknown')?esc(w(L,'verify')):''} ${bad.slice(0,20).map(x=>`${esc(x.name||x.id)}${x.code?` (${esc(x.code)})`:''}`).join('、')}</p>`:''}
${open?`<form method="post" action="${PATH}/stop" class="inline">${field}<button class="ghost">${esc(w(L,'stop'))}</button></form>`:''}</div>`;
    }
    return render(c,w(L,'title'),`${tabs(L,u)}${shopTabs}<div class="card"><h2>${esc(w(L,'title'))} <span class="pill">${esc(names.get(SHOP)??'')}</span></h2>
<p class="muted">${esc(w(L,'note'))}</p>
<p>${scan?.phase==='done'?esc(w(L,'sum',{t:ts(scan.at),a:scan.total,b:scan.list.length})):half?esc(w(L,'partial')):esc(w(L,'never'))}</p>
${half?read(w(L,'more'),false,true):read(w(L,scan?.phase==='done'?'rescan':'scan'),scan?.phase==='done')}</div>${progress}${list?`<div class="card">${list}</div>`:''}`);
  });

  const act=(run:(c:any,u:SessionUser,L:Lang,f:Record<string,any>,shop:number)=>Promise<Response>)=>async(c:any)=>{
    const u=c.get('user') as SessionUser,L=c.get('lang') as Lang;
    if(!canClean(u))return c.text('forbidden',403);
    const f=await c.req.parseBody({all:true});
    const {SHOP}=await pick(c,f.shop??'none');
    if(!SHOP)return c.text('forbidden',403);
    c.set('clean_shop',SHOP);
    try{return await run(c,u,L,f,SHOP)}
    catch(e){return back(c,e instanceof KolError?e.message:`TikTok：${(e as {code?:number}).code??'error'}`,true)}
  };
  kol.post('/outreach/cleanup/scan',act(async(c,_u,L,f,SHOP)=>{
    const st=await scanInvites(c.env,SHOP,f.go!=='1',25_000);
    return back(c,w(L,st.phase==='done'?'done_read':'partial'));
  }));
  kol.post('/outreach/cleanup/remove',act(async(c,u,L,f,SHOP)=>{
    const ids=(Array.isArray(f.ids)?f.ids:f.ids?[f.ids]:[]).map(String).filter((x:string)=>/^\d{6,25}$/.test(x));
    const n=await confirmCleanup(c.env,u,SHOP,{scanAt:Number(f.at),days:Number(f.days),ids:f.all?'all':ids,expect:Number(f.all)});
    c.executionCtx.waitUntil(runCleanup(c.env,25_000));
    return back(c,w(L,'queued',{n}),false,String(Number(f.days)));
  }));
  kol.post('/outreach/cleanup/stop',act(async(c,u,L,_f,SHOP)=>{await stopCleanup(c.env,u,SHOP);return back(c,w(L,'stopped'))}));
}
