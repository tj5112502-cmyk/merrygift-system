from pathlib import Path
import csv, datetime as dt, json, re, sqlite3, subprocess, sys, time

app = Path('/opt/dtk-trends')
state = Path('/var/lib/dtk-trends')
public = state/'public'
urls = (app/'targets.txt').read_text().splitlines()
assert len(set(urls)) == 22 and all(re.fullmatch(r'https://www\.tiktok\.com/@[\w.]+/video/\d+', u) for u in urls)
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
if seed.exists():
    with seed.open(encoding='utf-8-sig') as f:
        for row in csv.DictReader(f):
            stamp=dt.datetime.fromisoformat(row['timestamp'])
            db.execute('insert or ignore into samples values(?,?,?,?,?,?,?,?)',(urls[0],int(stamp.timestamp()),stamp.isoformat(),*[int(row[k]) for k in ('plays','likes','comments','shares')],'ok'))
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
