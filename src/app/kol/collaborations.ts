// 合作列表、提报名单与重新送审。
import type { Env, SessionUser } from '../../env';
import { setKocTerms } from '../../kol/koc';
import { proposalLimit, sendProposal } from '../../kol/list_review';
import { proposalProfiles } from '../../kol/proposal_profiles';
import { STAGES, canOperate, seesAllCollabs } from '../../kol/rules';
import { KolError, OpenCollabError, createCollab, getCollab, submitList, upsertCreator } from '../../kol/service';
import { enrichOrQueue } from '../../kol/tiktok';
import type { Lang } from '../i18n';
import { k, stageName } from '../kol_i18n';
import { jt } from '../kol_journey';
import { dealPage } from '../kol_lists';
import { workflowPanel } from '../kol_workflow';
import { esc, money, page } from '../layout';
import { portrait } from '../portraits';
import { back, canView, flashOf, loadForOp, userNames, visibleShops, type KolRouter } from './context';
import { menuFor, subnav } from './navigation';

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

export function proposalEditor(L:Lang,last?:{id:number;proposal_note?:string|null}|null) {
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

export function proposalBlock(L:Lang,a?:{proposal_note?:string|null}){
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

export function registerCollaborations(kol: KolRouter) {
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
}
