import type { Detail } from '../hub/video_recovery';
import type { Lang } from './i18n';

const reasons={
  unlisted:['平台未返回公开视频','No public video returned','Video publik tidak tersedia'],
  private:['视频或账号为私密状态','Private video or account','Video atau akun privat'],
  redirect:['未获得可核实的原链接','Original link unconfirmed','Tautan asli belum terverifikasi'],
  response:['公开页暂不可用','Public page unavailable','Halaman publik tidak tersedia'],
  metadata:['公开页缺少视频详情','Video details unavailable','Detail video tidak tersedia'],
  author:['未公开作者账号','Author not shown','Akun kreator tidak ditampilkan'],
  identity:['视频编号无法核实','Video ID unconfirmed','ID video belum terverifikasi'],
  numbers:['公开指标不完整','Incomplete public metrics','Data publik tidak lengkap'],
  limit:['平台暂时限制访问','Access temporarily limited','Akses dibatasi sementara'],
  network:['请求超时或网络异常','Timeout or network error','Kesalahan jaringan atau waktu habis'],
  conflict:['作者信息冲突','Conflicting authors','Akun kreator tidak cocok'],
  stale:['状态已变化，跳过本次补查','Skipped after a change','Dilewati karena status berubah'],
  error:['本次未完成核验','Check incomplete','Pemeriksaan belum selesai'],
  checking:['核验中','Checking','Sedang diperiksa'],
} satisfies Record<Detail|'error'|'checking',string[]>;

// 兼容 0093 已有记录，不把未知结果或上游原文带到页面。
export function evidenceText(L:Lang,status:string|null,detail:string|null) {
  if(!status||status==='verified') return '';
  const key=detail && Object.hasOwn(reasons,detail)?detail as keyof typeof reasons:
    status==='limited'?'limit':status==='incomplete'?'numbers':status==='unavailable'?'response':
    status==='checking'||status==='conflict'||status==='stale'?status:'error';
  return reasons[key][L==='en'?1:L==='id'?2:0];
}

const shopLabels={
  filled:['店铺已补录账号','Account added from shop','Akun dilengkapi dari toko'],
  unnamed:['店铺未提供账号','Shop provided no account','Akun tidak tersedia dari toko'],
  partial:['店铺指标不完整','Incomplete shop metrics','Metrik toko tidak lengkap'],
  conflict:['店铺信息不一致','Shop details conflict','Detail toko tidak cocok'],
  missing:['店铺未返回该视频','Shop returned no video','Video tidak tersedia dari toko'],
  limited:['店铺接口限流','Shop request limited','Permintaan toko dibatasi'],
  denied:['店铺接口未授权','Shop access denied','Akses toko ditolak'],
  error:['店铺核验未完成','Shop check incomplete','Pemeriksaan toko belum selesai'],
  stale:['状态已变化，已跳过','Skipped after a change','Dilewati karena status berubah'],
  absent:['店铺列表未找到该视频','Video absent from shop list','Video tidak ada di daftar toko'],
  pending:['店铺数据尚未更新到这一天','Shop data not ready for this day','Data toko untuk hari ini belum tersedia'],
  page:['本页未找到该视频','Video missing from this page','Video tidak ada di halaman ini'],
  proof:['已按寄样履约核实账号','Confirmed by sample fulfillment','Akun dikonfirmasi dari pemenuhan sampel'],
  unconfirmed:['履约页未能核实作者','Fulfillment author unconfirmed','Kreator belum terverifikasi dari pemenuhan sampel'],
  different:['履约信息不一致','Fulfillment details conflict','Data pemenuhan sampel tidak cocok'],
  stats:['店铺区间统计','Shop totals by period','Total toko per periode'],
  note:['按雅加达日期统计，单独展示，不计入采集曲线。','Totals use Jakarta dates and are excluded from the tracking charts.','Total memakai tanggal Jakarta dan tidak masuk grafik pemantauan.'],
  synced:['同步于','Synced','Disinkronkan'],
  views:['播放','Views','Tayangan'],likes:['点赞','Likes','Suka'],comments:['评论','Comments','Komentar'],shares:['分享','Shares','Dibagikan'],
};
export const shopLabel=(L:Lang,key:keyof typeof shopLabels)=>shopLabels[key][L==='en'?1:L==='id'?2:0];

export function shopCheckText(L:Lang,state:string|null) {
  switch(state){
    case 'proof':case 'unconfirmed':case 'different':case 'absent':case 'pending':case 'page':case 'filled':case 'unnamed':case 'partial':case 'conflict':case 'missing':case 'limited':case 'denied':case 'error':case 'stale':
      return shopLabel(L,state);
    default:return '';
  }
}

const validDay=(d:unknown):d is string=>typeof d==='string' && /^20\d\d-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;

// 快照只跟随写入时的同店同一任务和周期。结束日期不含当天，且不能越过平台可用日。
export function shopPeriod(raw:string|null|undefined,id:number,start:number){
  if(!raw) return null;
  try{
    const v=JSON.parse(raw);
    if(v?.track!==id||!Number.isSafeInteger(v.at)||v.at<start||v.at<=0||v.at>=4102444800||
        !validDay(v.from)||!validDay(v.until)||v.until<=v.from||
        (v.ready!=null&&(!validDay(v.ready)||v.ready<v.from))) return null;
    const metrics={views:v.views as number,likes:v.likes as number,comments:v.comments as number,shares:v.shares as number};
    if(!Object.values(metrics).every(n=>Number.isSafeInteger(n)&&n>=0))return null;
    const last=new Date(Date.parse(v.until)-86400000).toISOString().slice(0,10);
    const end=v.ready&&v.ready<last?v.ready:last;
    return {at:v.at as number,range:v.from===end?end:v.from+' – '+end,metrics};
  }catch{return null;}
}
