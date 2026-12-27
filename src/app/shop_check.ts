import {jakartaDay,now,type Env,type SessionUser} from '../env';
import {activeShops} from '../hub/sync';
import {historyDays,readPlatformDay,snapshotKey} from '../hub/shop_check';
import {inShopScope} from '../lib/db';
import {orderLink,refundDone} from './order_list';
import {esc,money,ts} from './layout';
import type {Lang} from './i18n';

const words={
  date:['核对日期','Date to check','Tanggal pemeriksaan'],
  load:['查看','View','Lihat'],
  invalid:['请选择最近 45 个已结束的雅加达自然日。','Select one of the last 45 complete days in Jakarta.','Pilih satu dari 45 hari penuh terakhir di Jakarta.'],
  empty:['权限内暂无营业店铺','No active shops in scope','Tidak ada toko aktif yang dapat diakses'],
  basis:['按雅加达下单日统计销售单，买家实付含取消单。退款按同批订单已完成的售后累计。结算按出账日，不能直接与当日实付相减。',
    'Sales by Jakarta order date. Buyer payments include cancellations. Refunds cover completed returns on these orders. Settlements use statement date and are not directly comparable.',
    'Pesanan penjualan per tanggal Jakarta, termasuk pembatalan. Pengembalian dana untuk retur selesai atas pesanan ini. Pencairan mengikuti tanggal laporan dan tidak dapat dibandingkan langsung.'],
  help:['平台取昨天的店铺分析，10:43 获取，17:43 仅补缺。统计范围与更新时间可能不同，差异仅供核查。未取得平台数据时不以本地值代替。',
    'Yesterday’s TikTok analytics are read at 10:43 WIB and missing results retried at 17:43. Definitions and update times can differ. Missing figures are not replaced with local totals.',
    'Data TikTok kemarin diambil pukul 10.43 WIB dan dicoba lagi pukul 17.43 bila belum tersedia. Cakupan dan waktu pembaruan bisa berbeda. Data kosong tidak diganti angka lokal.'],
  local:['本地销售单','Local sales','Penjualan lokal'],
  summary:['日汇总','Daily rollup','Rekap harian'],
  platform:['TikTok 店铺分析','TikTok analytics','Analitik TikTok'],
  difference:['差额（本地 − 平台）','Local − platform','Lokal − platform'],
  refund:['退款订单 / 退款额','Refunded orders / amount','Pesanan direfund / nilai'],
  settle:['结算单 / 结算额','Statements / settlement','Laporan / pencairan'],
  amount:['单数 / 金额','Count / amount','Jumlah / nilai'],
  source:['数据来源','Source','Sumber'],
  check:['核对结果','Result','Hasil'],
  details:['核对口径与更新时间','Definitions and refresh times','Definisi dan waktu pembaruan'],
  attention:['待核实','To check','Perlu diperiksa'],
  pending:['待更新','Pending update','Menunggu pembaruan'],
  unknown:['金额或币种待核实','Check amount or currency','Periksa nilai atau mata uang'],
  unavailable:['暂无记录','No records','Belum ada data'],
  missing:['尚未取得','Not available','Belum tersedia'],
  mismatch:['有差异','Difference','Selisih'],
  matched:['数值一致','Figures agree','Angka sama'],
  matchedTx:['逐单金额一致','Each statement balances','Nilai setiap laporan sesuai'],
  open:['明细待核实','Details to check','Rincian perlu diperiksa'],
  stale:['已延迟','Delayed','Terlambat'],
  incomplete:['同步待核实','Check sync','Periksa sinkronisasi'],
  sync:['当前同步状态','Current sync status','Status sinkronisasi saat ini'],
  latest:['最近一轮','Latest run','Proses terakhir'],
  success:['上次完整成功','Last full success','Sinkron lengkap terakhir'],
  ok:['成功','Success','Berhasil'],
  error:['失败','Failed','Gagal'],
  partial:['部分完成','Partial','Sebagian'],
  running:['同步中','Running','Berjalan'],
  orders:['订单','Orders','Pesanan'],
  returns:['退货退款','Returns','Retur'],
  cancellations:['取消','Cancellations','Pembatalan'],
  affiliate_orders:['联盟订单','Affiliate orders','Pesanan afiliasi'],
  finance:['结算','Settlements','Pencairan'],
  link:['查看店铺授权和同步记录','Shop authorization and sync history','Otorisasi dan riwayat sinkronisasi'],
  delay:['超过两轮未完整成功标记延迟。同步中超过 30 分钟请核查。','Delayed after two missed cycles. Check runs taking over 30 minutes.','Terlambat setelah dua siklus tanpa hasil lengkap. Periksa proses di atas 30 menit.'],
} as const;

