// 达人工作台二级导航及按角色显示的菜单项。
import type { SessionUser } from '../../env';
import { canReadInbox } from '../../kol/inbox_sync';
import { canActAs } from '../../kol/rules';
import type { Lang } from '../i18n';
import { k } from '../kol_i18n';
import { jt } from '../kol_journey';
import { subnav as segNav, type NavItem } from '../layout';

// 达人联盟导航：待办 · 合作 · 达人 · 寄样 · 私信 · 回收（素材 / 数据 / 投入产出合在一起）
const PROGRESS_TABS=['overview','projects','payments'];
const WORK_TABS = ['approvals','koc','samples','inbox','follow','batch'];
const EFFECT_TABS=['roi','analytics','performance','renewal','week'];
type NavCounts = { pending?:number; inbox:boolean; lead:boolean } | number;

export const subnav = (L: Lang, on: string, counts: NavCounts, scope?:number) => {
  const current=scope&&Number.isSafeInteger(scope)&&scope>0?scope:null;
  const lead=typeof counts!=='number'&&counts.lead;
  const pendingCount = typeof counts === 'number' ? counts : counts.pending;
  const inbox=typeof counts!=='number'&&counts.inbox;
  const isOn = (key: string) => on === key || (key==='desk' && WORK_TABS.includes(on)) || (key==='creators' && ['radar','market'].includes(on)) || (key === 'collabs' && ['quotes','workflow'].includes(on)) || (key==='progress' && PROGRESS_TABS.includes(on)) || (key==='results' && EFFECT_TABS.includes(on));
  const tab = (href: string, key: string, label: string, badge = 0): NavItem => ({ href, label, on: isOn(key), badge });
  const main = `<div class="creator-sections"${pendingCount===undefined?'':` data-people-count="${pendingCount}"`}>${segNav([
    tab('/kol/approvals', 'desk', k(L,'wd_title'), pendingCount),
    tab('/kol', 'collabs', k(L, 'collabs')),
    tab(lead?'/kol/progress/projects':'/kol/progress', 'progress', k(L,'progress')),
    tab('/kol/results', 'results', k(L,'effects')),
    tab('/kol/creators', 'creators', k(L, 'discover')),
    tab('/kol/lives', 'lives', k(L, 'creator_lives')),
    ...(!inbox?[]:[tab('/kol/outreach', 'outreach', k(L, 'outreach'))]),
  ])}</div>`;
  if(on==='collabs'||on==='workflow')return main+segNav([
    {href:'/kol',label:jt(L,'allDeals'),on:on==='collabs'},
    tab('/kol?flow=kol','workflow',jt(L,'flow')),
  ],2);
  if(EFFECT_TABS.includes(on))return main+segNav([
    tab('/kol/results','roi',k(L,'roi')),
    tab('/video?src=kol','videos',k(L,'videos')),
    tab('/own/assets?source=kol','assets',k(L,'assets')),
    tab('/kol/results/content','analytics',k(L,'by_content')),
    ...(!inbox?[]:[
      tab('/kol/results/performance','performance',k(L,'df_title')),
      tab('/kol/results/renewal','renewal',k(L,'rn_title')),
      tab('/kol/results/week','week',k(L,'cw_title')),
    ]),
  ],2);
  if(PROGRESS_TABS.includes(on))return main+segNav([
    ...(lead?[tab('/kol/progress/projects','projects',k(L,'budget_tab'))]:[]),
    tab('/kol/progress','overview',k(L,'progress_tab')),
    tab('/kol/progress/payments','payments',k(L,'pay_board')),
  ],2);
  if(WORK_TABS.includes(on))return main+segNav([
    tab('/kol/approvals','approvals',k(L,'todo')),
    ...(!inbox?[]:[
      tab('/kol/work/koc'+(current?'?store='+current:''),'koc','KOC'),
      tab('/kol/work/batch?tab=pending'+(current?'&shop='+current:''),'batch',k(L,'wd_bulkSamples')),
      tab('/kol/work/follow','follow',k(L,'wd_follow')),
      tab('/kol/work/inbox','inbox',k(L,'inbox')),
    ]),
    tab('/kol/work/samples','samples',k(L,'wd_archive')),
  ],2);
  return main;
};

// 只透传本页已有的全店优先待办数。其他页面按需取导航角标，不重新生成整个工作台。
export function menuFor(u:SessionUser,pending?:number){
  return {pending,inbox:canReadInbox(u),lead:canActAs(u,'supervisor')};
}
