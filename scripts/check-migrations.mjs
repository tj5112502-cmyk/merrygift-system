// 迁移检查（PR 时 CI 跑）：新增编号连续且不重复、文件名格式对、和 main 比只新增不修改旧迁移
import { readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const files = readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort();
let bad = 0;
const seen = new Map();
for (const f of files) {
  const m = /^(\d{4})_[a-z0-9_]+\.sql$/.exec(f);
  if (!m) { console.error(`迁移文件名不规范：${f}（应为 0000_xxx.sql）`); bad++; continue; }
  if (seen.has(m[1])) { console.error(`迁移编号重复：${seen.get(m[1])} 和 ${f}，把新的顺延到下一个编号`); bad++; }
  seen.set(m[1], f);
}
const base = process.argv[2];
if (base) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean);
  const existing = git('ls-tree', '-z', '--name-only', base, '--', 'migrations/');
  let next = Math.max(0, ...existing.map(f => Number(/^migrations\/(\d{4})_/.exec(f)?.[1] ?? 0))) + 1;
  // 按目标分支的实际快照比较。禁止删除、修改或重命名旧文件。
  const changed = git('diff', '--no-renames', '--diff-filter=a', '--name-only', '-z', base, 'HEAD', '--', 'migrations/');
  for (const path of changed) {
    console.error(`不能修改或删除已有迁移：${path}，请新加一个迁移文件`);
    bad++;
  }
  const old = new Set(existing);
  for (const file of files) {
    if (old.has('migrations/' + file)) continue;
    if (Number(file.slice(0, 4)) !== next) {
      console.error(`新增迁移编号不连续：${file}，应为 ${String(next).padStart(4, '0')}`);
      bad++;
    }
    next++;
  }
}
if (bad) process.exit(1);
console.log(`迁移检查通过：${files.length} 个文件`);
