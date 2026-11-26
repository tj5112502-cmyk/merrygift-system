#!/usr/bin/env node
// 把 D1 从现有区域迁到亚太（apac）。在有 Cloudflare 权限的部署会话里跑：
//   node scripts/migrate-d1-apac.mjs check     只看现在数据库在哪、有多大，不改任何东西
//   node scripts/migrate-d1-apac.mjs migrate   维护模式 → 导出 → 建新库 → 导入 → 逐表核对行数 → 切换 → 部署
// 任何一步失败都会退回旧库并退出维护模式。旧库保留不删，当作备份。
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const OLD = 'merrygift-hub';
const NEW = 'merrygift-hub-apac';
const TOML = 'wrangler.toml';
// D1_REHEARSE=1：在本地库上彩排整个流程（--remote 换成 --local，跳过部署、建库、健康检查）
const R = process.env.D1_REHEARSE === '1';
const sh = (cmd, opts = {}) => {
  if (R) {
    if (/wrangler deploy|^curl/.test(cmd)) return console.log(`\n[彩排跳过] ${cmd}`), '{"ok":true}';
    if (/d1 create/.test(cmd)) return console.log(`\n[彩排跳过] ${cmd}`), 'database_id = "00000000-0000-0000-0000-0000000000aa"';
    if (/d1 info/.test(cmd)) return '(彩排：本地库没有区域信息)';
    cmd = cmd.replaceAll('--remote', '--local');
  }
  console.log(`\n$ ${cmd}`);
  return execSync(cmd, { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'], maxBuffer: 1 << 28, ...opts });
};
const q = (db, sql) => {
  const out = sh(`npx wrangler d1 execute ${db} --remote --json --command ${JSON.stringify(sql)}`);
  return JSON.parse(out.slice(out.search(/^\[/m)))[0].results;
};
const tables = (db) =>
  q(db, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").map((r) => r.name);
// 一条查询数完所有表（每次 wrangler 调用要几秒；D1 不允许太长的 UNION，所以用子查询）
const counts = (db, names) => q(db, `SELECT ${names.map((t) => `(SELECT COUNT(*) FROM "${t}") AS "${t}"`).join(', ')}`)[0];


// 拓扑排序：父表在前。有环时剩下的按原顺序放最后（行数核对会兜底发现问题）
function topoOrder(names, edges) {
  const out = [], seen = new Set(), stack = new Set();
  const visit = (t) => {
    if (seen.has(t) || stack.has(t)) return;
    stack.add(t);
    for (const e of edges) if (e.child === t && names.includes(e.parent)) visit(e.parent);
    stack.delete(t); seen.add(t); out.push(t);
  };
  names.forEach(visit);
  return out;
}

// 把 d1 export 的数据文件按表重排：开头的 PRAGMA 等保留，INSERT 按 order 分组输出。返回文件里实际出现的表顺序
function reorderDump(src, dst, order) {
  const head = [], groups = new Map();
  let cur = null;
  for (const line of readFileSync(src, 'utf8').split('\n')) {
    const m = line.match(/^INSERT INTO "([^"]+)"/);
    if (m) { cur = m[1]; if (!groups.has(cur)) groups.set(cur, []); groups.get(cur).push(line); }
    else if (cur) groups.get(cur).push(line); // 多行文本值的续行
    else head.push(line);
  }
  const tabs = [...order.filter((t) => groups.has(t)), ...[...groups.keys()].filter((t) => !order.includes(t))];
  writeFileSync(dst, [...head, ...tabs.flatMap((t) => groups.get(t))].join('\n'));
  return tabs;
}

// 读外键关系：远程 D1 不允许 sqlite_master JOIN pragma_foreign_key_list(m.name)（SQLITE_AUTH），
// 也不允许太长的 UNION，所以每张表一条语句、用分号拼成一次调用，返回多个结果集
function fkEdges(db, names) {
  const sql = names.map((t) => `SELECT '${t}' AS child, "table" AS parent FROM pragma_foreign_key_list('${t}')`).join('; ') + ';';
  const out = sh(`npx wrangler d1 execute ${db} --remote --json --command ${JSON.stringify(sql)}`);
  return JSON.parse(out.slice(out.search(/^\[/m))).flatMap((r) => r.results ?? []).filter((e) => e.child !== e.parent);
}

const stage = process.argv[2];

if (stage === 'check') {
  console.log(sh(`npx wrangler d1 info ${OLD}`));
  const names = tables(OLD);
  console.log('\n表和行数：', counts(OLD, names));
  console.log(`\n外键关系 ${fkEdges(OLD, names).length} 条`);
  console.log('\n看上面的区域（region / location）。如果已经是 APAC 就不用迁；否则跑 migrate。');
  process.exit(0);
}

if (stage !== 'migrate') {
  console.log('用法：node scripts/migrate-d1-apac.mjs check | migrate');
  process.exit(1);
}

const t0 = Date.now();
const origToml = readFileSync(TOML, 'utf8');
const claudeMd = readFileSync('CLAUDE.md', 'utf8');
const leaveMaintenance = () => {
  writeFileSync(TOML, origToml);
  sh('npx wrangler deploy');
  console.log('\n已退回旧库并退出维护模式。');
};

// 1. 维护模式：只读，写操作和推送返回 503（TikTok 会重发推送），定时任务暂停
// 0. 预检（不进维护模式）：所有只读的远程查询先跑一遍，远程 D1 和本地行为不同的问题在这里暴露，不占维护时间
const preNames = tables(OLD);
counts(OLD, preNames);
const edges = fkEdges(OLD, preNames); // 新库用同一套迁移文件建结构，外键关系和旧库一样
if (!edges.length) {
  console.error('❌ 没读到外键关系，无法排序，未进入维护模式，什么都没改');
  process.exit(1);
}
if (!R) {
  const list = sh('npx wrangler d1 list --json');
  if (JSON.parse(list.slice(list.search(/^\[/m))).some((d) => d.name === NEW)) {
    console.error(`❌ 新库 ${NEW} 已经存在（上次留下的），先删掉再跑：npx wrangler d1 delete ${NEW}。未进入维护模式，什么都没改`);
    process.exit(1);
  }
}
console.log(`预检通过：${preNames.length} 张表，外键关系 ${edges.length} 条`);

sh('npx wrangler deploy --var MAINTENANCE:1');
console.log('已进入维护模式，等 20 秒让进行中的请求跑完…');
execSync(R ? 'true' : 'sleep 20');

try {
  // 2. 只导出数据（不导结构：直接导结构会因为后加的外键列顺序不对而导入失败，已在本地复现）
  mkdirSync('backup', { recursive: true });
  const file = `backup/${OLD}-data-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.sql`;
  sh(`npx wrangler d1 export ${OLD} --remote --no-schema --output=${file}`);
  const oldNames = tables(OLD);
  const oldCounts = counts(OLD, oldNames);

  // 3. 建亚太新库，配置切过去（失败时 leaveMaintenance 会还原）
  const created = sh(`npx wrangler d1 create ${NEW} --location=apac`);
  const newId = created.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)?.[0];
  if (!newId) throw new Error('没读到新库的 database_id');
  writeFileSync(
    TOML,
    origToml
      .replace(/database_name = "merrygift-hub"/, `database_name = "${NEW}"`)
      .replace(/database_id = "[^"]+"/, `database_id = "${newId}"`),
  );

  // 4. 用我们自己的迁移文件建结构（和旧库一样），清掉迁移里带的初始数据，再导入旧数据
  sh(`npx wrangler d1 migrations apply ${NEW} --remote`, { input: 'y\n', stdio: ['pipe', 'pipe', 'inherit'] });
  const newNames = tables(NEW);
  const missing = oldNames.filter((t) => !newNames.includes(t));
  if (missing.length) throw new Error(`新库缺表：${missing.join('、')}`);
  // 按外键依赖排表：父表在前、子表在后。D1 远程导入大文件时分批写入，PRAGMA defer_foreign_keys 跨不了批次，
  // 所以不能靠延迟检查，必须让父表数据先进去（上次迁移就是 video_tracks 排在 kol_deliverables 前面失败的）
  const order = topoOrder(newNames, edges);

  // 清掉迁移带的初始数据：子表先删
  writeFileSync('backup/wipe.sql', ['PRAGMA defer_foreign_keys=TRUE;', ...[...order].reverse().map((t) => `DELETE FROM "${t}";`)].join('\n'));
  sh(`npx wrangler d1 execute ${NEW} --remote --yes --file=backup/wipe.sql`);

  // 导出文件按依赖顺序重排后再导入，并自查：每条外键的父表都排在子表前面
  const sorted = file.replace(/\.sql$/, '-sorted.sql');
  const fileOrder = reorderDump(file, sorted, order);
  for (const e of edges) {
    const pi = fileOrder.indexOf(e.parent), ci = fileOrder.indexOf(e.child);
    if (pi >= 0 && ci >= 0 && pi > ci) throw new Error(`排序后 ${e.child} 仍在 ${e.parent} 前面`);
  }
  sh(`npx wrangler d1 execute ${NEW} --remote --yes --file=${sorted}`);

  // 5. 逐表核对行数（含迁移记录表 d1_migrations）
  const newCounts = counts(NEW, oldNames);
  const bad = oldNames.filter((t) => oldCounts[t] !== newCounts[t]);
  console.log('\n核对：', oldNames.map((t) => `${t} ${oldCounts[t]}→${newCounts[t]}`).join('，'));
  if (bad.length) throw new Error(`这些表行数对不上：${bad.join('、')}`);

  // 6. 用新库正常部署（不带 MAINTENANCE = 退出维护）
  writeFileSync('CLAUDE.md', readFileSync('CLAUDE.md', 'utf8').replaceAll(`migrations apply ${OLD} `, `migrations apply ${NEW} `));
  sh('npx wrangler deploy');
  // 健康检查只提示不退回：数据已逐表核对过；部署会话的网络可能访问不了我们的域名
  try {
    console.log('\n健康检查：', sh('curl -s -m 15 https://api.tobiahwork.com/health'));
  } catch {
    console.log('\n⚠️ 这里访问不了 api.tobiahwork.com，跳过健康检查（不影响迁移）。请在浏览器打开 https://api.tobiahwork.com/health 确认 ok:true。');
  }
  console.log(`\n✅ 完成，用时 ${Math.round((Date.now() - t0) / 1000)} 秒。新库 ${NEW}（${newId}）。`);
  console.log(`旧库 ${OLD} 保留作备份，导出文件 ${file}（不要提交到 git）。`);
  if (R) { writeFileSync(TOML, origToml); writeFileSync('CLAUDE.md', claudeMd); console.log('[彩排] 已还原 wrangler.toml 和 CLAUDE.md'); process.exit(0); }
  console.log('请把 wrangler.toml 和 CLAUDE.md 的改动提交并推送：git commit -am "数据库迁到亚太" && git push');
} catch (e) {
  console.error('\n❌ 迁移失败：', e.message);
  leaveMaintenance();
  console.log(`如果新库 ${NEW} 已经建出来了，重试前先删掉它：npx wrangler d1 delete ${NEW}`);
  process.exit(1);
}
