import {discoveryScope} from './video_discovery';
import type { Context } from 'hono';
// 新发视频（2026-12-09）：/videos/creators —— 每 2 小时自动发现的达人 / 自营新视频（hub/creator_videos.ts），
// 显示店铺、达人或自营、挂的商品、是否合作达人、是否已加入采集；可筛选、手动加入采集；管理员可开关自动采集 / Lark 通知、立即跑一轮。
import { portrait } from './portraits';
import type { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';
import { audit, inShopScope, setSetting } from '../lib/db';
import { numLocale } from '../lib/fmt';
import { TrackConflict } from '../hub/video_watch';
import { autotrackOn,possibleDeal, notifyOn, runCreatorVideos, trackCreatorVideo } from '../hub/creator_videos';
import { seesAllCollabs } from '../kol/rules';
import { sortScript } from './fulfillment';
import type { Lang } from './i18n';
import { evidenceText, shopCheckText } from './video_evidence';
import { esc, money, page, pageOf, pager, ts } from './layout';
import { videoHead } from './video_nav';
import { photoCover,selectedPhotos } from './product_photos';

const T = {
  title: ['新发视频', 'New videos', 'Video baru'],
  intro: [
    '系统每 2 小时从 TikTok 数据分析接口找带我方商品的新视频（达人账号 = 达人，官号 / 矩阵号 = 自营），再用联盟订单补上已经出单的视频；按店铺、类型、挂的商品归类，默认自动加入采集器。TikTok 数据分析是离线数据，视频发布后约 1–2 天才查得到。',
    'Every 2 hours the system finds new videos carrying our products from TikTok analytics (creator accounts = creator, official / marketing = own), plus videos that already have affiliate orders; classified by shop, type and product, and added to the collector automatically. Analytics data lags about 1–2 days.',
    'Setiap 2 jam sistem mencari video baru yang membawa produk kita (akun kreator / akun resmi & marketing), ditambah video yang sudah ada pesanan afiliasi; dikelompokkan per toko, jenis, produk, dan otomatis masuk pengumpul. Data analitik terlambat ±1–2 hari.',
  ],
  shop: ['店铺', 'Shop', 'Toko'],
  type: ['类型', 'Type', 'Jenis'],
  kol: ['达人', 'Creator', 'Kreator'],
  own: ['自营', 'Own', 'Sendiri'],
  product: ['挂的商品', 'Product', 'Produk'],
  all: ['全部', 'All', 'Semua'],
  posted: ['发布日期', 'Posted', 'Diposting'],
  only: ['只看', 'Only', 'Hanya'],
  only_collab: ['合作达人', 'Collab creators', 'Kreator kerja sama'],
  claim:['待认领','Awaiting claim','Menunggu diklaim'],
  mismatch:['视频归属冲突，请核实店铺、账号和合作','Review conflicting shop, account or collaboration','Periksa konflik toko, akun atau kerja sama'],
  only_untracked: ['未加入采集', 'Not collected', 'Belum dikumpulkan'],
  account: ['账号', 'Account', 'Akun'],
  go: ['筛选', 'Filter', 'Saring'],
  clear: ['清空', 'Clear', 'Hapus'],
  video: ['视频', 'Video', 'Video'],
  views: ['播放', 'Views', 'Tayangan'],
  orders: ['订单', 'Orders', 'Pesanan'],
  gmv: ['GMV', 'GMV', 'GMV'],
  collab: ['合作', 'Collab', 'Kerja sama'],
  collect: ['采集', 'Collector', 'Pengumpul'],
  found: ['发现', 'Found', 'Ditemukan'],
  src_analytics: ['数据分析', 'Analytics', 'Analitik'],
  missing: ['账号待核实', 'Account to verify', 'Akun perlu diperiksa'],
  closed: ['已过自动入队期', 'Auto-tracking window closed', 'Melewati periode otomatis'],
  different: ['采集账号不同', 'Collector account differs', 'Akun pemantauan berbeda'],
  original: ['保留原采集账号', 'Original tracking account retained', 'Akun pemantauan awal tetap dipakai'],
  earliest: ['最早复查', 'Earliest recheck', 'Pemeriksaan paling awal'],
  expiring: ['复查前将超出 7 天自动入队期', 'Auto-tracking window ends before recheck', 'Masa pemantauan otomatis berakhir sebelum pemeriksaan'],
  checked: ['最近核验', 'Last checked', 'Pemeriksaan terakhir'],
  proof: ['已核实账号', 'Account verified', 'Akun terverifikasi'],
  public_sample: ['有公开页补采', 'Includes public page data', 'Termasuk data halaman publik'],
  src_order: ['联盟订单', 'Affiliate order', 'Pesanan afiliasi'],
  track: ['加入采集', 'Collect', 'Kumpulkan'],
  tracking: ['已加入', 'Added', 'Ditambahkan'],
  none: ['还没有发现的视频，系统每 2 小时跑一次', 'Nothing yet; runs every 2 hours', 'Belum ada; berjalan tiap 2 jam'],
  settings: ['自动设置', 'Automation', 'Otomasi'],
  auto_track: ['自动加入采集器', 'Auto-add to collector', 'Otomatis ke pengumpul'],
  auto_notify: ['每天 Lark 通知（09:00）', 'Daily Lark notice (09:00)', 'Notifikasi Lark harian (09:00)'],
  on: ['开', 'On', 'Aktif'],
  off: ['关', 'Off', 'Mati'],
  run_now: ['立即跑一轮', 'Run now', 'Jalankan sekarang'],
  ran: ['已跑完，加入采集 {n} 条', 'Done, {n} added to collector', 'Selesai, {n} ditambahkan'],
  saved: ['已保存', 'Saved', 'Disimpan'],
  no_perm: ['没有权限', 'No permission', 'Tidak ada izin'],
  added: ['已加入采集', 'Added to collector', 'Ditambahkan'],
  n_videos: ['条视频', 'videos', 'video'],
  n_accounts: ['个账号', 'accounts', 'akun'],
  window_note: ['播放 / 订单 / GMV 是数据分析接口在最近拉取时间段里给的数（不是累计），加入采集后看采集器的累计曲线。', 'Views / orders / GMV are what analytics returned for the latest pulled window (not cumulative); see the collector for cumulative curves.', 'Tayangan / pesanan / GMV dari jendela analitik terakhir (bukan kumulatif).'],
} as const;
const t = (L: Lang, k: keyof typeof T) => T[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string;
const jakDay = (x: number) => new Date((x + 7 * 3600) * 1000).toISOString().slice(0, 10);
const isDay = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

// 只比对已经关联的同店同视频，账号不同可能是改名。页面不自动换绑或触发采集。
const differentAccount=`tr.id=v.track_id AND tr.shop_id=v.shop_id AND tr.video_id=v.video_id
  AND tr.kind='kol' AND v.kind='kol' AND NULLIF(v.username,'') IS NOT NULL AND NULLIF(tr.account,'') IS NOT NULL
  AND lower(ltrim(tr.account,'@'))<>lower(ltrim(v.username,'@'))`;

type Deps = { seesOwn: (u: SessionUser) => boolean; seesKol: (u: SessionUser) => boolean };

export function registerCreatorVideos(videos: Hono<{ Bindings: Env; Variables: any }>, d: Deps) {
  const showNew=async (c:Context<{Bindings:Env;Variables:any}>)=>{
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const env = c.env as Env;
    const q = c.req.query() as Record<string, string>;
    const kinds = [d.seesKol(u) && 'kol', d.seesOwn(u) && 'own'].filter(Boolean) as string[];
    if (!kinds.length) return c.html(page(u, L, '/video', t(L, 'title'), `<div class="card">${esc(t(L, 'no_perm'))}</div>`), 403);
    const shops = (await env.DB.prepare(`SELECT id, name FROM shops ORDER BY id`).all<{ id: number; name: string }>()).results.filter((s) => inShopScope(u.shop_scope, s.id));
    const sid = shops.map((s) => s.id);
    const canCompare=kinds.includes('kol')&&(u.role==='admin'||u.role==='supervisor');
    const f = {
      s: shops.some((x) => String(x.id) === q.s) ? q.s! : '',
      k: kinds.includes(q.k ?? '') ? q.k! : '',
      pr: /^[\w-]{1,40}$/.test(q.pr ?? '') ? q.pr! : '',
      from: isDay(q.from) ? q.from! : '',
      to: isDay(q.to) ? q.to! : '',
      a: String(q.a ?? '').trim().replace(/^@/, '').toLowerCase().slice(0, 40),
      c: q.c === '1' ? '1' : '',
      claim: q.claim==='1'?'1':'',
      different: canCompare&&q.different==='1'?'1':'',
      missing: q.missing==='1'?'1':'',
      u: q.u === '1' ? '1' : '',
    };
    const where = [`v.kind IN (${kinds.map(() => '?').join(',')})`, `v.shop_id IN (${sid.length ? sid.map(() => '?').join(',') : 'NULL'})`];
    const args: unknown[] = [...kinds, ...sid];
    if (f.s) {
      where.push('v.shop_id = ?');
      args.push(Number(f.s));
    }
    if (f.k) {
      where.push('v.kind = ?');
      args.push(f.k);
    }
    if (f.pr) {
      where.push(`EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(v.products_json) THEN v.products_json ELSE '[]' END) j WHERE json_extract(j.value, '$.id') = ?)`);
      args.push(f.pr);
    }
    // 发布日期（没有发布时间的按发现时间）
    if (f.from) {
      where.push('IFNULL(v.post_time, v.first_seen) >= ?');
      args.push(Date.parse(`${f.from}T00:00:00+07:00`) / 1000);
    }
    if (f.to) {
      where.push('IFNULL(v.post_time, v.first_seen) < ?');
      args.push(Date.parse(`${f.to}T00:00:00+07:00`) / 1000 + 86400);
    }
    if (f.a) {
      where.push('v.username LIKE ?');
      args.push(`%${f.a}%`);
    }
    if (f.claim) where.push("v.kind='kol' AND v.collab_id IS NULL");
    else if (f.c) where.push('v.collab_id IS NOT NULL');
    const review=[];
    if (f.missing) review.push("(v.kind='kol' AND NULLIF(v.username,'') IS NULL)");
    if (f.different) review.push(`EXISTS(SELECT 1 FROM video_tracks tr WHERE ${differentAccount})`);
    if (review.length) where.push('('+review.join(' OR ')+')');
    if (f.u) where.push('v.track_id IS NULL');
    const guard=discoveryScope(u);
    where.push(guard.clause);
    args.push(...guard.args);
    // 汇总数字和商品下拉按全部符合条件的视频算（原来按列表最多 500 行算）；列表每页 100 行（2026-12-09，原来一次 500 行约 675KB）
    const W = where.join(' AND ');
    const [aggRes, prodRes] = await env.DB.batch([
      env.DB.prepare(
        `SELECT COUNT(*) AS n, COUNT(DISTINCT v.username) AS accounts, SUM(v.kind = 'kol') AS kol, SUM(v.collab_id IS NOT NULL) AS collab, SUM(v.track_id IS NULL) AS untracked
           FROM creator_videos v WHERE ${W}`,
      ).bind(...args),
      env.DB.prepare(`SELECT DISTINCT json_extract(j.value, '$.id') AS id FROM creator_videos v, json_each(CASE WHEN json_valid(v.products_json) THEN v.products_json ELSE '[]' END) j WHERE ${W}`).bind(...args),
    ]);
    const agg = (aggRes.results[0] ?? {}) as { n: number; accounts: number; kol: number | null; collab: number | null; untracked: number | null };
    const pgi = pageOf(q, agg.n ?? 0);
    const rows = (
      await env.DB.prepare(
        `SELECT v.*, a.status account_status,a.detail account_detail,a.checked_at checked_at,a.next_at account_next,
           a.shop_result account_shop,a.shop_checked_at account_shop_at,a.list_result,a.list_checked_at,
           json_extract(a.fulfillment_check,'$.state') fulfillment,json_extract(a.fulfillment_check,'$.at') fulfillment_at,
           ${canCompare?`CASE WHEN ${differentAccount} THEN tr.account END`:'NULL'} original_account,h.status sample_status, k.stage AS collab_stage, tr.project, tr.product_id AS track_product,
           CASE WHEN v.collab_id IS NULL AND v.kind='kol' THEN (SELECT json_group_array(k.id) FROM kol_collabs k
             WHERE ${possibleDeal} AND (?=1 OR k.bd_user_id=?)) END candidates
           FROM creator_videos v
           LEFT JOIN video_recovery a ON a.shop_id=v.shop_id AND a.video_id=v.video_id AND a.purpose='account'
           LEFT JOIN video_recovery h ON h.shop_id=v.shop_id AND h.video_id=v.video_id AND h.purpose='metrics'
           LEFT JOIN kol_collabs k ON k.id=v.collab_id AND k.shop_id=v.shop_id LEFT JOIN video_tracks tr ON tr.id=v.track_id AND tr.shop_id=v.shop_id AND tr.video_id=v.video_id
          WHERE ${W} ORDER BY IFNULL(v.post_time, v.first_seen) DESC, v.video_id LIMIT ? OFFSET ?`,
      )
        .bind(+seesAllCollabs(u),u.id,...args,pgi.per,pgi.offset)
        .all<any>()
    ).results;
    const prods = sid.length
      ? (await env.DB.prepare(`SELECT shop_id, product_id, title, images_json FROM products WHERE shop_id IN (${sid.map(() => '?').join(',')})`).bind(...sid).all<{ shop_id: number; product_id: string; title: string | null; images_json: string | null }>()).results
      : [];
    const byShop=new Map(prods.map(p=>[p.shop_id+':'+p.product_id,p]));
    const unique=new Map<string,string|null>();
    for(const p of prods)unique.set(p.product_id,unique.has(p.product_id)?null:p.title);
    const pImg = (id:string,shop:number) => {
      const k=photoCover(byShop.get(shop+':'+id)?.images_json);
      return k ? `<img src="/img/${k}_t.jpg" alt="" loading="lazy" width="32" height="32" class="pthumb s32" onerror="this.remove()">` : '<span class="pthumb s32"></span>';
    };
    const pName = (id:string,shop=Number(f.s)) =>
      ((shop?byShop.get(shop+':'+id)?.title:unique.get(id))??id).replace(/^Merry\s*Gift\s*-\s*/i,'');
    const shopName = (id: number) => shops.find((x) => x.id === id)?.name ?? `#${id}`;
    const N = (v: number | null | undefined) => (v == null ? '—' : Number(v).toLocaleString(numLocale()));
    const isAdmin = u.role === 'admin' || u.role === 'supervisor';

    // 汇总
    const stat = (l: string, v: string) => `<div><div class="l">${esc(l)}</div><div class="v">${v}</div></div>`;
    const stats = `<div class="stats">${[
      stat(t(L, 'title'), `${N(agg.n ?? 0)}<small>${esc(t(L, 'n_videos'))}</small>`),
      stat(t(L, 'account'), `${N(agg.accounts ?? 0)}<small>${esc(t(L, 'n_accounts'))}</small>`),
      stat(t(L, 'kol'), N(agg.kol ?? 0)),
      stat(t(L, 'own'), N((agg.n ?? 0) - (agg.kol ?? 0))),
      stat(t(L, 'only_collab'), N(agg.collab ?? 0)),
      stat(t(L, 'only_untracked'), N(agg.untracked ?? 0)),
    ].join('')}</div>`;

    // 筛选
    const usedProducts = [...new Set((prodRes.results as Array<{ id: string | null }>).map((r) => r.id).concat(f.pr ? [f.pr] : []))].filter(Boolean) as string[];
    const sel = (name: string, cur: string, opts: Array<[string, string]>) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    const qsOf = (o: Record<string, string>) => new URLSearchParams(Object.entries({ ...f, ...o }).filter(([, v]) => v) as Array<[string, string]>).toString();
    const today = jakDay(now());
    const quick = (label: string, a: string) => `<a class="pill${f.from === a && f.to === today ? ' on' : ''}" href="/video/new?${qsOf({ from: a, to: today })}">${esc(label)}</a>`;
    const filter = `<div class="card"><form method="get" action="/video/new"><div class="fgrid" style="grid-template-columns:repeat(auto-fill,minmax(150px,1fr))">
<label>${esc(t(L, 'shop'))}${sel('s', f.s, [['', t(L, 'all')], ...shops.map((x) => [String(x.id), x.name] as [string, string])])}</label>
${kinds.length > 1 ? `<label>${esc(t(L, 'type'))}${sel('k', f.k, [['', t(L, 'all')], ['kol', t(L, 'kol')], ['own', t(L, 'own')]])}</label>` : ''}
<label class="wide">${esc(t(L, 'product'))}${sel('pr', f.pr, [['', t(L, 'all')], ...usedProducts.map((id) => [id, pName(id).slice(0, 60)] as [string, string])])}${selectedPhotos(prods)}</label>
<label>${esc(t(L, 'posted'))}<input type="date" name="from" value="${f.from}"></label><label>&nbsp;<input type="date" name="to" value="${f.to}" aria-label="to"></label>
<label>${esc(t(L, 'account'))}<input name="a" value="${esc(f.a)}" placeholder="@username" autocomplete="off"></label>
</div><div class="fbar"><label style="display:inline-flex;gap:6px;align-items:center;font-weight:400"><input type="checkbox" name="c" value="1"${f.c ? ' checked' : ''}>${esc(t(L, 'only_collab'))}</label>
${canCompare?`<label><input type="checkbox" name="different" value="1"${f.different?' checked':''}>${esc(t(L,'different'))}</label>`:''}
${kinds.includes('kol') ? `<label><input type="checkbox" name="missing" value="1"${f.missing?' checked':''}>${esc(t(L,'missing'))}</label>` : ''}
<label><input type="checkbox" name="claim" value="1"${f.claim?' checked':''}>${esc(t(L,'claim'))}</label>
<label style="display:inline-flex;gap:6px;align-items:center;font-weight:400"><input type="checkbox" name="u" value="1"${f.u ? ' checked' : ''}>${esc(t(L, 'only_untracked'))}</label>
${quick(L === 'zh' ? '近 3 天' : '3 days', jakDay(now() - 2 * 86400))}${quick(L === 'zh' ? '近 7 天' : '7 days', jakDay(now() - 6 * 86400))}<a class="pill" href="/video/new">${esc(t(L, 'clear'))}</a><span class="sp"></span><button>${esc(t(L, 'go'))}</button></div></form></div>`;

    // 表格
    const th = [t(L, 'video'), t(L, 'type'), t(L, 'shop'), t(L, 'product'), t(L, 'posted'), t(L, 'views'), t(L, 'orders'), t(L, 'gmv'), t(L, 'collab'), t(L, 'collect')];
    const current = now();
    const table = rows.length
      ? `<div style="overflow-x:auto"><table class="sortable list dense"><thead><tr>${th.map((h, i) => `<th data-i="${i}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
          .map((r) => {
            const ps = (JSON.parse(r.products_json ?? '[]') as Array<{ id: string; name?: string | null }>).filter((p) => p.id);
            const id=encodeURIComponent(r.video_id);
            const link = r.username?`https://www.tiktok.com/@${encodeURIComponent(r.username)}/video/${id}`:`https://www.tiktok.com/video/${id}`;
            const closes = r.post_time ? r.post_time+7*86400 : 0;
            const notice = r.original_account ? t(L,'different') : r.kind!=='kol' ? '' : !r.username
              ? t(L,closes && closes<current?'closed':'missing')
              : r.sample_status==='verified'?t(L,'public_sample'):r.account_status==='verified'?t(L,'proof'):'';
            const why = r.kind==='kol'&&!r.username?evidenceText(L,r.account_status,r.account_detail):'';
            const check = why?`<div class="meta">${esc(why)} · ${esc(t(L,'checked'))} ${esc(ts(r.checked_at))}</div>`:'';
            const listed = r.list_result==='filled'||(!r.username&&r.list_checked_at>=r.account_shop_at&&r.list_result);
            const proof = r.username&&r.fulfillment==='filled'?'proof':!r.username&&r.fulfillment==='conflict'?'different':
              !r.username&&r.fulfillment==='unconfirmed'?'unconfirmed':'';
            const state = proof||(listed?r.list_result:r.account_shop);
            const checked = proof?r.fulfillment_at:listed?r.list_checked_at:r.account_shop_at;
            const shopHint = r.kind==='kol'&&!r.original_account&&(!!r.username===(state==='filled'||state==='proof'))
              ?shopCheckText(L,listed&&state==='partial'?'page':state):'';
            const shopCheck = shopHint&&checked?`<div class="meta">${esc(shopHint)} · ${esc(ts(checked))}</div>`:'';
            const wait = why && !r.track_id && r.account_status!=='checking' && closes>=current && r.account_next>current
              ? `<div class="meta">${r.account_next>closes ? esc(t(L,'expiring')):esc(t(L,'earliest'))+' '+esc(ts(r.account_next))}</div>` : '';
            const original = r.original_account
              ? `<div class="meta">${esc(t(L,'original'))} ${portrait(r.original_account,r.shop_id)}@${esc(String(r.original_account).replace(/^@+/,''))}</div>` : '';
            const fresh = (r.post_time ?? r.first_seen) >= current - 3 * 86400; // 发布 3 天内
            return `<tr><td data-v="${esc(r.username ?? '')}" class="cv-acc"><a href="/video/v/${encodeURIComponent(r.video_id)}?sid=${r.shop_id}&amp;origin=${r.kind==='own'?'own':'kol'}&amp;via=new"><b>${r.kind==='kol'?portrait(r.username,r.shop_id):''}${r.username?'@'+esc(r.username):'—'}</b></a>${notice ? ` <span class="pill${r.original_account?' bad':''}">${esc(notice)}</span>`:''}${fresh ? ` <span class="pill ok">NEW</span>` : ''}<div class="meta"><a href="${esc(link)}" target="_blank" rel="noopener">${esc(r.video_id)} ↗</a>${r.title ? ` · ${esc(String(r.title).slice(0, 40))}` : ''}</div>${check}${shopCheck}${wait}${original}</td>
<td data-v="${r.kind}" class="nowrap"><span class="pill${r.kind === 'own' ? '' : ' ok'}">${esc(t(L, r.kind === 'own' ? 'own' : 'kol'))}</span></td>
<td data-v="${esc(shopName(r.shop_id))}" class="nowrap">${esc(shopName(r.shop_id))}</td>
<td data-v="${esc(ps[0]?.id ?? '')}" class="cv-prod">${ps.length ? ps.map((p) => `<div class="pcell">${pImg(p.id,r.shop_id)}<span class="pname" title="${esc(p.name ?? pName(p.id,r.shop_id))}">${esc((p.name ?? pName(p.id,r.shop_id)).replace(/^Merry\s*Gift\s*-\s*/i, ''))}</span></div>`).join('') : '<span class="muted">—</span>'}</td>
<td data-v="${r.post_time ?? r.first_seen}" class="nowrap meta">${r.post_time ? ts(r.post_time) : `<span title="${esc(t(L, 'found'))}">${ts(r.first_seen)} *</span>`}</td>
<td data-v="${r.views ?? ''}">${N(r.views)}</td><td data-v="${r.orders ?? ''}">${N(r.orders)}</td><td data-v="${r.gmv_minor ?? ''}">${r.gmv_minor ? money(r.gmv_minor, 'IDR') : '—'}</td>
<td>${r.collab_id ? `<a href="/kol/c/${r.collab_id}?claim=${encodeURIComponent(r.video_id)}#deliverables">#${r.collab_id}</a>` :
  r.kind==='kol'?`<div class="muted">${t(L,'claim')}</div>${(JSON.parse(r.candidates??'[]') as number[]).map(id=>
   `<a href="/kol/c/${id}?claim=${encodeURIComponent(r.video_id)}#deliverables">#${id} →</a>`).join(' ')}`:'—'}</td>
<td class="nowrap">${
              r.track_id
                ? `<a class="pill ok" href="/videos/collector?f=all&v=${r.track_id}#curve">${esc(t(L, 'tracking'))}</a>`
                : r.username
                  ? `<form method="post" action="/videos/creators/track" class="il"><input type="hidden" name="k" value="${r.shop_id}:${esc(r.video_id)}"><input type="hidden" name="back" value="${esc(qsOf(pgi.pg > 1 ? { pg: String(pgi.pg) } : {}))}"><button class="ghost sm">${esc(t(L, 'track'))}</button></form>`
                  : '—'
            }</td></tr>`;
          })
          .join('')}</tbody></table></div>${pager(L, agg.n ?? 0, pgi, (n) => `/videos/creators?${qsOf({ pg: String(n) })}`)}<p class="meta" style="margin:10px 0 0">${esc(t(L, 'window_note'))} * = ${esc(t(L, 'src_order'))}（${esc(t(L, 'found'))}）</p>`
      : `<p class="empty">${esc(t(L, 'none'))}</p>`;

    // 自动设置（管理员 / 主管）
    const at = await autotrackOn(env);
    const nt = await notifyOn(env);
    const sw = (key: string, label: string, on: boolean) =>
      `<form method="post" action="/videos/creators/switch" style="display:inline-flex;gap:8px;align-items:center"><input type="hidden" name="key" value="${key}"><input type="hidden" name="on" value="${on ? '0' : '1'}">${esc(label)} <span class="pill${on ? ' ok' : ''}">${esc(t(L, on ? 'on' : 'off'))}</span>${isAdmin ? `<button class="ghost sm">${esc(t(L, on ? 'off' : 'on'))}</button>` : ''}</form>`;
    const settings = `<div class="fbar" style="margin-top:14px;flex-wrap:wrap;gap:16px">${sw('creator_videos_autotrack', t(L, 'auto_track'), at)}${sw('creator_videos_notify', t(L, 'auto_notify'), nt)}${
      u.role === 'admin' ? `<span class="sp"></span><form method="post" action="/videos/creators/run"><button class="ghost sm">${esc(t(L, 'run_now'))}</button></form>` : ''
    }</div>`;

    const body = `${videoHead(L, 'creators')}<div class="card"><h2>${esc(t(L, 'title'))}</h2><p class="meta" style="margin:4px 0 14px;max-width:900px">${esc(t(L, 'intro'))}</p>${stats}${settings}</div>${filter}<div class="card">${table}</div>${sortScript}`;
    return c.html(page(u, L, '/video', t(L, 'title'), body, q.m ? { msg: q.m, err: q.err === '1' } : undefined));
  };
  videos.get('/creators',showNew);

  const go = (c: any, qs: string, msg: string, err = false) => c.redirect(`/videos/creators?${qs ? `${qs}&` : ''}m=${encodeURIComponent(msg)}${err ? '&err=1' : ''}`);

  // 手动加入采集
  videos.post('/creators/track', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const env = c.env as Env;
    const b = await c.req.parseBody();
    const back = new URLSearchParams(String(b.back ?? '')).toString();
    const [shop, vid] = String(b.k ?? '').split(':');
    const row = await env.DB.prepare('SELECT * FROM creator_videos WHERE shop_id = ? AND video_id = ?').bind(Number(shop), vid ?? '').first<any>();
    if (!row || !inShopScope(u.shop_scope, row.shop_id) || !(row.kind === 'own' ? d.seesOwn(u) : d.seesKol(u))) return go(c, back, t(L, 'no_perm'), true);
    if (u.role==='bd' && row.kind==='kol' && !await env.DB.prepare(`SELECT 1 FROM creator_videos v WHERE v.shop_id=? AND v.video_id=? AND (
      (v.collab_id IS NULL AND (v.creator_id IN (SELECT id FROM creators WHERE owner_user_id=?) OR
      EXISTS(SELECT 1 FROM kol_collabs k WHERE ${possibleDeal} AND k.bd_user_id=?))) OR
      EXISTS(SELECT 1 FROM kol_collabs k WHERE k.id=v.collab_id AND k.shop_id=v.shop_id AND k.bd_user_id=?))`)
      .bind(row.shop_id,row.video_id,u.id,u.id,u.id).first()) return go(c,back,t(L,'no_perm'),true);
    try {
      if (!await trackCreatorVideo(env,row,u.id)) return go(c,back,t(L,'mismatch'),true);
    } catch(e) {
      if (e instanceof TrackConflict) return go(c,back,t(L,'mismatch'),true);
      throw e;
    }
    await audit(env, { actor_type: 'user', actor_id: u.id, action: 'video.add', target: row.video_id, shop_id: row.shop_id, after: { from: 'creator_videos', kind: row.kind } });
    return go(c, back, t(L, 'added'));
  });

  // 开关（管理员 / 主管）
  videos.post('/creators/switch', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    const b = await c.req.parseBody();
    const key = String(b.key ?? '');
    if (!(u.role === 'admin' || u.role === 'supervisor') || !['creator_videos_autotrack', 'creator_videos_notify'].includes(key)) return go(c, '', t(L, 'no_perm'), true);
    const on = String(b.on) === '1';
    await setSetting(c.env, key, on ? '1' : '0');
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'setting.set', target: key, after: { on } });
    return go(c, '', t(L, 'saved'));
  });

  // 立即跑一轮（管理员）
  videos.post('/creators/run', async (c) => {
    const u = c.get('user') as SessionUser;
    const L = c.get('lang') as Lang;
    if (u.role !== 'admin') return go(c, '', t(L, 'no_perm'), true);
    const r = await runCreatorVideos(c.env, false);
    await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'creator_videos.run', target: 'creator_videos', after: r });
    return go(c, '', t(L, 'ran').replace('{n}', String(r.tracked)));
  });
  return showNew;
}
