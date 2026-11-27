from pathlib import Path
import csv, datetime as dt, json, re, sqlite3, subprocess, sys, time

app = Path('/opt/dtk-trends')
state = Path('/var/lib/dtk-trends')
public = state/'public'
# 监测清单在工作台里随时加减：每轮先从中台取最新清单（/etc/dtk-trends.env 里的 DTK_TARGETS_URL + DTK_API_KEY），
# 成功就存一份到 targets.txt；取不到（网络、中台故障）就用上次存的 targets.txt 继续采，不中断。
import os, urllib.request
URL_RE = r'https://www\.tiktok\.com/@[\w.]+/video/\d+'
MAX_TARGETS = 100
def clean(lines):
    out = []
    for u in (x.strip() for x in lines):
        if re.fullmatch(URL_RE, u) and u not in out: out.append(u)
    return out[:MAX_TARGETS]
def load_targets():
    cache = app/'targets.txt'
    src, key = os.environ.get('DTK_TARGETS_URL'), os.environ.get('DTK_API_KEY')
    if src and key:
        try:
            req = urllib.request.Request(src, headers={'Authorization': 'Bearer ' + key, 'User-Agent': 'dtk-trends'})
            with urllib.request.urlopen(req, timeout=15) as r:
                body = r.read().decode('utf-8')
            fresh = clean(body.splitlines())
            if fresh or body.strip() == '':
                tmp = app/'targets.txt.tmp'; tmp.write_text(''.join(u + '\n' for u in fresh)); tmp.replace(cache)
                return fresh
        except Exception as e:
            print('targets: use cached list,', type(e).__name__, flush=True)
    return clean(cache.read_text().splitlines()) if cache.exists() else []
urls = load_targets()
db = sqlite3.connect(state/'history.sqlite')
db.execute("create table if not exists samples (video text, slot integer, observed text, plays integer, likes integer, comments integer, shares integer, status text, primary key(video,slot))")
tz = dt.timezone(dt.timedelta(hours=7))
fields = ('play_count','digg_count','comment_count','share_count')
def publish():
    with (public/'history.csv.tmp').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['url','slot_unix','observed_jakarta','plays','likes','comments','shares','status'])
        w.writerows(db.execute('select * from samples order by observed,video'))
    (public/'history.csv.tmp').replace(public/'history.csv')
    cutoff=int(time.time())-7*86400
    data={u:list(db.execute('select observed,plays,likes,comments,shares,status from samples where video=? and slot>=? order by observed',(u,cutoff))) for u in urls}
    content=(app/'chart.html').read_text().replace('/*DATA*/{}',json.dumps(data,ensure_ascii=False))
    (public/'index.tmp').write_text(content)
    (public/'index.tmp').replace(public/'index.html')

seed=app/'seed.csv'
SEED_VIDEO='https://www.tiktok.com/@kokoparfum/video/7706872754733157684'  # seed.csv 是这条视频的早期记录（原来写的 urls[0]）
if seed.exists():
    with seed.open(encoding='utf-8-sig') as f:
        for row in csv.DictReader(f):
            stamp=dt.datetime.fromisoformat(row['timestamp'])
            db.execute('insert or ignore into samples values(?,?,?,?,?,?,?,?)',(SEED_VIDEO,int(stamp.timestamp()),stamp.isoformat(),*[int(row[k]) for k in ('plays','likes','comments','shares')],'ok'))
    db.commit()

slot=int(time.time())//900*900
original_slot=slot
if len(sys.argv)==3 and sys.argv[1]=='--repair':
    original_slot=int(sys.argv[2])
    slot=int(time.time())
for url in urls:
    if original_slot!=slot and not db.execute("select 1 from samples where slot=? and video=? and status!='ok'",(original_slot,url)).fetchone(): continue
    if db.execute('select 1 from samples where video=? and slot=?',(url,slot)).fetchone(): continue
    values=[None]*4
    status='fetch_failed'
    try:
        p=subprocess.run(['docker','exec','-e','COLUMNS=100000','dtk-api-1','dtk','fetch','--json','--timeout','18','--identity','802f8020-4130-4988-b61a-e33a980f2754',url],capture_output=True,text=True,timeout=35)
        if p.returncode==0:
            match=re.search(r'(?m)^\{',p.stdout)
            report=json.JSONDecoder().raw_decode(p.stdout[match.start():])[0]
            result=report['result']
            if result['content_id']!=url.rsplit('/',1)[1]: raise ValueError('wrong id')
            values=[result['stats'].get(k) for k in fields]
            if any(v is not None and (type(v)!=int or v<0) for v in values):raise ValueError('invalid count')
            status='ok' if None not in values else 'partial'
        else:
            code=re.search(r'\b([A-Z][A-Z_]{3,}):',p.stderr+' '+p.stdout)
            if code:status=code[1]
    except subprocess.TimeoutExpired: status='timeout'
    except (ValueError,KeyError,TypeError,AttributeError): values=[None]*4;status='invalid_response'
    now=dt.datetime.now(tz).isoformat(timespec='seconds')
    with db: db.execute('insert into samples values(?,?,?,?,?,?,?,?)',(url,slot,now,*values,status))
    publish()
    print(url.rsplit('/',1)[1],status,flush=True)
publish()
