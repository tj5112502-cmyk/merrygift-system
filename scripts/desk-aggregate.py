"""只查询固定的汇总结果。不得向工作流日志写入原始响应、真实账号或私信。"""
import hashlib,http.client,json,os,re,sys,time,tomllib
from pathlib import Path

def run():
    source=Path('scripts/desk-aggregate.json').read_bytes()
    assert hashlib.sha256(source).hexdigest()=='d91a9bf4b9e5eb83cb170f28944215dcaca49bac088c7527fcff13a2fd4477f9'
    cfg=tomllib.loads(Path('wrangler.toml').read_text())
    acc=cfg['account_id']
    db=cfg['d1_databases'][0]
    assert re.fullmatch('[a-f0-9]{32}',acc) and db['database_name']=='merrygift-hub-apac'
    assert re.fullmatch('[a-f0-9-]{36}',db['database_id'])
    route='/client/v4/accounts/'+acc+'/d1/database/'+db['database_id']+'/query'
    token=os.environ.pop('CLOUDFLARE_API_TOKEN','').strip()
    assert token and token.isascii() and token.isprintable()
    labels={'area':set('approval payment delivery samples risk review follow'.split()),
            'task':set('vote fixProof pay resubmit verify adjustment list terms close checkInvite sign invite fixDelivery fixContent live koc received content accept kocPlan fixSample ship receipt dispatch verifySample application revisit creator team follow review issue intake renew conflict batch'.split()),
            'bucket':set('PENDING AWAITING_SHIPMENT SHIPPED CONTENT_PENDING COMPLETED REJECTED CANCELLED EXPIRED OTHER'.split())}
    failed=False
    for name,sql in json.loads(source).items():
        assert name in ('desk','koc','inbox','follow','samples','overlap')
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
            assert len(rows)<=60
            for row in rows:
                assert set(row)<=set(re.findall(r'[a-zA-Z_]+',sql))
                for key,v in row.items():
                    if key in labels:assert v in labels[key]
                    else:assert type(v) is int and 0<=v<100000000
            print('QUEUE_STAT '+json.dumps(dict(name=name,rows=rows,written=0),separators=(',',':')),flush=True)
        except Exception as e:
            failed=True
            print('QUEUE_STAT '+json.dumps(dict(name=name,failed=type(e).__name__)),flush=True)
        finally:
            conn.close()
        time.sleep(1)
    if failed:sys.exit(1)

if __name__=='__main__':
    try:run()
    except Exception:sys.exit(1)
