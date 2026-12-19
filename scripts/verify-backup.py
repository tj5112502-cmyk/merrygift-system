"""只读检查私有备份。只把固定的检查项和计数发给日志。"""
import datetime as dt
import http.client
import hashlib
import socket
import sqlite3
import subprocess
import json
import os
import re
import sys
import time
import tomllib
from pathlib import Path
from urllib.parse import urlencode


class Problem(Exception):
    """仅容纳预设的错误和 HTTP 状态，不带远端响应或业务对象名。"""


def require(ok, reason):
    if not ok:
        raise Problem(reason)


def show(item, **data):
    print('BACKUP_CHECK ' + json.dumps(dict(item=item, **data), ensure_ascii=False, separators=(',', ':')), flush=True)


LEGACY = 'users apps shops api_clients orders order_items affiliate_orders ai_routes ai_calls audit_log settings'.split()
FULL = []
PREFIXES = ['kol/', 'assets/', 'thumbs/', 'media/', 'cuts/', 'kb/', 'img/']


class Reader:
    # 不接受自定义远端，不跟随重定向，不经第三方 SDK，不输出响应正文。
    objects = '/r2/buckets/merrygift-raw/objects'
    logs = '/workers/observability/telemetry/query'
    triggers = '/workers/scripts/merrygift/schedules'

    def __init__(self):
        conf = tomllib.loads(Path('wrangler.toml').read_text())
        account = conf['account_id']
        db = conf['d1_databases'][0]
        require(re.fullmatch('[0-9a-f]{32}', account)
                and db['database_name'] == 'merrygift-hub-apac'
                and re.fullmatch('[0-9a-f-]{36}', db['database_id'])
                and conf['r2_buckets'][0]['bucket_name'] == 'merrygift-raw'
                and conf['name'] == 'merrygift', '配置不匹配')
        self.root = '/client/v4/accounts/' + account
        self.db = '/d1/database/' + db['database_id'] + '/query'
        token = os.environ.pop('CLOUDFLARE_API_TOKEN', '').strip()
        require(token and token.isascii() and token.isprintable(), '未配置可用的请求凭据')
        self.headers = {'Authorization': 'Bearer ' + token,
                        'Content-Type': 'application/json'}

    def _call(self, path, payload=None, cap=8 << 20, optional=False):
        if payload is None:
            require(path in (self.triggers, self.deploys) or path.startswith(self.objects + '?') or
                    path.startswith(self.objects + '/backup/'), '只允许备份或定时查询')
        else:
            require(path in (self.logs, self.db), '只允许日志和配置查询')
        # 限制请求频率，为正常业务保留余量。
        time.sleep(max(0, getattr(self, '_next', 0) - time.monotonic()))
        self._next = time.monotonic() + 0.48
        cx = http.client.HTTPSConnection('api.cloudflare.com', timeout=45)
        try:
            cx.request('GET' if payload is None else 'POST', self.root + path,
                       json.dumps(payload) if payload is not None else None, self.headers)
            res = cx.getresponse()
            if optional and res.status == 404:
                return None
            require(res.status == 200, 'http-' + str(res.status))
            body = res.read(cap + 1)
            require(len(body) <= cap, '超过读取上限')
            return body
        finally:
            cx.close()

    def query(self, path, payload=None):
        result = json.loads(self._call(path, payload))
        require(result.get('success') is True, '接口未成功')
        return result['result'], result.get('result_info', {})

    def config(self):
        # 用单条主键查询取得布尔值。密文和真实值均不会离开 D1。
        result, _ = self.query(self.db, {'sql': """
          SELECT EXISTS(SELECT 1 FROM settings WHERE key='lark_webhook' AND length(value)>0) configured,
                 EXISTS(SELECT 1 FROM settings WHERE key='lark_webhook' AND encrypted=1 AND length(value)>0) protected,
                 (SELECT COUNT(*) FROM d1_migrations) migrations"""})
        r = result[0]['results'][0]
        show('settings', configured=r['configured'] == 1, encrypted=r['protected'] == 1,
             migrations=int(r['migrations']))

    deploys = '/workers/scripts/merrygift/deployments'

    def current(self):
        data, _ = self.query(self.deploys)
        live = max(data['deployments'], key=lambda d: d['created_on'])
        versions = live['versions']
        require(all(re.fullmatch('[a-f0-9-]{36}', v['version_id']) for v in versions), '部署信息不完整')
        show('live', versions=[(v['version_id'], int(v['percentage'])) for v in versions],
             at=dt.datetime.fromisoformat(live['created_on'].replace('Z', '+00:00')).isoformat())

    def cron_events(self):
        end = int(time.time() * 1000)
        body = {'view': 'events', 'limit': 100, 'queryId': 'merrygift-schedule-outcome',
                'timeframe': {'from': end - 48 * 3600_000, 'to': end},
                'parameters': {'datasets': ['cloudflare-workers'], 'filterCombination': 'and', 'filters': [
                    {'key': '$workers.scriptName', 'type': 'string', 'operation': 'eq', 'value': 'merrygift'},
                    {'key': '$workers.eventType', 'type': 'string', 'operation': 'eq', 'value': 'scheduled'},
                    {'key': '$workers.outcome', 'type': 'string', 'operation': 'neq', 'value': 'ok'}]}}
        data, _ = self.query(self.logs, body)
        crons = tomllib.loads(Path('wrangler.toml').read_text())['triggers']['crons']
        events = data['events']['events']
        seen = set()
        results = []
        for e in events:
            w = e.get('$workers', {})
            req = w.get('requestId', e.get('timestamp'))
            if req in seen:
                continue
            seen.add(req)
            event = w.get('event') or {}
            cron = event.get('cron')
            if cron not in crons:
                cron = next((c for c in crons if c in str(e.get('$metadata', {}).get('trigger', ''))), 'other')
            stamp = int(e['timestamp'])
            when = dt.datetime.fromtimestamp(stamp / 1000, dt.timezone.utc)
            state = w.get('outcome', '')
            results.append(dict(utc=when.isoformat(), cron=cron, state=state if re.fullmatch('[a-zA-Z]{1,45}',state) else 'other'))
        show('scheduled-non-ok', events=len(events), requests=len(seen))
        for row in results[:10]:
            show('scheduled-status', **row)

    def past(self):
        for d in ['2026-11-25', '2026-11-26', '2026-11-27', '2026-12-18']:
            root = 'backup/' + d + '/'
            files = dict(self.listing(root))
            missing = [t for t in LEGACY if root + t + '.000.ndjson' not in files]
            plan = legacy(d, files)
            show('legacy-index', day=d, missing=missing, contiguous=True, objects=len(files))
        # 两个小表的最早现存记录日期，仅作旧版空表旁证，不取用户标识。
        result, _ = self.query(self.db, {'sql': """SELECT
             (SELECT MIN(created_at) FROM api_clients) AS client,
             (SELECT MIN(at) FROM ai_calls) AS ai,
             (SELECT COUNT(*) FROM sqlite_schema WHERE type='table' AND name IN
              ('kol_creator_accounts','kol_followups','kol_touchpoints','kol_intake')) AS extra"""})
        r = result[0]['results'][0]
        show('dates', extra=int(r['extra']), **{f: dt.datetime.fromtimestamp(int(r[f]), dt.timezone.utc)
                                                .date().isoformat() if r[f] else None for f in ['client', 'ai']})

    def metadata(self):
        for prefix in ('backup/2026-12-18/', 'img/'):
            data, info = self.query(self.objects + '?' + urlencode({'prefix':prefix,'per_page':1000}))
            m = data[0] if data else {}
            show('metadata', category=prefix.split('/')[0], page=len(data), pagination=bool(info.get('cursor')),
                 truncated=info.get('is_truncated') is True, etag=bool(m.get('etag')), checksums=bool(m.get('checksums')),
                 uploaded=bool(m.get('uploaded')), key=bool(m.get('key')))

    def schedule(self):
        result, _ = self.query(self.triggers)
        crons = {s['cron'] for s in result['schedules']}
        show('schedule', total=len(crons), daily='35 20 * * *' in crons, review='7 * * * *' in crons)

    def telemetry(self):
        end = int(time.time() * 1000)
        body = {'view': 'events', 'limit': 100, 'queryId': 'merrygift-backup-check',
                'timeframe': {'from': end - 48 * 3600_000, 'to': end},
                'parameters': {'datasets': ['cloudflare-workers'], 'filterCombination': 'and', 'filters': [
                    {'key': '$workers.scriptName', 'type': 'string', 'operation': 'eq', 'value': 'merrygift'},
                    {'key': '$metadata.message', 'type': 'string', 'operation': 'includes', 'value': '[backup:'}]}}
        data, _ = self.query(self.logs, body)
        events = data['events']['events']
        show('logs48h', events=len(events), **{
            k: sum('[backup:' + k + ']' in str(e.get('$metadata', {}).get('message', '')) for e in events)
            for k in ('ok', 'error', 'alert-failed')})
        # 对照同 Worker 定时记录，避免把错误查询或无日志误判成没有故障。
        filters = body['parameters']['filters']
        filters[1] = {'key': '$workers.eventType', 'type': 'string', 'operation': 'eq', 'value': 'scheduled'}
        body['queryId'] = 'merrygift-schedule-check'
        data, _ = self.query(self.logs, body)
        scheduled = [e.get('$workers', {}) for e in data['events']['events']]
        show('sample', scheduled=len(scheduled), ok=sum(x.get('outcome') == 'ok' for x in scheduled))
        filters[1] = {'key': '$metadata.message', 'type': 'string', 'operation': 'includes', 'value': '[alert:'}
        body['queryId'] = 'merrygift-alert-check'
        data, _ = self.query(self.logs, body)
        show('general48h', failures=len(data['events']['events']))

    def listing(self, prefix, delimiter=False):
        """API 的 cursor 是不透明字符串，不输出。分页异常立即停止。"""
        require(prefix == 'backup/' or re.fullmatch(r'backup/[0-9]{4}-[0-9]{2}-[0-9]{2}/', prefix)
                or prefix in PREFIXES, '目录不在核对范围内')
        params = {'prefix': prefix, 'per_page': 1000}
        if delimiter:
            params['delimiter'] = '/'
        seen = set()
        previous = ''
        for _ in range(800):
            data, info = self.query(self.objects + '?' + urlencode(params))
            keys = info.get('delimited', info.get('delimitedPrefixes', [])) if delimiter else data
            require(isinstance(keys, list), '目录无法读取')
            for item in keys:
                key = item if delimiter else item.get('key', item.get('name'))
                require(isinstance(key, str) and key.startswith(prefix), '目录格式不匹配')
                require(key > previous, '目录分页未前进')
                previous = key
                yield key, None if delimiter else (int(item['size']), str(item.get('etag', '')).strip('"'))
            cursor = info.get('cursor')
            if not info.get('is_truncated', info.get('truncated', bool(cursor))):
                return
            require(cursor and cursor not in seen, '分页信息不完整')
            params['cursor'] = cursor
            seen.add(cursor)
        raise Problem('超过分页预算')

    def object(self, key, cap=128 << 20):
        require(re.fullmatch(r'backup/\d{4}-\d{2}-\d{2}/(?:manifest\.json|(?:[0-9a-f-]{36}/)?[a-z_0-9]+\.\d{3,8}\.ndjson)', key),
                '不合法的分片路径')
        return self._call(self.objects + '/' + key, cap=cap)


