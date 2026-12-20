// 离线增长基准。Node 22 --experimental-sqlite --import tsx tests/bench/monitor.ts
// 仅生成本地临时数据。检查真实 SQL 和查询计划，不能用本机耗时代替生产 SLA。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {schemaDb} from '../unit/schema';

const db=schemaDb();
const sql=readFileSync('src/app/video_collector.ts','utf8')
  .match(/SELECT MAX\(at\) AS at FROM video_samples WHERE origin = 'monitor'/)?.[0];
assert.ok(sql);
db.exec(`PRAGMA foreign_keys=OFF; PRAGMA temp_store=MEMORY;`);
for(const tracks of [200,2000,20000]) {
  const from=db.prepare('SELECT IFNULL(MAX(track_id),0)+1 AS i FROM video_samples').get().i;
  db.exec(`WITH RECURSIVE t(n) AS (VALUES(${from}) UNION ALL SELECT n+1 FROM t WHERE n<${tracks}),
    p(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM p WHERE i<500)
    INSERT INTO video_samples(track_id,at,views,status,origin)
    SELECT n,n*500+i,i,'ok',CASE WHEN i%50=0 THEN 'plugin' ELSE 'monitor' END FROM t CROSS JOIN p;ANALYZE;`);
  const plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all().map((r:any)=>r.detail).join(', ');
  assert.match(plan,/SEARCH video_samples USING (?:COVERING )?INDEX video_samples_last_monitor/);
  const t=performance.now();
  const stmt=db.prepare(sql);
  for(let i=0;i<100;i++)assert.equal(stmt.get().at,tracks*500+499);
  console.log(tracks*500,'samples · 100 reads (ms)',(performance.now()-t).toFixed(2),plan);
}
db.close();
