// 基准测试用的合成数据：两店、一年订单（每店每天约 N 单）、每单 1–3 行、约 3% 退货，量级接近线上
import { schemaDb } from '../unit/schema';

export function seededDb(perDay = 300, days = 365, seed = 42) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const db = schemaDb();
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`INSERT INTO shops (id, name, status, app_id, created_at, updated_at) VALUES (1, 'MG', 'active', 1, 0, 0), (2, 'Anna', 'active', 2, 0, 0)`);
  const P = db.prepare(`INSERT INTO products (shop_id, product_id, title, status, synced_at) VALUES (?, ?, ?, ?, 0)`);
  const K = db.prepare(`INSERT INTO product_skus (shop_id, product_id, sku_id, stock, synced_at) VALUES (?, ?, ?, ?, 0)`);
  for (const sh of [1, 2]) for (let p = 0; p < 60; p++) {
    P.run(sh, `p${sh}_${p}`, `Product ${p}`, p % 10 === 0 ? 'DELETED' : 'ACTIVATE');
    for (let k = 0; k < 4; k++) K.run(sh, `p${sh}_${p}`, `s${sh}_${p}_${k}`, Math.floor(rnd() * 200));
  }
  const O = db.prepare(`INSERT INTO orders (shop_id, order_id, status, order_type, day, create_time, collection_time, delivery_failed_at, cancel_reason, total_minor, currency, update_time, synced_at) VALUES (?, ?, ?, 'sale', ?, ?, ?, ?, ?, ?, 'IDR', 0, 0)`);
  const I = db.prepare(`INSERT INTO order_items (shop_id, order_id, line_id, product_id, sku_id, sale_price_minor) VALUES (?, ?, ?, ?, ?, ?)`);
  const A = db.prepare(`INSERT OR IGNORE INTO after_sale_items (shop_id, kind, id, line_id) VALUES (?, 'return', ?, ?)`);
  const ST = ['UNPAID', 'AWAITING_SHIPMENT', 'IN_TRANSIT', 'DELIVERED', 'COMPLETED', 'CANCELLED'];
  const start = Date.parse('2026-12-09T00:00:00Z') / 1000 - days * 86400;
  db.exec('BEGIN');
  let n = 0;
  for (let d = 0; d < days; d++) {
    const day = new Date((start + d * 86400) * 1000).toISOString().slice(0, 10);
    for (const sh of [1, 2]) for (let j = 0; j < perDay; j++) {
      const oid = `o${++n}`;
      const st = ST[Math.floor(rnd() * ST.length)];
      const shipped = st !== 'UNPAID' && st !== 'AWAITING_SHIPMENT' && rnd() < 0.9;
      const failed = shipped && rnd() < 0.08;
      O.run(sh, oid, st, day, start + d * 86400, shipped ? start + d * 86400 + 3600 : null, failed && rnd() < 0.5 ? start + d * 86400 + 7200 : null,
        st === 'CANCELLED' ? (failed ? 'Pengiriman paket gagal' : 'Buyer changed mind') : null, 100000, );
      const lines = 1 + Math.floor(rnd() * 3);
      for (let l = 0; l < lines; l++) {
        const p = Math.floor(rnd() * 60), k = Math.floor(rnd() * 4);
        I.run(sh, oid, `${oid}_${l}`, `p${sh}_${p}`, `s${sh}_${p}_${k}`, 50000 + Math.floor(rnd() * 100000));
        if (rnd() < 0.03) A.run(sh, `a${oid}_${l}`, `${oid}_${l}`);
      }
    }
  }
  db.exec('COMMIT');
  return db;
}