def archive_days(reader):
    days = [key[7:-1] for key, _ in reader.listing('backup/', True)
            if re.fullmatch(r'backup/\d{4}-\d{2}-\d{2}/', key)]
    require(days, '无可用日期')
    date = dt.date.fromisoformat
    require(date(days[-1]) <= dt.datetime.now(dt.timezone.utc).date(), '发现未来目录')
    show('directory', days=len(days), first=days[0], last=days[-1],
         gaps=(date(days[-1])-date(days[0])).days+1-len(days))
    return days


def inventory(reader, days):
    newest = None
    for day in reversed(days[-36:]):
        root = 'backup/' + day + '/'
        index = dict(reader.listing(root))
        manifest = root + 'manifest.json' in index
        n = sum(root + t + '.000.ndjson' in index for t in LEGACY)
        show('inventory', day=day, manifest=manifest, first_parts=n, objects=len(index),
             size=sum(z[0] for z in index.values()))
        if not newest:
            newest = day, index
    return newest


def legacy(day, index):
    require(day < '2026-12-19', '新备份必须有正式清单')
    root = 'backup/' + day + '/'
    tables = []
    for t in LEGACY:
        items = sorted(k for k in index if k.startswith(root + t + '.'))
        parts = []
        for i, k in enumerate(items):
            require(k == root + f'{t}.{i:03d}.ndjson', '旧版分片编号不连续')
            parts.append(dict(key=k, bytes=index[k][0]))
        tables.append(dict(table=t, parts=parts))
    require(sum(len(t['parts']) for t in tables) == len(index), '旧版目录有额外对象')
    return {'version': 0, 'day': day, 'tables': tables}


