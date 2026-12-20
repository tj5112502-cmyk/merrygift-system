import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { refreshStats } from '../hub/video_stats';
import { historyPreview, importHistory, type HistoryPage } from '../kol/history';
import { esc, money } from './layout';
import type { Lang } from './i18n';

const labels = {
  title:['历史达人合作导入','Creator history import','Impor riwayat kreator'],
  help:['仅新增历史档案。先预览，再勾选本页需要写入的行。付款和授权请另行核实。','New historical records only. Preview first, then select rows on this page. Check payments and rights separately.', 'Hanya tambah arsip. Pratinjau lalu pilih baris halaman ini. Periksa pembayaran dan hak terpisah.'],
  shop:['店铺','Shop','Toko'],project:['项目','Project','Proyek'],batch:['批次','Batch','Batch'],file:['文件','File','Berkas'],
  preview:['预览','Preview','Pratinjau'],submit:['确认导入勾选行','Import selected rows','Impor baris terpilih'],
  prev:['上一页','Previous','Sebelumnya'],next:['下一页','Next','Berikutnya'],
  confirm:['确认导入','Confirm import','Konfirmasi impor'],error:['未完成。请核对数据并重新预览。','Could not finish. Check data and preview again.','Belum selesai. Periksa data dan pratinjau lagi.'],
  ready:['可导入','Ready','Siap'],invalid:['格式或日期无效','Invalid data or date','Data atau tanggal salah'],
  identity:['身份不一致，请核实','Check identity','Periksa identitas'],exists:['已存在','Exists','Sudah ada'],
  conflict:['视频归属冲突','Video conflict','Konflik video'],duplicate:['页内重复','Repeated row','Baris ganda'],
  bd:['请核实 BD 及店铺权限','Verify BD and shop access','Periksa BD dan akses toko'],added:['已写入','Saved','Disimpan'],
  totals:['本店全部历史导入 · 合作 / 已付 / 账面待付 / 无付款计划 / 缺合同 / 缺付款凭证','All shop imports · Deals / Paid / Planned unpaid / No plan / No contract / Missing proofs','Semua impor toko · Kerja sama / Lunas / Sisa / Tanpa rencana / Tanpa kontrak / Bukti kurang'],
  refresh:['档案已保存，视频统计等待下次同步','Saved. Video stats will refresh later.','Tersimpan. Statistik akan diperbarui nanti.'],
  video:['短视频','Video','Video'],live:['直播','Live','Siaran langsung'],koc:['KOC','KOC','KOC'],
  progress:['处理中…','Processing…','Memproses…'],
};

function script(L:Lang) {
  const dict = Object.fromEntries(Object.entries(labels).map(([k,a])=>[k,a[L==='en'?1:L==='id'?2:0]]));
  return `<script>
  (function(){
    const text=${JSON.stringify(dict)}, f=document.getElementById('impF'), out=document.getElementById('impOut'),
      go=document.getElementById('impGo'), prev=document.getElementById('impPrev'), next=document.getElementById('impNext');
    let rows=[],page=0,stamp='',busy=false,selected=[];
    function clear(){ stamp=''; go.hidden=true; out.replaceChildren(); selected=[]; }
    function show(){
      for(const b of f.querySelectorAll('button,input,select')) b.disabled=busy;
      go.disabled=busy||!selected.some(x=>x.checked);
      prev.hidden=page===0;next.hidden=(page+1)*25>=rows.length;
      prev.disabled=next.disabled=busy;
    }
    function node(p,name,s) { const x=document.createElement(name);x.textContent=s;p.append(x);return x }
    async function run(dry){
      if(busy)return;
      busy=true;show();
      try{
        if(!rows.length) {
          const file=f.file.files[0];if(!file||file.size>4000000)throw Error();
          const data=JSON.parse(await file.text());if(!Array.isArray(data)||!data.length)throw Error();rows=data;
        }
        const payload={shop_id:+f.shop.value,project_id:+f.project.value||null,batch:f.batch.value.trim(),dry,stamp,
          selected:selected.filter(x=>x.checked).map(x=>+x.value),rows:rows.slice(page*25,page*25+25)};
        clear();out.textContent=text.progress;
        const resp=await fetch('/admin/import/kol-history',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
        if(!resp.ok)throw Error();
        const d=await resp.json();stamp=d.stamp;
        out.replaceChildren();node(out,'p',(page*25+1)+'–'+Math.min(rows.length,(page+1)*25)+' / '+rows.length);
        const table=node(out,'table','');
        for(const x of d.results) {
          const tr=node(table,'tr',''),cell=node(tr,'td','');
          if(dry&&x.result==='ready'){const item=node(cell,'input','');item.type='checkbox';item.value=x.row;item.setAttribute('aria-label','#'+x.row+' @'+x.handle);item.onchange=show;selected.push(item)}
          node(tr,'td','#'+x.row+' @'+x.handle);node(tr,'td',text[x.kind]+' · '+x.day+' · '+x.status);
          node(tr,'td',x.amount==null?'—':'Rp '+(x.amount/100).toLocaleString('id-ID'));node(tr,'td',text[x.result]);
          if(x.collab) node(node(tr,'td',''),'a','#'+x.collab).href='/kol/c/'+x.collab;
        }
        if(d.refresh)node(out,'p',text.refresh);
        go.hidden=!dry||!selected.length;
      }catch(e){clear();out.textContent=text.error}
      finally{busy=false;show()}
    }
    f.oninput=function(){rows=[];page=0;clear();show()};
    f.onsubmit=function(e){e.preventDefault();run(true)};
    go.onclick=function(){
      const message=text.confirm+' · '+f.shop.selectedOptions[0].text+' · '+f.project.selectedOptions[0].text+' · '+selected.filter(x=>x.checked).length+'?';
      if(window.mgReview)window.mgReview(message,text.submit,()=>run(false));
      else if(window.confirm(message))run(false);
    };
    prev.onclick=function(){page--;run(true)};next.onclick=function(){page++;run(true)};show();
  })()</script>`;
}

