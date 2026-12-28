import {orderList} from '../../src/app/order_list';
import { drainDays } from '../../src/hub/daily';
import {jakartaDay,now} from '../../src/env';
import {dbAgg} from '../../src/app/weekly';
import {productTrendPage} from '../../src/app/product_detail';
import { Hono } from 'hono';
import { kol } from '../../src/app/kol';
import { videos } from '../../src/app/video_monitor';
import { sourceAgg } from '../../src/app/biz';
import { desk } from '../../src/kol/workdesk';
import { newTiming, timedDb } from '../../src/lib/dbtiming';
// 防回退：经营和寄样页面跑一遍，检查每条 SQL 的执行计划，不许对大表做「只按店铺」的全店历史扫描。
// 历史：skuRows 一次读 25 万行（先扫全店明细）、经营分析扣费构成一个月读 1,100 万行（先扫全店结算明细）、
// 利润的样品 / 结算 / 售后子查询同样先扫全店历史（2026-12-09 修）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seededDb, seedFinance } from '../bench/seed';
import { d1 } from './d1shim';
import { schemaDb } from './schema';
import { bizPage, rankingPage, costsPage, insightsCard, profitOf, profitSection } from '../../src/app/biz';
import { productsPage, skuRows } from '../../src/app/products';
import { projectSales } from '../../src/app/video_projects';
import { funnelPage } from '../../src/app/biz_insights';
import { productTrends } from '../../src/hub/product_trends';
import { kocList, kocDetail } from '../../src/kol/koc_samples';
import { recordSampleEvent, sampleArchive } from '../../src/kol/sample_records';

const BIG = ['orders', 'order_items', 'fin_transactions', 'after_sales', 'after_sale_items', 'kol_samples'];
// 只用到 shop_id 一列的索引查找 = 扫这家店的全部历史
const BAD = new RegExp(`(SEARCH|SCAN) (${BIG.join('|')}|[a-z]) USING (COVERING )?INDEX \\w+ \\(shop_id=\\?\\)|SCAN (${BIG.join('|')})\\b(?! VIRTUAL)`);

