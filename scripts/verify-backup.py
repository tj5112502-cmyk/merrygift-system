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


FULL = '''
users apps shops api_clients orders order_items affiliate_orders
ai_routes ai_calls audit_log settings shop_credentials sku_costs products
product_skus product_changes product_perf_days after_sales after_sale_items tickets fin_statements
fin_transactions ad_spend_manual ads_upload_days ads_stores ads_campaigns ads_days creators
creator_radar kol_projects kol_collabs kol_versions kol_reviews kol_ai_checks kol_changes
kol_approvals kol_payments kol_deliverables kol_assets kol_events kol_issues kol_ratings
kol_scores kol_sample_plans kol_samples kol_conversations kol_messages outreach_templates outreach_batches
outreach_items live_slots own_lives own_videos own_video_days media_assets footage_meta
clips cuts cut_versions cut_assets cut_clips cut_posts post_metrics
video_tracks video_project_products creator_videos video_hot video_samples video_stats video_stat_days
kb_items kb_versions kb_files kb_drafts kol_creator_accounts kol_followups kol_touchpoints
kol_intake kol_sample_progress_cache kol_sample_records
'''.split()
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

    def _call(self, path, payload=None, cap=8 << 20):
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
        show('live', versions=[(v['version_id'], int(v['percentage'])) for v in versions],
             at=dt.datetime.fromisoformat(live['created_on'].replace('Z', '+00:00')).isoformat())

    def window(self, begin, length, target, label):
        body = {'view': 'events', 'limit': 100, 'queryId': 'merrygift-archive-' + label,
                'timeframe': {'from': begin*1000, 'to': min((begin+length)*1000, int(time.time()*1000))},
                'parameters': {'datasets': ['cloudflare-workers'], 'filterCombination': 'and', 'filters': [
                    {'key': '$workers.scriptName', 'type': 'string', 'operation': 'eq', 'value': 'merrygift'},
                    {'key': '$workers.eventType', 'type': 'string', 'operation': 'eq', 'value': 'scheduled'}]}}
        data, _ = self.query(self.logs, body)
        matched = []
        results = {}
        known = tomllib.loads(Path('wrangler.toml').read_text())['triggers']['crons']
        histogram, timings = {}, []
        for e in data['events']['events']:
            w, meta = e.get('$workers', {}), e.get('$metadata', {})
            event = w.get('event', {}) or {}
            trigger = ' '.join(str(x) for x in (event.get('cron'), meta.get('trigger'), meta.get('message')))
            cron = next((c for c in known if c in trigger), 'other')
            histogram[cron] = histogram.get(cron, 0)+1
            if cron != target:
                continue
            outcome = w.get('outcome')
            key = 'absent' if not outcome else ('ok' if outcome=='ok' else 'non-ok')
            results[key] = results.get(key, 0)+1
            if outcome == 'ok':
                timings.append(int(e['timestamp']))
            if w.get('requestId') and w.get('requestId') not in matched:
                matched.append(w['requestId'])
        show('scheduled-window', at=begin, job=label, requests=len(matched), outcomes=results,
             events=len(data['events']['events']), observed=histogram, last=max(timings, default=None))
        return bool(results.get('ok')) and set(results) <= {'ok', 'absent'}

    def verify_window(self, day):
        base = int(dt.datetime.fromisoformat(day + 'T20:35:00+00:00').timestamp())
        backup = self.window(base-90, 18*60, '35 20 * * *', 'backup')
        check = self.window(base+32*60-90, 18*60, '7 * * * *', 'inspection')
        require(backup and check, '两次触发记录需复核')

    def previous_sample(self):
        # 固定先前观测的截止时间，区分缺少 outcome 的应用日志和明确失败的调用。
        end = int(dt.datetime.fromisoformat('2026-12-19T08:41:53+00:00').timestamp()*1000)
        data, _ = self.query(self.logs, {
            'view': 'events', 'limit': 100, 'queryId': 'merrygift-scheduled-sample-1',
            'timeframe': {'from': end - 48 * 3600_000, 'to': end},
            'parameters': {'datasets': ['cloudflare-workers'], 'filterCombination': 'and', 'filters': [
                {'key': '$workers.scriptName', 'type': 'string', 'operation': 'eq', 'value': 'merrygift'},
                {'key': '$workers.eventType', 'type': 'string', 'operation': 'eq', 'value': 'scheduled'}]}})
        events = data['events']['events']
        states = [e.get('$workers', {}).get('outcome') for e in events]
        show('previous-sample', events=len(events), ok=states.count('ok'), absent=sum(not x for x in states),
             non_ok=sum(bool(x) and x != 'ok' for x in states))
        for e in events:
            w = e.get('$workers', {})
            if w.get('outcome') != 'ok':
                stamp = int(e['timestamp'])
                show('unclassified', complete=bool(w.get('outcome')), timestamp=stamp,
                     is_backup=dt.datetime.fromtimestamp(stamp/1000,dt.timezone.utc).hour in (20,21),
                     related_ok=bool(w.get('requestId')) and any(y.get('$workers',{}).get('requestId') == w['requestId']
                         and y.get('$workers',{}).get('outcome') == 'ok' for y in events))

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

    def schedule(self):
        result, _ = self.query(self.triggers)
        crons = {s['cron'] for s in result['schedules']}
        show('schedule', total=len(crons), daily='35 20 * * *' in crons, review='7 * * * *' in crons)
        require(crons == set(tomllib.loads(Path('wrangler.toml').read_text())['triggers']['crons']), '定时配置不一致')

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
            for k in ('ok', 'error', 'alert-failed', 'check-ok', 'alert-accepted')})
        for e in events:
            msg = str(e.get('$metadata', {}).get('message',''))
            if '[backup:error]' in msg:
                stages = ['读取备份目录', '读取各表记录数', '导出或校验', '附件缺失', '附件校验失败',
                          '备份分片不完整', '合同、审批、付款', '发布清单失败', '清理过期备份失败', '当日清单']
                table = next((x for x in FULL if '（' + x + '）' in msg or '（' + x + ' 等共' in msg), None)
                show('failure', time=int(e['timestamp']), table=table, stage=next((x for x in stages if x in msg),'其它'))
        # 对照同 Worker 定时记录，避免把错误查询或无日志误判成没有故障。
        filters = body['parameters']['filters']
        filters[1] = {'key': '$workers.eventType', 'type': 'string', 'operation': 'eq', 'value': 'scheduled'}
        body['queryId'] = 'merrygift-schedule-check'
        data, _ = self.query(self.logs, body)
        scheduled = [e.get('$workers', {}) for e in data['events']['events']]
        show('sample', scheduled=len(scheduled), ok=sum(x.get('outcome') == 'ok' for x in scheduled),
             absent=sum(not x.get('outcome') for x in scheduled),
             non_ok=sum(bool(x.get('outcome')) and x['outcome'] != 'ok' for x in scheduled))
        filters[1] = {'key': '$metadata.message', 'type': 'string', 'operation': 'includes', 'value': '[alert:'}
        body['queryId'] = 'merrygift-alert-check'
        data, _ = self.query(self.logs, body)
        show('general48h', failures=len(data['events']['events']))
        require(not any('[backup:error]' in str(e.get('$metadata', {}).get('message', '')) or
                        '[backup:alert-failed]' in str(e.get('$metadata', {}).get('message', ''))
                        for e in events), '备份日志有异常，需核查')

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


