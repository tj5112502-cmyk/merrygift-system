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