function watchPlans(db: any) {
  const prep = db.prepare.bind(db);
  const bad: string[] = [];
  let checked = 0;
  let history = 0;
  let visits = 0;
  let videoProducts = 0;
  db.prepare = (sql: string) => {
    const s = prep(sql);
    const wrap = (f: string) => (...a: any[]) => {
      if (/^\s*(SELECT|WITH|INSERT INTO kol_sample_records\b)/i.test(sql)) {
        checked++;
        const alias = new Map<string, string>(); // 仅本条语句有效
        for (const m of sql.matchAll(/\b(orders|order_items|fin_transactions|after_sales|after_sale_items|kol_samples)\s+(?:AS\s+)?([a-z]\w*)/gi)) alias.set(m[2], m[1]);
        const records = new Set([...sql.matchAll(/\b(?:FROM|JOIN)\s+kol_sample_records\s+(?:AS\s+)?(\w+)/gi)].map(m => m[1]));
        const plan = prep('EXPLAIN QUERY PLAN ' + sql).all(...a) as any[];
        if(sql.includes("SELECT 'samples','sampleReady'")) {
          assert.ok(Buffer.byteLength(sql)<100000,'待办查询不能超过 D1 语句限制');
          assert.ok(plan.some(r=>/SEARCH v USING INDEX kol_care_video \(shop_id=\? AND username=\? AND post_time/.test(r.detail)),
            '出片候选应按店铺、账号、签收时间定向读取');
          assert.ok(plan.some(r=>/SEARCH seen USING INDEX kol_sample_records_history \(shop_id=\? AND sample_id=\?/.test(r.detail)),
            '误记排除只能读取本包裹档案');
          for(const key of ['handle','creator_id','open_id']) {
            assert.ok(plan.some(r=>/SEARCH b USING INDEX \w*kol_creator_accounts\w*/.test(r.detail)
              &&r.detail.endsWith('(shop_id=? AND '+key+'=?)')),'候选身份须用店铺及 '+key+' 查唯一索引');
          }
          assert.equal(plan.filter(r=>/SEARCH s USING INDEX kol_care_samples \(shop_id=\? AND status=/.test(r.detail)).length,1,
            '催片与出片候选共用一份按店铺及状态读取的签收记录');
          assert.ok(plan.some(r=>/SEARCH check_event USING INTEGER PRIMARY KEY/.test(r.detail)),
            '验收只读取当前事件');
          assert.ok(!plan.some(r=>/^SCAN k LEFT-JOIN/.test(r.detail)),'申请关联的合作不应逐笔扫描');
        }
        if (sql.includes("SELECT 'samples','sampleVisit'") &&
          (/FROM kol_sample_records\b|\bkol_sample_assignment\b/.test(sql) ||
            !plan.some(r=>/SEARCH p USING (?:COVERING )?INDEX kol_sample_progress_visit \(shop_id=\? AND next_on/.test(r.detail))))
          bad.push('待办回访未按店铺、当前日期读取寄样进度');
        if (/FROM video_samples WHERE origin\s*=\s*'monitor'/i.test(sql) && /MAX\(at\)/i.test(sql)
          && !plan.some(r=>/SEARCH video_samples USING (?:COVERING )?INDEX video_samples_last_monitor/.test(r.detail)))
          bad.push('主采集器最新回传未命中时间索引');
        if (/\bFROM products p\b/i.test(sql) && /\bFROM video_tracks\b/i.test(sql)) {
          videoProducts++;
          if (plan.some(r=>/^SCAN video_tracks\b/.test(r.detail)) ||
              plan.filter(r=>/SEARCH video_tracks USING (?:COVERING )?INDEX idx_tracks_product \(shop_id=\? AND product_id=\?\)/.test(r.detail)).length<2)
            bad.push('已归店与历史无店铺视频均应按店铺、商品查索引');
        }
        for(const row of plan){
          if (/^SCAN (video_samples|affiliate_orders)\b/.test(row.detail) ||
             (/FROM affiliate_orders aff\b/i.test(sql) && /^SCAN aff\b/.test(row.detail))) bad.push('明细全扫描 '+row.detail);
        }
        if (/\bkol_sample_progress\b/i.test(sql)) bad.push('页面又调用了整表聚合的旧进度视图');
        // 嵌套循环里外层整表扫、内层再按日期范围扫（或再整表扫）= 平方级（历史：重下单配对一个月读 1,000 万行）
        const scanned = new Set<number>();
        for (const r of plan) {
          // 单行 who 和仅两行的店铺维表可以用嵌套循环。只在这两个固定查询里识别；
          // 下方 BAD、档案与视频的独立检查始终执行，包括这些查询的所有业务表。
          if (/^WITH who AS \(SELECT \? uid,\? role,\? manager\)/.test(sql) && /^SCAN (?:w|shops)$/.test(r.detail)) continue;
          if (/^WITH wanted AS MATERIALIZED/.test(sql) && sql.includes('FROM wanted w CROSS JOIN shops s') && r.detail==='SCAN s') continue;
          if (/^SCAN \w+$/.test(r.detail)) {
            if (scanned.has(r.parent)) bad.push(`两个整表扫描嵌套：${r.detail}\n    in: ${sql.replace(/\s+/g, ' ').slice(0, 160)}`);
            scanned.add(r.parent);
          } else if (scanned.has(r.parent) && /^SEARCH \w+ USING (COVERING )?INDEX \w+ \(shop_id=\? AND day[<>]/.test(r.detail)) {
            bad.push(`逐行按日期范围扫：${r.detail}\n    in: ${sql.replace(/\s+/g, ' ').slice(0, 160)}`);
          }
        }
        for (const r of plan) {
          // 视图展开后的别名不会出现在外层 SQL 中。即使用历史索引，SCAN 也会读完全部事件。
          const scan = r.detail.match(/^SCAN (\w+)/);
          if (scan && (records.has(scan[1]) || /\bkol_sample_records(?:_|\b)/.test(r.detail)))
            bad.push(`寄样档案全扫描：${r.detail}`);
          if (/^SEARCH \w+ USING (?:COVERING )?INDEX kol_sample_records_\w+ \(shop_id=\? AND sample_id=\?/.test(r.detail)) history++;
          if (/^SEARCH \w+ USING (?:COVERING )?INDEX kol_sample_progress_visit \(shop_id=\? AND next_on/.test(r.detail)) visits++;
          // 单店时 SQLite 可能对外层的每一单重读整店某一类售后，原 BAD 只识别 shop_id。
          const byKind=r.detail.match(/^SEARCH (\w+) USING (?:COVERING )?INDEX \w+ \(shop_id=\? AND kind=\?\)$/);
          if(byKind && (byKind[1]==='after_sales'||alias.get(byKind[1])==='after_sales'))
            bad.push(`逐单重读同类售后：${r.detail}\n    in: ${sql.replace(/\s+/g, ' ').slice(0, 160)}`);
          const m = r.detail.match(BAD);
          if (!m) continue;
          const tbl = m[2] && m[2].length === 1 ? alias.get(m[2]) : m[2] ?? m[4];
          if (tbl && BIG.includes(tbl)) bad.push(`${r.detail}\n    in: ${sql.replace(/\s+/g, ' ').slice(0, 160)}`);
        }
      }
      return s[f](...a);
    };
    return { get: wrap('get'), all: wrap('all'), run: wrap('run') };
  };
  return () => {
    assert.deepEqual(bad, [], `全店历史扫描：\n${bad.join('\n')}`);
    return {checked, history, visits, videoProducts};
  };
}

test('经营 / 商品 / 利润 / 经营分析的每条 SQL 都不做全店历史扫描', async () => {
  const db = seededDb(10, 30, 5);
  seedFinance(db, 5);
  const finish = watchPlans(db);
  const env: any = { DB: d1(db), MASTER_KEY: 'x'.repeat(44) };
  const u: any = { id: 1, role: 'admin', shop_scope: '*', lang: 'zh' };
  const single={shop:'1',from:'2026-11-10',to:'2026-12-09'};
  const shops=[{id:1,name:'MG'},{id:2,name:'Anna'}];
  await bizPage(env,u,'zh',single);
  await bizPage(env,u,'zh',{...single,pdim:'product'});
  await rankingPage(env,'zh',shops,{...single,shop:'0',pdim:'product',psort:'sign'});
  await rankingPage(env,'zh',shops,{...single,plink:'1:p1_1'});
  await dbAgg(env,[1],single.from,single.to);
  await orderList(env,u,'zh',{...single,type:'sale',fate:'refund'},true);
  await bizPage(env, u, 'zh', { p: '30' });
  for (const card of ['fee', 'creator', 'reorder', 'island', 'sample']) await insightsCard(env, u, 'zh', { card, rh: '72' });
  await profitSection(env, u, 'zh', { p: '30' });
  await profitOf(env, 1, '2026-11-10', '2026-12-09');
  await costsPage(env, u, 'zh', {});
  await productsPage(env, u, 'zh', {});
  await skuRows(env, [1, 2]);
  await projectSales(env, [1, 2], '2026-11-10', '2026-12-09');
  db.exec(`INSERT INTO product_perf_days (shop_id, product_id, day, impressions, page_views, visitors, orders, units, gmv_minor, channels_json, updated_at)
           SELECT shop_id, product_id, '2026-12-05', 100, 10, 8, 1, 1, 10000, '{}', 0 FROM products`);
  await funnelPage(env, 'zh', [{ id: 1, name: 'MG' }, { id: 2, name: 'Anna' }], { p: '30' });
  await productTrends(env, [1, 2], '2026-12-08');
  for(const id of [1,2]){
    await drainDays(env,id,90);
    for(let i=0;i<7;i++)db.prepare('INSERT INTO summary_checks VALUES(?,?,0,0)').run(id,jakartaDay(now()-193*60-i*86400));
  }
  await bizPage(env,u,'zh',single);
  await rankingPage(env,'zh',shops,single);
  await bizPage(env,u,'zh',{...single,pdim:'product'});
  await bizPage(env,u,'zh',{from:'2026-11-10',to:'2026-12-09'});
  await skuRows(env,[1,2]);
  await dbAgg(env,[1,2],'2026-11-10','2026-12-09');
  await productTrends(env,[1,2],'2026-12-08');
  await productTrendPage(env,'zh',{id:1,name:'MG'},'p1_1',{from:'2026-11-10',to:'2026-12-09'});
  const {checked} = finish();
  assert.ok(checked > 40, `检查的语句太少：${checked}`);
});

test('KOC 管理员、BD 的寄样列表、到期回访、详情和同达人档案不扫描全部跟进记录', async () => {
  const db=seedDesk();
  const finish = watchPlans(db);
  const env = { DB: d1(db) } as any;
  for (const role of ['admin','bd'] as const) {
    const u = {id:role==='bd'?2:1,role,shop_scope:'*',username:'local',display_name:'Test',lang:'zh'} as const;
    for (const stage of ['review','all']) {
      const page = await kocList(env,u,{stage});
      assert.equal(page.total,(stage==='all'?800:400)*(role==='bd'?.8:1));
    }
    if(u.role==='admin') await kocList(env,u,{staff:'free'});
    const due = await kocList(env,u,{visit:'due'});
    assert.ok(due.total>0 && due.total===due.due);
    for(const wa of ['missing','reached','unreached']) await kocList(env,u,{wa,store:'1'});
    for (const peer of ['s1','s2','s3']) {
      const s = await kocDetail(env,u,1,peer);
      const archive = await sampleArchive(env,u,s,{});
      assert.equal(archive.total,peer==='s1'?2:1);
      assert.equal(archive.peers?.total,1);
      assert.equal((await kocList(env,u,{peer,store:'1'})).total,1);
    }
    // 写入也会在 INSERT ... SELECT 内重查当前 BD 和最后一条记录。
    const sample = await kocDetail(env,u,1,'s7');
    await recordSampleEvent(env,u,sample,{kind:'note',summary:'checked'});
    assert.ok((await kocDetail(env,u,1,'s7')).record_id>sample.record_id);
  }
  const {checked,history,visits} = finish();
  assert.ok(checked>=36 && history>=6 && visits>=2, `未覆盖单笔档案或按日期索引回访：${checked}/${history}/${visits}`);
});

test('寄样进度触发器按单号和店铺取历史，按目标记录索引找撤回', () => {
  const db = schemaDb();
  // SQLite 的顶层 INSERT 执行计划不展开触发器。直接取出实际触发器语句，给 NEW 绑定一笔申请。
  const {sql} = db.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND name='kol_sample_progress_refresh'").get();
  const body = sql.slice(sql.indexOf('BEGIN')+5,sql.lastIndexOf('END'))
    .replaceAll('NEW.shop_id','1').replaceAll('NEW.sample_id',"'s1'");
  const plan = db.prepare('EXPLAIN QUERY PLAN '+body).all().map((r:any)=>r.detail).join('\n');
  assert.match(plan,/SEARCH t USING INDEX kol_sample_records_history \(shop_id=\? AND sample_id=\?\)/);
  assert.match(plan,/SEARCH x USING (?:COVERING )?INDEX kol_sample_records_target \(target_id=\?\)/);
  assert.doesNotMatch(plan,/SCAN (?:t|x|r)\b/);
});

function seedDesk(){
  const db = schemaDb();
  db.exec(`PRAGMA foreign_keys=ON;
    INSERT INTO apps VALUES(1,'a','a','unused','a',1,1),(2,'b','b','unused','b',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1),(2,2,'B','active',1,1);
    INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at) VALUES
      (1,'boss','Boss','admin','*','x',1,0,0),(2,'bd1','A','bd','*','x',1,0,0),(3,'bd2','B','bd','*','x',1,0,0);
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<400)
    INSERT INTO creators(id,handle,open_id,owner_user_id,created_at,updated_at)
      SELECT i,'koc_'||i,'acct_'||i,CASE WHEN i%5=0 THEN 3 ELSE 2 END,1,1 FROM n;
    INSERT INTO kol_samples(shop_id,id,status,creator_username,creator_id,creator_open_id,first_seen_at,status_changed_at,updated_at)
      SELECT sh.id,'s'||c.id,CASE WHEN c.id%2=1 THEN 'PENDING' ELSE 'SHIPPED' END,c.handle,c.id,c.open_id,1,1,1
      FROM shops sh CROSS JOIN creators c;
    INSERT INTO kol_sample_records(shop_id,sample_id,kind,at,user_id,status,summary)
      SELECT shop_id,id,'note',1,2,status,'note' FROM kol_samples;
    INSERT INTO kol_sample_records(shop_id,sample_id,kind,at,user_id,status,summary,next_on)
      SELECT shop_id,id,'remind',2,2,status,'call','2020-01-01' FROM kol_samples WHERE creator_id%9=1;
    UPDATE kol_samples SET creator_open_id=NULL WHERE id='s2';
    UPDATE kol_samples SET creator_id=NULL WHERE id='s3'`);
  return db;
}

test('无统计信息也按三个同店唯一索引核对候选账号，顶部计数和列表都只展开一次签收',async()=>{
  const db=seedDesk();
  db.exec(`INSERT INTO kol_creator_accounts(shop_id,creator_id,open_id,handle,verified_at,source)
    SELECT sh.id,c.id,c.open_id,c.handle,1,'market' FROM shops sh CROSS JOIN creators c;
    UPDATE kol_samples SET received_at=unixepoch()-700000,product_id='9876' WHERE status='SHIPPED';
    INSERT INTO creator_videos(shop_id,video_id,kind,source,creator_id,username,post_time,products_json,first_seen,updated_at)
      SELECT shop_id,printf('781%d%014d',shop_id,creator_id),'kol','analytics',creator_id,creator_username,
        unixepoch()-2300,'[{"id":"9876"}]',1,1 FROM kol_samples WHERE creator_id%4=0;`);
  const finish=watchPlans(db),env={DB:d1(db)} as any;
  for(const actor of [{id:1,username:'tobiah',role:'admin',shop_scope:'*'},{id:2,username:'bd1',role:'bd',shop_scope:'1'}] as const){
    const page=await desk(env,{...actor,display_name:'A',lang:'zh'},{filter:'sampleChecks'});
    const nav=await desk(env,{...actor,display_name:'A',lang:'zh'},{count:true,today:true});
    assert.equal(page.total,actor.role==='bd'?80:200);
    assert.ok(page.items.every(t=>t.task==='sampleReady'&&(actor.id===1||t.shop_id===1)));
    assert.equal(nav.total,page.summary.priority);
  }
  assert.ok(finish().checked>=8);
  db.close();
});

test('真实达人列表、待办、视频汇总和采集器入口均经过计划检查，监测时间走专用索引', async()=>{
  const db=seedDesk();
  db.exec(`INSERT INTO video_tracks(id,shop_id,source,url,video_id,started_at,track_until,created_at,kind)
    SELECT id,1,'monitor','url'||id,printf('70%017d',id),10,20,1,'kol' FROM creators;
    INSERT INTO products(shop_id,product_id,title,synced_at)
      SELECT 1,'p'||id,'item '||id,1 FROM creators WHERE id<=80;
    UPDATE video_tracks SET product_id='p'||(id%80+1) WHERE id%7=1;
    WITH RECURSIVE points(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM points WHERE n<30)
    INSERT INTO video_samples(track_id,at,views,status,origin)
      SELECT t.id,t.id*100+n,n,'ok',CASE WHEN n%10=0 THEN 'plugin' ELSE 'monitor' END FROM video_tracks t CROSS JOIN points;
    ANALYZE;`);
  const finish=watchPlans(db);
  db.exec("INSERT OR REPLACE INTO settings VALUES('usd_idr_rate','16000',0,0)");
  const app=new Hono<any>();
  app.use('*', async(c,next)=>{c.set('user',c.env.actor);c.set('lang','zh');await next()});
  app.route('/kol',kol);
  app.route('/videos',videos);
  for(const role of ['admin','bd','supervisor','brand_manager'] as const) {
    const actor={id:role==='bd'?2:1,role,shop_scope:role==='bd'?'1':'*',lang:'zh'} as any;
    const env:any={DB:d1(db),actor};
    const count=await desk(env,actor,{count:true,filter:'priority'});
    const page=await desk(env,actor,{filter:'priority'});
    assert.equal(count.total,page.total);
    const tz={...actor,username:'tobiah'};
    const reviewed=await desk(env,tz,{shop:1,filter:'sampleChecks',page:987});
    assert.equal(reviewed.total,(await desk(env,tz,{shop:1,filter:'sampleChecks',count:true})).total);
    assert.equal(reviewed.items.length,0);
    for(const path of ['/kol/creators','/kol/approvals','/videos/summary','/videos/collector',
      '/kol/work/samples','/kol/work/batch?tab=pending','/kol/work/samples?tab=missing&shop=1','/kol/work/batch?tab=late&shop=1']){
      const res=await app.request(path,{},env);
      assert.equal(res.status,200,path);
      assert.match(await res.text(),/<main/);
    }
  }
  assert.equal(db.prepare("SELECT MAX(at) at FROM video_samples WHERE origin = 'monitor'").get().at,40029);
  const plans=finish();
  assert.ok(plans.checked>80);
  assert.equal(plans.videoProducts,4);
  db.close();
});

test('多 SKU、跨店、不同周期和归因缺失的渠道订单与旧口径一致',async()=>{
  const db=seededDb(10,50,72);
  db.exec(`UPDATE orders SET creator_username='K' WHERE rowid%3=0;
    UPDATE orders SET order_type='sample' WHERE rowid%11=0;
    INSERT INTO affiliate_orders(shop_id,order_id,sku_id,content_type,synced_at)
      SELECT shop_id,order_id,'s1',CASE WHEN rowid%7=0 THEN NULL ELSE 'live' END,0 FROM orders WHERE rowid%2=0;
    INSERT INTO affiliate_orders(shop_id,order_id,sku_id,content_type,synced_at)
      SELECT shop_id,order_id,'s2','video',1 FROM orders WHERE rowid%4=0;`);
  for(const ids of [[1],[2],[1,2]]) for(const from of ['2026-11-09','2026-11-28','2026-12-08','2026-12-10']) {
    const to='2026-12-08';
    const old=db.prepare(`SELECT CASE WHEN a.ct IS NOT NULL THEN UPPER(a.ct)
      WHEN o.creator_username IS NOT NULL THEN 'creator' ELSE 'own' END src,COUNT(*) n,SUM(IFNULL(o.total_minor,0)) gmv
      FROM orders o LEFT JOIN (SELECT shop_id,order_id,MAX(content_type) ct FROM affiliate_orders GROUP BY shop_id,order_id) a
      ON a.shop_id=o.shop_id AND a.order_id=o.order_id WHERE o.shop_id IN (SELECT value FROM json_each(?))
      AND o.order_type='sale' AND o.day BETWEEN ? AND ? GROUP BY src ORDER BY src`).all(JSON.stringify(ids),from,to);
    const actual=await sourceAgg({DB:d1(db)} as any,ids,from,to);
    assert.deepEqual(actual,old);
  }
  db.close();
});

test('管理员计时只执行一次 first，保留零值、空值和无结果，并计入读取行',async()=>{
  let n=0;
  const stats=newTiming();
  const db=timedDb({prepare:()=>({all:async()=>({results:++n<=3?[{value:0,more:null}]:[],meta:{rows_read:123}})})} as any,stats);
  const stmt=db.prepare('SELECT safe');
  assert.deepEqual(await stmt.first(),{value:0,more:null});
  assert.equal(await stmt.first('value'),0);
  assert.equal(await stmt.first('more'),null);
  assert.equal(await stmt.first(),null);
  assert.equal(n,4);
  assert.equal(stats.rows,492);
});

test('已有库升级后新索引暂无统计，利润三处明细仍按店铺日期限定订单',async()=>{
  const db=seededDb(60,140,123);
  seedFinance(db,5);
  // 模拟已分析的旧库刚增加售后行号索引，SQLite 此时会低估按店铺查该索引的行数。
  db.exec('DROP INDEX idx_items_rollup_line; ANALYZE; CREATE INDEX idx_items_rollup_line ON order_items(shop_id,line_id,order_id)');
  const prep=db.prepare.bind(db);
  let found=0;
  db.prepare=(sql:string)=>{
    const s=prep(sql);
    if(!/FROM orders o (?:CROSS )?JOIN order_items i|FROM order_items i JOIN orders o/.test(sql))return s;
    return {all:(...args:any[])=>{
      const plan=prep('EXPLAIN QUERY PLAN '+sql).all(...args).map((p:any)=>p.detail);
      const order=plan.findIndex((x:string)=>/SEARCH o USING .*idx_orders_shop_day .*day>/.test(x));
      const line=plan.findIndex((x:string)=>/SEARCH i USING .*\(shop_id=\? AND order_id=\?/.test(x));
      assert.ok(order>=0&&line>order,plan.join('\n'));
      found++;
      return s.all(...args);
    }};
  };
  await profitOf({DB:d1(db)} as any,1,'2026-11-09','2026-12-08');
  assert.equal(found,3);
  db.close();
});
