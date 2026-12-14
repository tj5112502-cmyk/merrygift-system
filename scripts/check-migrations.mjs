// 迁移检查（PR 时 CI 跑）：编号不重复、文件名格式对、和 main 比只新增不修改旧迁移
import { readdirSync } from 'node:fs';
import { execSync } from 'node:child_process';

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
  const diff = execSync(`git diff --name-status ${base}...HEAD -- migrations`, { encoding: 'utf8' }).trim();
  for (const line of diff ? diff.split('\n') : []) {
    const [st, ...paths] = line.split('\t');
    if (st !== 'A') { console.error(`不能修改或删除已有迁移（${st}）：${paths.join(' → ')}，请新加一个迁移文件`); bad++; }
  }
}
if (bad) process.exit(1);
console.log(`迁移检查通过：${files.length} 个文件`);
