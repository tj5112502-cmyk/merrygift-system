"""只查询固定的汇总结果。不得向工作流日志写入原始响应、真实账号或私信。"""
import hashlib,http.client,json,os,re,sys,time,tomllib
from pathlib import Path

def run():
    source=Path('scripts/desk-aggregate.json').read_bytes()
    assert hashlib.sha256(source).hexdigest()=='720d7368e8947aa478c73d38639cf2dbd95f7ec102b4248bfcc23ede507388ad'
    cfg=tomllib.loads(Path('wrangler.toml').read_text())
    acc=cfg['account_id']
    db=cfg['d1_databases'][0]
    assert re.fullmatch('[a-f0-9]{32}',acc) and db['database_name']=='merrygift-hub-apac'
    assert re.fullmatch('[a-f0-9-]{36}',db['database_id'])
    route='/client/v4/accounts/'+acc+'/d1/database/'+db['database_id']+'/query'
    token=os.environ.pop('CLOUDFLARE_API_TOKEN','').strip()
    assert token and token.isascii() and token.isprintable()
    labels={'nav': ['checked', 'sources', 'total'], 'sync': ['store', 'checked', 'active_ok', 'active_state', 'full_ok', 'full_state', 'sample_update'], 'riskstatus': ['store', 'kind_code', 'state_code', 'n', 'items', 'failures', 'unclear', 'parts', 'waiting', 'sending', 'prior', 'tz', 'oldest', 'newest'], 'retries': ['store', 'kind_code', 'state_code', 'n', 'recipients', 'batches', 'sent_later', 'same_later', 'same_parent', 'retried', 'success', 'same_product', 'text_already', 'card_already', 'verify_card', 'verify_text', 'verify_open', 'verify_product', 'legacy'], 'repeat_risk': ['store', 'recipients', 'items', 'unique_kind', 'repeated', 'equal_config', 'equal_parent'], 'careage': ['store', 'cancelled', 'n', 'handles', 'identities', 'orders_n', 'black_accounts', 'uncertain', 'leading', 'no_mark', 'black_n', 'positive_content', 'direct', 'manual', 'delivery', 'locked', 'can_claim', 'all_four', 'newly_due', 'new_status', 'new_records', 'before_onset', 'old_touch', 'over30', 'over60', 'first_new', 'last_new', 'earliest_sync', 'latest_sync'], 'coverage': ['store', 'n', 'identities', 'unique_black', 'no_id', 'had_video', 'review_note', 'care_record', 'peer_success', 'matched_video', 'after_anchor', 'pre_anchor'], 'operable': ['store', 'task_type', 'n', 'free', 'no_choice', 'four', 'chose', 'collab', 'held', 'reviewed', 'open_approval', 'pending_approval', 'wa_record', 'old', 'changed', 'incident', 'early', 'recent', 'earliest_sync', 'latest_sync'], 'application': ['store', 'checked', 'n', 'later', 'urgent', 'held', 'expired', 'undated', 'cannot_act', 'in_day', 'first_due', 'next_add', 'shipping'], 'composition': ['store', 'area_type', 'task_type', 'n', 'handles', 'missing', 'free', 'deal_linked', 'past', 'no_due', 'upcoming', 'ref_missing', 'first_due', 'last_due'], 'nav_end': ['checked', 'sources', 'total']}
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