def logical_day(stamp):
    return dt.datetime.fromtimestamp(stamp, dt.timezone.utc).date().isoformat()


def integer(n):
    return type(n) is int and 0 <= n < 2**53


def digest(blob):
    return hashlib.sha256(blob).hexdigest()


def contract(raw, day, index, now):
    """从发布日期对应的正式清单取得顺序。其它目录或同日重跑的分片不可替补。"""
    m = json.loads(raw, object_pairs_hook=unique_map)
    require(type(m['version']) is int and m['version'] == 1 and m['day'] == day, '清单日期或版本不符')
    require(integer(m['started']) and integer(m['finished']) and logical_day(m['started']) == day and
            m['started'] <= m['finished'] <= now, '清单时间异常')
    require(integer(m['attachments']) and (re.fullmatch('[0-9a-f]{64}', m['attachmentDigest'])
            if m['attachments'] else m['attachmentDigest'] == ''), '缺少原件摘要')
    require([t['table'] for t in m['tables']] == FULL, '表顺序或覆盖范围异常')
    root, first = 'backup/' + day + '/', None
    count = size = 0
    for t in m['tables']:
        require(isinstance(t['parts'], list) and integer(t['rows']), '表统计格式异常')
        total = 0
        for i, p in enumerate(t['parts']):
            key = p['key']
            if first is None:
                first = key[:key.rfind('/')+1]
                require(first == root or re.fullmatch(root + r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/', first),
                        '归档目录不合法')
            require(key == first + t['table'] + f'.{i:03d}.ndjson', '混用归档或分片顺序异常')
            require(integer(p['rows']) and p['rows'] and re.fullmatch('[a-f0-9]{64}', p['sha256']), '分片摘要或行数异常')
            require(key in index and integer(p['bytes']) and 0 < p['bytes'] <= 128 << 20
                    and p['bytes'] == index[key][0], '分片缺失或大小不符')
            total += p['rows']
            count += 1
            size += p['bytes']
        require(total == t['rows'], '表行数与分片之和不符')
    require(count > 0 and count <= 3000 and size <= 2 << 30, '超出本轮恢复预算或数据为空')
    return m


def unique_map(pairs):
    data = dict(pairs)
    require(len(data) == len(pairs), 'JSON 字段重复')
    return data


def fetch_checked(remote, key, index):
    size, tag = index[key]
    blob = remote.object(key, size)
    require(len(blob) == size, '实际大小不符')
    # R2 单段对象的 ETag 仅用于核对传输。每个数据分片另按清单校验 SHA-256。
    require(re.fullmatch('[a-f0-9]{32}', tag) and hashlib.md5(blob, usedforsecurity=False).hexdigest() == tag,
            '对象回执不匹配')
    return blob


def drill(reader, day):
    root = 'backup/' + day + '/'
    name = root + 'manifest.json'
    index = dict(reader.listing(root))
    show('candidate', day=day, objects=len(index), manifest=name in index)
    require(name in index and 0 < index[name][0] <= 16 << 20, '本轮未发布有效清单，不降级为旧版或散片')
    raw = fetch_checked(reader, name, index)
    m = contract(raw, day, index, int(time.time()))
    show('manifest', day=day, digest=digest(raw), start=m['started'], finish=m['finished'],
         tables=len(m['tables']), attachments=m['attachments'])

    def source():
        for item in m['tables']:
            for p in item['parts']:
                data = fetch_checked(reader, p['key'], index)
                require(digest(data) == p['sha256'], '归档分片 SHA-256 不符')
                yield data
        # 只核对元数据，不读取任何原件内容。每次传递不超过 512 项。
        group = []
        if m['attachments']:
            for prefix in PREFIXES:
                for key, (size, tag) in reader.listing(prefix):
                    group.append((key, size, tag))
                    if len(group) == 512:
                        yield json.dumps(group).encode()
                        group.clear()
            if group:
                yield json.dumps(group).encode()
        yield b'[]'

    result = isolated(m, source())
    end = dict(reader.listing(root))
    require(index[name] == end.get(name) and fetch_checked(reader, name, end) == raw, '核对期间清单已变化')
    used = [p['key'] for t in m['tables'] for p in t['parts']]
    require(all(index[k] == end.get(k) for k in used), '核对期间归档分片已变化')
    require(archive_days(reader)[-1] == day, '核对期间出现更新目录')
    totals = result.pop('tables')
    for row in totals:
        show('table', **row)
    show('restore', day=day, tables=len(totals), with_data=sum(x['rows'] > 0 for x in totals),
         parts=len(used), unreferenced=len(index)-1-len(used), rows=sum(x['rows'] for x in totals),
         size=sum(x['size'] for x in totals), hashes=True, stable=True, **result)
    require(result['matched_orders'] and result['payment_consistent'], '业务关联需复核')


FIELDS = {
    'kol_collabs': ['contract_key', 'invoice_key'], 'kol_reviews': ['contract_key', 'invoice_key'],
    'kol_payments': ['proof_key'], 'kol_events': ['proof_key', 'settlement_key'],
    'kol_versions': ['file_key'], 'kol_assets': ['r2_key'], 'footage_meta': ['thumb_key'],
    'media_assets': ['r2_key'], 'cuts': ['r2_key'], 'cut_versions': ['r2_key'], 'kb_files': ['r2_key'],
}


def collect(files, t, row):
    def add(key, size=None):
        require(isinstance(key, str) and key, '无效附件引用')
        require(size is None or integer(size), '无效附件长度')
        known = files.get(key)
        require(known is None or size is None or known == size, '同一附件长度不一致')
        files[key] = size if size is not None else known

    if t == 'media_assets' and row['deleted_at'] is not None:
        return
    for col in FIELDS.get(t, []):
        if row.get(col) or (col == 'r2_key' and not (t == 'kol_assets' and row['kind'] == 'link')):
            add(row.get(col), row.get('size'))
    if t == 'products' and row['images_json'] is not None:
        images = json.loads(row['images_json'])
        require(isinstance(images, list), '商品图格式异常')
        for image in images:
            require(isinstance(image['k'], str) and image['k'], '缺少图片标识')
            add('img/' + image['k'] + '.jpg')
    if t == 'product_skus' and row.get('image_k'):
        add('img/' + row['image_k'] + '.jpg')


def verify_refs(files, plan, stream):
    count = len(files)
    require(count == plan['attachments'], '去重附件数不符')
    buf = []
    previous = ''

    def step():
        nonlocal previous
        if buf:
            previous = digest((previous + '\n'.join(buf)).encode())
            buf.clear()

    while batch := json.loads(receive(stream)):
        for key, size, etag in batch:
            if key not in files:
                continue
            require(size > 0 and etag and (files[key] is None or files[key] == size), '附件长度或标识不符')
            del files[key]
            buf.append(json.dumps([key, size, etag], ensure_ascii=False, separators=(',', ':')))
            if len(buf) == 512:
                step()
    step()
    require(not files, '缺失备份引用的原件')
    require(previous == plan['attachmentDigest'], '原件标识摘要已改变')
    return count


def payments_ok(db):
    mismatched = db.execute("""WITH latest AS (
      SELECT collab_id,ref_id,MAX(id) AS id FROM kol_approvals
      WHERE step='payment' GROUP BY collab_id,ref_id
    ) SELECT 1 FROM latest l JOIN kol_approvals a ON a.id=l.id
      JOIN kol_payments p ON p.collab_id=l.collab_id AND p.id=l.ref_id
    WHERE (a.status='pending' AND p.status IN ('approved','proof_submitted','paid'))
       OR (a.status IN ('approved','rejected') AND p.status='pending_approval') LIMIT 1""").fetchone()
    return mismatched is None


# Restore only the local schema. All rows are bound parameters, no raw SQL from R2.
def schema(up_to):
    db = sqlite3.connect(':memory:')
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('PRAGMA temp_store=MEMORY')
    files = sorted(Path('migrations').glob('*.sql'))[:up_to]
    require(len(files) == up_to and all(f.name.startswith(f'{i:04d}_') for i, f in enumerate(files, 1)), '迁移目录未对齐')
    expected = '0c10924350c4065c952bb092e4b6fd6ca6bee9272000decd1bca9f3c542f2d6c'
    require(digest(b''.join(f.read_bytes() for f in files)) == expected, '迁移内容未对齐')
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
    files = {}
    names = FULL
    require([t['table'] for t in plan['tables']] == names, '表顺序不匹配')
    migration_count = 90
    db = schema(migration_count)
    totals = []
    # 只在断网内存库中比较。必须保留回放之前的值，避免触发器恰好修复了损坏的归档进度。
    def cached():
        return db.execute('SELECT * FROM kol_sample_progress_cache ORDER BY shop_id,sample_id').fetchall()
    archived_progress = None
    with db:
        for t, item in zip(names, plan['tables'], strict=True):
            # 标识符取自本地迁移与固定清单，绝不拼接归档里的字段名。
            fields = tuple(v[1] for v in db.execute(f'PRAGMA table_info("{t}")'))
            require(fields and db.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0] == 0, '目标表不为空')
            insert = f'INSERT INTO "{t}" VALUES (' + ','.join('?' for f in fields) + ')'
            n = length = 0
            for i, part in enumerate(item['parts']):
                blob = receive(stream)
                require(len(blob) == part['bytes'] and hashlib.sha256(blob).hexdigest() == part['sha256'], '隔离区分片摘要不符')
                lines = blob.split(b'\n')
                require(len(lines) == part['rows'], '分片行数不符')
                rows = []
                for line in lines:
                    record = json.loads(line, object_pairs_hook=unique_map)
                    collect(files, t, record)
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
            if t == 'kol_sample_progress_cache':
                archived_progress = cached()
    require(archived_progress == cached(), '回放后进度与清单中的进度不一致')
    expected = db.execute("""SELECT v.shop_id,v.sample_id,v.revision,v.first_record,v.schedule,
           v.signed_on,v.videos,v.next_on,r.user_id
          FROM kol_sample_progress v JOIN kol_sample_records r ON r.id=COALESCE(v.schedule,v.first_record,v.revision)
          ORDER BY v.shop_id,v.sample_id""").fetchall()
    require(archived_progress == expected, '进度与原始档案聚合结果不一致')
    verified = verify_refs(files, plan, stream)
    require(stream.read(1) == b'', '发现多余分片')
    require(not db.execute('PRAGMA foreign_key_check').fetchone(), '外键校验失败')
    require(db.execute('PRAGMA integrity_check').fetchall() == [('ok',)], '数据库完整性校验失败')
    missing = db.execute("""SELECT EXISTS(SELECT 1 FROM order_items i WHERE NOT EXISTS(
             SELECT 1 FROM orders o WHERE o.shop_id=i.shop_id AND o.order_id=i.order_id))""").fetchone()[0]
    payment = payments_ok(db)
    db.close()
    return dict(tables=totals, migrations=migration_count, fk=True, integrity=True, matched_orders=not missing,
                attachments=verified, attachment_digest=True, payment_consistent=payment, progress_verified=True)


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


