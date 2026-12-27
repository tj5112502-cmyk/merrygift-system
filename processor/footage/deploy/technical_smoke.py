#!/usr/bin/env python3
"""Local FFmpeg smoke check. Synthetic silent media; no API call or claimed ASR result."""
import argparse
import importlib.metadata
import importlib.util
import json
from pathlib import Path
import tempfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--worker', type=Path, default=Path(__file__).resolve().parents[1] / 'worker.py')
    parser.add_argument('--scratch-root', type=Path)
    parser.add_argument('--require-asr-package', action='store_true')
    args = parser.parse_args()
    spec = importlib.util.spec_from_file_location('footage_worker', args.worker)
    worker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(worker)
    try:
        asr_version = importlib.metadata.version('faster-whisper')
    except importlib.metadata.PackageNotFoundError:
        asr_version = None
    if args.require_asr_package and not asr_version:
        raise RuntimeError('faster-whisper is not installed in this Python environment')
    audio_decode_tested = False
    if args.scratch_root:
        args.scratch_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='mg-footage-smoke-', dir=args.scratch_root) as tmp:
        folder = Path(tmp)
        media = folder / 'synthetic.mp4'
        transcript = folder / 'synthetic-empty-transcript.json'
        transcript.write_text('[]', encoding='utf-8')
        worker.command(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i',
                        'color=c=blue:s=96x160:r=25:d=3', '-f', 'lavfi', '-i',
                        'anullsrc=r=16000:cl=mono', '-t', '3', '-c:v', 'libx264',
                        '-c:a', 'aac', str(media)])
        if args.require_asr_package:
            from faster_whisper.audio import decode_audio
            decoded = decode_audio(str(media), sampling_rate=16000)
            if not 16000 * 2.9 <= len(decoded) <= 16000 * 3.2:
                raise RuntimeError('faster-whisper audio decoding returned an invalid duration')
            audio_decode_tested = True
        result = worker.analyze_file(media, folder, transcript_path=transcript)
        if not (2900 <= result['durationMs'] <= 3100 and result['media']['hasVideo']
                and result['media']['hasAudio'] and result['frames']
                and result['transcript'] == [] and result['scenes']):
            raise RuntimeError('Synthetic media validation failed')
        if not all(0 <= f['atMs'] < result['durationMs'] for f in result['frames']):
            raise RuntimeError('Frame timestamps are outside the source')
        report = {'ok': True, 'test': 'synthetic_silent_ffmpeg_only',
                  'durationMs': result['durationMs'], 'frames': len(result['frames']),
                  'scenes': len(result['scenes']), 'asrPackageVersion': asr_version,
                  'audioDecodeTested': audio_decode_tested,
                  'asrInferenceTested': False, 'classificationTested': False,
                  'productionApiCalled': False}
    report['temporaryFilesCleaned'] = not folder.exists()
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    main()