export function registerKolImport(app:Hono<any>,render:(c:any,title:string,body:string)=>Response|Promise<Response>) {
  app.get('/admin/import/kol-history',async c=>{
    const u=c.get('user') as SessionUser|undefined;
    if (u?.role!=='admin') return c.text('forbidden',403);
    const env=c.env as Env;
    const L=c.get('lang') as Lang;
    const t=(key:keyof typeof labels)=>labels[key][L==='en'?1:L==='id'?2:0];
    const [shops,projects,totals]=await env.DB.batch<any>([
      env.DB.prepare("SELECT id,name FROM shops WHERE status='active' ORDER BY id"),
      env.DB.prepare('SELECT id,name,shop_id FROM kol_projects ORDER BY id DESC'),
      env.DB.prepare(`WITH pay AS (SELECT collab_id,SUM(CASE WHEN status='paid' THEN amount_minor ELSE 0 END) paid,
        SUM(CASE WHEN status!='paid' THEN amount_minor ELSE 0 END) due,SUM(status='paid' AND proof_key IS NULL) missing
        FROM kol_payments GROUP BY collab_id)
        SELECT c.shop_id,COUNT(*) n,SUM(paid) paid,SUM(due) due,SUM(c.stage='accepted' AND NOT c.is_koc AND pay.collab_id IS NULL) no_plan,
          SUM(c.stage='accepted' AND NOT c.is_koc AND c.contract_key IS NULL) no_contract,SUM(missing) missing
        FROM kol_collabs c LEFT JOIN pay ON pay.collab_id=c.id WHERE c.history_key IS NOT NULL OR substr(c.quote_note,1,4)='[导入:'
        GROUP BY c.shop_id`),
    ]);
    const allowed=shops.results.filter(s=>inShopScope(u.shop_scope,s.id));
    const options=(list:any[])=>list.map(x=>`<option value="${x.id}">${esc(x.name)} · #${x.id}</option>`).join('');
    const reconciliation=allowed.map(s=>{
      const x=totals.results.find(v=>v.shop_id===s.id);
      return x ? `<p>${esc(s.name)} · ${x.n} / ${money(x.paid??0,'IDR')} / ${money(x.due??0,'IDR')} / ${x.no_plan} / ${x.no_contract} / ${x.missing??0}</p>` : '';
    }).join('');
    return render(c,t('title'),`<div class="card"><h2>${t('title')}</h2><p class="muted">${t('help')}</p>
      <form id="impF" class="fgrid"><label>${t('shop')}<select name="shop" required>${options(allowed)}</select></label>
      <label>${t('project')}<select name="project"><option value="">—</option>${options(projects.results.filter(p=>p.shop_id==null||inShopScope(u.shop_scope,p.shop_id)))}</select></label>
      <label>${t('batch')}<input name="batch" pattern="[a-zA-Z0-9_\\-]{3,40}" maxlength="40" required></label>
      <label>${t('file')}<input type="file" name="file" required accept=".json,application/json"></label><button>${t('preview')}</button></form>
      <div id="impOut" role="status" aria-live="polite"></div><div class="inline"><button class="ghost" id="impPrev" hidden>${t('prev')}</button>
      <button id="impGo" hidden>${t('submit')}</button><button class="ghost" id="impNext" hidden>${t('next')}</button></div></div>
      ${reconciliation?`<div class="card"><h3>${t('totals')}</h3>${reconciliation}</div>`:''}${script(L)}`);
  });
  app.post('/admin/import/kol-history',async c=>{
    const u=c.get('user') as SessionUser|undefined;
    if (u?.role!=='admin') return c.json({error:'forbidden'},403);
    const b=await c.req.json().catch(()=>null) as HistoryPage & {dry?:boolean;stamp?:string;selected?:number[]};
    if (!b || !inShopScope(u.shop_scope,b.shop_id)) return c.json({error:'forbidden'},403);
    const env=c.env as Env;
    try {
      if (b.dry!==true && (b.dry!==false || !b.stamp || !Array.isArray(b.selected))) throw new Error('preview');
      const state=b.dry ? await historyPreview(env,u,b) : await importHistory(env,u,b,b.stamp!,b.selected!);
      const results=state.items.map(x=>({row:x.r.row,handle:x.handle,result:x.result,collab:x.collab,
        day:x.r.confirm_day,status:x.r.status,kind:x.koc?'koc':x.kind,amount:x.amount}));
      const added=results.filter(x=>x.result==='added');
      let refresh=false;
      if (added.length) {
        try {
          const tracks=await env.DB.prepare('SELECT id FROM video_tracks WHERE collab_id IN (SELECT value FROM json_each(?))')
            .bind(JSON.stringify(added.map(x=>x.collab))).all<{id:number}>();
          await refreshStats(env,tracks.results.map(x=>x.id));
        } catch { refresh=true; }
      }
      return c.json({results,added:added.length,stamp:b.dry?state.stamp:null,refresh});
    } catch { return c.json({error:'check_preview'},409); }
  });
}
