#!/usr/bin/env bash
set -euo pipefail
if [[ $# -ne 1 || -z "$1" ]]; then
  echo "Usage: sudo /opt/merrygift-footage/current/deploy/login.sh SYSTEM_USERNAME" >&2
  exit 2
fi
if [[ ! -t 0 || ! -t 1 ]]; then
  echo "Run this command in your interactive SSH terminal. Do not pipe a password." >&2
  exit 2
fi
if [[ $EUID -eq 0 ]]; then
  exec runuser -u mg-footage -- "$0" "$1"
fi
if [[ $(id -un) != mg-footage ]]; then
  echo "Run as root or mg-footage." >&2
  exit 2
fi
export HOME=/var/lib/merrygift-footage
export PYTHONDONTWRITEBYTECODE=1
umask 077
exec /usr/bin/flock --nonblock --no-fork /var/lib/merrygift-footage/worker.lock \
  /opt/merrygift-footage/current/.venv/bin/python \
  /opt/merrygift-footage/current/deploy/login_interactive.py "$1"
