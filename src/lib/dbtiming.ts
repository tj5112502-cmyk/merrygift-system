// 只给管理员排查慢页面用：请求带 `x-mg-timing: 1` 头时，把这次请求的 D1 查询计次、计时，
// 结果写进响应头 Server-Timing（浏览器开发者工具「计时」里能看到）。不带这个头时完全不经过这里。
// 只记 SQL 文本的前 60 个字符和耗时，不记绑定参数（不碰数据）。

export interface DbTiming {
  n: number;
  ms: number;
  rows: number;
  slow: Array<{ sql: string; ms: number }>;
  /** 读取行数最多的几条（批次里每条单独记） */
  heavy: Array<{ sql: string; rows: number }>;
}

export const newTiming = (): DbTiming => ({ n: 0, ms: 0, rows: 0, slow: [], heavy: [] });
const SQL_OF = new WeakMap<object, string>();

function note(acc: DbTiming, sql: string, ms: number, rows: number) {
  acc.n++;
  acc.ms += ms;
  acc.rows += rows;
  acc.slow.push({ sql: sql.replace(/\s+/g, ' ').trim().slice(0, 60), ms });
  acc.slow.sort((a, b) => b.ms - a.ms);
  if (acc.slow.length > 5) acc.slow.length = 5;
  heavy(acc, sql, rows);
}
function heavy(acc: DbTiming, sql: string, rows: number) {
  if (!rows) return;
  acc.heavy.push({ sql: sql.replace(/\s+/g, ' ').trim().slice(0, 60), rows });
  acc.heavy.sort((a, b) => b.rows - a.rows);
  if (acc.heavy.length > 3) acc.heavy.length = 3;
}

const rowsRead = (r: any) => Number(r?.meta?.rows_read) || 0;

function wrapStmt(stmt: D1PreparedStatement, sql: string, acc: DbTiming): D1PreparedStatement {
  SQL_OF.set(stmt, sql);
  const timed = (name: 'first' | 'all' | 'run' | 'raw') =>
    async (...args: any[]) => {
      const t = Date.now();
      // D1 first 本身取第一行但丢弃 meta。只在管理员计时请求中，从同一份结果读取行数。
      if(name==='first') {
        const data=await stmt.all<Record<string,unknown>>();
        note(acc,sql,Date.now()-t,rowsRead(data));
        const row=data.results[0],col=args[0];
        if(!row) return null;
        if(typeof col!=='string') return row;
        if(!Object.hasOwn(row,col)) throw new Error('D1_COLUMN_NOTFOUND');
        return row[col];
      }
      const r = await (stmt as any)[name](...args);
      note(acc, sql, Date.now() - t, rowsRead(r));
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
          const raws = stmts.map((s) => (s as any).__raw ?? s);
          const r = await target.batch(raws);
          note(acc, `batch×${stmts.length}`, Date.now() - t, 0);
          // 批次里每条语句的读取行数单独记
          r.forEach((x, i) => {
            acc.rows += rowsRead(x);
            heavy(acc, SQL_OF.get(raws[i]) ?? `batch[${i}]`, rowsRead(x));
          });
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
    ...acc.heavy.map((s, i) => `r${i + 1};desc="${s.rows} rows: ${q(s.sql)}"`),
  ].join(', ');
}
