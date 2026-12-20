import type {Env} from '../env';

type Video={shop_id:number|null;video_id:string;kind:string|null};
export const videoKey=(r:Video)=>(r.kind==='own'?'own':'kol')+':'+r.shop_id+':'+r.video_id;
export type VideoSales={n:number;gmv:number};
type Sale=VideoSales&{shop_id:number;video_id:string};

// 只从调用方已经授权的配对取成交。视频 ID 用文本；不带店铺的公共监测任务没有可归因店铺。
export async function videoSales(env:Env,rows:Video[],period?:[string,string]){
  const result=new Map<string,VideoSales>();
  const pairs={own:new Set<string>(),kol:new Set<string>()};
  for(const r of rows)if(r.shop_id&&r.video_id){
    pairs[r.kind==='own'?'own':'kol'].add(JSON.stringify([r.shop_id,r.video_id]));
  }
  const kinds=(['own','kol'] as const).filter(k=>pairs[k].size);
  if(!kinds.length)return result;
  const values=await env.DB.batch<Sale>(kinds.map(kind=>{
    const own=kind==='own',col=own?'video_id':'content_id';
    // json_each 放在外层，内层只按同店主键或 idx_kol_order_by_content 查候选。
    return env.DB.prepare(`SELECT d.shop_id,d.${col} AS video_id,${own?'SUM(d.sku_orders)':'COUNT(*)'} n,
      SUM(IFNULL(d.${own?'gmv_minor':'total_minor'},0)) gmv
      FROM json_each(?) x CROSS JOIN ${own?'own_video_days':'orders'} d
      WHERE d.shop_id=json_extract(x.value,'$[0]') AND d.${col}=json_extract(x.value,'$[1]')
       ${own?'':"AND d.order_type='sale'"} ${period?'AND d.day BETWEEN ? AND ?':''}
      GROUP BY d.shop_id,d.${col}`).bind('['+[...pairs[kind]].join(',')+']',...period??[]);
  }));
  values.forEach((v,i)=>{
    for(const x of v.results)result.set(videoKey({...x,kind:kinds[i]}),{n:x.n??0,gmv:x.gmv??0});
  });
  return result;
}

// 首页使用滚动发布窗口。按日统计经常晚到一天，不能用日报存在与否判断是否已发布。
export const postedSince=(days:number)=>Math.floor(Date.now()/1000)-days*86400;
export async function unclaimedPosts(env:Env,ids:number[],days:number){
  if(!ids.length)return 0;
  const row=await env.DB.prepare(`SELECT COUNT(*) AS n FROM own_videos v
    WHERE v.shop_id IN (SELECT id FROM shops WHERE status='active' AND id IN (SELECT value FROM json_each(?)))
      AND v.post_time>=? AND v.claimed_by IS NULL`)
    .bind(JSON.stringify(ids),postedSince(days)).first<{n:number}>();
  return row?.n??0;
}
