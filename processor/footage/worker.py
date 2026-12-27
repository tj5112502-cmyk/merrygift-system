#!/usr/bin/env python3
"""Authenticated, bounded FFmpeg/ASR consumer for the footage analysis queue."""
from __future__ import annotations

import argparse
import base64
import getpass
import http.cookiejar
import json
import math
import os
import re
from pathlib import Path
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request


class WorkerError(Exception):
    pass


API_ERRORS = frozenset({
    'model_unavailable', 'invalid_model_result', 'analysis_too_large',
    'invalid_evidence', 'incomplete_sentence', 'invalid_range', 'stale_attempt',
    'source_unavailable', 'forbidden', 'job_unavailable', 'unsupported_media',
    'invalid_segments', 'invalid_tags', 'invalid_transcript', 'source_changed',
})


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Client:
    def __init__(self, base: str, cookie_file: Path):
        p = urllib.parse.urlsplit(base)
        if p.scheme != 'https' and not (p.scheme == 'http' and p.hostname in ('localhost', '127.0.0.1')):
            raise WorkerError('HTTPS_REQUIRED')
        if p.username or p.password or p.query or p.fragment or p.path not in ('', '/'):
            raise WorkerError('BASE_MUST_BE_ORIGIN')
        self.base = base.rstrip('/')
        self.cookies = http.cookiejar.MozillaCookieJar(str(cookie_file))
        if cookie_file.exists():
            self.cookies.load(ignore_discard=True)
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cookies), NoRedirect())
        self.opener.addheaders = [('User-Agent', 'MerryGiftFootage/1.0')]

    def url(self, path: str) -> str:
        url = urllib.parse.urljoin(self.base + '/', path)
        if urllib.parse.urlsplit(url).netloc != urllib.parse.urlsplit(self.base).netloc or urllib.parse.urlsplit(url).scheme != urllib.parse.urlsplit(self.base).scheme:
            raise WorkerError('CROSS_ORIGIN_SOURCE')
        return url

    def request(self, path: str, data=None, timeout=180):
        payload = None if data is None else json.dumps(data, ensure_ascii=False).encode()
        req = urllib.request.Request(self.url(path), data=payload, headers={'Content-Type': 'application/json', 'Accept': 'application/json'})
        try:
            return self.opener.open(req, timeout=timeout)
        except urllib.error.HTTPError as exc:
            if exc.code in (301, 302, 303, 307, 308, 401):
                raise WorkerError('SESSION_EXPIRED') from None
            # Preserve only fixed API error codes, never provider text or HTML.
            code = None
            try:
                if 'application/json' in exc.headers.get('Content-Type', ''):
                    raw = exc.read(4097)
                    body = json.loads(raw) if len(raw) <= 4096 else None
                    if isinstance(body, dict) and body.get('error') in API_ERRORS:
                        code = body['error'].upper()
            except Exception:
                pass
            finally:
                exc.close()
            if code:
                raise WorkerError(code) from None
            raise WorkerError('HTTP_' + str(exc.code)) from None

    def json(self, path: str, data):
        with self.request(path, data) as response:
            raw = response.read(4 * 1024 * 1024 + 1)
            if len(raw) > 4 * 1024 * 1024 or 'application/json' not in response.headers.get('Content-Type', ''):
                raise WorkerError('INVALID_API_RESPONSE')
            result = json.loads(raw)
            if isinstance(result, dict) and result.get('error'):
                raise WorkerError('API_REJECTED')
            if isinstance(result, dict) and result.get('ok') is True and 'result' in result:
                return result['result']
            return result

    def download(self, path, target, limit, alive):
        total = 0
        with self.request(path, timeout=60) as response, target.open('wb') as out:
            if 'text/html' in response.headers.get('Content-Type', ''):
                raise WorkerError('INVALID_MEDIA_RESPONSE')
            while chunk := response.read(1024 * 1024):
                alive()
                total += len(chunk)
                if total > limit:
                    raise WorkerError('SOURCE_TOO_LARGE')
                out.write(chunk)
        if not total:
            raise WorkerError('EMPTY_SOURCE')

    def login(self, username):
        password = getpass.getpass('Password (not displayed): ')
        req = urllib.request.Request(self.base + '/login', data=urllib.parse.urlencode({'username': username, 'password': password}).encode(), headers={'Content-Type': 'application/x-www-form-urlencoded'})
        try:
            self.opener.open(req, timeout=30).close()
        except urllib.error.HTTPError as exc:
            if exc.code not in (302, 303) or '/login' in exc.headers.get('Location', ''):
                raise WorkerError('LOGIN_FAILED') from None
        if not any(c.name == 'mg_session' for c in self.cookies):
            raise WorkerError('LOGIN_FAILED')
        path = Path(self.cookies.filename)
        path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        os.close(fd)
        os.chmod(path, 0o600)
        self.cookies.save(ignore_discard=True)


