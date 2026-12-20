"""只查询固定的汇总结果。不得向工作流日志写入原始响应、真实账号或私信。"""
import hashlib,http.client,json,os,re,sys,time,tomllib
from pathlib import Path

def run():
    source=Path('scripts/desk-aggregate.json').read_bytes()
    assert hashlib.sha256(source).hexdigest()=='4d20156eb884f90a62a94067369b0e0de93f796a8194c51168aa135a09567938'
    cfg=tomllib.loads(Path('wrangler.toml').read_text())
    acc=cfg['account_id']
    db=cfg['d1_databases'][0]
    assert re.fullmatch('[a-f0-9]{32}',acc) and db['database_name']=='merrygift-hub-apac'
    assert re.fullmatch('[a-f0-9-]{36}',db['database_id'])
    route='/client/v4/accounts/'+acc+'/d1/database/'+db['database_id']+'/query'
    token=os.environ.pop('CLOUDFLARE_API_TOKEN','').strip()
    assert token and token.isascii() and token.isprintable()
    labels={'partner': ['store', 'ts', 'candidates', 'sent_handles', 'kol_handles', 'five', 'matched', 'samples_only', 'deals_only', 'both', 'absent', 'pending', 'changed', 'exactly', 'outdated', 'visible', 'hidden', 'stored', 'last_qualified'], 'syncs': ['store', 'ts', 'latest_orders', 'latest_affiliate', 'affiliate_errors', 'video_update', 'last_discovered', 'new_all', 'new_kol', 'by_order', 'by_analytics'], 'monitor': ['ts', 'pulls_day', 'ok_day', 'error_day', 'skipped_day', 'running', 'pulls', 'ok', 'errors', 'skipped', 'added', 'invalid', 'conflicts', 'invalid_day', 'conflicts_day', 'last_pull', 'last_added', 'last_repeat_read', 'last_rows', 'compared', 'same', 'disagree', 'remote_only', 'local_only', 'no_data'], 'rotation': ['ts', 'at_time', 'supplied', 'due', 'capacity', 'paused', 'wrapped', 'active'], 'cross_round': ['ts', 'videos', 'observations', 'repeated_slot', 'complete', 'first_batch', 'added_second', 'later', 'latest', 'rounds'], 'both_sources': ['ts', 'unique_videos', 'tasks', 'multi', 'multi_live', 'multi_auto', 'new_multi', 'same_slots', 'cross_track_slots', 'same_good_slots', 'day_slots', 'after_slots', 'after_good_slots', 'no_ids', 'no_slots', 'conflict_keys', 'shared_ids'], 'reviewed': ['store', 'slice', 'ts', 'people', 'checked', 'accounts', 'tracked', 'verified', 'unavailable', 'stale', 'incomplete', 'conflicting', 'errors', 'limited', 'by_orders', 'by_page', 'active', 'alternate_samples', 'alternate_returned', 'primary_sampled', 'primary_samples', 'returned', 'full_count', 'checked_last', 'next_review'], 'jobstate': ['ts', 'store', 'slice', 'attempts', 'verified', 'unavailable', 'errors', 'limited', 'conflicts', 'latest', 'blocked_until'], 'origin_totals': ['store', 'ts', 'total', 'rows_received', 'primary_rows', 'primary_valid', 'public_rows', 'public_valid', 'first_success', 'valid_tasks'], 'potential': ['store', 'ts', 'active', 'visible', 'matched', 'excess', 'ten', 'twenty', 'monthly', 'month_five', 'applied', 'identity_ok', 'overlap', 'promoted', 'stale', 'month_changed', 'first_at', 'all_five', 'repeat_eligible', 'repeat_visible', 'eligible', 'live_ten', 'absent'], 'loss_attempts': ['store', 'slice', 'ts', 'total', 'one_check', 'two_check', 'three_check', 'busy', 'stopped', 'past_first', 'no_sample', 'held', 'due_again', 'latest_ok', 'outside', 'earliest', 'latest', 'first_next', 'last_next', 'latest_sample', 'earliest_sample', 'first_end', 'last_end'], 'explain': ['store', 'slice', 'ts', 'original', 'visited', 'classified', 'verified', 'unavailable', 'metadata', 'unlisted', 'private_record', 'network', 'response', 'redirected', 'numbers', 'identity_conflict', 'no_author', 'limited', 'author_conflict', 'stale', 'unknown_conflict', 'unknown_unavailable', 'error', 'running', 'past_week', 'older_post', 'latest'], 'waiting': ['store', 'ts', 'videos', 'kol', 'no_account', 'ready_waiting', 'kol_waiting', 'kol_tasks', 'kol_linked', 'automatic', 'main_ok', 'public_only', 'pending', 'discovered', 'new_tasks', 'new_back', 'new_public_only'], 'incoming': ['store', 'ts', 'found', 'blank', 'covered', 'matched', 'automatic', 'received', 'valid', 'public_only', 'incomplete', 'not_yet', 'shipped', 'shipped_auto', 'shipped_received', 'shipped_ok', 'last_seen', 'first_created'], 'local_evidence': ['store', 'slice', 'ts', 'originals', 'from_library', 'own_post', 'from_contract', 'from_sample', 'from_order', 'from_sale', 'later_refresh', 'now_has_account', 'has_window_views', 'analytics', 'orders_only', 'live_matches'], 'drift_week': ['store', 'ts', 'changed', 'linked', 'before_release', 'live', 'no_author', 'automatic', 'ledger_agrees', 'has_deal', 'has_user', 'has_sample', 'latest_error', 'complete', 'since_release', 'last_ok', 'last_sample', 'only_format'], 'previous_wait': ['ts', 'skipped', 'remain', 'returned_previous', 'complete_previous', 'prior_repeat', 'stopped', 'low_plays', 'pending_fail', 'tried_incomplete', 'incomplete_prior', 'resolved', 'attempts', 'previous_min', 'previous_max'], 'after_lag': ['store', 'ts', 'consecutive_after_fail', 'from_original', 'known_three', 'known_six', 'original_repeat', 'recovered_on_following', 'fastest_seconds', 'previous_seconds', 'last_repeat'], 'lag_state': ['ts', 'at_time', 'capacity', 'due', 'assigned', 'active', 'retrying', 'waiting'], 'combined': ['ts', 'seen', 'videos', 'total', 'main_videos', 'monitor_rows', 'valid_main', 'main_readings', 'public_videos', 'public_rows', 'extra_videos', 'both_valid', 'first_valid', 'combined_ok', 'wrong_alt'], 'flow_quality': ['ts', 'rounds', 'first_slot', 'last_slot', 'reports', 'complete', 'duplicate_batches', 'above_cap', 'at_capacity', 'busiest', 'smallest', 'empty_rounds'], 'face_cache': ['store', 'ts', 'eligible', 'touched', 'running', 'saved', 'pending_source', 'no_image', 'partners', 'prospects', 'collabs', 'other', 'invalid', 'mismatched', 'last_saved', 'busy', 'cooling'], 'face_reach': ['store', 'slice', 'ts', 'people', 'available', 'stored', 'links', 'outstanding'], 'face_usage': ['store', 'ts', 'slice', 'calls', 'limited', 'recent', 'recent_rate', 'cooling', 'last_call', 'last_limited'], 'retention_stats': ['ts', 'db_kib', 'raw_rows', 'earliest', 'overdue', 'raw_day', 'raw_week', 'first_day', 'sync_over', 'runs_over', 'ai_over', 'cache_old', 'cache_old_biz', 'upload_records', 'cache_old_market', 'video_days', 'order_rows', 'item_rows', 'product_days', 'progress', 'progress_detail'], 'existing_space': ['ts', 'scanned', 'objects', 'all_mib', 'raw_mib', 'raw_objects_count', 'backup_mib', 'backup_objects', 'archive_mib', 'audited', 'residual', 'other'], 'cache_reuse': ['store', 'ts', 'scanned', 'prior_saved', 'prior_waiting', 'prior_empty', 'via_platform', 'via_current', 'last_half_hour', 'books', 'applicants', 'retry_day', 'retry_soon', 'confirmed'], 'window_checks': ['store', 'ts', 'samples', 'sample_limits', 'last_sample', 'searches', 'search_limits', 'detail_reads', 'detail_limits', 'after_release', 'direct', 'post_sync', 'post_full', 'post_saved'], 'rollout_health': ['store', 'ts', 'queued', 'good', 'bad', 'unfinished', 'checked', 'diffs', 'day_rows', 'sku_rows', 'product_rows', 'compared', 'sold', 'mismatched'], 'rule_health': ['slice', 'ts', 'ran', 'finished', 'ms', 'state', 'batches', 'removed', 'archived', 'pending', 'oldest', 'unknown'], 'archive_health': ['ts', 'versions', 'populated', 'hooks', 'clips', 'compacted', 'archived', 'verified', 'observing', 'audited', 'other_prefix', 'nights', 'migrations'], 'receipt_health': ['ts', 'planned', 'checked', 'verified', 'failure_accepted', 'parts', 'records', 'files', 'tables_seen'], 'storage_health': ['ts', 'report', 'warn', 'measured', 'db_kib', 'latest_scan', 'threshold_confirmed', 'backup_tables', 'backup_seconds', 'backup_kib', 'verified', 'used_mib', 'seen', 'rules', 'rule_ok', 'rule_observe', 'week_removed', 'week_archived', 'pending_active'], 'sample_parity': ['store', 'ts', 'expected', 'actual', 'missing', 'extra', 'due', 'events', 'samples', 'unexpected', 'sample_indexes'], 'storage_top': ['measured', 'category', 'row_count']}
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
