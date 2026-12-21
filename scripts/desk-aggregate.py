# 在原站只读核对同一个视频。只发送平台已有的公开原链接，不带登录信息，不存链接、账号、网页或外部错误。
import json, re, http.client, time
from urllib.parse import quote
def parseurl(path,vid):
    if not isinstance(path,str):return ''
    m=re.fullmatch(r'https://www\.tiktok\.com/@([a-zA-Z0-9._]{1,64})/(?:photo|video)/([0-9]{8,25})/?(?:[?#][^\s]*)?',path)
    return m[1].lower() if m and m[2]==vid else ''
def hname(username):
    return username.lower() if isinstance(username,str) and re.fullmatch('[a-zA-Z0-9._]{1,64}',username) else ''
def public(path,kind):
    con=http.client.HTTPSConnection('www.tiktok.com',timeout=7)
    try:
        con.request('GET',path,headers={'Accept':kind,'Cache-Control':'no-cache'})
        r=con.getresponse()
        if r.status!=200 or r.getheader('content-type','').lower().split(';')[0]!=kind:
            return (r.status,'')
        limit=1500000 if kind=='text/html' else 65536
        raw=r.read(limit+1)
        if len(raw)>limit:return (200,'')
        return r.status,raw.decode('utf8')
    except Exception:return (0,'')
    finally:con.close()
def blocked(code,raw):
    return code in (401,403,407,429,451) or bool(re.search(r'(?i)<title>[^<]*(?:captcha|verify|access denied|log in)|id="captcha_container"',raw))