class Lease:
    def __init__(self, client, job_id, token):
        self.client, self.job_id, self.token = client, job_id, token
        self.stop_event = threading.Event()
        self.error = None

    def __enter__(self):
        self.thread = threading.Thread(target=self.loop, daemon=True)
        self.thread.start()
        return self

    def loop(self):
        while not self.stop_event.wait(25):
            try:
                self.client.json(f'/own/analysis/api/jobs/{self.job_id}/heartbeat', {'attemptToken': self.token})
            except Exception:
                self.error = 'LEASE_LOST'
                return

    def check(self):
        if self.error:
            raise WorkerError(self.error)

    def __exit__(self, *_):
        self.stop_event.set()
        self.thread.join(timeout=2)


def command(args, timeout=300, alive=lambda: None):
    # No shell, and media stderr remains private to the local process.
    with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
        process = subprocess.Popen(args, stdout=stdout, stderr=stderr)
        end = time.monotonic() + timeout
        try:
            while process.poll() is None:
                alive()
                if time.monotonic() > end:
                    raise WorkerError('MEDIA_TIMEOUT')
                time.sleep(.15)
            if process.returncode:
                raise WorkerError('MEDIA_COMMAND_FAILED')
            stdout.seek(0)
            return stdout.read(4 * 1024 * 1024)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()


def finite(value, default=0):
    try:
        n = float(value)
        return n if math.isfinite(n) else default
    except (TypeError, ValueError):
        return default


def validate_transcript(items, duration_ms):
    if not isinstance(items, list) or len(items) > 2000:
        raise WorkerError('INVALID_TRANSCRIPT')
    output = []
    last = -1
    for i, item in enumerate(items):
        start, end = item.get('startMs'), item.get('endMs')
        text = item.get('text')
        if isinstance(start, bool) or isinstance(end, bool) or not isinstance(start, int) or not isinstance(end, int) or not 0 <= start < end <= duration_ms or start < last or not isinstance(text, str) or not text.strip() or len(text) > 3000:
            raise WorkerError('INVALID_TRANSCRIPT')
        output.append({'id': 't' + str(i + 1), 'startMs': start, 'endMs': end, 'text': text.strip(), **({'translation': item['translation']} if isinstance(item.get('translation'), str) else {})})
        last = start
    return output


