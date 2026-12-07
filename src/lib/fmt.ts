// 数字格式跟着界面语言走（2026-12-07，按 web-design-guidelines「Numbers: Intl」）：
// 中文 / 英文 1,234,567；印尼语 1.234.567。语言在 web.ts 中间件里按请求放进 AsyncLocalStorage，
// 页面代码统一用 numLocale()，不用写死 'en-US'。日期保持「2026-12-07 17:00 WIB」（各语言都看得懂、能排序）。
import { AsyncLocalStorage } from 'node:async_hooks';

const store = new AsyncLocalStorage<string>();
export const runWithLang = <T>(lang: string, fn: () => T) => store.run(lang, fn);
export const numLocale = () => (store.getStore() === 'id' ? 'id-ID' : 'en-US');
