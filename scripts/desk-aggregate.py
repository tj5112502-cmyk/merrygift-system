"""只查询固定的汇总结果。不得向工作流日志写入原始响应、真实账号或私信。"""
import hashlib,http.client,json,os,re,sys,time,tomllib
from pathlib import Path

def run():
    source=Path('scripts/desk-aggregate.json').read_bytes()
    assert hashlib.sha256(source).hexdigest()=='370c11876099a451dab9aac9027202b7b67654ab483a637bbbc0153aa356e274'
    cfg=tomllib.loads(Path('wrangler.toml').read_text())
    acc=cfg['account_id']
    db=cfg['d1_databases'][0]
    assert re.fullmatch('[a-f0-9]{32}',acc) and db['database_name']=='merrygift-hub-apac'
    assert re.fullmatch('[a-f0-9-]{36}',db['database_id'])
    route='/client/v4/accounts/'+acc+'/d1/database/'+db['database_id']+'/query'
    token=os.environ.pop('CLOUDFLARE_API_TOKEN','').strip()
    assert token and token.isascii() and token.isprintable()
    labels={'cases': ['store', 'slice', 'pos', 'ts', 'analytics', 'aged_out', 'named', 'tracked', 'precision_risk', 'exact_target', 'active', 'has_views', 'has_title', 'refreshed', 'tasks', 'attempts', 'checked', 'scheduled', 'window_end', 'cycle_end', 'last_seen', 'state', 'evidence', 'returns_total', 'returns_later', 'full_main', 'full_public', 'generic', 'upstream', 'gone', 'congestion', 'at_least_one', 'unreadable', 'overlaps'], 'rotation': ['ts', 'at_time', 'supplied', 'due', 'capacity', 'paused', 'wrapped', 'active'], 'monitor': ['ts', 'pulls_day', 'ok_day', 'error_day', 'skipped_day', 'running', 'pulls', 'ok', 'errors', 'skipped', 'added', 'invalid', 'conflicts', 'invalid_day', 'conflicts_day', 'last_pull', 'last_added', 'last_repeat_read', 'last_rows', 'compared', 'same', 'disagree', 'remote_only', 'local_only', 'no_data'], 'shop_status': ['store', 'slice', 'pos', 'ts', 'result', 'checked', 'planned', 'error_code', 'snapshot', 'linked', 'complete', 'positive', 'range_start', 'range_end', 'ready', 'named', 'tracked', 'target_ok', 'empty_text', 'public_ok', 'bad_id', 'protected', 'no_item', 'no_author', 'ended', 'paused', 'created', 'automatic', 'ended_by', 'has_main_stats', 'historic', 'original_fields'], 'usage_shop': ['store', 'ts', 'batches', 'calls', 'limited', 'started', 'last_min'], 'live_combined': ['ts', 'seen', 'videos', 'total', 'main_videos', 'monitor_rows', 'valid_main', 'main_readings', 'public_videos', 'public_rows', 'extra_videos', 'both_valid', 'first_valid', 'combined_ok', 'wrong_alt'], 'live_flow_quality': ['ts', 'rounds', 'first_slot', 'last_slot', 'reports', 'complete', 'duplicate_batches', 'above_cap', 'at_capacity', 'busiest', 'smallest', 'empty_rounds'], 'live_incoming': ['store', 'ts', 'found', 'blank', 'covered', 'matched', 'automatic', 'received', 'valid', 'public_only', 'incomplete', 'not_yet', 'shipped', 'shipped_auto', 'shipped_received', 'shipped_ok', 'last_seen', 'first_created'], 'live_store': ['store', 'ts', 'videos', 'unique_videos', 'reports', 'complete', 'extra', 'dup_slots', 'main_ok', 'any_ok', 'shipped', 'shipped_received', 'shipped_ok', 'shipped_any'], 'exceptions_now': ['ts', 'store', 'slice', 'seq', 'kol', 'cohort', 'pos', 'created', 'pulled', 'synced', 'local_at', 'last_before', 'attempts', 'good_old', 'after_seen', 'after_good', 'snapshot', 'stops', 'recent'], 'catalog_status': ['store', 'slice', 'pos', 'ts', 'result', 'checked', 'planned', 'error_code', 'named', 'tracked', 'target_ok', 'current_window', 'late_window', 'after_day', 'after_two'], 'usage_list': ['store', 'ts', 'batches', 'calls', 'limited', 'started', 'last_min'], 'new_lag': ['store', 'ts', 'later', 'has_account', 'links', 'eligible_outside', 'blanks', 'via_shop', 'other_source'], 'proof_ready': ['store', 'slice', 'pos', 'ts', 'potential', 'named', 'eligible', 'occupied', 'end_at'], 'direct_metrics': ['store', 'slice', 'pos', 'ts', 'historical_view', 'positive', 'interactions', 'stored', 'tries', 'good', 'other', 'latest', 'indicative', 'stats'], 'proof_status': ['store', 'slice', 'pos', 'ts', 'result', 'checked', 'planned', 'latest', 'error_code', 'candidates', 'remaining', 'named', 'tracked', 'target_ok', 'current_window', 'confirmed'], 'proof_use': ['store', 'ts', 'batches', 'calls', 'limited', 'started', 'last_min'], 'kol_past': ['store', 'slice', 'deals', 'marked', 'contract', 'dated', 'project', 'linked', 'posted', 'accepted', 'required', 'codes', 'terms', 'slots', 'pays', 'unpaid', 'pending', 'votes', 'blocked', 'assets', 'ratings', 'ts'], 'kol_flow': ['store', 'ts', 'deals', 'draft', 'review', 'work', 'wrap', 'ended', 'past', 'old_wrap', 'old_rejected', 'legacy', 'attention'], 'follow_gap': ['ts', 'store', 'slice', 'seq', 'kol', 'cohort', 'pos', 'created', 'pulled', 'synced', 'local_at', 'last_before', 'attempts', 'good_old', 'after_seen', 'after_good', 'snapshot', 'stops', 'recent'], 'after_seen': ['store', 'ts', 'found', 'blank', 'covered', 'matched', 'automatic', 'received', 'valid', 'public_only', 'incomplete', 'not_yet', 'shipped', 'shipped_auto', 'shipped_received', 'shipped_ok', 'last_seen', 'first_created'], 'koc_quality': ['store', 'slice', 'samples', 'products', 'skus', 'variants', 'matched', 'unknown', 'accounts', 'rates', 'no_rate', 'fraction', 'unit', 'percent', 'good_rate', 'gmv_idr', 'gmv_usd', 'has_content', 'has_audience', 'qualified', 'signed', 'reported', 'ts'], 'grade_sample': ['store', 'considered', 'supplied', 'complete', 'graded', 'withheld', 'ts'], 'post_clock': ['store', 'slice', 'pos', 'ts', 'published', 'inferred', 'discovered', 'updated', 'from_orders', 'from_shop', 'linked', 'same_shop', 'same_video', 'created', 'filled', 'checked', 'first_return', 'first_complete'], 'care_rollup': ['store', 'ts', 'active', 'open_tasks', 'unassigned', 'directed', 'followed', 'black_samples', 'marked_profiles', 'uncertain', 'recorded', 'eligible_count', 'invalid_mark', 'flagged_post', 'already_logged', 'distinct_samples', 'bd_count', 'unknown_scope'], 'chat_ready': ['ts', 'records', 'counters', 'room_index', 'counter_events', 'immutable', 'evidence_view', 'events', 'care_triggers'], 'grade_pending': ['store', 'considered', 'pct_above_one', 'pct_full', 'pct_under_one', 'total', 'order_info', 'supplied', 'complete', 'graded', 'withheld', 'ts'], 'catalog_photos': ['store', 'ts', 'catalog', 'with_main', 'active', 'active_main', 'active_sku', 'own_photo', 'effective'], 'manual_photos': ['store', 'ts', 'manual', 'lines', 'with_pid', 'with_sku', 'text_only', 'matched'], 'photo_gaps': ['store', 'ts', 'missing', 'deleted', 'live', 'has_variant', 'text_rows', 'has_collab', 'same_product', 'same_title', 'same_platform', 'same_seller', 'same_spec'], 'live_dedup': ['ts', 'tasks', 'unique_videos', 'multi', 'no_ids', 'same_slots', 'cross_track', 'records']}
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