# Restore only the local schema. All rows are bound parameters, no raw SQL from R2.
def schema(up_to):
    db = sqlite3.connect(':memory:')
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('PRAGMA temp_store=MEMORY')
    files = sorted(Path('migrations').glob('*.sql'))[:up_to]
    require(len(files) == up_to and all(f.name.startswith(f'{i:04d}_') for i, f in enumerate(files, 1)), '迁移目录未对齐')
    for f in files:
        db.executescript(f.read_text())
    require(db.execute('PRAGMA database_list').fetchone()[2] == '', '非内存库')
    # 只清理这个进程刚建立的内存库中由迁移生成的默认值。
    db.executescript('PRAGMA foreign_keys=ON; DELETE FROM ai_routes; DELETE FROM settings;')
    require(db.execute('PRAGMA foreign_keys').fetchone() == (1,), '外键未开启')
    return db


def receive(stream):
    n = int(stream.readline(16))
    require(0 < n <= 128 << 20, '帧长度非法')
    data = stream.read(n)
    require(len(data) == n, '分片传输不完整')
    return data


def send(stream, data):
    stream.write((str(len(data)) + '\n').encode())
    stream.write(data)


def offline(stream):
    plan = json.loads(receive(stream))
    old = plan['version'] == 0
    names = LEGACY if old else FULL
    require([t['table'] for t in plan['tables']] == names, '表顺序不匹配')
    migration_count = 63 if old else 88
    db = schema(migration_count)
    totals = []
    with db:
        for t, item in zip(names, plan['tables'], strict=True):
            # 标识符取自本地迁移与固定清单，绝不拼接归档里的字段名。
            fields = tuple(v[1] for v in db.execute(f'PRAGMA table_info("{t}")'))
            require(fields and db.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0] == 0, '目标表不为空')
            insert = f'INSERT INTO "{t}" VALUES (' + ','.join('?' for f in fields) + ')'
            n = length = 0
            for i, part in enumerate(item['parts']):
                if old:
                    part.update(json.loads(receive(stream)))
                blob = receive(stream)
                require(len(blob) == part['bytes'] and hashlib.sha256(blob).hexdigest() == part['sha256'], '隔离区分片摘要不符')
                lines = blob.split(b'\n')
                require(len(lines) == part['rows'], '分片行数不符')
                if old:
                    require(0 < len(lines) <= 5000 and (i+1 == len(item['parts']) or len(lines) == 5000), '旧版中间分片不满')
                rows = []
                for line in lines:
                    record = json.loads(line)
                    require(tuple(record) == fields, '归档字段与迁移不符')
                    rows.append(tuple(record.values()))
                db.executemany(insert, rows)
                # 不依赖有连续的 rowid。按本次插入的顺序复读，核对所有列。
                reread = db.execute(f'SELECT * FROM "{t}" NOT INDEXED ORDER BY rowid DESC LIMIT ?', (len(rows),))
                require(all(a == b for a, b in zip(reversed(rows), reread, strict=True)), '导入前后内容不一致')
                n += len(rows)
                length += len(blob)
            count = db.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]
            require(n == count == item.get('rows', n), '恢复后的表行数不符')
            totals.append(dict(name=t, rows=n, parts=len(item['parts']), size=length))
    require(stream.read(1) == b'', '发现多余分片')
    require(not db.execute('PRAGMA foreign_key_check').fetchone(), '外键校验失败')
    require(db.execute('PRAGMA integrity_check').fetchall() == [('ok',)], '数据库完整性校验失败')
    missing = db.execute("""SELECT EXISTS(SELECT 1 FROM order_items i WHERE NOT EXISTS(
             SELECT 1 FROM orders o WHERE o.shop_id=i.shop_id AND o.order_id=i.order_id))""").fetchone()[0]
    db.close()
    return dict(tables=totals, migrations=migration_count, fk=True, integrity=True, matched_orders=not missing)


