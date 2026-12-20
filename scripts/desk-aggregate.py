"""只查询固定的汇总结果。不得向工作流日志写入原始响应、真实账号或私信。"""
import hashlib,http.client,json,os,re,sys,time,tomllib
from pathlib import Path

def run():
    source=Path('scripts/desk-aggregate.json').read_bytes()
    assert hashlib.sha256(source).hexdigest()=='5a213a7d4f7b46a3de4f649a4838e8d7513a3b02d340b419894ce566ff504cfd'
    cfg=tomllib.loads(Path('wrangler.toml').read_text())
    acc=cfg['account_id']
    db=cfg['d1_databases'][0]
    assert re.fullmatch('[a-f0-9]{32}',acc) and db['database_name']=='merrygift-hub-apac'
    assert re.fullmatch('[a-f0-9-]{36}',db['database_id'])
    route='/client/v4/accounts/'+acc+'/d1/database/'+db['database_id']+'/query'
    token=os.environ.pop('CLOUDFLARE_API_TOKEN','').strip()
    assert token and token.isascii() and token.isprintable()
    labels={'retention_stats': ['ts', 'db_kib', 'raw_rows', 'earliest', 'overdue', 'raw_day', 'raw_week', 'first_day', 'sync_over', 'runs_over', 'ai_over', 'cache_old', 'cache_old_biz', 'upload_records', 'cache_old_market', 'video_days', 'order_rows', 'item_rows', 'product_days', 'progress', 'progress_detail'], 'existing_space': ['ts', 'scanned', 'objects', 'all_mib', 'raw_mib', 'raw_objects_count', 'backup_mib', 'backup_objects', 'archive_mib', 'audited', 'residual', 'other'], 'rollout_health': ['store', 'ts', 'queued', 'good', 'bad', 'unfinished', 'checked', 'diffs', 'day_rows', 'sku_rows', 'product_rows', 'compared', 'sold', 'mismatched'], 'rule_health': ['slice', 'ts', 'ran', 'finished', 'ms', 'state', 'batches', 'removed', 'archived', 'pending', 'oldest', 'unknown'], 'archive_health': ['ts', 'versions', 'populated', 'hooks', 'clips', 'compacted', 'archived', 'verified', 'observing', 'audited', 'other_prefix', 'nights', 'migrations'], 'receipt_health': ['ts', 'planned', 'checked', 'verified', 'failure_accepted', 'parts', 'records', 'files', 'tables_seen'], 'storage_health': ['ts', 'report', 'warn', 'measured', 'db_kib', 'latest_scan', 'threshold_confirmed', 'backup_tables', 'backup_seconds', 'backup_kib', 'verified', 'used_mib', 'seen', 'rules', 'rule_ok', 'rule_observe', 'week_removed', 'week_archived', 'pending_active'], 'sample_parity': ['store', 'ts', 'expected', 'actual', 'missing', 'extra', 'due', 'events', 'samples', 'unexpected', 'sample_indexes']}
    failed=False
    for name,sql in json.loads(source).items():
        assert name in labels
        assert re.match(r'(SELECT|WITH) ',sql) and not re.search(r'(?i)\b(ALTER|UPDATE|INSERT|DELETE|REPLACE|PRAGMA|DROP|CREATE|ATTACH|VACUUM|REINDEX|ANALYZE)\b|;|--|/\*',sql)
        conn=http.client.HTTPSConnection('api.cloudflare.com',timeout=35)
        try:
            conn.request('POST',route,json.dumps({'sql':sql}),{'Authorization':'Bearer '+token,'Content-Type':'application/json'})
            resp=conn.getresponse()
            if resp.status!=200:
                text=resp.read(8192).lower()
                category=next((m.decode() for m in (b"too many terms",b"too many references",b"too complex",b"parser stack overflow",b"no such column",b"too many columns",b"too many sql",b"timed out",b"memory",b"syntax error",b"limit",b"no such table",b"not authorized",b"circular",b"not found",b"ambiguous",b"too big") if m in text),"other")
                print("KOC_DIAG",int(resp.status),category,flush=True)
                raise RuntimeError()
            item=json.loads(resp.read(131072))
            assert item['success'] and len(item['result'])==1
            result=item['result'][0]
            assert result['success'] and result['meta']['rows_written']==0
            rows=result['results']
            assert len(rows)<=48
            if name=='retention_stats' and len(rows)==1 and rows[0].get('db_kib')==0:
                size=result['meta'].get('size_after',0)
                assert type(size) is int and 0<=size<=12*1024**3
                rows[0]['db_kib']=size//1024
            for row in rows:
                assert set(row)==set(labels[name])
                for key,v in row.items():
                    assert type(v) is int and 0<=v<4102444800
                    if key=='store':assert v in (0,1,2)
                    if key=='slice':assert 1<=v<=24
            count=result['meta']['rows_read']
            assert type(count) is int and 0<=count<50000000
            print('KOC_STAT '+json.dumps(dict(name=name,rows=rows,written=0,reads=count),separators=(',',':')),flush=True)
        except Exception as e:
            failed=True
            print('KOC_STAT '+json.dumps(dict(name=name,failed=type(e).__name__)),flush=True)
        finally:
            conn.close()
        time.sleep(2)
    if failed:sys.exit(1)

if __name__=='__main__':
    try:run()
    except Exception:sys.exit(1)
