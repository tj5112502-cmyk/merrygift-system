from pathlib import Path
import csv, datetime as dt, json, re, sqlite3, subprocess, sys, time

app = Path('/opt/dtk-trends')
state = Path('/var/lib/dtk-trends')
public = state/'public'
# 监测清单在工作台里随时加减：每轮先从中台取最新清单（/etc/dtk-trends.env 里的 DTK_TARGETS_URL + DTK_API_KEY），
# 成功就存一份到 targets.txt；取不到（网络、中台故障）就用上次存的 targets.txt 继续采，不中断。
import os, urllib.request
URL_RE = r'https://www\.tiktok\.com/@[\w.]+/video/\d+'
def clean(lines):
    # 接收 Worker 分配的整个批次；同一视频更换账号名也只保留第一条。
    urls = {}
    for u in (x.strip() for x in lines):
        if re.fullmatch(URL_RE, u):
            urls.setdefault(u.rsplit('/', 1)[1], u)
    return list(urls.values())
def env_file():
    # 2026-12-08：定时器启动时 systemd 没把 /etc/dtk-trends.env 传进来（手动 source 能取到清单，定时跑却从没来取），
    # 所以环境变量缺的时候脚本自己读这个文件，不再依赖 EnvironmentFile。
    f = Path('/etc/dtk-trends.env')
    if not f.exists(): return
    for line in f.read_text(encoding='utf-8-sig').splitlines():
        line = line.strip()
        if not line or line.startswith('#') or '=' not in line: continue
        k, v = line.split('=', 1)
        k, v = k.strip(), v.strip().strip('"').strip("'").replace('\r', '')
        if k and v and not os.environ.get(k): os.environ[k] = v
def load_targets():
    env_file()
    size = os.environ.get('DTK_BATCH_SIZE', '')
    capacity = min(1000, int(size)) if re.fullmatch(r'[1-9][0-9]{0,3}', size) else 200
    cache = app/'targets.txt'
    src, key = os.environ.get('DTK_TARGETS_URL'), os.environ.get('DTK_API_KEY')
    if not (src and key): print('targets: DTK_TARGETS_URL / DTK_API_KEY missing, use cached list', flush=True)
    if src and key:
        try:
            req = urllib.request.Request(src, headers={'Authorization': 'Bearer ' + key, 'User-Agent': 'dtk-trends', 'X-DTK-Capacity': str(capacity)})
            with urllib.request.urlopen(req, timeout=15) as r:
                body = r.read().decode('utf-8')
            fresh = clean(body.splitlines())
            if fresh or body.strip() == '':
                tmp = app/'targets.txt.tmp'; tmp.write_text(''.join(u + '\n' for u in fresh)); tmp.replace(cache)
                print('targets: fetched', len(fresh), flush=True)
                return fresh
        except Exception as e:
            print('targets: use cached list,', type(e).__name__, flush=True)
    return clean(cache.read_text().splitlines()) if cache.exists() else []
urls = load_targets()
db = sqlite3.connect(state/'history.sqlite')
db.execute("create table if not exists samples (video text, slot integer, observed text, plays integer, likes integer, comments integer, shares integer, status text, primary key(video,slot))")
tz = dt.timezone(dt.timedelta(hours=7))
fields = ('play_count','digg_count','comment_count','share_count')
HEADER=['url','slot_unix','observed_jakarta','plays','likes','comments','shares','status']
def write_csv(name, rows):
    tmp=public/(name+'.tmp')
    with tmp.open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f); w.writerow(HEADER); w.writerows(rows)
    tmp.replace(public/name)
def publish_recent():
    # 工作台每 15 分钟同步这个小文件（最近 3 天）；完整历史在 history.csv
    write_csv('recent.csv', db.execute('select * from samples where slot>=? order by observed,video',(int(time.time())-3*86400,)))
def publish():
    publish_recent()
    # 完整历史和本机图表越积越大，工作台只同步 recent.csv，所以这两份每小时重写一次
    history=public/'history.csv'
    if '--repair' not in sys.argv and history.exists() and 0<=time.time()-history.stat().st_mtime<3300: return
    write_csv('history.csv', db.execute('select * from samples order by observed,video'))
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
def fetch(url):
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
    except OSError: status='fetch_failed'  # docker 起不来时记失败，不让整轮中断、已采到的照常发布
    except (ValueError,KeyError,TypeError,AttributeError,IndexError): values=[None]*4;status='invalid_response'
    return values,status

# 按视频 ID 避免同一时段改名重采，按本机最后采集时段排序，超时未执行的下轮优先。
db.execute('create index if not exists samples_by_slot on samples(slot)')
seen = {r[0].rsplit('/', 1)[-1] for r in db.execute('select video from samples where slot=?', (slot,))}
todo=[]
for url in urls:
    if original_slot!=slot and not db.execute("select 1 from samples where slot=? and video=? and status!='ok'",(original_slot,url)).fetchone(): continue
    if url.rsplit('/', 1)[-1] not in seen:
        todo.append(url)
todo.sort(key=lambda u: db.execute('select max(slot) from samples where video=?', (u,)).fetchone()[0] or 0)

# 并行采集（视频多时一轮也能在 15 分钟内采完）；并发数 DTK_WORKERS，默认 4。
# 写库只在主线程，采集时间（observed）在写入那一刻取，所以 CSV 按 observed 排序后新行总在末尾。
# 一轮最多跑 DEADLINE 秒（systemd 14 分钟上限之前收尾），没轮到的视频这个时段记为缺失，下一轮照常。
from concurrent.futures import ThreadPoolExecutor, as_completed
WORKERS=max(1,min(16,int(os.environ.get('DTK_WORKERS','4') or 4)))
DEADLINE=time.time()+12*60
done=0; last_pub=time.time()
with ThreadPoolExecutor(max_workers=WORKERS) as pool:
    it=iter(todo); running={}
    def submit_next():
        if time.time()>=DEADLINE: return False
        u=next(it,None)
        if u is None: return False
        running[pool.submit(fetch,u)]=u; return True
    for _ in range(WORKERS):
        if not submit_next(): break
    while running:
        fut=next(as_completed(list(running)))
        url=running.pop(fut)
        values,status=fut.result()
        now=dt.datetime.now(tz).isoformat(timespec='seconds')
        with db: db.execute('insert or ignore into samples values(?,?,?,?,?,?,?,?)',(url,slot,now,*values,status))
        print(url.rsplit('/',1)[1],status,flush=True)
        done+=1
        if done%25==0 or time.time()-last_pub>60:
            publish_recent(); last_pub=time.time()
        submit_next()
skipped=len(todo)-done
if skipped: print(f'deadline: {skipped} videos not collected this slot',flush=True)
publish()