def isolated(plan, source):
    # 仅将数据通过匿名管道传入没有网络、没有凭据的短生命周期进程。
    cmd = ['/usr/bin/unshare', '--net']
    if os.getuid() != 0:
        cmd = ['/usr/bin/sudo', '-n', '--', *cmd, '--setgid='+str(os.getgid()), '--setuid='+str(os.getuid())]
    cmd += ['/usr/bin/python3', '-I', '-B', str(Path(__file__).resolve()), '--offline']
    with subprocess.Popen(cmd, env={'LANG': 'C.UTF-8', 'PATH': '/usr/bin:/bin'}, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as child:
        try:
            send(child.stdin, json.dumps(plan, separators=(',', ':')).encode())
            for obj in source:
                send(child.stdin, obj)
            child.stdin.close()
        except BrokenPipeError:
            pass
        except BaseException:
            child.kill()
            raise
        reply = child.stdout.read(32768)
        require(child.wait(timeout=90) == 0 and reply, '隔离恢复过程未完成')
        status = json.loads(reply)
        if 'error' in status:
            raise Problem('隔离校验未通过 ' + status['error'])
        return status


def legacy_run(reader, days):
    day, index = inventory(reader, days)
    manifest = legacy(day, index)
    counters = {'downloaded': 0, 'etag_matches': 0}

    def source():
        for item in manifest['tables']:
            for part in item['parts']:
                key = part['key']
                size, tag = index[key]
                require(0 < size <= 128 << 20, '旧版分片大小超过上限')
                blob = reader.object(key, size)
                require(len(blob) == size, '传输字节数不符')
                if re.fullmatch('[a-f0-9]{32}', tag):
                    # 旧版没有原始 SHA-256。仅按 R2 的单段 ETag 核对传输。
                    require(hashlib.md5(blob, usedforsecurity=False).hexdigest() == tag, '旧版 ETag 不符')
                    counters['etag_matches'] += 1
                counters['downloaded'] += 1
                yield json.dumps(dict(sha256=hashlib.sha256(blob).hexdigest(), rows=1+blob.count(b'\n'))).encode()
                yield blob

    status = isolated(manifest, source())
    require(index == dict(reader.listing('backup/' + day + '/')), '旧版目录在恢复期间变化')
    totals = status.pop('tables')
    for row in totals:
        show('table', **row)
    show('legacy', day=day, tables=len(totals), with_data=sum(x['rows'] > 0 for x in totals),
         rows=sum(x['rows'] for x in totals), size=sum(x['size'] for x in totals), **counters, **status)
    require(status['matched_orders'], '明细存在缺失订单')
    require(all(x['rows'] for x in totals), '无清单的空表无法断定是否完整')


def main():
    remote = Reader()
    failed = False
    for method in (remote.current, remote.schedule, remote.config, remote.telemetry, remote.cron_events, remote.past, remote.metadata):
        try:
            method()
        except Exception as error:
            show(method.__name__, failure=error_code(error))
            failed = True
    require(not failed, '部分只读证据不足')


def error_code(error):
    if isinstance(error, Problem):
        return str(error)
    trace = error.__traceback__
    while trace.tb_next:
        trace = trace.tb_next
    return type(error).__name__ + '-' + str(trace.tb_lineno)


if __name__ == '__main__':
    if sys.argv[1:] == ['--offline']:
        try:
            require('CLOUDFLARE_API_TOKEN' not in os.environ and socket.if_nameindex() == [(1, 'lo')], '隔离网络未就绪')
            answer = offline(sys.stdin.buffer)
        except Exception as error:
            answer = {'error': error_code(error)}
        print(json.dumps(answer))
    else:
        try:
            main()
        except Exception as error:
            show('stop', failure=error_code(error))
            sys.exit(1)
