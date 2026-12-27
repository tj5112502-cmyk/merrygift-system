// 达人库、自然达人、合作伙伴、身份和交接入口。
import { contactLinkAllowed } from '../../kol/contact_access';
import { canFollow } from '../../kol/followups';
import { handoverTeam } from '../../kol/handover';
import { canActAs, seesAllCollabs } from '../../kol/rules';
import { latestScores } from '../../kol/scoring';
import { KolError, createCollab, upsertCreator } from '../../kol/service';
import { enrichOrQueue } from '../../kol/tiktok';
import { inShopScope } from '../../lib/db';
import { numLocale } from '../../lib/fmt';
import { toIdrMinor, usdIdr } from '../../lib/fx';
import { filterCreators, findForm, findTabs, searchUrl } from '../creator_search';
import { registerHandover } from '../kol_handover';
import { k } from '../kol_i18n';
import { registerIdentity } from '../kol_identity';
import { naturalLink, naturalPanel } from '../kol_natural';
import { partnerLink, partnerPanel } from '../kol_partner_book';
import { pageOf as creatorPage, pager as creatorPager, esc, money, page, ts } from '../layout';
import { portrait } from '../portraits';
import { back, flashOf, userNames, visibleShops, type KolRouter } from './context';
import { menuFor, subnav } from './navigation';
import { scorePill } from './scoring';

export function registerCreators(kol: KolRouter) {
  registerIdentity(kol,visibleShops,back,flashOf);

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
}
