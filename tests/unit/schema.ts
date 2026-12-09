// 测试用：把 migrations/*.sql 按顺序建进一个内存 SQLite（Node 自带 node:sqlite），D1 也是 SQLite，语义一致
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore node:sqlite 在 Node 22 是实验模块
import { DatabaseSync } from 'node:sqlite';

const DIR = join(__dirname, '..', '..', 'migrations');

export function schemaDb(): any {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(DIR).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(join(DIR, f), 'utf8'));
  return db;
}