// 只列可明确判断翻页是否完成的任务。阈值为各自常规周期的两倍。
const hours={orders:2,returns:2,cancellations:2,affiliate_orders:4,finance:24} as const;
type Resource=keyof typeof hours;
type Run={shop_id:number;resource:Resource;status:string;started_at:number;success:number|null;through:number|null;covered?:number};
type Totals={n:number;amount:number|null;cur:string|null;missing:number};
type Sales=Totals & {queued:number;summary_n:number|null;summary_gmv:number|null;summary_cur:string|null;body:string|null;at:number|null};
type Finance=Totals & {pending:number;diff:number};

function amounts(field:string) {
  return `SUM(${field}) amount, CASE WHEN COUNT(DISTINCT currency)=1 AND COUNT(currency)=COUNT(*) THEN MIN(currency) END cur,
    COUNT(*)-COUNT(${field}) missing`;
}

// 每店所有金额、待重算标记和平台值在同一个本地读批次，页面不请求第三方。
function dayQueries(env:Env,id:number,day:string) {
  const sales=env.DB.prepare(`SELECT COUNT(*) n, ${amounts('total_minor')},
    EXISTS(SELECT 1 FROM summary_queue WHERE shop_id=?1 AND day=?2) queued,
    (SELECT n FROM order_days WHERE shop_id=?1 AND day=?2) summary_n,
    (SELECT gmv FROM order_days WHERE shop_id=?1 AND day=?2) summary_gmv,
    (SELECT cur FROM order_days WHERE shop_id=?1 AND day=?2) summary_cur,
    (SELECT body FROM api_cache WHERE key=?3) body, (SELECT at FROM api_cache WHERE key=?3) at
    FROM orders WHERE shop_id=?1 AND day=?2 AND order_type='sale'`).bind(id,day,snapshotKey(id,day));
  const refunds=env.DB.prepare(`WITH paid AS (
    SELECT a.order_id,a.currency,a.refund_minor FROM orders o CROSS JOIN after_sales a
    ON a.shop_id=o.shop_id AND a.order_id=o.order_id
    WHERE o.shop_id=? AND o.day=? AND o.order_type='sale' AND ${refundDone})
    SELECT COUNT(DISTINCT order_id) n,${amounts('refund_minor')} FROM paid`).bind(id,day);
  // 按结算单逐张核对，正负差异不能互相抵消。缺明细或跨币种都不算一致。
  const finance=env.DB.prepare(`WITH bills AS (
    SELECT s.settlement_minor,s.currency,
      s.tx_synced=1 AND s.settlement_minor IS NOT NULL AND COUNT(t.tx_id)>0
      AND COUNT(t.tx_id)=COUNT(t.settlement_minor) AND COUNT(t.tx_id)=SUM(t.currency IS s.currency) ready,
      SUM(t.settlement_minor) actual
    FROM fin_statements s LEFT JOIN fin_transactions t ON t.shop_id=s.shop_id AND t.statement_id=s.statement_id
    WHERE s.shop_id=? AND s.day=? GROUP BY s.shop_id,s.statement_id)
    SELECT COUNT(*) n,${amounts('settlement_minor')},COUNT(*) FILTER(WHERE NOT ready) pending,
      COUNT(*) FILTER(WHERE ready AND settlement_minor!=actual) diff FROM bills`).bind(id,day);
  return [sales,refunds,finance];
}

