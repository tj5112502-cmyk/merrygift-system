"""仅在私有核验分支使用 Wrangler 的短期远程预览，不发布版本、不绑定域名。"""
import hashlib
import http.client
import json
import os
from pathlib import Path
import secrets
import signal
import subprocess
import sys
import tempfile
import time
import tomllib

LIVE = 'fb004281-b48c-4026-a543-ef142b657c48'
ROOT = Path.cwd()
PORT = 8797


class Stop(Exception):
    pass


def emit(label, **data):
    print('BACKUP_CHECK ' + json.dumps({'item': label, **data}, separators=(',', ':')), flush=True)


def require(condition, code):
    if not condition:
        raise Stop(code)


def precheck(conf, token, stage):
    # 只核对实际流量，不取任何 Worker 密钥。
    cx = http.client.HTTPSConnection('api.cloudflare.com', timeout=20)
    try:
        cx.request('GET', '/client/v4/accounts/' + conf['account_id'] + '/workers/scripts/merrygift/deployments',
                   headers={'Authorization': 'Bearer ' + token})
        res = cx.getresponse()
        require(res.status == 200, 'read-live')
        data = json.loads(res.read())['result']['deployments']
        v = max(data, key=lambda x: x['created_on'])['versions']
        ok = len(v) == 1 and v[0]['percentage'] == 100 and v[0]['version_id'] == LIVE
        emit('traffic', stage=stage, unchanged=ok)
        require(ok, 'traffic-changed')
    finally:
        cx.close()


def entry(directory, conf, active):
    db = conf['d1_databases'][0]
    require(conf['name']=='merrygift' and db['binding']=='DB' and db['database_name']=='merrygift-hub-apac','config')
    # 预览仅绑定现有数据库。预览代码只经 getSetting 发起一次键查询。
    (directory/'wrangler.toml').write_text(f"""
name = "merrygift"
main = "worker.mjs"
compatibility_date = "{conf['compatibility_date']}"
account_id = "{conf['account_id']}"
workers_dev = false
[[d1_databases]]
binding = "DB"
database_name = "{db['database_name']}"
database_id = "{db['database_id']}"
preview_database_id = "{db['database_id']}"
""")
    source = Path('preview-bundle.mjs').read_text()
    require('INSERT INTO' not in source and 'UPDATE settings' not in source and 'DELETE FROM' not in source and
            source.count('SELECT value, encrypted FROM settings WHERE key = ?') == 1, 'unsafe-bundle')
    def pair():
        value = secrets.token_hex(32)
        return value, hashlib.sha256(value.encode()).hexdigest()
    check, check_hash = pair()
    post, post_hash = pair() if active else (None, 'disabled')
    for marker, replacement in [('__CHECK_HASH__',check_hash),('__POST_HASH__',post_hash),
                                ('__END_TIME__',str(int(time.time()*1000)+140000))]:
        require(source.count(marker)==1, 'unexpected-placeholder')
        source = source.replace(marker,replacement)
    (directory/'worker.mjs').write_text(source)
    return check, post


def local(method, path, value):
    cx = http.client.HTTPConnection('127.0.0.1', PORT, timeout=20)
    try:
        cx.request(method, path, headers={'X-MerryGift-Drill': value, 'Cache-Control':'no-store', 'Connection':'close'})
        res = cx.getresponse()
        require(res.status == 200, 'preview-http-' + str(res.status))
        data = json.loads(res.read(256))
        require(data['state'] in ('missing-binding','invalid-config','ready','configuration-unavailable',
                                   'accepted','not-confirmed'), 'preview-state')
        require(type(data['http']) is int and 0 <= data['http'] < 600, 'preview-result')
        return data
    finally:
        cx.close()


def once(conf, token, active):
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)/'worker'
        folder.mkdir(mode=0o700)
        challenge, post = entry(folder, conf, active)
        env = dict(HOME=tmp, PATH=os.environ['PATH'], CI='true', CLOUDFLARE_API_TOKEN=token,
                   WRANGLER_SEND_METRICS='false', WRANGLER_LOG_PATH=tmp+'/wrangler.log', XDG_CONFIG_HOME=tmp,
                   CLOUDFLARE_CF_FETCH_ENABLED='false')
        cmd = [str(ROOT/'node_modules/.bin/wrangler'), 'dev', '--remote', '--ip', '127.0.0.1', '--port', str(PORT),
               '--config', 'wrangler.toml', '--no-bundle', '--no-live-reload', '--no-show-interactive-dev-session',
               '--log-level', 'error']
        # 不将 Wrangler 的预览地址、日志或临时配置传到 Actions 输出。
        with tempfile.TemporaryFile(dir=tmp) as buf:
            proc = subprocess.Popen(cmd, cwd=folder, env=env, stdin=subprocess.DEVNULL, stdout=buf, stderr=buf, start_new_session=True)
            try:
                limit = time.monotonic()+85
                state = 'init'
                while time.monotonic() < limit and proc.poll() is None:
                    time.sleep(2)
                    try:
                        data = local('GET', '/preflight', challenge)
                    except (OSError, http.client.HTTPException, Stop) as error:
                        state = str(error) if isinstance(error, Stop) else type(error).__name__
                        continue
                    emit('preflight', **data)
                    require(data['state']=='ready' and data['http']==0, 'channel-not-ready')
                    if not active:
                        emit('read-only', attempts=0)
                        return
                    # 只允许一次 POST。超时、无回执和拒收均停止，禁止重试。
                    emit('attempt', count=1)
                    result = local('POST', '/test', post)
                    emit('receipt', **result)
                    require(result['state']=='accepted' and 200 <= result['http'] < 300, 'not-confirmed')
                    return
                buf.seek(0)
                text = buf.read(128000).lower()
                flags = [s for s in ['subdomain','authentication','unknown argument','permission','error code',
                                    'preview_database_id','no routes','not found','invalid','bundle','timed out'] if s.encode() in text]
                emit('preview-unavailable', state=state, hints=flags, running=proc.poll() is None)
                raise Stop('no-preview')
            finally:
                if proc.poll() is None:
                    os.killpg(proc.pid,signal.SIGTERM)
                    try:
                        proc.wait(timeout=8)
                    except subprocess.TimeoutExpired:
                        os.killpg(proc.pid,signal.SIGKILL)
                        proc.wait()


def main():
    require(sys.argv[1:] in (['preflight'],['send-one']), 'unknown-mode')
    token = os.environ.pop('CLOUDFLARE_API_TOKEN', '').strip()
    require(token and token.isascii() and token.isprintable(), 'configuration')
    conf = tomllib.loads(Path('wrangler.toml').read_text())
    precheck(conf, token, 'before')
    try:
        once(conf, token, sys.argv[1]=='send-one')
    finally:
        precheck(conf, token, 'after')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        emit('stop', reason=str(error) if isinstance(error, Stop) else type(error).__name__)
        sys.exit(1)
