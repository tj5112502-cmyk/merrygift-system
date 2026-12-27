#!/usr/bin/env python3
"""Save an app session locally without accepting or displaying password arguments."""
import getpass
import importlib.util
import os
from pathlib import Path
import sys
import warnings


def main():
    if len(sys.argv) != 2 or not sys.stdin.isatty() or not sys.stdout.isatty():
        print('LOGIN_REQUIRES_INTERACTIVE_SSH', file=sys.stderr)
        return 2
    warnings.simplefilter('error', getpass.GetPassWarning)
    os.umask(0o077)
    spec = importlib.util.spec_from_file_location('footage_worker', Path(__file__).resolve().parents[1] / 'worker.py')
    worker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(worker)
    print('Enter your MerryGift application password, not the server password. Input is hidden.')
    try:
        client = worker.Client('https://app.tobiahwork.com', Path('/var/lib/merrygift-footage/session.txt'))
        client.login(sys.argv[1])
    except getpass.GetPassWarning:
        print('LOGIN_ABORTED: terminal cannot hide password input.', file=sys.stderr)
        return 1
    except (KeyboardInterrupt, EOFError):
        print('LOGIN_CANCELLED', file=sys.stderr)
        return 1
    except Exception:
        print('LOGIN_FAILED: check your application account and connection. No credentials are displayed.', file=sys.stderr)
        return 1
    print('LOGIN_OK: session saved privately; footage service has not been started.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
