// 每店、每周、每个平台账号只归给第一个已发触达。消息条数保留，跨周复触不重复归因。
import { jakartaDay,now,type Env,type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { KolError } from './service';

export const dimensions=['shop','origin','version','bd','product','batch'] as const;
export const canReport=(u:SessionUser)=>['admin','supervisor','bd'].includes(u.role);
export type Summary={bucket:string;label:string|null;people:number;invites:number;messages:number;unmatched:number;
  replies:number|null;samples:number;projects:number;contracts:number|null;accepted:number;size:number};
export type Member=Summary & {shop_id:number;shop:string;handle:string;first_at:number;campaign:number;deal_ids:string|null};
export function weekRange(day:string) {
  const date=day || jakartaDay(now())!;
  const at=Date.parse(date+'T00:00:00+07:00')/1000;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(at) || at<1 || jakartaDay(at)!==date) throw new KolError('日期无效');
  const start=at-((new Date((at+25200)*1000).getUTCDay()+6)%7)*86400;
  return {start,stop:start+7*86400};
}

export async function weeklyOutreach(env:Env,u:SessionUser,opts:{shop?:number;date?:string;by?:string;key?:string;page?:number}) {
  if (!canReport(u) || (opts.shop && !inShopScope(u.shop_scope,opts.shop))) throw new KolError('没有权限');
  const {start,stop}=weekRange(opts.date??'');
  const by=dimensions.find(d=>d===opts.by)??'shop';
  const at=now(),page=Math.max(1,Math.min(1000000,Math.trunc(opts.page||1)));
  const info=(await env.DB.prepare(`SELECT name,sql FROM sqlite_schema WHERE name IN
    ('kol_outreach_history','kol_collabs','kol_creator_accounts','kol_conversations','kol_touchpoints')`)
    .all<{name:string;sql:string}>()).results;
  const schema=new Map(info.map(t=>[t.name,t.sql]));
  const history=schema.has('kol_outreach_history'),replies=schema.has('kol_touchpoints');
  const accounts=schema.has('kol_creator_accounts'),signed=schema.get('kol_collabs')?.includes('contract_signed_at');
  // 不用跨店 open_id 或同名达人猜测合作。平台申请按该店 open_id 独立计算。
  const peers=[
    accounts?'SELECT shop_id,open_id,creator_id FROM kol_creator_accounts':null,
    schema.get('kol_conversations')?.includes('scoped_open_id')?
      'SELECT shop_id,scoped_open_id,creator_id FROM kol_conversations WHERE scoped_open_id IS NOT NULL AND creator_id IS NOT NULL':null
  ].filter(Boolean);
  const ids=peers.length?peers.join(' UNION ALL '):'SELECT NULL shop_id,NULL open_id,NULL creator_id WHERE 0';
  const dmCard=`CASE WHEN json_valid(b.params_json) THEN
      CASE WHEN json_extract(b.params_json,'$.product_card') IS NOT NULL
        THEN json_array(json_object('id',json_extract(b.params_json,'$.product_card'))) END END`;
  // 旧记录可能有孤立配套批次。只有同店、同收件人、父邀约确实已发时才继承产品与版本。
  const linked="(h.parent_batch IS NULL OR parent.open_id IS NOT NULL)";
  const props=history?`CASE WHEN ${linked} THEN h.origin_kind END origin,
      CASE WHEN ${linked} THEN h.version_key END version_key,CASE WHEN ${linked} THEN h.origin_tpl END origin_tpl,
      CASE WHEN ${linked} THEN h.campaign ELSE b.id END campaign,
      COALESCE(CASE WHEN ${linked} THEN h.products END,${dmCard}) products`:
    `CASE WHEN b.auto_tpl IS NOT NULL THEN 'auto' END origin,NULL version_key,b.auto_tpl origin_tpl,b.id campaign,
      COALESCE(CASE WHEN json_valid(b.params_json) THEN json_extract(b.params_json,'$.products') END,${dmCard}) products`;
  const tag={shop:"CAST(p.shop_id AS TEXT)",origin:"COALESCE(p.origin,'unknown')",
    version:"COALESCE(CAST(p.origin_tpl AS TEXT),'-')||' / '||COALESCE(p.version_key,'?')",
    bd:"CAST(p.actor AS TEXT)",batch:"CAST(p.campaign AS TEXT)",product:"COALESCE(x.product_id,'?')"}[by];
  const title={shop:'p.shop',origin:'NULL',version:'NULL',bd:'p.actor_name',batch:'p.name',product:'NULL'}[by];
  const match=opts.key!=null;
  const sum=`COUNT(*) people,COALESCE(SUM(invites),0) invites,COALESCE(SUM(messages),0) messages,
      COALESCE(SUM(creator_id IS NULL),0) unmatched,${replies?'COALESCE(SUM(replies),0)':'NULL'} replies,
      COALESCE(SUM(samples),0) samples,COALESCE(SUM(projects),0) projects,
      ${signed?'COALESCE(SUM(contracts),0)':'NULL'} contracts,COALESCE(SUM(accepted),0) accepted`;
  const base=`WITH config AS (SELECT ? start,? stop,? today,? who,? manager),
    shops_in_scope AS (SELECT id,name FROM shops WHERE (? OR id IN (SELECT value FROM json_each(?))) AND (?=0 OR id=?)),
    deliveries AS MATERIALIZED (
      SELECT i.open_id,i.handle,i.sent_at,b.shop_id,b.kind,b.id batch_id,b.created_by actor,b.name,sh.name shop,
        ${props},ROW_NUMBER() OVER (PARTITION BY b.shop_id,i.open_id ORDER BY i.sent_at,b.id) seq,
        SUM(b.kind='invite' AND (s.manager OR b.created_by=s.who)) OVER (PARTITION BY b.shop_id,i.open_id) invites,
        SUM(b.kind='dm' AND (s.manager OR b.created_by=s.who)) OVER (PARTITION BY b.shop_id,i.open_id) messages
      FROM config s JOIN outreach_items i ON i.status='sent' AND i.sent_at>=s.start AND i.sent_at<s.stop AND i.sent_at<=s.today
      JOIN outreach_batches b ON b.id=i.batch_id JOIN shops_in_scope sh ON sh.id=b.shop_id
      ${history?`JOIN kol_outreach_history h ON h.batch_id=i.batch_id AND h.open_id=i.open_id
        LEFT JOIN outreach_items parent ON parent.batch_id=h.parent_batch AND parent.open_id=i.open_id
          AND parent.status='sent' AND parent.sent_at<=i.sent_at`:''}
      WHERE i.open_id<>'' AND b.kind IN ('dm','invite')
    ), identities AS (
      SELECT shop_id,open_id,MIN(creator_id) creator_id FROM (${ids})
      GROUP BY shop_id,open_id HAVING COUNT(DISTINCT creator_id)=1
    ), leads AS MATERIALIZED (
      SELECT d.*,i.creator_id,d.sent_at first_at,u.display_name actor_name,
        MIN(s.today+1,d.sent_at+2592000,COALESCE((SELECT MIN(x.sent_at) FROM outreach_items x
          JOIN outreach_batches b ON b.id=x.batch_id WHERE x.open_id=d.open_id AND b.shop_id=d.shop_id
            AND x.sent_at>=s.stop AND x.status='sent'),s.today+1)) until_at
      FROM deliveries d JOIN config s LEFT JOIN identities i ON i.shop_id=d.shop_id AND i.open_id=d.open_id
      LEFT JOIN users u ON u.id=d.actor WHERE d.seq=1 AND (s.manager OR s.who=d.actor)
    ), deals AS (
      SELECT l.shop_id,l.open_id,COUNT(*) projects,GROUP_CONCAT(k.id) deal_ids,
        ${signed?'SUM(k.contract_signed_at BETWEEN l.first_at AND s.today)':'NULL'} contracts,
        SUM(k.accepted_at BETWEEN l.first_at AND s.today) accepted
      FROM leads l JOIN config s JOIN kol_collabs k ON k.shop_id=l.shop_id AND k.creator_id=l.creator_id
        AND k.created_at>=l.first_at AND k.created_at<l.until_at AND (s.manager OR k.bd_user_id=s.who)
      GROUP BY l.shop_id,l.open_id
    ), persons AS MATERIALIZED (
      SELECT l.*,COALESCE(d.projects,0) projects,d.deal_ids,${signed?'COALESCE(d.contracts,0)':'NULL'} contracts,
        COALESCE(d.accepted,0) accepted,
        EXISTS(SELECT 1 FROM kol_samples a WHERE a.source='tiktok' AND a.shop_id=l.shop_id
          AND a.creator_open_id=l.open_id AND a.first_seen_at>=l.first_at AND a.first_seen_at<l.until_at) samples,
        ${replies?`EXISTS(SELECT 1 FROM kol_followups f JOIN kol_touchpoints t ON t.followup_id=f.id JOIN config s
            WHERE f.shop_id=l.shop_id AND f.creator_id=l.creator_id AND t.kind='reply'
              AND t.at>=l.first_at AND t.at<l.until_at AND (s.manager OR f.owner_id=s.who OR t.user_id=s.who))`:'NULL'} replies
      FROM leads l LEFT JOIN deals d ON d.shop_id=l.shop_id AND d.open_id=l.open_id
    ), products AS (
      SELECT DISTINCT p.shop_id,p.open_id,CAST(CASE WHEN j.type='object' THEN json_extract(j.value,'$.id') END AS TEXT) product_id
        FROM persons p JOIN json_each(CASE WHEN json_valid(p.products) THEN p.products ELSE '[]' END) j
    ), tagged AS (
      SELECT p.*,${tag} bucket,${title} label FROM persons p
        ${by==='product'?'LEFT JOIN products x ON x.shop_id=p.shop_id AND x.open_id=p.open_id':''}
    ), selected AS MATERIALIZED (SELECT * FROM tagged ${match?'WHERE bucket=?':''}),
    totals AS (SELECT ${sum} FROM ${match?'selected':'persons'}),
    rows AS (SELECT ${match?`shop_id,shop,handle,campaign,first_at,deal_ids,1 people,(creator_id IS NULL) unmatched,
       invites,messages,replies,samples,projects,contracts,accepted`:sum},bucket,label,COUNT(*) OVER() size
       FROM selected ${match?'ORDER BY first_at,shop_id,open_id':'GROUP BY bucket ORDER BY people DESC,bucket'}
       LIMIT 40 OFFSET ?)
    SELECT json_object('people',t.people,'invites',t.invites,'messages',t.messages,'unmatched',t.unmatched,
      'replies',t.replies,'samples',t.samples,'projects',t.projects,'contracts',t.contracts,'accepted',t.accepted) totals,r.*
    FROM totals t LEFT JOIN rows r ON 1`;
  const list=await env.DB.prepare(base).bind(start,stop,at,u.id,Number(u.role!=='bd'),Number(u.shop_scope==='*'),
    JSON.stringify(u.shop_scope.split(',').map(Number)),opts.shop||0,opts.shop||0,...(match?[opts.key!]:[]),(page-1)*40)
    .all<Member&{totals:string}>();
  const data=list.results;
  return {start,stop,at,by,page,total:JSON.parse(data[0].totals) as Summary,rows:data.filter(r=>r.bucket!=null),size:data[0]?.size??0};
}
