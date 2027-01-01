import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { BACKUP_TABLES, backupTables, checkBackup, dailyBackup } from '../../src/ops/backup';
import { alert } from '../../src/ops/alerts';
import { schemaDb } from './schema';
import { d1 } from './d1shim';
import {encryptString,decryptString} from '../../src/lib/crypto';

const at = Date.parse('2026-12-17T20:35:00Z') / 1000;
const root = 'backup/2026-12-17/';
const manifest = root + 'manifest.json';
const old = 'backup/2026-11-11/users.000.ndjson';
const digest = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const original = ['users', 'apps', 'shops', 'api_clients', 'orders', 'order_items', 'affiliate_orders', 'ai_routes', 'ai_calls', 'audit_log', 'settings'];

function setup() {
  const db = schemaDb();
  db.exec('PRAGMA foreign_keys = ON');
  const files = new Map<string, Buffer>();
  const RAW = {
    async put(key: string, data: Uint8Array, opts: R2PutOptions) {
      assert.equal(opts.sha256, digest(data));
      if (opts.onlyIf && files.has(key)) return null;
      files.set(key, Buffer.from(data));
      return { key, size: data.byteLength, checksums: { sha256: await crypto.subtle.digest('SHA-256', data) } };
    },
    async get(key: string) {
      const b = files.get(key);
      return b ? { size: b.length, checksums: { sha256: await crypto.subtle.digest('SHA-256', b) }, text: async () => b.toString() } : null;
    },
    async list({ prefix, delimiter, cursor = '', limit = 1000 }: R2ListOptions) {
      const entries = [...new Set([...files.keys()].filter(k => k.startsWith(prefix!))
        .map(k => delimiter ? k.split('/').slice(0, 2).join('/') + '/' : k))].sort().filter(k => k > cursor);
      const page = entries.slice(0, Math.min(2, limit)); // 强制分页
      return {
        truncated: entries.length > page.length, cursor: page.at(-1), delimitedPrefixes: delimiter ? page : [],
        objects: delimiter ? [] : page.map(key => ({
          key, size: files.get(key)!.length, checksums: { sha256: createHash('sha256').update(files.get(key)!).digest() },
        })),
      };
    },
    async delete(keys: string[]) {
      assert.ok(keys.length && keys.length <= 1000);
      for (const k of keys) files.delete(k);
    },
  };
  return { db, files, env: { DB: d1(db), RAW } as any };
}

function seed({ db, files }: ReturnType<typeof setup>, orders = true) {
  db.exec(`
    INSERT INTO apps VALUES (1,'demo','test','encrypted','demo',0,0);
    INSERT INTO shops(id,app_id,name,created_at,updated_at) VALUES (1,1,'demo',0,0);
    INSERT INTO users(id,username,display_name,pw_hash,role,created_at,updated_at) VALUES (1,'demo','演示','hash','bd',0,0);
    INSERT INTO creators(id,handle,owner_user_id,created_at,updated_at,email) VALUES (1,'demo',1,0,0,'demo@example.invalid');
    INSERT INTO kol_projects(id,name,created_at,updated_at) VALUES (1,'香水',0,0);
    INSERT INTO kol_collabs(id,creator_id,shop_id,project_id,stage,gross_minor,contract_key,invoice_key,created_at,updated_at)
      VALUES (1,1,1,1,'accepted',80000000,'kol/1/contract','kol/1/invoice',0,0);
    INSERT INTO kol_budget_tiers(id,project_id,seq,name,budget_minor,months_json,updated_at) VALUES (1,1,1,'中腰部',80000000,'{"2027-01":[80000000,0]}',0);
    INSERT INTO kol_budget_picks(collab_id,tier_id,picked_at) VALUES (1,1,0);
    INSERT INTO kol_reviews(collab_id,contract_key,created_at) VALUES (1,'kol/1/contract',0);
    INSERT INTO kol_approvals(collab_id,step,role,status,created_at) VALUES (1,'contract','supervisor','approved',0);
    INSERT INTO kol_payments(collab_id,seq,label,amount_minor,trigger,status,proof_key,created_at,updated_at)
      VALUES (1,1,'头款',40000000,'signing','paid','kol/1/proof',0,0),(1,2,'尾款',40000000,'published','waiting',NULL,0,0);
    INSERT INTO kol_versions(collab_id,kind,version,body,file_key,created_at) VALUES (1,'draft',1,'草稿
下一行','kol/1/draft',0);
    INSERT INTO kol_assets(id,collab_id,creator_id,kind,name,r2_key,size,created_at)
      VALUES (1,1,1,'file','原片','assets/big/demo',4,0),(2,1,1,'link','外链',NULL,NULL,0);
    INSERT INTO footage_meta(source,asset_id,rights_json,updated_at) VALUES ('kol',1,'{}',0);
    INSERT INTO kol_deliverables(id,collab_id,seq,kind,created_at,updated_at) VALUES (1,1,1,'live',0,0);
    INSERT INTO video_tracks(id,collab_id,url,started_at,track_until,created_at) VALUES (1,1,'video',0,1,0);
    INSERT INTO video_samples(track_id,at,views) VALUES (1,0,120);
    INSERT INTO kol_samples(shop_id,id,creator_id,collab_id,status,sku_id,first_seen_at,status_changed_at,updated_at)
      VALUES (1,'a',1,1,'SHIPPED','S',0,0,0);
    INSERT INTO sku_costs(shop_id,sku_id,cost_minor,updated_at) VALUES (1,'S',12345,0);
    INSERT INTO kol_conversations(shop_id,id,creator_id,synced_at) VALUES (1,'c',1,0);
    INSERT INTO kol_messages(shop_id,conversation_id,message_id,type,content) VALUES (1,'c','m','TEXT','报价 "Rp"');
    INSERT INTO outreach_batches(id,shop_id,kind,name,created_by,created_at) VALUES (1,1,'invite','批次',1,0);
    INSERT INTO outreach_items(batch_id,open_id,handle,status) VALUES (1,'1','demo','sent');
    INSERT INTO settings VALUES ('test','opaque-ciphertext',1,0);
    INSERT INTO api_clients(name,key_hash,created_at) VALUES ('demo','hash',0);
    INSERT INTO order_items(shop_id,order_id,line_id) VALUES (1,'1','a');
    INSERT INTO affiliate_orders(shop_id,order_id,sku_id,synced_at) VALUES (1,'1','S',0);
    INSERT INTO ai_calls(at,task,provider,model,data_class,status) VALUES (0,'review','demo','demo','sensitive','ok');
    INSERT INTO audit_log(at,actor_type,action) VALUES (0,'system','test');
    INSERT INTO creator_radar(day,watch,open_id,handle,rank) VALUES ('2026-12-16','demo','1','demo',1);
    INSERT INTO kol_ai_checks(version_id,collab_id,kind,status,created_at,updated_at) VALUES (1,1,'draft','skipped',0,0);
    INSERT INTO kol_changes(collab_id,kind,reason,created_at) VALUES (1,'quote','test',0);
    INSERT INTO kol_events(collab_id,at,kind) VALUES (1,0,'create');
    INSERT INTO kol_issues(collab_id,category,text,created_at) VALUES (1,'sample','demo',0);
    INSERT INTO kol_ratings(collab_id,user_id,role,cooperation,quality,punctuality,rehire,created_at) VALUES (1,1,'bd',5,5,5,'yes',0);
    INSERT INTO kol_scores(creator_id,created_at) VALUES (1,0);
    INSERT INTO kol_sample_plans(collab_id,items,created_at,updated_at) VALUES (1,'demo',0,0);
    INSERT INTO outreach_templates(shop_id,kind,name,filters_json,params_json,created_by,created_at,updated_at)
      VALUES (1,'invite','draft','{}','{}',1,0,0);
    INSERT INTO after_sales(shop_id,kind,id,order_id,synced_at) VALUES (1,'return','demo','1',0);
    INSERT INTO clips(source,asset_id,created_at,updated_at) VALUES ('kol',1,0,0);
    UPDATE video_tracks SET video_id='v' WHERE id=1;
    INSERT INTO creator_videos(shop_id,video_id,kind,source,creator_id,collab_id,track_id,first_seen,updated_at)
      VALUES (1,'v','kol','analytics',1,1,1,0,0);
    INSERT INTO video_stats(video_id,track_id,updated_at) VALUES ('v',1,0);
    INSERT INTO video_stat_days(video_id,day,updated_at) VALUES ('v','2026-12-16',0);
  `);
  if (orders) db.exec(`
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<5001)
      INSERT INTO orders(shop_id,order_id,synced_at) SELECT 1, CAST(i AS TEXT),0 FROM n;
  `);
  for (const k of ['kol/1/contract','kol/1/invoice','kol/1/proof','kol/1/draft','assets/big/demo']) files.set(k, Buffer.from('demo'));
}

