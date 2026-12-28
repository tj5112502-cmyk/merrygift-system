"""只查询固定的汇总结果。不得向工作流日志写入原始响应、真实账号或私信。"""
import hashlib,http.client,json,os,re,sys,time,tomllib
from pathlib import Path

def run():
    source=Path('scripts/desk-aggregate.json').read_bytes()
    assert hashlib.sha256(source).hexdigest()=='2a862425fbb758baeda5b1e5892487858d35ae0be1eab413c2d4efea0c66c8fb'
    cfg=tomllib.loads(Path('wrangler.toml').read_text())
    acc=cfg['account_id']
    db=cfg['d1_databases'][0]
    assert re.fullmatch('[a-f0-9]{32}',acc) and db['database_name']=='merrygift-hub-apac'
    assert re.fullmatch('[a-f0-9-]{36}',db['database_id'])
    route='/client/v4/accounts/'+acc+'/d1/database/'+db['database_id']+'/query'
    token=os.environ.pop('CLOUDFLARE_API_TOKEN','').strip()
    assert token and token.isascii() and token.isprintable()
    labels={'actor': ['checked', 'exact', 'enabled', 'role_code', 'global_access', 'stores', 'similar'], 'staff': ['store', 'checked', 'brand', 'reviewers', 'admins', 'sup', 'branders', 'bd', 'bd_both', 'approver_else', 'owner_admin', 'pair_available'], 'shop_rights': ['store', 'brand', 'opened', 'scoped', 'tz_allowed', 'all_koc_review', 'all_kol_terms', 'bds', 'managers', 'brand_reviewers'], 'work_split': ['store', 'records', 'imported', 'current', 'historical_open', 'open_big', 'new_paid', 'contract_draft', 'new_task', 'awaiting_change', 'any_pending_vote'], 'tz_votes': ['store', 'intent', 'terms', 'koc', 'waiver', 'changes_checked', 'other_actor'], 'audit_votes': ['store', 'claimed', 'approved', 'rejected', 'unlocked', 'assigned', 'other_actor'], 'applications': ['store', 'checked', 'total', 'held', 'verify_old', 'deadline_passed', 'platform_no', 'reviewable', 'urgent', 'urgent24', 'later', 'undated', 'old', 'bad_key', 'preexisting_wa'], 'timing': ['store', 'checked', 'actionable', 'first_deadline', 'in_6', 'in_12', 'in_24', 'in_48', 'in_72', 'unknown', 'yes', 'wa_missing', 'no_bd', 'pre_tz', 'new_tz'], 'handoffs': ['store', 'slice', 'n', 'ready', 'choose', 'choice_none', 'urgent_none', 'urgent_choose', 'missing', 'bad_owner', 'scoped_out', 'visible', 'fix_on_parcel', 'needs_transfer', 'old_missing'], 'open_checks': ['store', 'in_flight', 'held', 'locked', 'missing_id', 'no_name', 'no_item', 'after', 'pending_ship', 'onway', 'posts', 'wa_missing', 'is_recorded', 'incidents', 'formal', 'manual'], 'steps': ['store', 'tracked', 'pending', 'waive_wait', 'returned', 'approved', 'waived', 'badref', 'late', 'manual_no_step'], 'parcel_pending': ['store', 'active', 'due', 'due_black', 'due_manual', 'has_candidate', 'overlap', 'priority', 'unclassified', 'with_date', 'needs_date', 'newly_seen', 'changed', 'shipped_since', 'shipped_pre', 'known_due', 'before_tz'], 'care_states': ['store', 'slice', 'due', 'unowned', 'no_primary', 'black', 'uncertain', 'aged', 'conflict', 'stale', 'confirmed', 'old'], 'matches': ['store', 'samples', 'multiple', 'over_max', 'shared', 'unique_candidates'], 'koc_parcels': ['store', 'slice', 'all_time', 'in_work', 'ship', 'ship_late', 'on_way', 'content', 'incident', 'formal', 'postcheck', 'back', 'cleared', 'man_pending', 'old_open', 'held_active', 'all_wa_missing', 'active_wa_missing'], 'freshness': ['store', 'checked', 'active_ok_at', 'active_state', 'full_ok_at', 'full_state', 'last_attempt', 'last_totals', 'progress_time', 'uses_times', 'todo', 'open_todo', 'bad', 'open_bad', 'tried', 'open_tried', 'bad_pending', 'todo_pending', 'tried_pending', 'old_repair', 'bad_cancelled', 'tried_cancelled', 'app_flag', 'app_remote', 'app_local', 'app_now', 'out_flag', 'out_remote', 'out_local', 'out_now', 'way_flag', 'way_remote', 'way_local', 'way_now', 'post_flag', 'post_remote', 'post_local', 'post_now', 'done_todo', 'ops_todo', 'miss_todo', 'ship_todo', 'miss_alt_todo', 'withdraw_todo', 'reject_todo', 'open_end_todo', 'ops_end_todo', 'ops_fail_todo', 'last_progress']}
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
