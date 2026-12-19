"""只读检查私有备份。只把固定的检查项和计数发给日志。"""
import datetime as dt
import http.client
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
            require(path == self.triggers or path.startswith(self.objects + '?') or
                    path.startswith(self.objects + '/backup/'), '只允许备份或定时查询')
        else:
            require(path in (self.logs, self.db), '只允许日志和配置查询')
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

    def directory(self):
        data, info = self.query(self.objects + '?' + urlencode({'prefix': 'backup/', 'delimiter': '/', 'limit': 1000}))
        groups = info.get('delimited', info.get('delimitedPrefixes', []))
        if isinstance(data, dict):
            groups = data.get('delimitedPrefixes', groups)
        dates = sorted(g[7:-1] for g in groups if re.fullmatch(r'backup/\d{4}-\d{2}-\d{2}/', g))
        show('directory', results=len(data), days=len(dates), first=dates[:1], last=dates[-1:],
             more=bool(info.get('cursor') or info.get('is_truncated')))

    def object(self, key, cap=128 << 20):
        require(re.fullmatch(r'backup/\d{4}-\d{2}-\d{2}/(?:manifest\.json|(?:[0-9a-f-]{36}/)?[a-z_0-9]+\.\d{3,8}\.ndjson)', key),
                '不合法的分片路径')
        return self._call(self.objects + '/' + key, cap=cap, optional=True)

    def inventory(self):
        today = dt.datetime.now(dt.timezone.utc).date()
        for n in range(4):
            day = (today - dt.timedelta(days=n)).isoformat()
            root = 'backup/' + day + '/'
            raw = self.object(root + 'manifest.json', 16 << 20)
            if raw is None:
                legacy = self.object(root + 'users.000.ndjson')
                show('archive', day=day, manifest=False, users_part=legacy is not None)
                continue
            m = json.loads(raw)
            show('archive', day=day, manifest=True, date_match=m.get('day') == day,
                 tables=len(m['tables']), parts=sum(len(t['parts']) for t in m['tables']),
                 rows=sum(int(t['rows']) for t in m['tables']), files=int(m['attachments']))


def main():
    remote = Reader()
    good = True
    for method in (remote.schedule, remote.config, remote.telemetry, remote.directory, remote.inventory):
        try:
            method()
        except Exception as error:
            show(method.__name__, failure=str(error) if isinstance(error, Problem) else type(error).__name__)
            good = False
    return 0 if good else 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as error:
        show('stop', failure=str(error) if isinstance(error, Problem) else type(error).__name__)
        sys.exit(1)