const otherFiles = [
  'kol/team/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg',
  'media/big/1/demo', 'thumbs/own-1.jpg', 'cuts/1/first', 'cuts/big/1/current', 'kb/1/demo',
  'img/aaaaaaaaaaaaaaaaaaaaaaaa.jpg', 'img/bbbbbbbbbbbbbbbbbbbbbbbb.jpg',
];

function seedOtherModules({ db, files }: ReturnType<typeof setup>) {
  db.exec(`
    INSERT INTO archive_parts(kind,digest,month,track,first_at,last_at,records,manifest,verified_at)
      VALUES ('webhook_events','fixture','2026-12',0,1796388000,1796388200,2,'{"version":1,"rows":2}',1796580000);
    INSERT INTO video_archive_state(track_id,video_id,version,stage,attempted) VALUES(1,'v','fixture','reading',1);
    INSERT INTO order_days VALUES(1,'2026-01-01',1,200,'IDR',1,200,1,0,0,0,1,1,0,0,0,'[]','[]','[]');
    INSERT INTO shop_audience_weeks(shop_id,week_start,checked_at,checks_json,portrait_json,customers,customers_at)
      VALUES(1,'2026-12-06',2,'{"pixels":{"status":"ok","count":1}}',
        '{"region":{"at":1,"rows":[{"label":"Test","pct":4.75}]}}',15,1);
    INSERT INTO sku_days VALUES(1,'2026-01-01','s','name','p','pid','seller',1,200,'IDR',0,0,0,1,0);
    INSERT INTO product_days VALUES(1,'2026-01-01','pid','p',1,1,200,1,0,0);
    INSERT INTO ai_months VALUES ('2026-01','review','demo','fixture','ok',10,1000,500);
    INSERT INTO shop_credentials(shop_id,access_token_enc,access_expires_at,refresh_token_enc,refresh_expires_at,refreshed_at)
      VALUES (1,'opaque-a',1,'opaque-r',2,0);
    INSERT INTO products(shop_id,product_id,synced_at,images_json)
      VALUES (1,'P',0,'[{"k":"aaaaaaaaaaaaaaaaaaaaaaaa","w":640,"h":480}]'),(1,'P2',0,'[]');
    INSERT INTO product_skus(shop_id,product_id,sku_id,stock,synced_at,image_k)
      VALUES (1,'P','S',17,0,'bbbbbbbbbbbbbbbbbbbbbbbb'),(1,'P','S2',1,0,'aaaaaaaaaaaaaaaaaaaaaaaa');
    INSERT INTO product_changes(shop_id,product_id,kind,before_json,after_json,created_by,created_at)
      VALUES (1,'P','stock','{"stock":7}','{"stock":17}',1,0);
    INSERT INTO product_perf_days(shop_id,product_id,day,visitors,updated_at) VALUES (1,'P','2026-12-16',32,0);
    INSERT INTO after_sale_items(shop_id,kind,id,line_id,refund_minor) VALUES (1,'return','demo','a',12345);
    INSERT INTO tickets(shop_id,kind,order_id,assignee,note,created_at,updated_at) VALUES (1,'after_sale','1',1,'待核实',0,0);
    INSERT INTO fin_statements(shop_id,statement_id,statement_time,day,settlement_minor,synced_at)
      VALUES (1,'s',0,'2026-12-16',-12345,0);
    INSERT INTO fin_transactions(shop_id,tx_id,statement_id,order_id,settlement_minor,amounts_json,synced_at)
      VALUES (1,'tx','s','1',-12345,'{"refund_amount":-12345}',0);
    INSERT INTO ad_spend_manual(shop_id,kind,from_day,to_day,currency,amount_minor,created_at)
      VALUES (1,'day','2026-12-16','2026-12-16','IDR',98765,0);
    INSERT INTO ads_upload_days(shop_id,day,cost_minor,currency,updated_at) VALUES (1,'2026-12-16',544,'IDR',0);
    INSERT INTO ads_stores(store_id,advertiser_id,shop_id,updated_at) VALUES ('store','adv',1,0);
    INSERT INTO ads_campaigns(campaign_id,advertiser_id,store_id,updated_at) VALUES ('cmp','adv','store',0);
    INSERT INTO ads_days(advertiser_id,source,store_id,campaign_id,day,cost_minor,updated_at)
      VALUES ('adv','api','store','cmp','2026-12-16',765,0);
    INSERT INTO live_slots(shop_id,start_time,end_time,host_user,created_by,created_at) VALUES (1,1,2,1,1,0);
    INSERT INTO own_lives(shop_id,live_id,start_time,updated_at) VALUES (1,'live',1,0);
    INSERT INTO own_videos(shop_id,video_id,account_type,claimed_by,first_seen,updated_at) VALUES (1,'own','OFFICIAL',1,0,0);
    INSERT INTO own_video_days(shop_id,video_id,day,views) VALUES (1,'own','2026-12-16',990);
    INSERT INTO media_assets(id,shop_id,name,r2_key,size,uploaded_by,created_at,deleted_at)
      VALUES (1,1,'原片','media/big/1/demo',4,1,0,NULL),(2,1,'已移除','media/1/gone',7,1,0,1);
    INSERT INTO footage_meta(source,asset_id,thumb_key,updated_at) VALUES ('own',1,'thumbs/own-1.jpg',0);
    INSERT INTO clips(id,source,asset_id,created_at,updated_at) VALUES (2,'own',1,0,0);
    INSERT INTO footage_analysis_batches(owner_id,batch_key,request_json,created_at) VALUES(1,'backup-fixture','[]',1);
    INSERT INTO footage_analysis_jobs(id,batch_key,owner_id,source,asset_id,shop_id,pipeline_version,state,duration_ms,transcript_json,created_at,updated_at)
      VALUES(1,'backup-fixture',1,'own',1,1,'v1','succeeded',60000,'[{"id":"t1","startMs":1000,"endMs":3000,"text":"Wangi bunga"}]',1,1);
    INSERT INTO footage_analysis_segments(job_id,ordinal,source,asset_id,shop_id,kind,purpose,audio_start_ms,audio_end_ms,quote,transcript_ids,review_state,reviewed_by,linked_clip,created_at,updated_at)
      VALUES(1,0,'own',1,1,'audio','scent',1000,3000,'Wangi bunga','["t1"]','confirmed',1,2,1,1);
    INSERT INTO cuts(id,shop_id,title,editor_id,version,r2_key,size,duration,created_at,updated_at)
      VALUES (1,1,'混剪',1,2,'cuts/big/1/current',4,12.5,0,0);
    INSERT INTO cut_versions(cut_id,version,r2_key,duration,created_at)
      VALUES (1,1,'cuts/1/first',15,0),(1,2,'cuts/big/1/current',12.5,1);
    INSERT INTO cut_assets(cut_id,source,asset_id) VALUES (1,'kol',1),(1,'own',1);
    INSERT INTO cut_clips(cut_id,clip_id,added_at) VALUES (1,1,0),(1,2,0);
    INSERT INTO cut_posts(id,cut_id,shop_id,video_id,created_at,updated_at) VALUES (1,1,1,'own',0,0);
    INSERT INTO post_metrics(post_id,win,views,source,updated_at) VALUES (1,'d7',990,'auto',0);
    INSERT INTO video_tracks(id,source,kind,url,video_id,started_at,track_until,created_at)
      VALUES (2,'monitor','own','own','own',0,1,0);
    INSERT INTO video_project_products(project,shop_id,product_id,added_at) VALUES ('主推',1,'P',0);
    INSERT INTO creator_videos(shop_id,video_id,kind,source,track_id,first_seen,updated_at)
      VALUES (1,'own','own','analytics',2,0,0);
    INSERT INTO video_samples(track_id,at,views) VALUES (2,0,990);
    INSERT INTO video_stats(video_id,track_id,cut_id,updated_at) VALUES ('own',2,1,0);
    INSERT INTO video_stat_days(video_id,day,updated_at) VALUES ('own','2026-12-16',0);
    INSERT INTO video_hot(video_id,track_id,level,updated_at) VALUES ('own',2,'rising',0);
    INSERT INTO kb_items(id,kind,title,body,created_by,updated_by,created_at,updated_at)
      VALUES (1,'script','话术','第一行
第二行',1,1,0,0);
    INSERT INTO kb_versions(item_id,version,title,body,edited_by,edited_at) VALUES (1,1,'话术','初版',1,0);
    INSERT INTO kb_files(item_id,r2_key,name,mime,size,uploaded_by,uploaded_at) VALUES (1,'kb/1/demo','文档','text/plain',4,1,0);
    INSERT INTO kb_drafts(user_id,key,body,at) VALUES (1,'script:1','未发布',0);
  `);
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='kol_creator_accounts'").get()) {
    db.exec("INSERT INTO kol_creator_accounts(shop_id,creator_id,open_id,handle,verified_at,source) VALUES(1,1,'acct','demo',1,'market')");
  }
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='kol_followups'").get()) {
    db.exec(`INSERT INTO kol_followups(id,shop_id,creator_id,handle,created_at,updated_at) VALUES(1,1,1,'demo',1,1);
      INSERT INTO kol_touchpoints(followup_id,user_id,at,kind,summary) VALUES(1,1,2,'note','跟进摘要')`);
  }
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='kol_intake'").get()) {
    db.exec(`INSERT INTO kol_intake(shop_id,project_id,document,as_of,handle,format,gross,paid,unpaid,remaining,created_by,created_at,
      collab_id,verified_by,verified_at,comparison)
      VALUES(1,1,'REF-1','2025-01-01','demo','video',100,0,100,1,1,1,1,1,2,'{"deal":1}')`);
  }
  db.exec(`INSERT INTO video_recovery(shop_id,video_id,purpose,status,source,checked_at,next_at,detail,list_checked_at,list_next_at,list_result,fulfillment_check)
    VALUES(1,'779999999999','account','unavailable','public',10,11,'unlisted',12,13,'unnamed','{"seen":[],"state":"absent","at":12,"next":13}');
    INSERT INTO video_recovery(shop_id,video_id,purpose,status,source,checked_at,next_at,shop_checked_at,shop_next_at,shop_result,shop_snapshot)
    VALUES(1,'779999999998','metrics','unavailable','public',10,11,12,13,'complete','{"views":11,"likes":0,"comments":2,"shares":1}');
    INSERT INTO kol_partner_book(shop_id,handle,orders,last_paid,qualified_at) VALUES(1,'demo',5,10,11);
    INSERT INTO kol_natural_book(shop_id,handle,orders,recent_orders,first_paid,last_paid,qualified_at,active)
      VALUES(1,'organic',8,5,4,10,12,1);
    INSERT INTO kol_sample_whatsapp(shop_id,sample_id,state,phone_enc,updated_by,updated_at,revision)
    VALUES(1,'a','reached','opaque-test-record',1,1,'rev');
    INSERT INTO users(id,username,display_name,pw_hash,role,created_at,updated_at) VALUES (2,'boss','主管','hash','supervisor',0,0);
    INSERT INTO kol_team_threads(id,shop_id,kind,ref,created_by,created_at) VALUES(1,1,'deal','1',1,1);
    INSERT INTO kol_team_messages(id,thread_id,actor_id,at,nonce,body,image_key,size,image_hash)
      VALUES(1,1,1,1,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','picture','kol/team/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg',
      4,'2a97516c354b68848cdbd8f54a226a0a55b21ed138e207ad6c5cbb9c00aa5aea');
    INSERT INTO kol_team_messages(id,thread_id,actor_id,at,nonce,body,reply_id)
      VALUES(2,1,2,2,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','team reply',1);
    INSERT INTO kol_team_reads(message_id,user_id,at) VALUES(1,2,2);
    INSERT INTO kol_sample_care_events(id,shop_id,sample_id,received_at,prev_id,kind,at,actor_id,owner_id)
      VALUES(1,1,'a',1,0,'assign',2,1,1);
    INSERT INTO kol_sample_care_events(id,shop_id,sample_id,received_at,prev_id,kind,at,actor_id,owner_id,channel,outcome,summary)
      VALUES(3,1,'a',1,1,'follow',3,1,1,'tiktok','contacted','sample follow-up');
    INSERT INTO kol_sample_records(id,shop_id,sample_id,kind,at,user_id,status,summary)
    VALUES(1,1,'a','note',2,1,'SHIPPED','demo');
    INSERT INTO kol_sample_records(id,shop_id,sample_id,kind,at,user_id,status,summary,target_id)
    VALUES(2,1,'a','retract',3,1,'SHIPPED','correct',1)`);
  for (const key of otherFiles) files.set(key, Buffer.from('demo'));
}

