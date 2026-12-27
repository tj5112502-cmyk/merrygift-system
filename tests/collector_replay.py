"""隔离运行真实采集脚本。只读模拟的清单和 Docker 返回，不使用服务器环境或外部服务。"""
import csv
import io
import json
import os
from pathlib import Path
import runpy
import sqlite3
import subprocess
import tempfile
from contextlib import redirect_stdout
from unittest.mock import patch

script = Path('collector/dtk-trends/collect.py')
start = 1800000000
urls = [f'https://www.tiktok.com/@test/video/{90000000+i}' for i in range(215)]
calls = []
clock = [start]
targets = urls + [urls[0].replace('@test', '@alias'), 'invalid']
def fetch(cmd, **kwargs):
    video = cmd[-1].split('/')[-1]
    calls.append(video)
    result = {'content_id': video, 'stats': dict(play_count=1, digg_count=0, comment_count=0, share_count=0)}
    return subprocess.CompletedProcess(cmd,0,stdout=json.dumps(dict(result=result)))

def serve(req, timeout):
    if targets is None:
        raise OSError('offline')
    assert req.get_header('X-dtk-capacity') == '250'
    return io.BytesIO('\n'.join(targets).encode())

with tempfile.TemporaryDirectory(dir='.') as directory:
    root = Path(directory)
    (root/'public').mkdir()
    (root/'chart.html').write_text('/*DATA*/{}')
    def path(p):
        assert p in ('/opt/dtk-trends','/var/lib/dtk-trends','/etc/dtk-trends.env')
        return root/'absent' if p.startswith('/etc/') else root

    def run():
        calls.clear()
        with patch.dict(os.environ,dict(DTK_TARGETS_URL='https://invalid.example/',DTK_API_KEY='fixture',
                                        DTK_BATCH_SIZE='250',DTK_WORKERS='1'),clear=True), \
             patch('urllib.request.urlopen',serve), patch('subprocess.run',fetch), \
             patch('pathlib.Path',path), patch('time.time',lambda:clock[0]), redirect_stdout(io.StringIO()):
            state = runpy.run_path(str(script))
            state['db'].close()
    run()
    assert len(set(calls)) == len(calls) == 215, len(calls)
    run()
    assert not calls, 'must not repeat the same slot'
    clock[0] += 900
    targets = None
    run()
    assert len(calls) == 215, 'network failure must keep the last good batch'
    with (root/'public/recent.csv').open(encoding='utf-8-sig') as result:
        rows = list(csv.DictReader(result))
        assert len(rows) == 430 and all(r['status']=='ok' for r in rows)
    clock[0] += 900
    targets = []
    run()
    assert not calls, 'empty list pauses collection'
    assert (root/'targets.txt').read_text() == ''
    with sqlite3.connect(root/'history.sqlite') as db:
        assert db.execute('SELECT COUNT(*) FROM samples').fetchone()[0] == 430
    clock[0] += 900
    targets = urls
    base = fetch
    def slow(cmd, **kwargs):
        clock[0] += 90
        return base(cmd, **kwargs)
    fetch = slow
    run()
    first = set(calls)
    assert 0 < len(first) < 215
    clock[0] = start+6*900
    run()
    assert calls and first.isdisjoint(calls), 'deadline must not keep sampling only the head'
    # 完整历史约每小时重写一次，工作台同步的 recent.csv 每轮都更新
    fetch = base
    full = root/'public/history.csv'
    targets = urls[:3]
    clock[0] += 900
    os.utime(full,(clock[0]-600,)*2)
    before = full.read_bytes()
    run()
    assert calls and full.read_bytes() == before
    assert (root/'public/recent.csv').read_bytes() != before
    clock[0] += 900
    os.utime(full,(clock[0]-3400,)*2)
    run()
    assert full.read_bytes() != before
    # docker 起不来：记失败、照常发布，不中断整轮
    def broken(cmd, **kwargs):
        calls.append(cmd[-1])
        raise FileNotFoundError('docker')
    fetch = broken
    clock[0] += 900
    run()
    with (root/'public/recent.csv').open(encoding='utf-8-sig') as result:
        slot = str(int(clock[0])//900*900)
        assert [r['status'] for r in csv.DictReader(result) if r['slot_unix']==slot] == ['fetch_failed']*3
