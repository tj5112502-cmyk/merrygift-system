// 只给管理员排查慢页面用：请求带 `x-mg-timing: 1` 头时，把这次请求的 D1 查询计次、计时，
// 结果写进响应头 Server-Timing（浏览器开发者工具「计时」里能看到）。不带这个头时完全不经过这里。
// 只记 SQL 文本的前 60 个字符和耗时，不记绑定参数（不碰数据）。

export interface DbTiming {
  n: number;
  ms: number;
  rows: number;
  slow: Array<{ sql: string; ms: number }>;
}

export const newTiming = (): DbTiming => ({ n: 0, ms: 0, rows: 0, slow: [] });

function note(acc: DbTiming, sql: string, ms: number, rows: number) {
  acc.n++;
  acc.ms += ms;
  acc.rows += rows;
  acc.slow.push({ sql: sql.replace(/\s+/g, ' ').trim().slice(0, 60), ms });
  acc.slow.sort((a, b) => b.ms - a.ms);
  if (acc.slow.length > 5) acc.slow.length = 5;
}

const rowsRead = (r: any) => Number(r?.meta?.rows_read) || 0;

function wrapStmt(stmt: D1PreparedStatement, sql: string, acc: DbTiming): D1PreparedStatement {
  const timed = (name: 'first' | 'all' | 'run' | 'raw') =>
    async (...args: any[]) => {
      const t = Date.now();
      const r = await (stmt as any)[name](...args);
      note(acc, sql, Date.now() - t, name === 'first' ? 0 : rowsRead(r));
      return r;
    };
  return new Proxy(stmt, {
    get(target, prop) {
      if (prop === 'bind') return (...args: unknown[]) => wrapStmt(target.bind(...args), sql, acc);
      if (prop === 'first' || prop === 'all' || prop === 'run' || prop === 'raw') return timed(prop);
      if (prop === '__raw') return target;
      const v = (target as any)[prop];
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}

/** 包一层计时的 D1；batch 里的语句要用原始语句对象，所以在 batch 时拆回去 */
export function timedDb(db: D1Database, acc: DbTiming): D1Database {
  return new Proxy(db, {
    get(target, prop) {
      if (prop === 'prepare') return (sql: string) => wrapStmt(target.prepare(sql), sql, acc);
      if (prop === 'batch')
        return async (stmts: D1PreparedStatement[]) => {
          const t = Date.now();
          const r = await target.batch(stmts.map((s) => (s as any).__raw ?? s));
          note(acc, `batch×${stmts.length}`, Date.now() - t, r.reduce((a, x) => a + rowsRead(x), 0));
          return r;
        };
      const v = (target as any)[prop];
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}

/** Server-Timing 头的值：总计 + 最慢的 5 条 */
export function serverTiming(acc: DbTiming, totalMs: number) {
  const q = (s: string) => s.replace(/["\\]/g, "'").replace(/[^\x20-\x7e]/g, '?'); // 头只能放 ASCII
  return [
    `total;dur=${totalMs}`,
    `db;dur=${acc.ms};desc="${acc.n} queries, ${acc.rows} rows read"`,
    ...acc.slow.map((s, i) => `q${i + 1};dur=${s.ms};desc="${q(s.sql)}"`),
  ].join(', ');
}