test('每张迁移表都有明确备份或排除策略，恢复顺序满足外键依赖', async () => {
  const db = schemaDb();
  const names = await backupTables(d1(db));
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  const excluded = [
    'sessions', 'oauth_states', 'lark_bot_ctx', 'lark_bot_events', // 临时会话、授权和去重
    'kol_team_counts', // 按会话恢复消息和回执时由触发器重建，本身不存权限或消息
    'translations', 'api_cache', 'kol_avatar_cache', 'tts_usage', // 可重建缓存、临时图片地址与短期用量
    'sync_cursors', 'sync_runs', 'webhook_events', 'video_monitor_runs', 'video_monitor_conflicts', // 运行状态及日志
    'summary_queue', 'summary_checks', 'report_versions', // 恢复后从原始明细重建，重做连续七晚核对
    'retention_runs', 'storage_snapshots', // 每次清理和容量统计，不含业务数据
    'raw_objects', // 原始响应的索引随原件走独立的 180 天保留策略
  ];
  assert.deepEqual(names.slice(0, original.length), original);
  assert.deepEqual([...names, ...excluded].sort(), tables.map((t: any) => t.name).sort());
  for (const [i, table] of names.entries()) {
    for (const fk of db.prepare(`PRAGMA foreign_key_list(${table})`).all()) {
      // 同表引用也必须按备份的 rowid 升序可恢复。只允许有向前约束的指定父记录。
      if (fk.table===table && ['kol_versions.parent_script','kol_versions.brief_ref','kol_versions.revised_from',
        'kol_deliverables.makeup_for','kol_sample_records.target_id','kol_team_messages.reply_id'].includes(table+'.'+fk.from)) {
        assert.equal(fk.to,'id');
        const ddl=db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?").get(table).sql.toLowerCase().replace(/\s/g,'');
        assert.ok(ddl.includes('idintegerprimarykey'));
        assert.ok(ddl.includes('check('+fk.from+'isnullor'+fk.from+'<id)'));
        continue;
      }
      assert.ok(names.slice(0, i).includes(fk.table), table + ' 依赖 ' + fk.table);
    }
  }
});

