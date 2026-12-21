import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import { scanTickets } from '../../src/hub/tickets';

const setup = () => {
  const db = schemaDb();
  db.exec(`INSERT INTO apps VALUES(1,'a','a','unused','a',1,1);
    INSERT INTO shops(id,app_id,name,status,created_at,updated_at) VALUES(1,1,'A','active',1,1);
    INSERT INTO tickets(shop_id,kind,order_id,ref_id,detail,status,created_at,updated_at) VALUES
      (1,'failed','o1','','',  'open',1,1),
      (1,'failed','o2','','',  'doing',1,1),
      (1,'failed','o3','','',  'done',1,1);`);
  return db;
};
const st = (db: any) => db.prepare(`SELECT order_id, status FROM tickets ORDER BY order_id`).all().map((r: any) => `${r.order_id}:${r.status}`).join(',');

test('派送失败工单默认关闭：未完成的自动关闭，已完成的不动', async () => {
  const db = setup();
  await scanTickets({ DB: d1(db) } as any);
  assert.equal(st(db), 'o1:auto_closed,o2:auto_closed,o3:done');
  db.close();
});

test('ticket_failed_enabled=1 时保留派送失败工单', async () => {
  const db = setup();
  db.exec(`INSERT INTO settings(key,value,updated_at) VALUES('ticket_failed_enabled','1',1)`);
  await scanTickets({ DB: d1(db) } as any);
  assert.equal(st(db), 'o1:open,o2:doing,o3:done');
  db.close();
});
