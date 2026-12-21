"""只查询固定的汇总结果。不得向工作流日志写入原始响应、真实账号或私信。"""
import hashlib,http.client,json,os,re,sys,time,tomllib
from pathlib import Path

def run():
    source=Path('scripts/desk-aggregate.json').read_bytes()
    assert hashlib.sha256(source).hexdigest()=='d071d8ffefff08853405ad28c208501fb52faee8b7a4bb6f5169f311572bfccc'
    cfg=tomllib.loads(Path('wrangler.toml').read_text())
    acc=cfg['account_id']
    db=cfg['d1_databases'][0]
    assert re.fullmatch('[a-f0-9]{32}',acc) and db['database_name']=='merrygift-hub-apac'
    assert re.fullmatch('[a-f0-9-]{36}',db['database_id'])
    route='/client/v4/accounts/'+acc+'/d1/database/'+db['database_id']+'/query'
    token=os.environ.pop('CLOUDFLARE_API_TOKEN','').strip()
    assert token and token.isascii() and token.isprintable()
    labels={'cases': ['store', 'slice', 'pos', 'ts', 'analytics', 'aged_out', 'named', 'tracked', 'precision_risk', 'exact_target', 'active', 'has_views', 'has_title', 'refreshed', 'tasks', 'attempts', 'checked', 'scheduled', 'window_end', 'cycle_end', 'last_seen', 'state', 'evidence', 'returns_total', 'returns_later', 'full_main', 'full_public', 'generic', 'upstream', 'gone', 'congestion', 'at_least_one', 'unreadable', 'overlaps'], 'corroboration': ['store', 'slice', 'pos', 'ts', 'affiliates', 'any_affiliate', 'sales', 'other_shop', 'same_author_success', 'shipped', 'sample_link'], 'as_published': ['store', 'ts', 'original', 'tasks', 'automatic', 'good_at_reference', 'good_now', 'day_records', 'valid_records', 'original_losses', 'previous_attempts', 'previous_success', 'separate_slots'], 'local_evidence': ['store', 'slice', 'ts', 'originals', 'from_library', 'own_post', 'from_contract', 'from_sample', 'from_order', 'from_sale', 'later_refresh', 'now_has_account', 'has_window_views', 'analytics', 'orders_only', 'live_matches'], 'historical': ['store', 'ts', 'cohort', 'consistent', 'exact_url', 'active', 'recovered', 'generic', 'upstream', 'limited', 'mismatch', 'same_author_ok', 'shop_has_views', 'oldest', 'newest'], 'jobstate': ['ts', 'store', 'slice', 'attempts', 'verified', 'unavailable', 'errors', 'limited', 'conflicts', 'latest', 'blocked_until'], 'rotation': ['ts', 'at_time', 'supplied', 'due', 'capacity', 'paused', 'wrapped', 'active'], 'monitor': ['ts', 'pulls_day', 'ok_day', 'error_day', 'skipped_day', 'running', 'pulls', 'ok', 'errors', 'skipped', 'added', 'invalid', 'conflicts', 'invalid_day', 'conflicts_day', 'last_pull', 'last_added', 'last_repeat_read', 'last_rows', 'compared', 'same', 'disagree', 'remote_only', 'local_only', 'no_data'], 'waiting': ['store', 'ts', 'videos', 'kol', 'no_account', 'ready_waiting', 'kol_waiting', 'kol_tasks', 'kol_linked', 'automatic', 'main_ok', 'public_only', 'pending', 'discovered', 'new_tasks', 'new_back', 'new_public_only'], 'incoming': ['store', 'ts', 'found', 'blank', 'covered', 'matched', 'automatic', 'received', 'valid', 'public_only', 'incomplete', 'not_yet', 'shipped', 'shipped_auto', 'shipped_received', 'shipped_ok', 'last_seen', 'first_created'], 'combined': ['ts', 'seen', 'videos', 'total', 'main_videos', 'monitor_rows', 'valid_main', 'main_readings', 'public_videos', 'public_rows', 'extra_videos', 'both_valid', 'first_valid', 'combined_ok', 'wrong_alt'], 'both_sources': ['ts', 'unique_videos', 'tasks', 'multi', 'multi_live', 'multi_auto', 'new_multi', 'same_slots', 'cross_track_slots', 'same_good_slots', 'day_slots', 'after_slots', 'after_good_slots', 'no_ids', 'no_slots', 'conflict_keys', 'shared_ids'], 'flow_quality': ['ts', 'rounds', 'first_slot', 'last_slot', 'reports', 'complete', 'duplicate_batches', 'above_cap', 'at_capacity', 'busiest', 'smallest', 'empty_rounds'], 'lag_state': ['ts', 'at_time', 'capacity', 'due', 'assigned', 'active', 'retrying', 'waiting'], 'slots_recent': ['slot', 'n', 'videos', 'ok', 'kol', 'valid_kol', 'created', 'new_valid', 'new_automatic', 'first_seen', 'last_seen'], 'duplicates': ['ts', 'unique_videos', 'tasks', 'multi', 'multi_live', 'multi_auto', 'new_multi', 'same_slots', 'cross_track_slots', 'same_good_slots', 'day_slots', 'after_slots', 'after_good_slots', 'no_ids', 'no_slots', 'conflict_keys', 'shared_ids']}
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
