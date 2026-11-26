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

const stage = process.argv[2];

if (stage === 'check') {
  console.log(sh(`npx wrangler d1 info ${OLD}`));
  const names = tables(OLD);
  console.log('\n表和行数：', counts(OLD, names));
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
  writeFileSync('backup/wipe.sql', ['PRAGMA defer_foreign_keys=TRUE;', ...newNames.map((t) => `DELETE FROM "${t}";`)].join('\n'));
  sh(`npx wrangler d1 execute ${NEW} --remote --yes --file=backup/wipe.sql`);
  sh(`npx wrangler d1 execute ${NEW} --remote --yes --file=${file}`);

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