def inspect(rows):
    assert len(rows)==19 and len(set(x['video_id'] for x in rows))==19
    assert [sum(r['slice']==g and r['store']==s for r in rows) for g in [1,2] for s in [1,2]]==[5,8,3,3]
    for x in rows:
        assert set(x)==set('store slice pos video_id account eligible'.split())
        assert re.fullmatch(r'[0-9]{19}',x['video_id']) and x['eligible'] in (0,1)
        assert (x['slice']==1 and not x['account']) or (x['slice']==2 and hname(x['account']))
    stats=[]
    stop=False
    for x in rows:
        vid=x['video_id']
        owner=hname(x['account'])
        url='https://www.tiktok.com/@'+owner+'/video/'+vid+('' if owner else '/')
        d={key:x[key] for key in ('store','slice','pos')}
        d.update(ts=int(time.time()),skipped=int(stop or not x['eligible']),limited=0,embed=0,profile=0,embedded_id=0,embedded_name=0,verified=0,matched=0,
            page=0,doc=0,item=0,identity=0,author=0,match=0,protected=0,complete=0,canonical=0,photo=0,open_flags=0,known_status=0,private_notice=0,
            kind=0,author_link=0,short_id=0,legacy=0,error=0,links=0,numeric=0,posted=0,attribution=0)
        stats.append(d)
        if d['skipped']:continue
        try:
            # 平台标准 oEmbed。只检查本条视频、引用、原站作者，拒绝跳转。
            code,body=public('/oembed?url='+quote(url,safe=''),'application/json')
            d['embed']=code
            if blocked(code,body):
                stop=True
                d['limited']=1
                continue
            proof=''
            if code==200 and body:
                data=json.loads(body)
                match=re.fullmatch(r'https://www\.tiktok\.com/@([a-zA-Z0-9._]{1,64})/?',data.get('author_url') or '')
                profile=match[1].lower() if match else ''
                d['profile']=int(bool(profile))
                html=data.get('html') or ''
                cites=re.findall(r'<blockquote\b[^>]*\scite="([^"]+)"',html,re.I)
                ids=re.findall(r'\sdata-video-id="([0-9]+)"',html)
                d['embedded_id']=int(ids==[vid])
                d['embedded_name']=int(bool(profile) and len(cites)==1 and parseurl(cites[0],vid)==profile)
                d['author_link']=int(bool(profile) and hname(data.get('author_unique_id'))==profile)
                if d['embedded_id'] and d['embedded_name'] and data.get('provider_name','').lower()=='tiktok':
                    d['verified']=1
                    d['matched']=int(not owner or owner==profile)
                    if not d['matched']:continue
                    proof=profile
            # 仅比对已知作者或上面验证过的作者；不试探其他账号。
            if not owner and not proof:continue
            if code not in [200,400,404]:continue
            time.sleep(1.5)
            code,html=public('/@'+(owner or proof)+'/video/'+vid,'text/html')
            d['page']=code
            if blocked(code,html):
                stop=True
                d['limited']=1
                continue
            if code!=200 or not html:continue
            d['legacy']=int('SIGI_STATE' in html)
            m=re.search(r'<script\b[^>]*\sid\s*=\s*["\x27]__UNIVERSAL_DATA_FOR_REHYDRATION__["\x27][^>]*>([\s\S]*?)</script>',html,re.I)
            if not m:continue
            d['doc']=1
            detail=json.loads(m[1]).get('__DEFAULT_SCOPE__',{}).get('webapp.video-detail',{})
            d['known_status']=int(detail.get('statusCode')==0)
            d['private_notice']=int(bool(re.search('(?i)private|restricted|removed|friends|age.limit|not allowed',str(detail.get('statusMsg','')))))
            item=(detail.get('itemInfo') or {}).get('itemStruct')
            if not d['known_status'] or not item or d['private_notice']:continue
            d['item']=1
            if item.get('id')!=vid: continue
            d['identity']=1
            author=item.get('author')
            d['kind']=1 if isinstance(author,dict) else 2 if isinstance(author,str) else 3 if author is None else 4
            user=author if isinstance(author,dict) else {}
            d['protected']=int(any(i.get(k) for i in [item,user] for k in ('privateItem','privateAccount','secret','isPrivate','isProhibited','isReviewing','forFriend')))
            if d['protected']:continue
            d['open_flags']=int(item.get('privateItem') is False and user.get('privateAccount') is False)
            d['photo']=int(bool(item.get('imagePost')))
            handle=user.get('uniqueId') if user else author
            acc=hname(handle)
            d['author']=int(bool(acc))
            d['short_id']=int(bool(handle) and not acc)
            d['match']=int(bool(acc) and acc==(owner or proof))
            d['numeric']=int(bool(re.fullmatch('[0-9]{8,25}',str(user.get('id') or ''))))
            d['posted']=int(str(item.get('createTime'))==str(int(vid)>>32))
            d['complete']=int(any(all(re.fullmatch(r'(?:0|[1-9][0-9]{0,14})',str((item.get(s) or {}).get(k))) for k in ('playCount','commentCount','shareCount','diggCount')) for s in ('stats','statsV2')))
            d['attribution']=int(bool(user.get('uniqueId')))
            refs=re.findall(r'<link\b[^>]*rel="canonical"[^>]*href="([^"]+)"',html,re.I)
            d['canonical']=int(len(refs)==1 and parseurl(refs[0],vid)==(owner or proof))
            d['links']=int(bool(refs))
        except Exception:d['error']=1
        finally:time.sleep(2)
    return stats

"""只查询固定的汇总结果。不得向工作流日志写入原始响应、真实账号或私信。"""
import hashlib,http.client,json,os,re,sys,time,tomllib
from pathlib import Path

def run():
    source=Path('scripts/desk-aggregate.json').read_bytes()
    assert hashlib.sha256(source).hexdigest()=='53270ad783a2cad2abdba8e0254164cab79bacf5e8f5828fd0c455348cc5069a'
    cfg=tomllib.loads(Path('wrangler.toml').read_text())
    acc=cfg['account_id']
    db=cfg['d1_databases'][0]
    assert re.fullmatch('[a-f0-9]{32}',acc) and db['database_name']=='merrygift-hub-apac'
    assert re.fullmatch('[a-f0-9-]{36}',db['database_id'])
    route='/client/v4/accounts/'+acc+'/d1/database/'+db['database_id']+'/query'
    token=os.environ.pop('CLOUDFLARE_API_TOKEN','').strip()
    assert token and token.isascii() and token.isprintable()
    labels={"public_shape":None}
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
            conn.close()
            del token
            rows=inspect(result['results'])
            for row in rows:
                assert all(type(v) is int and 0<=v<4102444800 for v in row.values())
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
