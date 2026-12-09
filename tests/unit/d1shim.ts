// 测试用：把 node:sqlite 包成 D1 的接口（prepare / bind / first / all / run / raw / batch），
// 让真实的页面 / 同步函数能跑在内存库上。rowsRead 记每次查询返回的行数（只用于粗看，不等于 D1 的 rows_read）。
export function d1(db: any) {
  const stats = { queries: 0 };
  const stmt = (sql: string, args: unknown[] = []): any => ({
    __sql: sql,
    __args: args,
    bind: (...a: unknown[]) => stmt(sql, a.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v))),
    async first(col?: string) {
      stats.queries++;
      const r = db.prepare(sql).get(...args) ?? null;
      return col ? (r ? r[col] : null) : r;
    },
    async all() {
      stats.queries++;
      return { results: db.prepare(sql).all(...args), success: true, meta: {} };
    },
    async run() {
      stats.queries++;
      const r = db.prepare(sql).run(...args);
      return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    },
    async raw() {
      stats.queries++;
      return db.prepare(sql).all(...args).map((r: any) => Object.values(r));
    },
  });
  return {
    stats,
    prepare: (sql: string) => stmt(sql),
    async batch(list: any[]) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of list) out.push(/^\s*(SELECT|WITH)/i.test(s.__sql) ? await s.all() : await s.run());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    async exec(sql: string) {
      db.exec(sql);
      return { count: 1, duration: 0 };
    },
  };
}
