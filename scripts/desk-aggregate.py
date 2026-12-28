"""只查询固定的汇总结果。不得向工作流日志写入原始响应、真实账号或私信。"""
import hashlib,http.client,json,os,re,sys,time,tomllib
from pathlib import Path

def run():
    source=Path('scripts/desk-aggregate.json').read_bytes()
    assert hashlib.sha256(source).hexdigest()=='fe795d83253b3e69c9430ef0fec4248a4b16e8a08f398d440994385fd9905791'
    cfg=tomllib.loads(Path('wrangler.toml').read_text())
    acc=cfg['account_id']
    db=cfg['d1_databases'][0]
    assert re.fullmatch('[a-f0-9]{32}',acc) and db['database_name']=='merrygift-hub-apac'
    assert re.fullmatch('[a-f0-9-]{36}',db['database_id'])
    route='/client/v4/accounts/'+acc+'/d1/database/'+db['database_id']+'/query'
    token=os.environ.pop('CLOUDFLARE_API_TOKEN','').strip()
    assert token and token.isascii() and token.isprintable()
    labels={'shops': ['store', 'checked', 'brand', 'active', 'assigned', 'tz', 'tz_admin', 'admins', 'sup', 'brands', 'bds', 'editors', 'lives', 'ops', 'warehouse', 'other'], 'roles': ['role_code', 'headcount', 'active', 'disabled', 'both', 'global_scope', 'none_active', 'spaces', 'tz'], 'sync': ['store', 'checked', 'active_ok', 'active_state', 'full_ok', 'full_state', 'sample_update'], 'nav': ['checked', 'sources', 'total'], 'buckets': ['store', 'checked', 'total', 'priority', 'later', 'signals', 'unassigned', 'overdue', 'undated', 'upcoming'], 'composition': ['store', 'area_type', 'task_type', 'n', 'handles', 'missing', 'free', 'deal_linked', 'past', 'no_due', 'upcoming', 'ref_missing', 'first_due', 'last_due'], 'dup': ['store', 'n', 'actions', 'duplicate_keys', 'extra_rows', 'same_target', 'repeated_parcels', 'distinct_handles', 'multi_handles', 'multi_tasks', 'multi_parcels', 'on_multi', 'more_by_name', 'cross_shop'], 'sample_states': ['store', 'task_type', 'state_code', 'n', 'parcels', 'orders_n', 'handles', 'unowned', 'bd_active', 'stale', 'unmatched', 'manual', 'reviewed', 'in_review', 'incident', 'step', 'approved', 'late', 'unavailable'], 'samplekeys': ['store', 'n', 'missing_order', 'multi_order', 'extra_order', 'multi_item', 'same_acct_product', 'multi_identity', 'child_parcels', 'care_ready_overlap'], 'bd1': ['store', 'total', 'n', 'free', 'mine', 'other', 'sample_bd', 'tz_only', 'other_deals'], 'bd2': ['store', 'total', 'n', 'free', 'mine', 'other', 'sample_bd', 'tz_only', 'other_deals'], 'bd3': ['store', 'total', 'n', 'free', 'mine', 'other', 'sample_bd', 'tz_only', 'other_deals'], 'bd4': ['store', 'total', 'n', 'free', 'mine', 'other', 'sample_bd', 'tz_only', 'other_deals'], 'care': ['store', 'state_code', 'eligible', 'filed', 'n', 'unowned', 'unknown', 'no_black', 'black', 'older14', 'older30', 'ever_follow', 'noted', 'step', 'recorded', 'raw_count', 'manual', 'identity_conflict', 'orphan', 'old_sync', 'first_receipt', 'last_receipt', 'first_status', 'last_status'], 'ready': ['store', 'candidates', 'parcels', 'videos', 'same_video', 'multiple', 'extra_vid', 'in_tracks', 'back', 'in_other', 'oldest', 'manual_ready'], 'follow': ['store', 'n', 'handles', 'was_closed', 'new_signal', 'scheduled', 'no_file', 'fresh', 'no_bd', 'inbound', 'future_revisit', 'future', 'older30', 'age30'], 'batch': ['store', 'kind_code', 'state_code', 'n', 'failure_only', 'marked_done', 'older30', 'failures', 'unverifiable', 'part_done', 'interrupted', 'oldest', 'newest'], 'application': ['store', 'checked', 'n', 'later', 'urgent', 'held', 'expired', 'undated', 'cannot_act', 'in_day', 'first_due', 'next_add', 'shipping'], 'closed': ['store', 'n', 'closed_deal', 'historical', 'approved', 'complete', 'cancelled', 'after_cancel', 'closed_vote', 'closed_check', 'ended_plan', 'closed_issue', 'archived', 'paid', 'missing_deal', 'missing_sample'], 'cache': ['store', 'history', 'absent', 'mismatch', 'due', 'orphan'], 'nav_end': ['checked', 'sources', 'total']}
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
        time.sleep(4)
    if failed:sys.exit(1)

if __name__=='__main__':
    try:run()
    except Exception:sys.exit(1)
