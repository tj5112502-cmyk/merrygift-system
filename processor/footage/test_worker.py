import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('worker', Path(__file__).with_name('worker.py'))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class WorkerTests(unittest.TestCase):
    def test_preserves_complete_negation(self):
        line = 'Kirain bakal terlalu manis, ternyata enggak.'
        self.assertEqual(worker.validate_transcript([{'startMs': 0, 'endMs': 2000, 'text': line}], 2000)[0]['text'], line)

    def test_rejects_invalid_ranges(self):
        for start, end in [(-1, 2), (3, 2), (1, 2001), (True, 2), (float('nan'), 2)]:
            with self.assertRaises(worker.WorkerError):
                worker.validate_transcript([{'startMs': start, 'endMs': end, 'text': 'test'}], 2000)

    def test_auth_never_sent_to_another_origin(self):
        with tempfile.TemporaryDirectory() as tmp:
            client = worker.Client('https://example.com', Path(tmp) / 'session')
            with self.assertRaises(worker.WorkerError):
                client.url('https://elsewhere.invalid/source')
            with self.assertRaises(worker.WorkerError):
                client.url('//elsewhere.invalid/source')

    def test_real_ffmpeg_media_probe_and_frames(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'fixture.mp4'
            worker.command(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=96x160:r=25:d=2', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '2', '-c:v', 'libx264', '-c:a', 'aac', str(source)])
            transcript = root / 'transcript.json'
            transcript.write_text('[]')
            result = worker.analyze_file(source, root, transcript)
            self.assertTrue(1900 <= result['durationMs'] <= 2100)
            self.assertEqual(result['media']['audioKind'], 'original_mix')
            self.assertTrue(result['frames'][0]['image'].startswith('data:image/jpeg;base64,'))
            self.assertEqual(result['transcript'], [])


if __name__ == '__main__':
    unittest.main()