test('原 11 张表及所有业务板块可按清单恢复到全新隔离库，保留外键、金额和附件引用', async () => {
  const fixture = setup();
  seed(fixture);
  seedOtherModules(fixture);
  const { db, env, files } = fixture;
  const key=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  const number='6281200003456';
  db.prepare("UPDATE kol_sample_whatsapp SET phone_enc=? WHERE sample_id='a'").run(await encryptString(key,number));
  if (db.prepare("SELECT 1 FROM pragma_table_info('kol_versions') WHERE name='parent_script'").get()) {
    db.exec(`INSERT INTO kol_versions(id,collab_id,kind,version,status,created_at) VALUES(2,1,'script',1,'approved',2);
      INSERT INTO kol_versions(id,collab_id,kind,version,parent_script,created_at) VALUES(3,1,'draft',2,2,3)`);
  }
  if (db.prepare("SELECT 1 FROM pragma_table_info('kol_versions') WHERE name='brief_ref'").get()) {
    db.exec(`INSERT INTO kol_versions(id,collab_id,kind,version,status,created_at,delivery_seq,round_no,
       brief_ref,revised_from,parent_script,exchange,feedback) VALUES
       (4,1,'brief',1,'approved',4,NULL,NULL,NULL,NULL,NULL,'{"products":["911111111"]}',NULL),
       (5,1,'script',2,'approved',5,1,1,4,NULL,NULL,'{"via":"email"}',NULL),
       (6,1,'draft',3,'rejected',6,1,1,4,NULL,5,'{"via":"other"}','{"reply":"已收到"}'),
       (7,1,'draft',4,'approved',7,1,2,4,6,5,'{"resolution":"已修改"}',NULL)`);
  }
  if (db.prepare("SELECT 1 FROM pragma_table_info('kol_deliverables') WHERE name='makeup_for'").get()) {
    db.exec("INSERT INTO kol_deliverables(id,collab_id,seq,kind,makeup_for,created_at,updated_at) VALUES(2,1,2,'live',1,1,1)");
  }
  const changes = db.prepare('SELECT total_changes() AS n').get().n;
  await dailyBackup(env, at);
  assert.equal(db.prepare('SELECT total_changes() AS n').get().n, changes);
  assert.ok(files.has(root + 'orders.001.ndjson'));
  const m = JSON.parse(files.get(manifest)!.toString());
  assert.equal(m.attachments, 5 + otherFiles.length);
  assert.deepEqual(m.tables.map((t: any) => t.table), await backupTables(env.DB));
  const restored = schemaDb();
  // 只清除这个新建的内存库中由迁移预置的两组默认记录。
  restored.exec('PRAGMA foreign_keys=ON; DELETE FROM ai_routes; DELETE FROM settings');
  for (const { table, rows, parts } of m.tables) {
    assert.ok(rows > 0, table);
    let n = 0;
    for (const p of parts) {
      const b = files.get(p.key)!;
      assert.equal(b.length, p.bytes);
      assert.equal(digest(b), p.sha256);
      const lines = b.toString().split('\n');
      assert.equal(lines.length, p.rows);
      const fields = Object.keys(JSON.parse(lines[0]));
      const insert = restored.prepare(`INSERT INTO ${table} (${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`);
      for (const line of lines) insert.run(...Object.values(JSON.parse(line)));
      n += lines.length;
    }
    assert.equal(n, rows);
    const sql = `SELECT * FROM ${table} ORDER BY rowid`;
    assert.deepEqual(restored.prepare(sql).all(), db.prepare(sql).all(), table);
  }
  assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(restored.prepare("SELECT json_extract(portrait_json,'$.region.rows[0].pct') pct FROM shop_audience_weeks WHERE shop_id=1 AND week_start='2026-12-06'").get().pct,4.75);
  assert.equal(restored.prepare("SELECT summary FROM kol_sample_care_events WHERE prev_id=1").get().summary,'sample follow-up');
  const counters='SELECT * FROM kol_team_counts ORDER BY thread_id,viewer_id';
  assert.deepEqual(restored.prepare(counters).all(),db.prepare(counters).all());
  assert.equal(restored.prepare('SELECT user_id FROM kol_team_reads WHERE message_id=1').get().user_id,2);
  assert.equal(restored.prepare('SELECT body FROM kol_team_messages WHERE reply_id=1').get().body,'team reply');
  assert.equal(files.get(restored.prepare("SELECT image_key FROM kol_team_messages WHERE id=1").get().image_key)?.toString(),'demo');
  const enc=restored.prepare("SELECT phone_enc FROM kol_sample_whatsapp WHERE sample_id='a'").get().phone_enc;
  assert.equal(await decryptString(key,enc),number);
  assert.ok(![...files.values()].some(buf=>buf.includes(number)));
  const progress='SELECT * FROM kol_sample_progress_cache ORDER BY shop_id,sample_id';
  assert.deepEqual(restored.prepare(progress).all(),db.prepare(progress).all());
  assert.equal(restored.prepare("SELECT SUM(amount_minor) AS paid FROM kol_payments WHERE status='paid'").get().paid, 40000000);
  assert.equal(files.get(restored.prepare('SELECT proof_key FROM kol_payments WHERE seq=1').get().proof_key)?.toString(), 'demo');
  assert.equal(restored.prepare('SELECT SUM(settlement_minor) AS n FROM fin_transactions').get().n, -12345);
  assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM cut_clips JOIN clips ON clips.id=clip_id').get().n, 2);
  assert.equal(restored.prepare('SELECT deleted_at FROM media_assets WHERE id=2').get().deleted_at, 1);
  assert.equal(files.get(restored.prepare('SELECT r2_key FROM kb_files').get().r2_key)?.toString(), 'demo');
  assert.equal(restored.prepare('SELECT quote FROM footage_analysis_segments WHERE linked_clip=2').get().quote,'Wangi bunga');
  assert.equal(JSON.parse(restored.prepare('SELECT transcript_json FROM footage_analysis_jobs WHERE id=1').get().transcript_json)[0].endMs,3000);
});

test('自营素材、成片各版本、知识库、商品和 SKU 原图缺失时告警，保留上次备份且不外发文件名', async t => {
  const fixture = setup();
  seed(fixture, false);
  seedOtherModules(fixture);
  const { db, env, files } = fixture;
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/private',0,0)");
  const log = t.mock.method(console, 'error', () => {});
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({code: 0}));
  await dailyBackup(env, at);
  const prior = files.get(manifest);
  files.set(old, Buffer.from('expired'));
  for (const key of otherFiles) {
    files.delete(key);
    await assert.rejects(dailyBackup(env, at), /附件/);
    files.set(key, Buffer.from('demo'));
  }
  // cut_versions 引用同一个文件但没有大小，不能抹掉 cuts 中已知的大小。
  for (const key of ['media/big/1/demo', 'cuts/big/1/current', 'kb/1/demo']) {
    files.set(key, Buffer.from('wrong'));
    await assert.rejects(dailyBackup(env, at), /附件/);
    files.set(key, Buffer.from('demo'));
  }
  assert.equal(send.mock.callCount(), otherFiles.length + 3);
  const messages = JSON.stringify([...send.mock.calls.map(c => c.arguments[1]!.body), ...log.mock.calls.map(c => c.arguments)]);
  for (const table of ['media_assets', 'footage_meta', 'cuts', 'cut_versions', 'kb_files', 'products', 'product_skus'])
    assert.ok(messages.includes(table), table);
  for (const key of [...otherFiles,'opaque-a','opaque-r','example.invalid']) assert.ok(!messages.includes(key));
  assert.equal(files.get(manifest), prior);
  assert.ok(files.has(old));
});

test('同日多轮分片各自完整，混用两轮分片时独立巡检仍须告警', async t => {
  const { db, env, files } = setup();
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/test',0,0)");
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({code: 0}));
  t.mock.method(console, 'error', () => {});
  await dailyBackup(env, at);
  const first = JSON.parse(files.get(manifest)!.toString());
  db.exec("UPDATE settings SET updated_at = 1");
  await dailyBackup(env, at + 1);
  await checkBackup(env, at + 32 * 60);
  assert.equal(send.mock.callCount(), 0);
  const mixed = JSON.parse(files.get(manifest)!.toString());
  const i = BACKUP_TABLES.indexOf('settings');
  mixed.tables[i] = first.tables[i];
  files.set(manifest, Buffer.from(JSON.stringify(mixed)));
  await checkBackup(env, at + 32 * 60);
  assert.equal(send.mock.callCount(), 1);
});

test('同日重跑失败不覆盖已有清单和分片，不清理过期副本，不泄露原始异常', async t => {
  const { env, files, db } = setup();
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/private',0,0)");
  await dailyBackup(env, at);
  const prior = files.get(manifest);
  const part = files.get(root + 'settings.000.ndjson');
  files.set(old, Buffer.from('old'));
  db.exec("UPDATE settings SET value = 'demo@example.invalid' WHERE key != 'lark_webhook'");
  const put = env.RAW.put;
  const log = t.mock.method(console, 'error', () => {});
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({code: 0}));
  env.RAW.put = async (...args: any[]) => {
    if (args[0].includes('settings.')) throw new Error('demo@example.invalid private');
    return put(...args);
  };
  await assert.rejects(dailyBackup(env, at), /settings/);
  assert.equal(send.mock.callCount(), 1);
  const payload = String(send.mock.calls[0].arguments[1]!.body);
  assert.match(payload, /settings/);
  assert.doesNotMatch(payload + JSON.stringify(log.mock.calls.map(c => c.arguments)), /private|example.invalid/);
  assert.equal(files.get(manifest), prior);
  assert.equal(files.get(root + 'settings.000.ndjson'), part);
  assert.ok(files.has(old));
  env.RAW.put = put;
  await dailyBackup(env, at);
  assert.notDeepEqual(files.get(manifest), prior);
  assert.equal(files.get(root + 'settings.000.ndjson'), part);
  assert.ok(!files.has(old));
  const empty = JSON.parse(files.get(manifest)!.toString()).tables.find((t: any) => t.table === 'creators');
  assert.deepEqual(empty, {table: 'creators', rows: 0, parts: []});
});