def main():
    remote = Reader()
    failed = False
    days = archive_days(remote)
    day = logical_day(time.time()-20*3600-35*60)
    if sys.argv[1:] == ['windows']:
        remote.current()
        remote.previous_sample()
        remote.window(int(dt.datetime.fromisoformat('2026-12-18T19:58:00+00:00').timestamp()), 1200, '0 20 * * *', 'prior')
        remote.window(int(dt.datetime.fromisoformat('2026-12-18T20:57:00+00:00').timestamp()), 1500, '7 * * * *', 'old-hourly')
        remote.window(int(dt.datetime.fromisoformat('2026-12-19T07:55:00+00:00').timestamp()), 1500, '7 * * * *', 'hourly')
        remote.window(int(dt.datetime.fromisoformat('2026-12-19T02:30:00+00:00').timestamp()), 21600, '7 * * * *', 'hourly-sample')
        count = 0
        for k, meta in remote.listing('img/'):
            count += 1
            if count == 1001: break
        show('page-probe', metadata=count)
        remote.cron_events()
        remote.telemetry()
        return
    require(sys.argv[1:] == ['restore'], '未知模式')
    for method in (remote.current, remote.schedule, remote.config, remote.telemetry, remote.cron_events,
                   remote.previous_sample, lambda: remote.verify_window(day)):
        try:
            method()
        except Exception as error:
            show(method.__name__, failure=error_code(error))
            failed = True
    require(days[-1] == day, '未找到最近应生成的日期目录')
    drill(remote, day)
    require(not failed, '辅助证据需复核')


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