export function runHealth(r:Run|undefined, at:number) {
  if(!r)return 'unavailable';
  if(r.status==='error'||r.status==='partial')return r.status;
  if(r.status==='running')return at-r.started_at>1800?'stale':'running';
  if(r.status!=='ok'||!r.success||r.success>at||!r.through||r.through>at)return 'incomplete';
  return at-r.through>hours[r.resource]*3600?'stale':'ok';
}

export async function shopCheckPage(env:Env,u:SessionUser,L:Lang,selected?:string,at=now()) {
  const w=(k:keyof typeof words)=>words[k][L==='zh'?0:L==='en'?1:2];
  const max=jakartaDay(at-86400)!,min=jakartaDay(at-historyDays*86400)!;
  const day=selected??max;
  const valid=/^\d{4}-\d\d-\d\d$/.test(day)&&day>=min&&day<=max&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;
  const form=`<form class="inline" method="get"><label>${w('date')} · WIB<input type="date" name="day" min="${min}" max="${max}" value="${valid?day:max}" required></label><button>${w('load')}</button></form>`;
  if(!valid)return form+`<p class="bad">${w('invalid')}</p>`;
  const shops=(await activeShops(env)).filter(s=>inShopScope(u.shop_scope,s.id));
  if(!shops.length)return form+`<p class="empty">${w('empty')}</p>`;
  const end=Date.parse(day+'T00:00:00+07:00')/1000+86400;
  // 完整覆盖要求成功窗口的并集覆盖整天。只看第一轮和最后一轮会跳过中间的失败或未翻完。
  const runs=env.DB.prepare(`WITH visible AS (
    SELECT id,shop_id,resource,status,window_from,window_to,finished_at FROM sync_runs
    WHERE shop_id IN (SELECT value FROM json_each(?3)) AND resource IN (SELECT value FROM json_each(?4))
  ), latest AS (
    SELECT shop_id,resource,MAX(id) id,MAX(CASE WHEN status='ok' THEN id END) ok_id
    FROM visible GROUP BY shop_id,resource
  ), spans AS (
    SELECT shop_id,resource,window_from,window_to,
      COALESCE(MAX(window_to) OVER (PARTITION BY shop_id,resource ORDER BY window_from,id
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),?1) previous_end
    FROM visible WHERE status='ok' AND finished_at<=?5 AND window_to<=?5 AND window_from<window_to
      AND window_from<?2 AND window_to>?1
  ), coverage AS (
    SELECT shop_id,resource,MAX(window_to)>=?2 AND MAX(window_from>previous_end)=0 covered
    FROM spans GROUP BY shop_id,resource
  )
    SELECT r.shop_id,r.resource,r.status,r.started_at,ok.finished_at success,ok.window_to through,c.covered
    FROM latest x JOIN sync_runs r ON r.id=x.id LEFT JOIN sync_runs ok ON ok.id=x.ok_id
    LEFT JOIN coverage c ON c.shop_id=x.shop_id AND c.resource=x.resource`)
    .bind(end-86400,end,JSON.stringify(shops.map(s=>s.id)),JSON.stringify(Object.keys(hours)),at);
  const [recent,...data]=await env.DB.batch([runs,...shops.flatMap(s=>dayQueries(env,s.id,day))]);
  const row=(title:string,value:string,note:string,attention=false)=>`<tr><th scope="row">${title}</th><td>${value}</td><td${attention?' class="bad"':''}>${note}</td></tr>`;
  const amount=(v:Totals)=>!v.missing&&v.cur&&/^[A-Z]{3}$/.test(v.cur)&&Number.isSafeInteger(v.amount)?money(v.amount,v.cur):null;
  const cards=shops.map((s,i)=>{
    const a=data[i*3].results[0] as Sales,b=data[i*3+1].results[0] as Totals,c=data[i*3+2].results[0] as Finance;
    const last=(key:Resource)=>(recent.results as Run[]).find(r=>r.shop_id===s.id&&r.resource===key);
    const ready=(key:Resource)=>{
      const r=last(key);
      return !!r?.covered && !!r.success && r.success<=at && !!r.through && r.through>=end && r.through<=at;
    };
    const ordersReady=ready('orders'),financeReady=ready('finance');
    const refundsReady=ordersReady&&ready('returns');
    const local=amount(a);
    const platform=readPlatformDay(a.body,day);
    const matched=a.n===a.summary_n&&a.amount===a.summary_gmv&&a.cur===a.summary_cur;
    const summary=a.queued?'pending':!a.n&&a.summary_n===null?'unavailable':a.n&&!local?'unknown':matched?'matched':'mismatch';
    const totals=(x:Totals,complete:boolean)=>x.n?x.n+' / '+(amount(x)??'—'):complete?'0 / —':'—';
    const settled=[c.pending?w('open')+' '+c.pending:'',c.diff?w('mismatch')+' '+c.diff:''].filter(Boolean).join(' · ');
    const rows=[
      row(orderLink(w('local'),s.id,day,day),totals(a,ordersReady),!ordersReady?w('incomplete'):a.n&&!local?w('unknown'):'',!ordersReady||!!a.n&&!local),
      row(w('summary'),a.summary_n===null||a.queued?'—':a.summary_n+' / '+(a.summary_cur&&/^[A-Z]{3}$/.test(a.summary_cur)?money(a.summary_gmv,a.summary_cur):'—'),w(summary),summary==='mismatch'),
      row(w('platform'),platform?platform.n+' / '+money(platform.gmv,platform.currency):'—',platform?ts(a.at):w('missing')),
    ];
    if(platform){
      const same=platform.currency===a.cur&&local!==null;
      const comparable=ordersReady&&(same||!a.n);
      const diff=(a.amount??0)-platform.gmv,delta=a.n-platform.n;
      rows.push(row(w('difference'),comparable?delta+' / '+money(diff,platform.currency):'—',
        !ordersReady?w('incomplete'):!comparable?w('unknown'):diff||delta?w('mismatch'):w('matched'),comparable&&!!(diff||delta)));
    }
    rows.push(row(orderLink(w('refund'),s.id,day,day,'refund'),totals(b,refundsReady),!refundsReady?w('incomplete'):b.n&&!amount(b)?w('unknown'):'',!refundsReady||!!b.n&&!amount(b)),
      row(w('settle'),totals(c,financeReady),[!financeReady?w('incomplete'):'',c.n&&!amount(c)?w('unknown'):'',settled].filter(Boolean).join(' · ')||
        (c.n?w('matchedTx'):w('unavailable')),!!settled||!financeReady||!!c.n&&!amount(c)));
    let attention=0;
    const status=(Object.keys(hours) as Resource[]).map(k=>{
      const r=last(k),state=runHealth(r,at);
      const alert=state!=='ok'&&state!=='running';
      if(alert)attention++;
      return row(w(k),ts(r?.success),w(state),alert);
    }).join('');
    return `<section class="card"><h2>${esc(s.name)}</h2>
      <div class="tbl-scroll"><table><thead><tr><th>${w('source')}</th><th>${w('amount')}</th><th>${w('check')}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
      <details class="more"${attention?' open':''}><summary>${w('sync')}${attention?' · '+w('attention')+' '+attention:''}</summary><div class="tbl-scroll"><table><thead><tr><th>${w('source')}</th><th>${w('success')}</th><th>${w('latest')}</th></tr></thead><tbody>${status}</tbody></table></div></details></section>`;
  });
  return `<div class="card">${form}<details class="more"><summary>${w('details')}</summary><p class="note">${w('basis')}</p><p class="note">${w('help')}</p></details></div>`+cards.join('')+
    `<p class="note">${w('delay')} <a href="/admin/shops">${w('link')}</a></p>`;
}
