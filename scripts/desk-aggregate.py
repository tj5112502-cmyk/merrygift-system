"""只查询固定的汇总结果。不得向工作流日志写入原始响应、真实账号或私信。"""
import hashlib,http.client,json,os,re,sys,time,tomllib
from pathlib import Path

def run():
    source=Path('scripts/desk-aggregate.json').read_bytes()
    assert hashlib.sha256(source).hexdigest()=='43c5a2f254451f57869b07781c71f320c8c5e732b84c5d60a949986c7b0a7416'
    cfg=tomllib.loads(Path('wrangler.toml').read_text())
    acc=cfg['account_id']
    db=cfg['d1_databases'][0]
    assert re.fullmatch('[a-f0-9]{32}',acc) and db['database_name']=='merrygift-hub-apac'
    assert re.fullmatch('[a-f0-9-]{36}',db['database_id'])
    route='/client/v4/accounts/'+acc+'/d1/database/'+db['database_id']+'/query'
    token=os.environ.pop('CLOUDFLARE_API_TOKEN','').strip()
    assert token and token.isascii() and token.isprintable()
    labels={'partner': ['store', 'ts', 'candidates', 'sent_handles', 'kol_handles', 'five', 'matched', 'samples_only', 'deals_only', 'both', 'absent', 'pending', 'changed', 'exactly', 'outdated', 'visible', 'hidden', 'stored', 'last_qualified'], 'potential': ['store', 'ts', 'active', 'visible', 'matched', 'excess', 'ten', 'twenty', 'monthly', 'month_five', 'applied', 'identity_ok', 'overlap', 'promoted', 'stale', 'month_changed', 'first_at', 'all_five', 'repeat_eligible', 'repeat_visible', 'eligible', 'live_ten', 'absent'], 'loss_attempts': ['store', 'slice', 'ts', 'total', 'one_check', 'two_check', 'three_check', 'busy', 'stopped', 'past_first', 'no_sample', 'held', 'due_again', 'latest_ok', 'outside', 'earliest', 'latest', 'first_next', 'last_next', 'latest_sample', 'earliest_sample', 'first_end', 'last_end'], 'explain': ['store', 'slice', 'ts', 'original', 'visited', 'classified', 'verified', 'unavailable', 'metadata', 'unlisted', 'private_record', 'network', 'response', 'redirected', 'numbers', 'identity_conflict', 'no_author', 'limited', 'author_conflict', 'stale', 'unknown_conflict', 'unknown_unavailable', 'error', 'running', 'past_week', 'older_post', 'latest'], 'authors': ['store', 'ts', 'size', 'mixed', 'mixed_order', 'mixed_incoming', 'attribution_gap', 'missing_known', 'task_gap', 'other_shop', 'other_kind', 'other_handle', 'other_tracker', 'old_handle', 'new_handle', 'other_assignment', 'other_creator', 'other_active'], 'drift': ['store', 'ts', 'changed', 'linked', 'before_release', 'live', 'no_author', 'automatic', 'ledger_agrees', 'has_deal', 'has_user', 'has_sample', 'latest_error', 'complete', 'since_release', 'last_ok', 'last_sample', 'only_format'], 'drift_week': ['store', 'ts', 'changed', 'linked', 'before_release', 'live', 'no_author', 'automatic', 'ledger_agrees', 'has_deal', 'has_user', 'has_sample', 'latest_error', 'complete', 'since_release', 'last_ok', 'last_sample', 'only_format'], 'as_published': ['store', 'ts', 'original', 'tasks', 'automatic', 'good_at_reference', 'good_now', 'day_records', 'valid_records', 'original_losses', 'previous_attempts', 'previous_success', 'separate_slots'], 'arrived_later': ['store', 'ts', 'original', 'tasks', 'automatic', 'good_at_reference', 'good_now', 'day_records', 'valid_records', 'original_losses', 'previous_attempts', 'previous_success', 'separate_slots'], 'delayed_file': ['ts', 'last_before', 'first_after', 'later_receipts', 'earlier_files', 'later_files']}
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
