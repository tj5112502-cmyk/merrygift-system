"""只读检查私有备份。只把固定的检查项和计数发给日志。"""
import datetime as dt
import http.client
import hashlib
import json
import os
import re
import sys
import time
import tomllib
from pathlib import Path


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

    def _call(self, path, payload=None, cap=8 << 20):
        if payload is None:
            require(path in (self.triggers, self.deploys) or path == self.objects + '/backup/2026-12-19/manifest.json', '只允许备份或定时查询')
        else:
            require(path == self.db, '只允许日志和配置查询')
        # 限制请求频率，为正常业务保留余量。
        time.sleep(max(0, getattr(self, '_next', 0) - time.monotonic()))
        self._next = time.monotonic() + 0.48
        cx = http.client.HTTPSConnection('api.cloudflare.com', timeout=45)
        try:
            cx.request('GET' if payload is None else 'POST', self.root + path,
                       json.dumps(payload) if payload is not None else None, self.headers)
            res = cx.getresponse()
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
        # 只核对开关和结构，不读线上业务行。密文和真实值均不会离开 D1。
        result, _ = self.query(self.db, {'sql': """
          SELECT EXISTS(SELECT 1 FROM settings WHERE key='lark_webhook' AND length(value)>0) configured,
                 EXISTS(SELECT 1 FROM settings WHERE key='lark_webhook' AND encrypted=1 AND length(value)>0) protected,
                 (SELECT COUNT(*) FROM d1_migrations) migrations,
                 (SELECT COUNT(*) FROM sqlite_schema WHERE
                   (type='table' AND name='kol_sample_progress_cache') OR
                   (type='trigger' AND name='kol_sample_progress_refresh') OR
                   (type='index' AND name='kol_sample_progress_visit')) progress_schema"""})
        r = result[0]['results'][0]
        show('settings', configured=r['configured'] == 1, encrypted=r['protected'] == 1,
             migrations=int(r['migrations']), progress_schema=r['progress_schema'] == 3)
        require(r['configured'] == r['protected'] == 1 and int(r['migrations']) == 90 and r['progress_schema'] == 3, '设置或版本不匹配')

    deploys = '/workers/scripts/merrygift/deployments'

    def current(self):
        data, _ = self.query(self.deploys)
        live = max(data['deployments'], key=lambda d: d['created_on'])
        versions = live['versions']
        require(all(re.fullmatch('[a-f0-9-]{36}', v['version_id']) for v in versions), '部署信息不完整')
        require(len(versions)==1 and versions[0]['version_id']=='abc70f62-a7e1-4a35-8f57-c9afaf97bd33' and versions[0]['percentage']==100,'版本或流量需复核')
        show('live', versions=[(v['version_id'], int(v['percentage'])) for v in versions],
             at=dt.datetime.fromisoformat(live['created_on'].replace('Z', '+00:00')).isoformat())

    def schedule(self):
        result, _ = self.query(self.triggers)
        crons = {s['cron'] for s in result['schedules']}
        show('schedule', total=len(crons), daily='35 20 * * *' in crons, review='7 * * * *' in crons)
        require(crons == set(tomllib.loads(Path('wrangler.toml').read_text())['triggers']['crons']), '定时配置不一致')


if __name__ == '__main__':
    try:
        reader = Reader()
        reader.current()
        reader.schedule()
        reader.config()
        data = reader._call(reader.objects + '/backup/2026-12-19/manifest.json', cap=16 << 20)
        sha = hashlib.sha256(data).hexdigest()
        require(sha == '311a6a1e8b404a190a124dc42c286170bb9b391bc251072de875aaaf658fcc20', '正式归档清单有变化')
        show('confirmed', day='2026-12-19', digest=sha)
    except Exception as e:
        show('stop', failure=str(e) if isinstance(e, Problem) else type(e).__name__)
        sys.exit(1)
