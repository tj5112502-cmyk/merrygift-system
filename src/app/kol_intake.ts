import { portrait } from './portraits';
import { type Hono } from 'hono';
import type { Env,SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { KolError } from '../kol/service';
import { intakeRole,previewIntake,saveIntake,intakeLedger,compareIntake,confirmIntake,voidIntake } from '../kol/intake';
import { k,stageName } from './kol_i18n';
import type { Lang } from './i18n';
import { esc,money,page,ts } from './layout';

const labels={
  intro:['从只读旧表复制未结记录，只写入独立核对清单。按店铺、项目、账号、形式找候选，确认时检查合同和已付凭证原件。不会补造付款、验收或授权。','Copy open items into the separate checklist. Match shop, project, account and type. Confirmation checks original contract and payment evidence. No payment, approval or rights are created.','Salin item terbuka ke daftar terpisah. Cocokkan toko, proyek, akun dan jenis. Konfirmasi memeriksa berkas asli tanpa membuat pembayaran, persetujuan atau izin.'],
  rows:['从表格粘贴，每次最多 25 行，列间用 Tab，无表头。金额为 IDR，未知时三个金额均填 ?。不得填写姓名、联系方式、流水号或密钥。','Paste up to 25 tab-separated rows without headers. Enter IDR or ? for all three unknown amounts. No names, contacts, bank references or secrets.','Tempel hingga 25 baris dipisahkan tab tanpa judul. IDR atau ? untuk ketiga jumlah yang tidak diketahui. Tanpa nama, kontak, referensi bank atau rahasia.'],
  headers:['外部单号 / 达人账号 / 形式 / 核对日 / 含税额 / 已付 / 待付 / 未交付数 / 授权用途 / 截止日','Reference / Handle / Type / As of / Gross / Paid / Unpaid / Outstanding items / Use / Expiry','Referensi / Akun / Jenis / Tanggal / Bruto / Dibayar / Sisa / Belum dikirim / Izin / Akhir'],
  hint:['形式 video、live 或 koc。授权用途 edit、post 或 ads，未约定时最后两列各填 -。','Type video, live or koc. Use edit, post or ads. Enter - in both final columns if none.','Jenis video, live atau koc. Izin edit, post atau ads. Jika tidak ada, isi - pada dua kolom terakhir.'],
  ready:['可登记','Ready','Siap'],invalid:['格式或合计不符','Invalid format or total','Format atau jumlah salah'],
  duplicate:['单号重复','Duplicate reference','Referensi ganda'],preview:['预览','Preview','Pratinjau'],save:['确认勾选记录','Save selected','Simpan pilihan'],
  open:['待核','Pending','Tertunda'],all:['全部','All','Semua'],view:['查看','Show','Tampilkan'],verified:['已核对','Verified','Diverifikasi'],
  balance:['含税额 / 已付 / 待付','Gross / paid / unpaid','Bruto / dibayar / sisa'],remaining:['未交付','Outstanding','Belum dikirim'],
  unknown:['金额待补','Unknown amounts','Jumlah belum ada'],rights:['核实授权范围','Verify rights','Periksa izin'],
  void:['已作废','Voided','Dibatalkan'],reason:['作废原因','Reason for voiding','Alasan pembatalan'],withdraw:['作废本条，保留记录','Void and retain record','Batalkan dan simpan riwayat'],
  used:['已匹配其他行','Already matched','Sudah terhubung'],owner:['待分配','Unassigned','Belum ditugaskan'],
  amount:['账面金额不符','Amount mismatch','Jumlah berbeda'],files:['缺合同或付款凭证','Missing contract or proof','Kontrak atau bukti kurang'],
  hold:['待审批或核实','Awaiting review','Menunggu tinjauan'],delivery:['交付缺项或数量不符','Check deliveries','Cek jumlah hasil'],
  choose:['确认匹配并核对原件','Confirm match and check files','Konfirmasi dan periksa berkas'],
  noMatch:['没有可核对的合作。请先在正常流程中核实账号、店铺、项目和合作类型。','No match. Check the account, shop, project and type in the deal workflow.','Tidak ada kecocokan. Periksa akun, toko, proyek dan jenis dalam alur kerja sama.'],
  next:['下一页','Next','Berikutnya'],prev:['上一页','Previous','Sebelumnya'],
};
const words=(L:Lang)=>(key:keyof typeof labels)=>esc(labels[key][{zh:0,en:1,id:2}[L]]);
const amounts=(r:{gross:number|null;paid:number|null;unpaid:number|null})=>[r.gross,r.paid,r.unpaid].map(v=>v==null?'?':esc(money(v,'IDR'))).join(' / ');
type Vars={user:SessionUser|null;lang:Lang;fx:number};
type App=Hono<{Bindings:Env;Variables:Vars}>;
type Shop={id:number;name:string};
const addr=(shop:number,project:number)=>'/kol/intake?shop='+shop+'&project='+project;

export function registerIntake(app:App,shops:(e:Env,u:SessionUser)=>Promise<Shop[]>,
  nav:(c:any)=>Promise<string>,back:(c:any,path:string,msg:string,err?:boolean)=>Response,flash:(c:any)=>any) {
  app.on(['GET','POST'],'/intake',async c=>{
    const u=c.get('user')!,L=c.get('lang'),l=words(L);
    if(!intakeRole(u)) return c.notFound();
    const q=c.req.query(),title=k(L,'it_title');
    const f=c.req.method==='POST'?await c.req.parseBody({all:true}):null;
    const shop=Number(f?.shop??q.shop),project=Number(f?.project??q.project);
    try {
      const visible=await shops(c.env,u);
      const projects=(await c.env.DB.prepare('SELECT id,name,shop_id FROM kol_projects ORDER BY id DESC').all<Shop&{shop_id:number|null}>())
        .results.filter(p=>p.shop_id==null||inShopScope(u.shop_scope,p.shop_id) && (!shop||p.shop_id===shop));
      const options=(rows:Shop[],value:number)=>rows.map(s=>`<option value="${s.id}" ${s.id===value?'selected':''}>#${s.id} · ${esc(s.name)}</option>`).join('');
      const pick=`<div class="card"><h2>${title}</h2><p class="muted">${l('intro')}</p><form class="inline" method="get" action="/kol/intake">
        <label>${k(L,'shop')}<select name="shop" required><option value="">—</option>${options(visible,shop)}</select></label>
        <label>${k(L,'project')}<select name="project" required><option value="">—</option>${options(projects,project)}</select></label>
        <button>${l('view')}</button></form></div>`;
      let content='';
      if(shop && project){
        const path=addr(shop,project),hidden=`<input type="hidden" name="shop" value="${shop}"><input type="hidden" name="project" value="${project}">`;
        if(f && f.stamp) {
          await saveIntake(c.env,u,shop,project,String(f.source),String(f.stamp),[f.selected].flat().map(Number));
          return back(c,path,k(L,'it_saved'));
        }
        const source=String(f?.source??'');
        const all=q.all==='1',pg=/^[1-9]\d{0,5}$/.test(q.page)?Number(q.page):1;
        const {totals,rows}=await intakeLedger(c.env,u,shop,project,pg,all);
        const link=(p:number)=>esc(path+'&all='+Number(all)+'&page='+p);
        content=`<section class="card"><div class="inline"><a href="${esc(path)}">${l('open')} · ${totals?.pending??0}</a>
          <a href="${esc(path)}&amp;all=1">${l('all')} · ${totals?.jobs??0}</a></div>
          ${totals?`<p>${l('balance')} · ${totals.unknown?l('unknown')+' '+totals.unknown:amounts(totals)} · ${l('remaining')} ${totals.remaining} · ${l('rights')} ${totals.rights}</p>`:''}
          ${rows.map(r=>`<div class="li"><a href="/kol/intake/${r.id}">${esc(r.document)} · ${portrait(r.handle,r.shop_id)}@${esc(r.handle)} · ${esc(r.format)} →</a>
            <div>${esc(r.as_of)} · ${amounts(r)} · ${l('remaining')} ${r.remaining} · ${esc(r.purpose??'—')} ${esc(r.expiry??'')}
            · ${l(r.void_at?'void':r.verified_at?'verified':'open')}</div></div>`).join('')||k(L,'none')}
          <div class="inline">${pg>1?`<a href="${link(pg-1)}">← ${l('prev')}</a>`:''}
          ${pg*40<(rows[0]?.size??0)?`<a href="${link(pg+1)}">${l('next')} →</a>`:''}</div></section>`;
        if(u.role==='admin') content+=`<div class="card"><p>${l('rows')}</p><p>${l('headers')}</p>
          <p class="muted">${l('hint')}</p><form method="post" action="/kol/intake">${hidden}
          <label>${title}<textarea name="source" rows="5" required maxlength="16000" spellcheck="false"
            placeholder="REF-001&#9;creator&#9;video&#9;2026-01-01&#9;800000&#9;400000&#9;400000&#9;1&#9;-&#9;-">${esc(source)}</textarea></label>
          <button>${l('preview')}</button></form></div>`;
        if(f){
          const preview=await previewIntake(c.env,u,shop,project,source);
          content=`<div class="card"><form method="post" action="/kol/intake">${hidden}
            <h3>${esc(preview.names.shop)} · ${esc(preview.names.project)}</h3>
            <input type="hidden" name="source" value="${esc(source)}">
            <input type="hidden" name="stamp" value="${preview.stamp}">
            ${preview.rows.map(r=>`<div class="li"><label><input type="checkbox" name="selected" value="${r.row}" ${r.state==='ready'?'':'disabled'}>
             #${r.row} · ${l(r.state as keyof typeof labels)} · ${esc(r.document)} · ${portrait(r.handle,shop)}@${esc(r.handle)}
             ${r.state==='invalid'?'':` · ${esc(r.format)} · ${esc(r.as_of)} · ${amounts(r)} · ${l('remaining')} ${r.remaining} · ${esc(r.purpose??'—')} ${esc(r.expiry??'')}`}</label></div>`).join('')}
            <button>${l('save')}</button></form></div>`+content;
        }
      }
      return c.html(page(u,L,'/kol',title,(await nav(c))+pick+content,flash(c)));
    } catch(e){
      if(e instanceof KolError) return back(c,'/kol/intake',e.message,true);
      throw e;
    }
  });

  app.on(['GET','POST'],'/intake/:id',async c=>{
    const id=Number(c.req.param('id')),u=c.get('user')!,L=c.get('lang'),l=words(L);
    if(!intakeRole(u)||!Number.isSafeInteger(id)) return c.notFound();
    const path='/kol/intake/'+id;
    try {
      if(c.req.method==='POST'){
        const f=await c.req.parseBody();
        if(f.action==='void') await voidIntake(c.env,u,id,String(f.reason??''));
        else if(f.action==='confirm') await confirmIntake(c.env,u,id,Number(f.deal),String(f.stamp));
        else return c.notFound();
        return back(c,path,k(L,'it_saved'));
      }
      const {item:r,comparisons}=await compareIntake(c.env,u,id);
      const details=`<div class="card"><p><a href="${esc(addr(r.shop_id,r.project_id))}">← ${k(L,'it_title')}</a></p>
        <h2>${esc(r.document)} · ${portrait(r.handle,r.shop_id)}@${esc(r.handle)} · ${esc(r.format)}</h2>
        <p>${esc(r.as_of)} · ${l('balance')} · ${amounts(r)} · ${l('remaining')} ${r.remaining} · ${esc(r.purpose??'—')} ${esc(r.expiry??'')}</p>
        ${r.void_at?l('void')+' · '+ts(r.void_at):r.verified_at?`${l('verified')} · ${ts(r.verified_at)} · <a href="/kol/c/${r.collab_id}">#${r.collab_id}</a>`:
        comparisons.map(({c:hit,stamp,gaps,grants})=>`<div class="li"><a href="/kol/c/${hit.id}">#${hit.id} · ${esc(stageName(L,hit.stage as any))} →</a>
          <p>${amounts(hit)} · ${l('remaining')} ${hit.remaining}</p>
          ${grants.map(a=>`<p>${l('rights')} #${a.id} · ${esc(a.start)} – ${esc(a.end)} · ${esc(typeof a.accounts==='string'?a.accounts:JSON.stringify(a.accounts??[]))}</p>`).join('')}
          ${gaps.length?`<div class="bad">${gaps.map(g=>l(g as keyof typeof labels)).join(' · ')}</div>`:
            `<form action="${path}" method="post"><input type="hidden" name="stamp" value="${stamp}"><input type="hidden" name="deal" value="${hit.id}">
              <button name="action" value="confirm">${l('choose')} #${hit.id}</button></form>`}</div>`).join('')||l('noMatch')}
        ${!r.void_at && u.role==='admin'?`<details><summary>${l('withdraw')}</summary><form action="${path}" method="post">
          <label>${l('reason')}<input required name="reason" maxlength="300"></label><button class="ghost" name="action" value="void">${l('withdraw')}</button></form></details>`:''}
        </div>`;
      return c.html(page(u,L,'/kol',k(L,'it_title'),(await nav(c))+details,flash(c)));
    } catch(e) {
      if(e instanceof KolError) return c.req.method==='GET'?c.notFound():back(c,path,e.message,true);
      throw e;
    }
  });
}