test('文件大小或 SHA-256 回执不匹配时不发布清单，不清理旧备份', async t => {
  t.mock.method(console, 'error', () => {});
  for (const bad of [{size: 0}, {checksums: {sha256: new ArrayBuffer(32)}}, {checksums: {}}]) {
    const { env, files } = setup();
    files.set(old, Buffer.from('old'));
    const put = env.RAW.put;
    env.RAW.put = async (...args: any[]) => ({ ...await put(...args), ...bad });
    await assert.rejects(dailyBackup(env, at), /校验/);
    assert.ok(!files.has(manifest) && files.has(old));
  }
});

test('导出期间漏行或丢失末行会中止，新增更大 rowid 的行留给下一轮', async t => {
  t.mock.method(console, 'error', () => {});
  for (const remove of [false, true]) {
    const { env, files, db } = setup();
    db.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<251)
      INSERT INTO audit_log(at,actor_type,action) SELECT i,'system','test' FROM n`);
    const put = env.RAW.put;
    env.RAW.put = async (...args: any[]) => {
      if (args[0].endsWith('audit_log.000.ndjson')) {
        if (remove) db.exec('DELETE FROM audit_log WHERE id=251');
        db.exec("INSERT INTO audit_log(id,at,actor_type,action) VALUES(252,252,'system','later')");
      }
      return put(...args);
    };
    if (remove) {
      await assert.rejects(dailyBackup(env, at), /audit_log/);
      assert.ok(!files.has(manifest));
    } else {
      await dailyBackup(env, at);
      const m = JSON.parse(files.get(manifest)!.toString());
      assert.equal(m.tables.find((table: any) => table.table === 'audit_log').rows, 251);
    }
  }
});


test('合同、发票、凭证、初稿或原片缺失或大小不符，不把备份标为可恢复', async t => {
  const fixture = setup();
  seed(fixture, false);
  const { env, files, db } = fixture;
  db.exec("UPDATE kol_reviews SET contract_key='kol/1/old',signed_key='kol/1/signed-demo.pdf'");
  files.set('kol/1/signed-demo.pdf',Buffer.from('demo'));
  files.set('kol/1/old', Buffer.from('demo'));
  t.mock.method(console, 'error', () => {});
  const names = [...files.keys()];
  for (const name of names) {
    files.delete(name);
    await assert.rejects(dailyBackup(env, at), /附件/);
    assert.ok(!files.has(manifest));
    files.set(name, Buffer.from('demo'));
  }
  files.set('assets/big/demo', Buffer.from('wrong'));
  await assert.rejects(dailyBackup(env, at), /附件/);
  assert.ok(!files.has(manifest));
});

test('仅成功后清理超过 35 天的日期目录，目录和文件均可翻页', async () => {
  const { env, files } = setup();
  const keep = ['backup/2026-11-12/ok','backup/other/info','backup/2024-unrelated/doc','raw/x','kol/1/file'];
  for (const k of keep) files.set(k, Buffer.from('keep'));
  const expired = [old, ...Array.from({ length: 15 }, (_, i) => `backup/2025-01-0${1 + i % 3}/nested/${i}`)];
  for (const k of expired) files.set(k, Buffer.from('old'));
  await dailyBackup(env, at);
  for (const k of keep) assert.ok(files.has(k), k);
  for (const k of expired) assert.ok(!files.has(k), k);
});

test('独立巡检补报漏跑、损坏或缺片。告警 HTTP/业务失败要记录，且不写源库', async t => {
  const { env, files, db } = setup();
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/test',0,0)");
  const log = t.mock.method(console, 'error', () => {});
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({code: 0}));
  const check = () => checkBackup(env, at + 32 * 60);
  send.mock.mockImplementationOnce(async () => new Response(null, {status: 503}));
  send.mock.mockImplementationOnce(async () => Response.json({code: 123}), 1);
  await check();
  files.set(manifest, Buffer.from('{'));
  await check();
  assert.equal(log.mock.calls.filter(c => c.arguments[0] === '[backup:alert-failed]').length, 2);
  await dailyBackup(env, at);
  await check();
  assert.equal(send.mock.callCount(), 2);
  const m = JSON.parse(files.get(manifest)!.toString());
  const key = m.tables.find((t: any) => t.table === 'settings').parts[0].key;
  const b = files.get(key)!;
  files.set(key, Buffer.alloc(b.length));
  await check();
  files.delete(key);
  await check();
  assert.equal(send.mock.callCount(), 4);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'alert_last.%'").get().n, 0);
});

test('巡检通过与 Lark 接收分开留痕，拒收或无回执不记成功，日志不带敏感内容', async t => {
  const { env, files, db } = setup();
  const log = t.mock.method(console, 'log', () => {});
  const errors = t.mock.method(console, 'error', () => {});
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 0, msg: 'private' }));
  const check = () => checkBackup(env, at + 32 * 60);
  const day = '2026-12-17';
  await check(); // 未配置机器人，不能算接收成功
  assert.equal(send.mock.callCount(), 0);
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/private',0,0)");
  send.mock.mockImplementationOnce(async () => new Response(null, { status: 503 }), 0);
  send.mock.mockImplementationOnce(async () => Response.json({ code: 123, StatusCode: 0 }), 1);
  send.mock.mockImplementationOnce(async () => new Response('private'), 2);
  send.mock.mockImplementationOnce(async () => { throw new Error('private'); }, 3);
  for (let i = 0; i < 4; i++) await check();
  assert.equal(log.mock.callCount(), 0);
  assert.equal(errors.mock.calls.filter(c => c.arguments[0] === '[backup:alert-failed]').length, 5);
  await check(); // 告警已被 Lark 接受，巡检本身仍然失败
  assert.deepEqual(log.mock.calls.map(c => c.arguments), [['[backup:alert-accepted]', day]]);
  await dailyBackup(env, at);
  log.mock.resetCalls();
  await check();
  assert.deepEqual(log.mock.calls.map(c => c.arguments), [['[backup:check-ok]', day]]);
  assert.equal(send.mock.callCount(), 5);
  files.delete(manifest);
  send.mock.mockImplementationOnce(async () => Response.json({ StatusCode: 0 }), 5);
  await check();
  assert.deepEqual(log.mock.calls.map(c => c.arguments), [
    ['[backup:check-ok]', day], ['[backup:alert-accepted]', day],
  ]);
  assert.doesNotMatch(JSON.stringify(errors.mock.calls.map(c => c.arguments)), /private|example\.invalid/);
});

test('导出期间新增的达人和合作一起留到下一轮，避免先导完父表再写入孤立的子记录', async () => {
  const fixture = setup();
  seed(fixture, false);
  const { db, env, files } = fixture;
  const put = env.RAW.put;
  env.RAW.put = async (...args: any[]) => {
    if (args[0].endsWith('/creators.000.ndjson')) {
      db.exec(`INSERT INTO creators(id,handle,created_at,updated_at) VALUES (2,'later',1,1);
        INSERT INTO kol_collabs(id,creator_id,shop_id,created_at,updated_at) VALUES (2,2,1,1,1)`);
    }
    return put(...args);
  };
  await dailyBackup(env, at);
  const m = JSON.parse(files.get(manifest)!.toString());
  for (const table of ['creators', 'kol_collabs']) {
    assert.equal(m.tables.find((t: any) => t.table === table).rows, 1);
  }
});

test('D1 导出失败与 Lark 网络异常只记录脱敏阶段，原来的业务告警仍按一小时去重', async t => {
  const { db, env, files } = setup();
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/private',0,0)");
  const log = t.mock.method(console, 'error', () => {});
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({StatusCode: 0}));
  send.mock.mockImplementationOnce(async () => { throw new Error('private webhook'); });
  t.mock.method(env.DB, 'batch', async () => { throw new Error('private DB'); });
  files.set(old, Buffer.from('old'));
  await assert.rejects(dailyBackup(env, at), /记录数/);
  assert.ok(files.has(old) && !files.has(manifest));
  assert.doesNotMatch(JSON.stringify(log.mock.calls.map(c => c.arguments)), /private/);
  await checkBackup(env, at + 32 * 60);
  assert.equal(send.mock.callCount(), 2);
  await alert(env, 'demo', '普通业务提醒');
  await alert(env, 'demo', '普通业务提醒');
  assert.equal(send.mock.callCount(), 3);
  assert.match(String(send.mock.calls[2].arguments[1]!.body), /普通业务提醒/);
});

test('凭证已替换，事件里留存的原件仍参与备份校验', async t => {
  const fixture = setup();
  seed(fixture, false);
  const { db,files,env } = fixture;
  t.mock.method(console, 'error', () => {});
  if (!db.prepare("SELECT 1 FROM pragma_table_info('kol_events') WHERE name='proof_key'").get())
    db.exec('ALTER TABLE kol_events ADD COLUMN proof_key TEXT');
  if (!db.prepare("SELECT 1 FROM pragma_table_info('kol_events') WHERE name='settlement_key'").get())
    db.exec('ALTER TABLE kol_events ADD COLUMN settlement_key TEXT');
  const key = 'kol/1/proof-v1', extra = 'kol/1/adjustment-1';
  db.prepare("INSERT INTO kol_events(collab_id,at,kind,proof_key) VALUES(1,0,'proof_return',?)").run(key);
  await assert.rejects(dailyBackup(env,at), /kol_events/);
  assert.ok(!files.has(manifest));
  files.set(key,Buffer.from('old'));
  db.prepare("UPDATE kol_events SET settlement_key=? WHERE kind='create'").run(extra);
  await assert.rejects(dailyBackup(env,at), /kol_events/);
  files.set(extra,Buffer.from('extra'));
  await dailyBackup(env,at);
  const m = JSON.parse(files.get(manifest)!.toString());
  assert.equal(m.attachments,7);
  const part = m.tables.find((t:any) => t.table==='kol_events').parts[0];
  assert.equal(JSON.parse(files.get(part.key)!.toString().split('\n').at(-1)!).proof_key,key);
});

test('分阶段增加达人身份和跟进表，启用后缺其中一张也不能发布缩减过的清单', async t => {
  t.mock.method(console,'error',()=>{});
  for (const [table, parent, column] of [['kol_creator_accounts','creators','identity_revision'],['kol_touchpoints','kol_conversations','follow_revision']]) {
    const {db,env,files} = setup();
    if (db.prepare('SELECT 1 FROM sqlite_schema WHERE name=?').get(table))
      db.exec(`ALTER TABLE ${table} RENAME TO hidden_table`);
    else db.exec(`ALTER TABLE ${parent} ADD COLUMN ${column} INTEGER`);
    await assert.rejects(dailyBackup(env,at),/读取各表记录数失败/);
    assert.equal(files.has(manifest),false);
  }
});

test('历史未结清单与核对汇总必须同时存在，否则告警并保留上次成功清单', async t => {
  t.mock.method(console,'error',()=>{});
  for (const loseView of [true,false]) {
    const {db,env,files}=setup();
    await dailyBackup(env,at);
    const last=files.get(manifest);
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='kol_intake'").get())
      db.exec(loseView?'DROP VIEW kol_intake_totals':'ALTER TABLE kol_intake RENAME TO hidden');
    else db.exec(loseView?'CREATE TABLE kol_intake(id INTEGER)':'CREATE VIEW kol_intake_totals AS SELECT * FROM kol_intake');
    await assert.rejects(dailyBackup(env,at),/读取各表记录数失败/);
    assert.deepEqual(files.get(manifest),last);
  }
});

test('审批、付款或事件在导出中变化时不发布混合清单，保留已验证副本并告警', async t => {
  const f = setup();
  seed(f, false);
  const { env, db, files } = f;
  db.exec(`INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/test',0,0);
    UPDATE kol_changes SET status='rejected' WHERE collab_id=1 AND kind='quote';
    UPDATE kol_collabs SET accepted_at=1 WHERE id=1;
    UPDATE kol_deliverables SET status='accepted',accepted_at=1 WHERE collab_id=1;
    UPDATE kol_payments SET status='pending_approval' WHERE seq=2;
    INSERT INTO kol_approvals(collab_id,step,ref_id,role,status,created_at) VALUES(1,'payment',2,'supervisor','pending',0);`);
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({code:0}));
  const log = t.mock.method(console, 'error', () => {});
  await dailyBackup(env, at);
  const prior = files.get(manifest);
  files.set(old, Buffer.from('keep'));
  const put = env.RAW.put;
  for (const [hook, write] of [
    ['kol_approvals', `BEGIN;
      UPDATE kol_approvals SET status='approved',decided_at=1 WHERE step='payment';
      UPDATE kol_payments SET status='approved' WHERE seq=2;
      INSERT INTO kol_events(collab_id,at,kind,text) VALUES(1,1,'approval','private');
      COMMIT;`],
    ['kol_payments', 'UPDATE kol_payments SET amount_minor=amount_minor+1 WHERE seq=2'],
    ['users', "INSERT INTO kol_events(collab_id,at,kind,text) VALUES(1,2,'payment','private')"],
  ]) {
    env.RAW.put = async (...args:any[]) => {
      const result = await put(...args);
      if (args[0].endsWith('/'+hook+'.000.ndjson')) db.exec(write);
      return result;
    };
    await assert.rejects(dailyBackup(env, at), /一致性/);
    assert.equal(files.get(manifest), prior);
    assert.ok(files.has(old));
  }
  assert.equal(send.mock.callCount(),3);
  assert.doesNotMatch(JSON.stringify([send.mock.calls.map(x=>x.arguments[1]?.body), log.mock.calls.map(x=>x.arguments)]), /private|example.invalid/);
  env.RAW.put = put;
  await dailyBackup(env, at);
  const m = JSON.parse(files.get(manifest)!.toString());
  const rows = (table:string) => files.get(m.tables.find((r:any)=>r.table===table).parts[0].key)!.toString().split('\n').map(line=>JSON.parse(line));
  assert.equal(rows('kol_approvals').at(-1).status,'approved');
  assert.equal(rows('kol_payments').at(-1).status,'approved');
  assert.equal(rows('kol_events').length,3);
  db.exec("UPDATE kol_payments SET status='pending_approval' WHERE seq=2");
  await assert.rejects(dailyBackup(env, at), /一致性/);
  assert.deepEqual(JSON.parse(files.get(manifest)!.toString()), m);
});

test('独立巡检从当日分片复核原件，发现备份后丢件或同大小替换，不依赖当前业务行', async t => {
  const f = setup();
  seed(f,false);
  const {env, db, files} = f;
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/test',0,0)");
  const send = t.mock.method(globalThis,'fetch',async()=>Response.json({code:0}));
  const log = t.mock.method(console,'error',()=>{});
  await dailyBackup(env,at);
  const prior = files.get(manifest);
  const k = 'kol/1/contract';
  const original = files.get(k)!;
  db.exec("UPDATE kol_collabs SET contract_key=NULL; UPDATE kol_reviews SET contract_key='kol/1/invoice'");
  await checkBackup(env,at);
  assert.equal(send.mock.callCount(),0);
  files.set(k,Buffer.alloc(original.length));
  await checkBackup(env,at);
  assert.equal(send.mock.callCount(),1);
  files.delete(k);
  await checkBackup(env,at);
  assert.equal(send.mock.callCount(),2);
  files.set(k,original);
  await checkBackup(env,at);
  assert.equal(send.mock.callCount(),2);
  assert.equal(files.get(manifest),prior);
  assert.doesNotMatch(JSON.stringify([send.mock.calls.map(r=>r.arguments[1]?.body),log.mock.calls.map(r=>r.arguments)]), /kol\/1|example.invalid/);
  const legacy = JSON.parse(prior!.toString());
  delete legacy.attachmentDigest;
  files.set(manifest,Buffer.from(JSON.stringify(legacy)));
  await checkBackup(env,at);
  assert.equal(send.mock.callCount(),2);
  files.delete(k);
  await checkBackup(env,at);
  assert.equal(send.mock.callCount(),3);
});

test('缺寄样档案、进度表、视频补采记录、联系密文表、视图或维护触发器均告警，保留之前清单',async t=>{
  t.mock.method(console,'error',()=>{});
  const send=t.mock.method(globalThis,'fetch',async()=>Response.json({code:0}));
  const failures=['DROP TRIGGER kol_sample_record_state','DROP VIEW kol_sample_progress','DROP VIEW kol_sample_assignment',
      'DROP TRIGGER kol_team_on_read','DROP TRIGGER kol_team_on_message','DROP TABLE kol_team_counts',
      'DROP TABLE kol_team_reads','DROP TRIGGER kol_team_message_check','DROP TABLE kol_team_messages','DROP TABLE kol_team_threads',
      'DROP TABLE kol_sample_care_events','DROP VIEW kol_care_receipts','DROP TRIGGER kol_care_no_replace',
      'DROP TRIGGER kol_sample_progress_refresh','DROP TABLE kol_sample_progress_cache','DROP TABLE kol_sample_whatsapp',
      'ALTER TABLE kol_sample_records RENAME TO hidden','DROP TABLE kol_partner_book','DROP TABLE video_recovery','ALTER TABLE video_recovery DROP COLUMN detail',
      'ALTER TABLE video_recovery DROP COLUMN shop_snapshot','ALTER TABLE video_recovery DROP COLUMN list_result',
      'ALTER TABLE video_recovery DROP COLUMN fulfillment_check',
      'DROP TABLE kol_natural_book','DROP VIEW kol_natural_sales','DROP VIEW kol_natural_eligible','DROP VIEW kol_natural_history'];
  for(const broken of failures) {
    const {db,env,files}=setup();
    db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/backup',0,0)");
    await dailyBackup(env,at);
    const last=files.get(manifest);
    assert.equal(JSON.parse(last!.toString()).tables.at(-1).table,'kol_sample_records');
    db.exec(broken);
    await assert.rejects(dailyBackup(env,at),/读取各表记录数失败/);
    assert.deepEqual(files.get(manifest),last);
  }
  assert.equal(send.mock.callCount(),failures.length);
});

test('原申请在备份中变化时不发布混合清单，跟进档案被篡改时巡检告警',async t=>{
  const f=setup();seed(f,false);
  const {env,db,files}=f;
  db.exec(`INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/backup',0,0);
    INSERT INTO kol_sample_records(shop_id,sample_id,kind,status,at,user_id,summary)
    VALUES(1,'a','note','SHIPPED',1,1,'private-record')`);
  t.mock.method(console,'error',()=>{});
  const send=t.mock.method(globalThis,'fetch',async()=>Response.json({code:0}));
  await dailyBackup(env,at);
  const good=files.get(manifest),put=env.RAW.put;
  env.RAW.put=async(key:string,...args:unknown[])=>{
    if(key.endsWith('/users.000.ndjson')) db.exec("UPDATE kol_samples SET status='CONTENT_PENDING' WHERE id='a'");
    return put(key,...args);
  };
  await assert.rejects(dailyBackup(env,at),/寄样状态/);
  assert.deepEqual(files.get(manifest),good);
  env.RAW.put=async(key:string,...args:unknown[])=>{
    if(key.endsWith('/users.000.ndjson')) db.exec(`INSERT INTO kol_sample_records(shop_id,sample_id,kind,status,at,user_id,summary,next_on)
      VALUES(1,'a','remind','CONTENT_PENDING',2,1,'note','2026-12-20')`);
    return put(key,...args);
  };
  await assert.rejects(dailyBackup(env,at),/寄样状态/);
  assert.deepEqual(files.get(manifest),good);
  const part=JSON.parse(good!.toString()).tables.at(-1).parts[0];
  files.set(part.key,Buffer.alloc(part.bytes,0));
  await checkBackup(env,at+32*60);
  assert.equal(send.mock.callCount(),3);
  assert.doesNotMatch(JSON.stringify(send.mock.calls.map(c=>c.arguments[1]!.body)),/private-record/);
});

test('视频压缩与备份交错时拒绝发布混合清单，之前的备份保留',async()=>{
  const f=setup(); seed(f,false);
  const {env,db,files}=f;
  await dailyBackup(env,at);
  const good=files.get(manifest),put=env.RAW.put;
  env.RAW.put=async(key:string,...args:unknown[])=>{
    if(key.endsWith('/users.000.ndjson')){
      db.exec(`INSERT INTO video_archive_state(track_id,video_id,version,stage,attempted,records,kept,manifests)
        VALUES(1,'v','ver','moving',1,1,1,'[]');
        UPDATE video_archive_state SET stage='cold' WHERE track_id=1`);
    }
    return put(key,...args);
  };
  await assert.rejects(dailyBackup(env,at),/视频归档状态/);
  assert.deepEqual(files.get(manifest),good);
  db.close();
});
test('独立复查回执只记清单摘要和数量，后续失败、告警未确认、过期或写回失败不冒充成功',async t=>{
  const {db,env,files}=setup();
  const read=()=>JSON.parse(db.prepare("SELECT value FROM settings WHERE key='backup_check_last'").get().value);
  db.exec("INSERT INTO settings VALUES ('lark_webhook','https://example.invalid/private',0,0)");
  const post=t.mock.method(globalThis,'fetch',async()=>Response.json({code:7}));
  await dailyBackup(env,at);
  const check=at+32*60;
  await checkBackup(env,check);
  const ok=read();
  const m=JSON.parse(files.get(manifest)!.toString());
  assert.equal(ok.ok,true);
  assert.equal(ok.tables,m.tables.length);
  assert.equal(ok.rows,m.tables.reduce((n:number,v:any)=>n+v.rows,0));
  assert.equal(ok.attachments,m.attachments);
  assert.equal(ok.parts,m.tables.reduce((n:number,v:any)=>n+v.parts.length,0));
  assert.match(ok.digest,/^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(ok),/private|webhook|example|ndjson/);
  const good=files.get(manifest)!;
  files.delete(manifest);
  await checkBackup(env,check+60);
  assert.deepEqual(read(),{ok:false,scheduled:check+60,checked:read().checked,accepted:false});
  assert.equal(post.mock.callCount(),1);
  files.set(manifest,good);
  await checkBackup(env,check);
  assert.equal(read().ok,false);
  db.exec("CREATE TRIGGER reject_receipt BEFORE UPDATE OF value ON settings WHEN NEW.key='backup_check_last' BEGIN SELECT RAISE(ABORT,'local'); END");
  await checkBackup(env,check+120);
  assert.equal(post.mock.callCount(),1);
  assert.equal(read().ok,false);
  db.close();
});

test('真实备份导出到独立目录并离线恢复，可信清单、所有附件、冷归档和回执逐一检查',async t=>{
  const {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,statSync,renameSync,symlinkSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join,dirname}=await import('node:path');
  const {spawnSync}=await import('node:child_process');
  const {DatabaseSync}=await import('node:sqlite');
  const {savePart,manifestKey}=await import('../../src/ops/archive');
  const date=Math.floor(Date.now()/1000);
  const day=new Date(date*1000).toISOString().slice(0,10);
  const manifest='backup/'+day+'/manifest.json';
  const fixture=setup();
  seed(fixture);
  seedOtherModules(fixture);
  const {env,files,db}=fixture;
  const dir=mkdtempSync(join(tmpdir(),'backup-drill-')),source=join(dir,'export'),out=join(dir,'copy');
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
  db.exec('DELETE FROM archive_parts');
  const original=env.RAW.get;
  env.RAW.get=async key=>{
    const data=await original(key);
    return data&&{...data,arrayBuffer:async()=>Uint8Array.from(files.get(key)!).buffer};
  };
  const signed=Buffer.from('%PDF-1.7 signed demo %%EOF'),signedKey='kol/1/signed-copy.pdf';
  files.set(signedKey,signed);
  const cover=Buffer.from('demo jpeg'),coverId=crypto.randomUUID(),coverKey='kol/1/cover-'+coverId+'.jpg';
  const snapshot=JSON.stringify({cover:coverId,digest:digest(cover)});
  files.set(coverKey,cover);
  db.prepare("INSERT INTO kol_events(collab_id,at,kind,post_snapshot,cover_key) VALUES (1,0,'post_submit',?,?)")
    .run(snapshot,coverKey);
  db.prepare('UPDATE kol_reviews SET signed_key=?,signed_digest=? WHERE collab_id=1').run(signedKey,digest(signed));
  const archive=await savePart(env,'webhook_events',0,[{received_at:at}],r=>r.received_at);
  const video=await savePart(env,'video_samples',1,[{track_id:1,at:1,views:120}],r=>r.at);
  db.prepare("UPDATE video_archive_state SET stage='cold',records=1,kept=1,manifests=?").run(JSON.stringify([video]));
  await dailyBackup(env,date);
  const save=(key:string,data:Buffer)=>{
    const path=join(source,key);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,data);
  };
  for(const [key,data] of files)save(key,data);
  const raw=files.get(manifest)!,pin=digest(raw);
  const run=(...args:string[])=>spawnSync(process.execPath,['--experimental-sqlite','--no-warnings','--import','tsx','scripts/backup-drill.mjs',...args],{encoding:'utf8'});
  const copy=(dest:string,hash=pin)=>run('copy',source,day,hash,dest);
  // 批量导出从当日数据库分片推导所需原件。无需先导出整个原件桶或把文件名传给命令行。
  const plan=join(dir,'plan');
  const keys=Array.from(files.keys()).filter(k=>!k.startsWith('backup/'));
  for(const key of keys)rmSync(join(source,key));
  const planned=run('plan',source,day,pin,plan);
  assert.equal(planned.status,0,planned.stderr);
  assert.doesNotMatch(planned.stdout+planned.stderr,/kol\/1|example.invalid/);
  assert.ok(!existsSync(join(plan,'verified.json')));
  assert.ok(!existsSync(join(plan,'restored.sqlite')));
  const list=readFileSync(join(plan,'required.txt'),'utf8').split('\n');
  assert.deepEqual(list.sort(),keys.sort());
  assert.equal(statSync(join(plan,'required.txt')).mode&0o077,0);
  for(const key of list)save(key,files.get(key)!);
  const result=copy(out);
  assert.equal(result.status,0,result.stderr);
  const report=JSON.parse(result.stdout.trim().split('\n').at(-1)!);
  assert.equal(report.tables,(await backupTables(env.DB)).length);
  assert.equal(report.archiveFiles,4);
  assert.equal(report.attachments,7+otherFiles.length);
  const sqlite=join(out,'restored.sqlite');
  assert.equal(statSync(sqlite).mode&0o077,0);
  const restored=new DatabaseSync(sqlite,{readOnly:true});
  try{
    assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(restored.prepare("SELECT SUM(amount_minor) n FROM kol_payments WHERE status='paid'").get().n,40000000);
    assert.equal(restored.prepare('SELECT SUM(settlement_minor) n FROM fin_transactions').get().n,-12345);
    assert.equal(restored.prepare("SELECT post_snapshot FROM kol_events WHERE cover_key=?").get(coverKey).post_snapshot,snapshot);
    assert.equal(digest(readFileSync(join(out,'objects',coverKey))),digest(cover));
    assert.equal(restored.prepare('SELECT COUNT(*) n FROM sessions').get().n,0);
    assert.equal(restored.prepare('SELECT COUNT(*) n FROM summary_checks').get().n,0);
  }finally{restored.close()}
  const verify=(hash=report.receipt)=>run('verify',out,hash);
  assert.equal(verify().status,0);
  assert.notEqual(verify('0'.repeat(64)).status,0);
  // 季度演练只使用副本自身的原件与独立存放的摘要。
  assert.equal(run('copy',join(out,'objects'),day,pin,join(dir,'quarter')).status,0);
  assert.notEqual(copy(out).status,0);
  assert.equal(verify().status,0);
  // 副本中的同等长度篡改也必须被后续复读拒绝。
  writeFileSync(join(out,'objects','kol/1/contract'),'xxxx');
  assert.notEqual(verify().status,0);
  let index=0;
  const reject=(hash=pin)=>{
    const dest=join(dir,'bad'+(++index));
    const r=copy(dest,hash);
    assert.notEqual(r.status,0);
    assert.ok(!existsSync(join(dest,'verified.json')));
    assert.doesNotMatch(r.stdout+r.stderr,/opaque-ciphertext|example.invalid|kol\/1|private/);
  };
  reject('0'.repeat(64));
  const m=JSON.parse(raw.toString());
  const key=m.tables[0].parts[0].key;
  save(key,Buffer.alloc(files.get(key)!.length));reject();save(key,files.get(key)!);
  m.tables[0].parts[0].key='../private';
  const forged=Buffer.from(JSON.stringify(m));
  save(manifest,forged);reject(digest(forged));save(manifest,raw);
  const mixed=JSON.parse(raw.toString());
  const second=mixed.tables.filter(t=>t.parts.length)[1].parts[0];
  const same=files.get(second.key)!;
  second.key=second.key.replace('/'+day+'/', '/'+day+'/12345678-1234-1234-1234-123456789012/');
  save(second.key,same);
  const bytes=Buffer.from(JSON.stringify(mixed));
  save(manifest,bytes);reject(digest(bytes));save(manifest,raw);
  const gz=manifestKey(archive).replace('.manifest.json','.ndjson.gz');
  save(gz,Buffer.alloc(files.get(gz)!.length));reject();save(gz,files.get(gz)!);
  // 即使原始导出已被同长度替换，也必须对照签约时产生的 SHA-256 拦截。
  save(signedKey,Buffer.alloc(signed.length));reject();save(signedKey,signed);
  save(coverKey,Buffer.alloc(cover.length));reject();save(coverKey,cover);
  const file=join(source,'assets/big/demo');
  writeFileSync(file,'x');reject();
  renameSync(file,join(dir,'private'));reject();
  writeFileSync(join(dir,'private'),'demo');
  symlinkSync(join(dir,'private'),file);reject();
});

test('巡检回执按雅加达计划时刻判定，缺失、失败、无权或异常内容不泄漏摘要',async t=>{
  const {backupStatus}=await import('../../src/app/backup_status');
  const {web}=await import('../../src/app/web');
  const {sha256Hex}=await import('../../src/lib/crypto');
  const {db,env}=setup();
  t.after(()=>db.close());
  const scheduled=Date.parse('2026-12-17T21:07:00Z')/1000;
  const receipt={scheduled,checked:scheduled+1,ok:true,tables:94,parts:9,rows:100,attachments:2,digest:'a'.repeat(64)};
  const save=(data:unknown)=>db.prepare("INSERT OR REPLACE INTO settings VALUES('backup_check_last',?,0,?)").run(JSON.stringify(data),scheduled);
  const read=(elapsed=20)=>backupStatus(env,'zh',scheduled+elapsed);
  assert.match(await read(),/尚无有效回执/);
  save({...receipt,digest:'<script>alert(1)<\/script>'});
  assert.doesNotMatch(await read(),/巡检通过|<script>/);
  save({...receipt,ok:false});
  assert.match(await read(),/巡检失败/);
  assert.doesNotMatch(await read(),/aaaaaa/);
  save(receipt);
  assert.match(await read(),/巡检通过/);
  assert.match(await read(),/2026-12-17 UTC/);
  assert.match(await read(86400+899),/巡检通过/);
  assert.match(await read(86400+900),/最近应执行的巡检尚未确认/);
  assert.match(await backupStatus(env,'id',scheduled+60),/Pemeriksaan berhasil/);
  assert.match(await backupStatus(env,'en',scheduled+60),/Check passed/);
  const now=Math.floor(Date.now()/1000);
  save({...receipt,scheduled:now-60,checked:now});
  db.exec("INSERT INTO users(id,username,display_name,role,shop_scope,pw_hash,active,created_at,updated_at,lang) VALUES(1,'demo','Demo','admin','*','x',1,0,0,'zh')");
  db.prepare('INSERT INTO sessions VALUES(?,1,unixepoch()+600,1)').run(await sha256Hex('sample'));
  const request=()=>web.request('https://local.test/admin',{headers:{cookie:'mg_session=sample; mg_lang=zh'}},env);
  const admin=await request();
  assert.equal(admin.status,200);
  assert.equal(admin.headers.get('cache-control'),'private, no-store');
  assert.ok((await admin.text()).includes(receipt.digest));
  db.exec("UPDATE users SET shop_scope='1'");
  assert.ok(!(await (await request()).text()).includes(receipt.digest));
  db.exec("UPDATE users SET shop_scope='*',role='bd'");
  assert.ok(!(await (await request()).text()).includes(receipt.digest));
});
