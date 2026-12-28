"""只查询固定的汇总结果。不得向工作流日志写入原始响应、真实账号或私信。"""
import hashlib,http.client,json,os,re,sys,time,tomllib
from pathlib import Path

def run():
    source=Path('scripts/desk-aggregate.json').read_bytes()
    assert hashlib.sha256(source).hexdigest()=='6b8213ad18643c4aeb7c16a3d3488e1ab008feb68f1712ca5f7a2d59cf32d0ca'
    cfg=tomllib.loads(Path('wrangler.toml').read_text())
    acc=cfg['account_id']
    db=cfg['d1_databases'][0]
    assert re.fullmatch('[a-f0-9]{32}',acc) and db['database_name']=='merrygift-hub-apac'
    assert re.fullmatch('[a-f0-9-]{36}',db['database_id'])
    route='/client/v4/accounts/'+acc+'/d1/database/'+db['database_id']+'/query'
    token=os.environ.pop('CLOUDFLARE_API_TOKEN','').strip()
    assert token and token.isascii() and token.isprintable()
    labels={'actor': ['checked', 'exact', 'enabled', 'role_code', 'global_access', 'stores', 'similar'], 'shop_rights': ['store', 'brand', 'opened', 'scoped', 'tz_allowed', 'all_koc_review', 'all_kol_terms', 'bds', 'managers', 'brand_reviewers'], 'freshness': ['store', 'checked', 'active_ok_at', 'active_state', 'full_ok_at', 'full_state'], 'koc_votes': ['store', 'considered', 'approved', 'rejected', 'other_actor', 'missing_wa', 'change_since_bd', 'recent'], 'tz_votes': ['store', 'intent', 'terms', 'koc', 'waiver', 'changes_checked', 'other_actor'], 'formal': ['store', 'all_time', 'active', 'active_koc', 'active_paid', 'active_live', 'historical', 'known_closed', 'not_in_list', 'other', 'orphan'], 'stages': ['store', 'slice', 'active', 'draft', 'list_review', 'negotiating', 'contract_review', 'contracted', 'invited', 'content', 'published', 'accepted', 'new_flow', 'bd_gap', 'legacy', 'stale48'], 'applications': ['store', 'checked', 'total', 'held', 'verify_old', 'deadline_passed', 'platform_no', 'reviewable', 'urgent', 'urgent24', 'later', 'undated', 'old', 'bad_key', 'preexisting_wa'], 'koc_parcels': ['store', 'slice', 'all_time', 'in_work', 'ship', 'ship_late', 'on_way', 'content', 'incident', 'formal', 'postcheck', 'back', 'cleared', 'man_pending', 'old_open', 'held_active', 'all_wa_missing', 'active_wa_missing'], 'handlers': ['store', 'slice', 'total', 'missing', 'pre_bd_unassigned', 'bad_owner', 'ok_owner', 'formal', 'newly_approved_unassigned', 'contact_gap', 'manual'], 'steps': ['store', 'tracked', 'pending', 'waive_wait', 'returned', 'approved', 'waived', 'badref', 'late', 'manual_no_step'], 'tz_tasks': ['store', 'total', 'intent', 'terms', 'terms_back', 'terms_done', 'bd_updates', 'older_gate', 'stale2', 'no_tz_user', 'mismatched', 'list_no_vote', 'contract_no_vote', 'vote_change'], 'execution': ['store', 'total', 'unsigned', 'unsigned_inflight', 'dp_wait', 'dp_not_queued', 'no_signed_copy', 'invite_unknown', 'no_deliverable', 'flow_v1', 'await_brief', 'due_late', 'has_history', 'no_terms_current'], 'tail': ['store', 'unpaid', 'deals', 'delivery', 'signing', 'prior', 'boost', 'eligible', 'remaining_due', 'was_proof', 'unqueued', 'fix', 'missing_vote', 'preexisting', 'to_approve', 'to_send', 'proof'], 'boost': ['store', 'accepted_videos', 'deals', 'no_code', 'unverified', 'expired', 'verified', 'gated'], 'formal_koc': ['store', 'active', 'need_list', 'missing_list', 'no_sample_vote', 'choose', 'plan', 'returned', 'wait', 'sample_approval', 'ship', 'receipt', 'late'], 'pending_votes': ['store', 'slice', 'votes', 'list', 'sample', 'contract', 'script', 'draft', 'publish', 'payment', 'change', 'hold_tail', 'hold_tz', 'unavailable', 'stale'], 'care': ['store', 'due', 'reported', 'inbox', 'unowned', 'other_bd', 'no_primary', 'bad_primary', 'conflicting', 'old', 'black', 'uncertain', 'historical_state', 'historical_unowned', 'aged'], 'video_inbox': ['store', 'awaiting', 'via_candidate', 'attached', 'with_bd', 'no_bd', 'inactive_or_scope', 'no_bd_candidate', 'legacy', 'manual'], 'handoffs': ['store', 'slice', 'n', 'ready', 'choose', 'choice_none', 'urgent_none', 'urgent_choose', 'missing', 'bad_owner', 'scoped_out', 'visible', 'fix_on_parcel', 'needs_transfer', 'old_missing'], 'staff_missing': ['store', 'staff_tab', 'formal', 'incident', 'resolved', 'pre_bd', 'after_bd', 'new_shipping', 'missing', 'bad_owner', 'in_transit', 'content', 'shipping']}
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
