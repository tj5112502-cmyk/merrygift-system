// 达人工作台二级导航及按角色显示的菜单项。
import type { SessionUser } from '../../env';
import { canReadInbox } from '../../kol/inbox_sync';
import { canActAs } from '../../kol/rules';
import type { Lang } from '../i18n';
import { k } from '../kol_i18n';
import { jt } from '../kol_journey';
import { kocText } from '../koc_i18n';
import { creatorSections } from '../navigation';
import { subnav as segNav, type NavItem } from '../layout';

// 当前分区由页面指定。旧地址、侧栏收起或从详情返回时使用同一套高亮。
const SAMPLE_TABS=['koc','batch','samples'];
const DEAL_TABS=['workflow','collabs','overview','projects','budget','payments','lives'];
const FIND_TABS=['creators','radar','market','outreach'];
const EFFECT_TABS=['roi','analytics','performance','renewal','week','assets','videos'];
type NavCounts = { pending?:number; inbox:boolean; lead:boolean };

export const subnav = (L: Lang, on: string, counts: NavCounts, scope?:number) => {
  const current=scope&&Number.isSafeInteger(scope)&&scope>0?scope:null;
  const {lead,pending:pendingCount,inbox}=counts;
  // 合作详情及报价从「全部合作」进入。
  const selected=on===''||on==='quotes'?'collabs':on;
  const area=SAMPLE_TABS.includes(selected)?'samples':FIND_TABS.includes(selected)?'find':
    EFFECT_TABS.includes(selected)?'results':DEAL_TABS.includes(selected)?'deals':'desk';
  const sections=creatorSections(L,inbox,current??undefined);
  const main = `<div class="creator-sections"${pendingCount===undefined?'':` data-people-count="${pendingCount}"`}>${segNav(
    sections.map(({href,key,tab})=>({href,label:tab,on:area===key,badge:key==='desk'?pendingCount:0}))
  )}</div>`;
  const tab = (href:string,key:string,label:string):NavItem=>({href,label,on:selected===key});
  if(area==='desk'&&inbox)return main+segNav([
    tab('/kol/approvals','approvals',k(L,'todo')),
    tab('/kol/work/follow','follow',k(L,'wd_follow')),
    tab('/kol/work/inbox','inbox',k(L,'inbox')),
  ],2);
  if(area==='samples'&&inbox)return main+segNav([
    tab('/kol/work/koc'+(current?'?store='+current:''),'koc',kocText(L,'title')),
    tab('/kol/work/batch?tab=pending'+(current?'&shop='+current:''),'batch',k(L,'wd_bulkSamples')),
    tab('/kol/work/samples'+(current?'?shop='+current:''),'samples',k(L,'wd_archive')),
  ],2);
  if(area==='deals')return main+segNav([
    tab('/kol?flow=kol','workflow',jt(L,'flow')),
    tab('/kol','collabs',jt(L,'allDeals')),
    tab('/kol/progress','overview',k(L,'progress')),
    ...(lead?[tab('/kol/progress/projects','projects',k(L,'budget_tab')),tab('/kol/progress/budget','budget',k(L,'budget_plan'))]:[]),
    tab('/kol/progress/payments','payments',k(L,'pay_board')),
    tab('/kol/lives','lives',k(L,'creator_lives')),
  ],2);
  if(area==='results')return main+segNav([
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
  // 找达人沿用 findTabs 的跨来源筛选，邀约批次与模板保留原操作页签。
  return main;
};

// 只透传本页已有的全店优先待办数。其他页面按需取导航角标，不重新生成整个工作台。
export function menuFor(u:SessionUser,pending?:number){
  return {pending,inbox:canReadInbox(u),lead:canActAs(u,'supervisor')};
}
