import type {Env,SessionUser} from '../env';
import {canSeeKol} from '../kol/rules';
import {itemsOf} from '../kol/effect';
import type {Lang} from './i18n';
import {k} from './kol_i18n';
import {batchPage,listLink} from './kol_lists';
import {esc,pager} from './layout';
import {inShopScope} from '../lib/db';

type Query=Record<string,string|undefined>;
interface FileRow {
  source:'own'|'kol';id:number;shop_id:number|null;shop_name:string|null;name:string;kind:'file'|'link';
  url:string|null;note:string|null;creator:string|null;collab_id:number|null;size:number|null;
  duration:number|null;products:string|null;uploaded_by:number|null;uploader:string|null;created_at:number;
  archive_by:number|null;used:number;thumb_key:string|null;tagged_at:number|null;origin:string|null;person:string|null;
}
export function canDeleteAsset(u: SessionUser, a: { uploaded_by: number | null;archive_by?:number|null }) {
  return !a.archive_by && (u.role==='admin'||u.role==='supervisor'||a.uploaded_by===u.id);
}

export function assetTools(L:Lang,u:SessionUser,a:Pick<FileRow,'id'|'source'|'kind'|'archive_by'|'uploaded_by'|'name'>){
  if(a.source!=='kol'||!canSeeKol(u))return '';
  const rights=a.kind==='file'&&['admin','supervisor','brand_manager'].includes(u.role);
  const del=canDeleteAsset(u,a);
  return (rights?`<a href="/own/assets/kol/${a.id}#rights">${k(L,'usageRights')}</a>`:'')+
    (del?`<form method="post" action="/kol/assets/${a.id}/delete" data-q="${esc(k(L,'asset_delete_confirm'))} · #${a.id} · ${esc(a.name)}"
      onsubmit="return (window.mgAsk?window.mgAsk(event,this.dataset.q):confirm(this.dataset.q))">
      <button class="ghost">${k(L,'delete')}</button></form>`:'');
}

// 两类素材先按店铺、角色、关键词与标签过滤，再统一计数和分页。上传及文件读取仍由原接口核验。
export async function libraryPage(env:Env,u:SessionUser,L:Lang,shops:number[],q:Query) {
  const allowed=shops.filter(s=>inShopScope(u.shop_scope,s)&&(!Number(q.shop)||s===Number(q.shop)));
  const args:(number|string)[]=[JSON.stringify(allowed)];
  const where=['1'];
  const src=q.source==='kol'||q.source==='own'?q.source:'';
  const creator=(q.creator??'').trim().replace(/^@/,'').toLowerCase().slice(0,100);
  const search=(q.q??'').trim().toLowerCase().slice(0,120);
  if(src){where.push('a.source=?');args.push(src);}
  if(creator){where.push('instr(a.creator,?)>0');args.push(creator);}
  if(search){
    where.push("instr(lower(a.name||' '||IFNULL(a.note,'')||' '||IFNULL(a.creator,'')),?)>0");
    args.push(search);
  }
  if(q.todo==='tag')where.push("a.kind='file' AND IFNULL(m.tagged_at,0)=0");
  if(q.product){
    where.push(`EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(a.products) THEN a.products ELSE '[]' END) x
      WHERE CAST(CASE WHEN x.type='object' THEN json_extract(x.value,'$.product_id') ELSE x.value END AS TEXT)=?)`);
    args.push(q.product);
  }
  const includeKol=src!=='own'&&(canSeeKol(u)||u.role==='editor');
  const sql=`WITH scope AS (SELECT value AS id FROM json_each(?)), pool AS (
    SELECT 'own' source,a.id,a.shop_id,a.name,'file' kind,NULL url,a.note,NULL creator,NULL collab_id,a.size,
      a.duration,a.product_ids products,a.uploaded_by,a.created_at,NULL archive_by FROM media_assets a
    WHERE ${src==='kol'||creator||!allowed.length?'0':'a.deleted_at IS NULL AND (a.shop_id IS NULL OR a.shop_id IN (SELECT id FROM scope))'}
    ${includeKol?`UNION ALL SELECT 'kol',a.id,c.shop_id,a.name,a.kind,a.url,a.note,cr.handle,c.id,a.size,
      NULL,c.products,a.uploaded_by,a.created_at,a.archive_by
      FROM kol_assets a JOIN kol_collabs c ON c.id=a.collab_id JOIN creators cr ON cr.id=a.creator_id
      WHERE c.shop_id IN (SELECT id FROM scope) ${u.role==='bd'?'AND c.bd_user_id=?':''}`:''}
    ), visible AS (SELECT a.*,m.thumb_key,m.tagged_at,m.origin,m.person FROM pool a
      LEFT JOIN footage_meta m ON m.source=a.source AND m.asset_id=a.id WHERE ${where.join(' AND ')})`;
  if(includeKol&&u.role==='bd')args.splice(1,0,u.id);
  const {rows,total,bytes,paging}=await batchPage(env.DB,q,
    env.DB.prepare(sql+' SELECT COUNT(*) n,COALESCE(SUM(size),0) bytes FROM visible').bind(...args),
    (limit,offset)=>env.DB.prepare(sql+`, current_page AS MATERIALIZED (SELECT * FROM visible
      ORDER BY created_at DESC,source,id DESC LIMIT ? OFFSET ?)
      SELECT a.*,s.name shop_name,u.display_name uploader,(SELECT COUNT(*) FROM cut_assets ca
       JOIN cuts c ON c.id=ca.cut_id WHERE ca.asset_id=a.id AND ca.source=a.source
        AND c.status<>'rejected' AND c.shop_id IN (SELECT id FROM scope)) used
       FROM current_page a LEFT JOIN shops s ON s.id=a.shop_id LEFT JOIN users u ON u.id=a.uploaded_by
       ORDER BY a.created_at DESC,a.source,a.id DESC`).bind(...args,limit,offset),
    ([data]:{n:number;bytes:number}[])=>({total:data.n,bytes:data.bytes}));
  const list=(rows as FileRow[]).map(a=>({...a,products:itemsOf(a.products)}));
  return {list,total,bytes,nav:pager(L,total,paging,n=>listLink('/own/assets',q,n,['shop','source','creator','product','q','todo']))};
}