def analyze_file(path, directory, transcript_path=None, model_name='small', device='cpu', alive=lambda: None):
    probe = json.loads(command(['ffprobe', '-v', 'error', '-show_format', '-show_streams', '-of', 'json', str(path)], alive=alive))
    streams = probe.get('streams', [])
    video = next((s for s in streams if s.get('codec_type') == 'video'), None)
    audio = next((s for s in streams if s.get('codec_type') == 'audio'), None)
    duration = finite(probe.get('format', {}).get('duration'))
    if duration <= 0 or duration > 3600 or not (video or audio):
        raise WorkerError('INVALID_DURATION_OR_MEDIA')
    duration_ms = round(duration * 1000)
    origin = finite(probe.get('format', {}).get('start_time'))
    offset_ms = max(0, round((finite((audio or {}).get('start_time'), origin) - origin) * 1000))
    media = {'durationMs': duration_ms, 'hasVideo': bool(video), 'hasAudio': bool(audio), 'width': (video or {}).get('width'), 'height': (video or {}).get('height'), 'sourceStartSeconds': origin, 'audioOffsetMs': offset_ms, 'videoTimeBase': (video or {}).get('time_base'), 'audioTimeBase': (audio or {}).get('time_base'), 'audioKind': 'original_mix', 'analysisVersion': 'ffmpeg-whisper-v1'}
    if transcript_path:
        transcript = validate_transcript(json.loads(Path(transcript_path).read_text()), duration_ms)
    elif audio:
        try:
            from faster_whisper import WhisperModel
        except ImportError:
            raise WorkerError('ASR_NOT_INSTALLED') from None
        wav = directory / 'speech.wav'
        command(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-i', str(path), '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', str(wav)], alive=alive)
        model = WhisperModel(model_name, device=device, compute_type='int8' if device == 'cpu' else 'float16')
        words, info = model.transcribe(str(wav), language='id', vad_filter=True, word_timestamps=True)
        transcript = []
        for i, s in enumerate(words):
            alive()
            start, end = max(0, round(s.start * 1000) + offset_ms), min(duration_ms, round(s.end * 1000) + offset_ms)
            if s.text.strip() and start < end:
                transcript.append({'startMs': start, 'endMs': end, 'text': s.text.strip()})
        transcript = validate_transcript(transcript, duration_ms)
        media['asrModel'] = model_name
        media['language'] = info.language
    else:
        transcript = []
    # Sparse image evidence supplements the full transcript; it is not frame-by-frame video understanding.
    frames, scenes = [], []
    if video:
        events = command(['ffmpeg', '-nostdin', '-v', 'error', '-i', str(path), '-vf', 'scale=160:-2,select=gt(scene\\,0.3),metadata=print:file=-', '-an', '-f', 'null', '-'], alive=alive).decode(errors='replace')
        cuts = sorted({0, duration_ms, *[round(float(s) * 1000) for s in re.findall(r'pts_time:([0-9.]+)', events) if 0 < float(s) * 1000 < duration_ms]})
        if len(cuts) > 201:
            raise WorkerError('TOO_MANY_SCENES')
        scenes = [{'startMs': a, 'endMs': b} for a, b in zip(cuts, cuts[1:])]
        for i in range(min(8, max(1, math.ceil(duration / 8)))):
            alive()
            at = min(duration - .05, (i + .5) * duration / min(8, max(1, math.ceil(duration / 8))))
            frame = directory / f'frame-{i}.jpg'
            command(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-i', str(path), '-ss', str(max(0, at)), '-frames:v', '1', '-vf', 'scale=384:384:force_original_aspect_ratio=decrease', '-q:v', '5', str(frame)], alive=alive)
            if frame.exists() and frame.stat().st_size <= 150_000:
                frames.append({'atMs': round(at * 1000), 'image': 'data:image/jpeg;base64,' + base64.b64encode(frame.read_bytes()).decode()})
    return {'durationMs': duration_ms, 'media': media, 'transcript': transcript, 'frames': frames, 'scenes': scenes}


def process_one(client, args):
    claimed = client.json('/own/analysis/api/claim', {})
    if not claimed or not claimed.get('job'):
        return False
    job, token = claimed['job'], claimed['attemptToken']
    job_id = job['id']
    print(json.dumps({'job': job_id, 'state': 'running'}), flush=True)
    try:
        with Lease(client, job_id, token) as lease, tempfile.TemporaryDirectory(prefix='mg-footage-', dir=args.workdir) as tmp:
            directory = Path(tmp)
            source = directory / 'source.media'
            client.download(claimed['fileUrl'], source, args.max_bytes, lease.check)
            transcript_path = None
            if args.transcript_dir:
                candidate = Path(args.transcript_dir) / f"{job['source']}-{job['asset_id']}.json"
                if candidate.exists():
                    transcript_path = candidate
            inputs = analyze_file(source, directory, transcript_path, args.model, args.device, lease.check)
            lease.check()
            classified = client.json(f'/own/analysis/api/jobs/{job_id}/classify', {'attemptToken': token, 'input': inputs})
            segments = classified.get('segments') if isinstance(classified, dict) else classified
            if not isinstance(segments, list):
                raise WorkerError('INVALID_CLASSIFICATION')
            lease.check()
            inputs.pop('frames', None)
            inputs['segments'] = segments
            try:
                client.json(f'/own/analysis/api/jobs/{job_id}/complete', {'attemptToken': token, 'input': inputs})
            except Exception:
                # A lost receipt may still have committed; inspect before any failure mutation.
                saved = client.json(f'/own/analysis/api/jobs/{job_id}', None)
                if not isinstance(saved, dict) or saved.get('state') != 'succeeded' or saved.get('attempt') != job['attempt']:
                    raise WorkerError('COMPLETION_UNCONFIRMED') from None
            print(json.dumps({'job': job_id, 'state': 'succeeded', 'segments': len(segments)}), flush=True)
    except Exception as exc:
        code = str(exc) if isinstance(exc, WorkerError) else 'PROCESSOR_ERROR'
        # Never log media/transcripts, cookies, model responses, or provider errors.
        try:
            client.json(f'/own/analysis/api/jobs/{job_id}/fail', {'attemptToken': token, 'code': code.lower()})
        except Exception:
            pass
        print(json.dumps({'job': job_id, 'state': 'failed', 'code': code}), flush=True)
        if code == 'SESSION_EXPIRED':
            raise
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['login', 'run'])
    parser.add_argument('--base-url', default=os.environ.get('MG_BASE_URL', 'https://app.tobiahwork.com'))
    parser.add_argument('--cookie-file', type=Path, required=True)
    parser.add_argument('--username')
    parser.add_argument('--once', action='store_true')
    parser.add_argument('--workdir', type=Path)
    parser.add_argument('--transcript-dir', type=Path)
    parser.add_argument('--model', default='small')
    parser.add_argument('--device', choices=['cpu', 'cuda'], default='cpu')
    parser.add_argument('--max-bytes', type=int, default=2 * 1024**3)
    args = parser.parse_args()
    client = Client(args.base_url, args.cookie_file)
    if args.action == 'login':
        client.login(args.username or input('Username: '))
        print('Login saved locally.')
        return
    if args.workdir:
        args.workdir.mkdir(parents=True, exist_ok=True)
    while True:
        process_one(client, args)
        if args.once:
            return
        time.sleep(10)


if __name__ == '__main__':
    try:
        main()
    except (WorkerError, KeyboardInterrupt) as exc:
        print(str(exc) if isinstance(exc, WorkerError) else 'Stopped.')
        raise SystemExit(1)
