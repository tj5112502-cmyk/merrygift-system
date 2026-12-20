"""只查询固定的汇总结果。不得向工作流日志写入原始响应、真实账号或私信。"""
import hashlib,http.client,json,os,re,sys,time,tomllib
from pathlib import Path

def run():
    source=Path('scripts/desk-aggregate.json').read_bytes()
    assert hashlib.sha256(source).hexdigest()=='6af995a23a5f126d0ff3cb25cfd1dceb36136d879c5d4dc915d90af1f180424c'
    cfg=tomllib.loads(Path('wrangler.toml').read_text())
    acc=cfg['account_id']
    db=cfg['d1_databases'][0]
    assert re.fullmatch('[a-f0-9]{32}',acc) and db['database_name']=='merrygift-hub-apac'
    assert re.fullmatch('[a-f0-9-]{36}',db['database_id'])
    route='/client/v4/accounts/'+acc+'/d1/database/'+db['database_id']+'/query'
    token=os.environ.pop('CLOUDFLARE_API_TOKEN','').strip()
    assert token and token.isascii() and token.isprintable()
    labels={'state': ['ts', 'active', 'first_shop', 'other_shop', 'autotrack', 'collecting', 'stored', 'video_records', 'recent_video_records', 'retractions', 'tasks'], 'partner': ['store', 'ts', 'candidates', 'sent_handles', 'kol_handles', 'five', 'matched', 'samples_only', 'deals_only', 'both', 'absent', 'pending', 'changed', 'exactly', 'outdated', 'visible', 'hidden', 'stored', 'last_qualified'], 'sales': ['store', 'ts', 'all_five', 'formal', 'other', 'matched'], 'contacts': ['store', 'ts', 'people', 'eligible', 'missing_rows', 'missing_people', 'missing_shipped_people', 'all_missing_people', 'partial_missing_people', 'missing_inbook_rows', 'missing_inbook_people', 'missing_shipped_rows', 'missing_other_rows', 'reached', 'unreached', 'new_internal_approved', 'new_internal_no_mark', 'ambiguous', 'no_open', 'missing_unknown', 'missing_handles', 'missing_open'], 'syncs': ['store', 'ts', 'latest_orders', 'latest_affiliate', 'affiliate_errors', 'video_update', 'last_discovered', 'new_all', 'new_kol', 'by_order', 'by_analytics'], 'footage': ['store', 'slice', 'ts', 'videos', 'tracked', 'automatic', 'repeats', 'untracked_valid', 'untrackable', 'own_store', 'other_store', 'no_store', 'new_task', 'new_returned', 'new_direct', 'new_human', 'prior', 'earlier', 'analytic', 'pointers', 'any_return', 'good', 'auto_good', 'after_go', 'today', 'last_bad', 'active', 'active_bad', 'active_good', 'fresh', 'waiting', 'investigate', 'paused', 'latest_good', 'latest_found', 'latest_task'], 'monitor': ['ts', 'pulls_day', 'ok_day', 'error_day', 'skipped_day', 'running', 'pulls', 'ok', 'errors', 'skipped', 'added', 'invalid', 'conflicts', 'invalid_day', 'conflicts_day', 'last_pull', 'last_added', 'last_repeat_read', 'last_rows', 'compared', 'same', 'disagree', 'remote_only', 'local_only', 'no_data'], 'duplicates': ['ts', 'unique_videos', 'tasks', 'multi', 'multi_live', 'multi_auto', 'new_multi', 'same_slots', 'cross_track_slots', 'same_good_slots', 'day_slots', 'after_slots', 'after_good_slots', 'no_ids', 'no_slots', 'conflict_keys', 'shared_ids'], 'quality': ['store', 'slice', 'ts', 'active', 'attempts', 'good', 'new_rows', 'new_good', 'new_partial', 'new_bad', 'due', 'high', 'middle', 'low', 'responded', 'failures_only', 'silent_day', 'stale', 'latest_good']}
    failed=False
    for name,sql in json.loads(source).items():
        assert name in labels
        assert re.match(r'(SELECT|WITH) ',sql) and not re.search(r'(?i)\b(ALTER|UPDATE|INSERT|DELETE|REPLACE|PRAGMA|DROP|CREATE|ATTACH|VACUUM|REINDEX|ANALYZE)\b|;|--|/\*',sql)
        conn=http.client.HTTPSConnection('api.cloudflare.com',timeout=35)
        try:
            conn.request('POST',route,json.dumps({'sql':sql}),{'Authorization':'Bearer '+token,'Content-Type':'application/json'})
            resp=conn.getresponse()
            if resp.status!=200:raise RuntimeError()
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
        time.sleep(2)
    if failed:sys.exit(1)

if __name__=='__main__':
    try:run()
    except Exception:sys.exit(1)
