"""Local-only checks for queue receipts, sessions and leases; no live account calls."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
import urllib.error


spec = importlib.util.spec_from_file_location('worker_boundaries', Path(__file__).with_name('worker.py'))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class Response(io.BytesIO):
    def __init__(self, payload, content_type='application/json'):
        super().__init__(json.dumps(payload).encode())
        self.headers = {'Content-Type': content_type}


class QuietLease:
    def __init__(self, *_):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def check(self):
        pass


class LostLease(QuietLease):
    def check(self):
        raise worker.WorkerError('LEASE_LOST')


class QueueClient:
    def __init__(self, saved):
        self.saved, self.calls = saved, []

    def json(self, path, data):
        self.calls.append((path, data))
        if path.endswith('/claim'):
            return {'job': {'id': 23, 'source': 'own', 'asset_id': 4, 'attempt': 7},
                    'attemptToken': 'local-test-attempt', 'fileUrl': '/own/assets/own/4/file'}
        if path.endswith('/classify'):
            return {'segments': []}
        if path.endswith('/complete'):
            raise worker.WorkerError('HTTP_503')
        if path.endswith('/fail'):
            return None
        if path.endswith('/23'):
            if isinstance(self.saved, Exception):
                raise self.saved
            return self.saved
        raise AssertionError('unexpected route')

    def download(self, _path, target, _limit, alive):
        alive()
        target.write_bytes(b'local fixture')


class WorkerBoundaryTests(unittest.TestCase):
    def client(self, directory):
        return worker.Client('https://example.invalid', Path(directory) / 'session')

    def test_api_result_envelope_and_empty_claim(self):
        with tempfile.TemporaryDirectory() as directory:
            client = self.client(directory)
            client.request = Mock(side_effect=[Response({'ok': True, 'result': {'job': {'id': 3}}}),
                                               Response({'ok': True, 'result': None})])
            self.assertEqual(client.json('/claim', {})['job']['id'], 3)
            self.assertIsNone(client.json('/claim', {}))

    def test_api_rejects_html_and_application_error(self):
        with tempfile.TemporaryDirectory() as directory:
            client = self.client(directory)
            for response in [Response({}, 'text/html'), Response({'ok': False, 'error': 'forbidden'})]:
                client.request = Mock(return_value=response)
                with self.assertRaises(worker.WorkerError):
                    client.json('/claim', {})

    def test_redirect_and_unauthorized_requests_expire_session(self):
        with tempfile.TemporaryDirectory() as directory:
            client = self.client(directory)
            for code in [302, 303, 401]:
                client.opener.open = Mock(side_effect=urllib.error.HTTPError(
                    'https://example.invalid/claim', code, 'rejected', {}, None))
                with self.assertRaisesRegex(worker.WorkerError, 'SESSION_EXPIRED'):
                    client.request('/claim', {})

    def test_only_allowlisted_api_failure_codes_are_returned(self):
        with tempfile.TemporaryDirectory() as directory:
            client = self.client(directory)
            for code, expected in [('analysis_too_large', 'ANALYSIS_TOO_LARGE'),
                                   ('provider private transcript', 'HTTP_400')]:
                client.opener.open = Mock(side_effect=urllib.error.HTTPError(
                    'https://example.invalid/classify', 400, 'rejected',
                    {'Content-Type': 'application/json'},
                    io.BytesIO(json.dumps({'error': code}).encode())))
                with self.assertRaisesRegex(worker.WorkerError, '^' + expected + '$'):
                    client.request('/classify', {})

    def test_failed_login_is_not_saved(self):
        with tempfile.TemporaryDirectory() as directory:
            client = self.client(directory)
            client.opener.open = Mock(side_effect=urllib.error.HTTPError(
                'https://example.invalid/login', 302, 'redirect', {'Location': '/login?e=1'}, None))
            with patch.object(worker.getpass, 'getpass', return_value='unused-local-fixture'):
                with self.assertRaisesRegex(worker.WorkerError, 'LOGIN_FAILED'):
                    client.login('fixture-user')
            self.assertFalse(Path(client.cookies.filename).exists())

    def test_failed_heartbeat_stops_further_work(self):
        client = SimpleNamespace(json=Mock(side_effect=worker.WorkerError('HTTP_409')))
        lease = worker.Lease(client, 23, 'local-test-attempt')
        lease.stop_event = SimpleNamespace(wait=Mock(return_value=False))
        lease.loop()
        client.json.assert_called_once()
        with self.assertRaisesRegex(worker.WorkerError, 'LEASE_LOST'):
            lease.check()

    def process(self, saved, lease=QuietLease):
        client = QueueClient(saved)
        args = SimpleNamespace(workdir=None, max_bytes=1024, transcript_dir=None, model='unused', device='cpu')
        output = io.StringIO()
        with patch.object(worker, 'Lease', lease), patch.object(worker, 'analyze_file', return_value={
            'durationMs': 1000, 'transcript': [], 'frames': [], 'scenes': []
        }), contextlib.redirect_stdout(output):
            result = worker.process_one(client, args)
        return client, [json.loads(line) for line in output.getvalue().splitlines()], result

    def test_lost_complete_receipt_accepts_only_same_attempt_success(self):
        client, events, result = self.process({'state': 'succeeded', 'attempt': 7})
        self.assertTrue(result)
        self.assertEqual(events[-1]['state'], 'succeeded')
        self.assertFalse(any(path.endswith('/fail') for path, _ in client.calls))

    def test_later_attempt_success_is_not_reported_as_own_success(self):
        client, events, _ = self.process({'state': 'succeeded', 'attempt': 8})
        self.assertEqual(events[-1], {'job': 23, 'state': 'failed', 'code': 'COMPLETION_UNCONFIRMED'})
        failure = [data for path, data in client.calls if path.endswith('/fail')]
        self.assertEqual(failure[0]['attemptToken'], 'local-test-attempt')

    def test_uncommitted_result_is_not_reported_as_success(self):
        _, events, _ = self.process({'state': 'running', 'attempt': 7})
        self.assertEqual(events[-1]['code'], 'COMPLETION_UNCONFIRMED')

    def test_lease_loss_prevents_classification_and_completion(self):
        client, events, _ = self.process({'state': 'running', 'attempt': 7}, LostLease)
        self.assertEqual(events[-1]['code'], 'LEASE_LOST')
        self.assertFalse(any(path.endswith(('/classify', '/complete')) for path, _ in client.calls))


if __name__ == '__main__':
    unittest.main()
