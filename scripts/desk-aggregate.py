"""只查询固定的汇总结果。不得向工作流日志写入原始响应、真实账号或私信。"""
import hashlib,http.client,json,os,re,sys,time,tomllib
from pathlib import Path

def run():
    source=Path('scripts/desk-aggregate.json').read_bytes()
    assert hashlib.sha256(source).hexdigest()=='270cf060c2cfc70913bb96787e0bd627007a6cad8de72f911d1d9e25aa3e0a79'
    cfg=tomllib.loads(Path('wrangler.toml').read_text())
    acc=cfg['account_id']
    db=cfg['d1_databases'][0]
    assert re.fullmatch('[a-f0-9]{32}',acc) and db['database_name']=='merrygift-hub-apac'
    assert re.fullmatch('[a-f0-9-]{36}',db['database_id'])
    route='/client/v4/accounts/'+acc+'/d1/database/'+db['database_id']+'/query'
    token=os.environ.pop('CLOUDFLARE_API_TOKEN','').strip()
    assert token and token.isascii() and token.isprintable()
    labels={'state': ['ts', 'active', 'first_shop', 'other_shop', 'autotrack', 'collecting', 'stored', 'video_records', 'recent_video_records', 'retractions', 'tasks'], 'partner': ['store', 'ts', 'candidates', 'sent_handles', 'kol_handles', 'five', 'matched', 'samples_only', 'deals_only', 'both', 'absent', 'pending', 'changed', 'exactly', 'outdated', 'visible', 'hidden', 'stored', 'last_qualified'], 'contacts': ['store', 'ts', 'people', 'eligible', 'missing_rows', 'missing_people', 'missing_shipped_people', 'all_missing_people', 'partial_missing_people', 'missing_inbook_rows', 'missing_inbook_people', 'missing_shipped_rows', 'missing_other_rows', 'reached', 'unreached', 'new_internal_approved', 'new_internal_no_mark', 'ambiguous', 'no_open', 'missing_unknown', 'missing_handles', 'missing_open'], 'syncs': ['store', 'ts', 'latest_orders', 'latest_affiliate', 'affiliate_errors', 'video_update', 'last_discovered', 'new_all', 'new_kol', 'by_order', 'by_analytics'], 'monitor': ['ts', 'pulls_day', 'ok_day', 'error_day', 'skipped_day', 'running', 'pulls', 'ok', 'errors', 'skipped', 'added', 'invalid', 'conflicts', 'invalid_day', 'conflicts_day', 'last_pull', 'last_added', 'last_repeat_read', 'last_rows', 'compared', 'same', 'disagree', 'remote_only', 'local_only', 'no_data'], 'duplicates': ['ts', 'unique_videos', 'tasks', 'multi', 'multi_live', 'multi_auto', 'new_multi', 'same_slots', 'cross_track_slots', 'same_good_slots', 'day_slots', 'after_slots', 'after_good_slots', 'no_ids', 'no_slots', 'conflict_keys', 'shared_ids'], 'limits': ['store', 'ts', 'due', 'top', 'waiting', 'waiting_sample', 'no_data', 'late', 'sample_late'], 'returns': ['store', 'slice', 'ts', 'videos', 'attempts', 'received', 'ok', 'timeouts', 'fetch_failed', 'partial', 'invalid', 'not_found', 'blocked', 'unavailable', 'network_issue', 'parsing', 'other', 'latest_valid'], 'slots': ['slot', 'n', 'videos', 'ok', 'kol', 'valid_kol', 'created', 'new_valid', 'new_automatic', 'first_seen', 'last_seen'], 'sales_scope': ['store', 'ts', 'five', 'just_five', 'in_book', 'in_profiles', 'other_profiles', 'only_application', 'other_proposal', 'no_paper', 'previous_name', 'sent_elsewhere', 'other_just_five', 'other_ten'], 'identity': ['store', 'ts', 'pending', 'multiple', 'three_plus', 'multiple_names', 'shared_name', 'missing_handle', 'fallback', 'complete', 'progressing'], 'business': ['store', 'ts', 'koc_deals', 'with_video', 'koc_tasks', 'logged', 'new_logged', 'missing_account', 'malformed', 'eligible_without', 'too_old'], 'focus': ['store', 'slice', 'ts', 'videos', 'tracked', 'auto', 'duplicates', 'own_store', 'linked', 'after_go', 'after_go_discovery', 'older_task', 'analytics', 'affiliate', 'live', 'untracked', 'new_wait', 'no_return', 'never_good', 'last_failed', 'too_old', 'healthy', 'any_good', 'day_good', 'has_attempts', 'good_since', 'new_reads', 'new_ok', 'latest_discovery', 'last_good', 'last_read', 'latest_created'], 'reliability': ['store', 'slice', 'ts', 'videos', 'attempted', 'valid_day', 'only_bad', 'quiet', 'mixed', 'perfect', 'attempts', 'good', 'failed', 'partial', 'timed_out', 'limited', 'invalid', 'unavailable'], 'beat': ['ts', 'heartbeat', 'supplied', 'paused', 'live', 'no_url', 'new_auto', 'discovered', 'last_success'], 'directory': ['store', 'ts', 'visible', 'verified', 'linked_individuals', 'check_profile', 'latest_missing', 'shipped', 'pending_ids', 'some_missing', 'pending_records', 'on_hold', 'no_hold'], 'reason_groups': ['store', 'reason', 'hits', 'videos', 'sample_rows', 'sample_videos', 'classes']}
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
        time.sleep(2)
    if failed:sys.exit(1)

if __name__=='__main__':
    try:run()
    except Exception:sys.exit(1)
