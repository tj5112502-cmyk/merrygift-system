import {numLocale} from '../lib/fmt';
import type {UsdRate} from '../lib/fx';
import type {Lang} from './i18n';
import {esc,ts} from './layout';

const labels = {
  field: ['达人广场美元兑印尼盾汇率，填 0 自动更新', 'Creator marketplace USD to IDR rate, enter 0 for automatic updates', 'Kurs USD ke IDR di pasar kreator, isi 0 untuk pembaruan otomatis'],
  invalid: ['自动更新请填 0，手动汇率请填 1,001 到 99,999 的整数', 'Enter 0 for automatic updates or a whole number from 1,001 to 99,999', 'Isi 0 untuk pembaruan otomatis atau bilangan bulat dari 1.001 sampai 99.999'],
  manual: ['管理员设置', 'Set by admin', 'Diatur admin'],
  fresh: ['自动获取', 'Automatically fetched', 'Diperbarui otomatis'],
  stale: ['汇率待更新，沿用上次结果', 'Update pending, using previous rate', 'Menunggu pembaruan, memakai kurs sebelumnya'],
  fallback: ['暂无可用汇率，使用预设值估算', 'No rate available, estimated using the default', 'Kurs belum tersedia, perkiraan memakai nilai bawaan'],
} as const;
export const fxLabel = (lang: Lang, key: keyof typeof labels) => labels[key][lang === 'zh' ? 0 : lang === 'en' ? 1 : 2];

export function fxNote(lang: Lang, fx: UsdRate) {
  const warning = fx.source === 'stale' || fx.source === 'fallback';
  return `<p class="${warning ? 'bad' : 'muted'} f12" data-fx="${fx.source}">1 USD ≈ ${esc(fx.rate.toLocaleString(numLocale()))} IDR · ${esc(fxLabel(lang, fx.source))}${fx.at ? ' · ' + ts(fx.at) : ''}</p>`;
}
