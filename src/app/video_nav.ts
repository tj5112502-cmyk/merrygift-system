// 视频工作台（2026-12-07 合并）：顶部菜单「视频」一个入口，页签——全部视频 / 数据汇总 / 成片审核 / 素材库。采集器保留在系统运行。
// 原来分散在「视频监测」「自营 → 短视频 / 成片 / 素材库」「达人联盟 → 回收 → 视频曲线」，旧链接仍可用，页面统一挂这条子菜单。
import type { Lang } from './i18n';
import { subnav } from './layout';

const V = {
  title: ['视频', 'Videos', 'Video'],
  all: ['全部视频', 'All videos', 'Semua video'],
  cuts: ['成片审核', 'Final cuts', 'Video final'],
  assets: ['素材库', 'Footage', 'Materi'],
  collector: ['采集器', 'Collector', 'Pengumpul'],
  summary: ['数据汇总', 'Data summary', 'Ringkasan data'],
  creators: ['新发视频', 'New videos', 'Video baru'],
  hot: ['爆款发现', 'Breakouts', 'Video meledak'],
  unclaimed: ['未认领', 'Unclaimed', 'Belum diklaim'],
  list: ['列表', 'List', 'Daftar'],
  curves: ['曲线总览', 'Curves', 'Kurva'],
  files: ['素材文件', 'Files', 'Berkas'],
  clips: ['镜头检索', 'Clip search', 'Cari klip'],
  rank: ['高表现排行', 'Top performers', 'Performa terbaik'],
  tags: ['标签', 'Tags', 'Label'],
  analysis: ['批量拆解', 'Batch analysis', 'Analisis batch'],
} as const;
export const vt = (L: Lang, k: keyof typeof V) => V[k][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string;

export type VideoTab = 'all' | 'cuts' | 'assets' | 'collector' | 'summary' | 'creators' | 'hot';
export const VIDEO_MENU = '/video';

/** 视频工作台标题 + 一级子菜单（cutsBadge = 待审成片数） */
export function videoHead(L: Lang, on: VideoTab, cutsBadge = 0) {
  if(on==='collector')return `<h1>${vt(L,'collector')}</h1>`;
  const view=on==='creators'||on==='hot'||on==='summary'?on:null;
  return `<h1>${vt(L, 'title')}</h1>${subnav([
    { href: '/video', label: vt(L, 'all'), on: on === 'all'||!!view },
    { href: '/own/cuts', label: vt(L, 'cuts'), on: on === 'cuts', badge: cutsBadge },
    { href: '/own/assets', label: vt(L, 'assets'), on: on === 'assets' },
  ])}${view?allVideosNav(L,view):''}`;
}

export function allVideosNav(L:Lang,on:'list'|'curves'|'creators'|'summary'|'hot'|'unclaimed',qs=''){
  const q=new URLSearchParams(qs);
  const shop=q.get('shop');
  const source=q.get('src');
  const extra=new URLSearchParams();
  if(shop)extra.set('s',shop);
  if(source)extra.set('k',source==='kol'?'kol':'own');
  const filter=extra.size?'?'+extra:'';
  q.delete('pg');q.delete('flag');
  const list='/video'+(q.size?'?'+q:'');
  if(source==='kol')q.delete('src');
  q.set('flag','unclaimed');
  return subnav([
    {href:list,label:vt(L,'list'),on:on==='list'},
    {href:'/video/new'+filter,label:vt(L,'creators'),on:on==='creators'},
    {href:'/video/hot',label:vt(L,'hot'),on:on==='hot'},
    {href:'/video?'+q,label:vt(L,'unclaimed'),on:on==='unclaimed'},
    {href:'/video/summary'+filter,label:vt(L,'summary'),on:on==='summary'},
    {href:'/video/curves',label:vt(L,'curves'),on:on==='curves'},
  ],2);
}

/** 素材库下的二级：素材文件 / 镜头检索 / 高表现排行 / 标签（标签只给主管） */
export function assetsNav(L: Lang, on: 'files' | 'clips' | 'rank' | 'tags' | 'analysis', lead = false) {
  return subnav(
    [
      { href: '/own/assets', label: vt(L, 'files'), on: on === 'files' },
      { href: '/own/analysis', label: vt(L, 'analysis'), on: on === 'analysis' },
      { href: '/own/clips', label: vt(L, 'clips'), on: on === 'clips' },
      { href: '/own/rank', label: vt(L, 'rank'), on: on === 'rank' },
      ...(lead || on === 'tags' ? [{ href: '/own/tags', label: vt(L, 'tags'), on: on === 'tags' }] : []),
    ],
    2,
  );
}
