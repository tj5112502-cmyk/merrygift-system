#!/usr/bin/env bash
# Installs an explicitly staged source release. Never clones, reads secrets, starts,
# enables, restarts, or stops the existing collector or the footage service.
set -euo pipefail
umask 022
SOURCE_ROOT=''
RELEASE=''
while [[ $# -gt 0 ]]; do
  case "$1" in
    --source) SOURCE_ROOT=${2:?Missing source}; shift 2 ;;
    --release) RELEASE=${2:?Missing release}; shift 2 ;;
    *) echo "Usage: sudo bash bootstrap-ubuntu.sh --source REPOSITORY_DIRECTORY --release RELEASE_ID" >&2; exit 2 ;;
  esac
done
[[ $EUID -eq 0 ]] || { echo 'Run as root.' >&2; exit 2; }
[[ -d "$SOURCE_ROOT" && "$RELEASE" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$ ]] || { echo 'Invalid source directory or release ID.' >&2; exit 2; }
SOURCE_ROOT=$(realpath "$SOURCE_ROOT")
SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
source /etc/os-release
[[ ${ID:-} == ubuntu && ${VERSION_ID:-} == 24.04 ]] || { echo 'This bootstrap targets Ubuntu 24.04.' >&2; exit 2; }
[[ -d /run/systemd/system ]] || { echo 'A running systemd host is required.' >&2; exit 2; }
exec 9>/run/lock/merrygift-footage-bootstrap.lock
flock -n 9 || { echo 'Another bootstrap is running.' >&2; exit 2; }
if systemctl is-active --quiet merrygift-footage.service; then
  echo 'Footage service is active. Stop it deliberately before changing a release.' >&2
  exit 2
fi
for file in worker.py requirements.txt; do
  [[ -f "$SOURCE_ROOT/processor/footage/$file" && ! -L "$SOURCE_ROOT/processor/footage/$file" ]] || { echo "Missing regular source file: $file" >&2; exit 2; }
done
support=(bootstrap-ubuntu.sh merrygift-footage.service login.sh login_interactive.py technical_smoke.py README.md)
for file in "${support[@]}"; do
  [[ -f "$SCRIPT_DIR/$file" && ! -L "$SCRIPT_DIR/$file" ]] || { echo "Missing regular deployment file: $file" >&2; exit 2; }
done
UNIT=/etc/systemd/system/merrygift-footage.service
[[ ! -L "$UNIT" ]] || { echo 'Footage unit must not be a symlink.' >&2; exit 2; }
if [[ -e "$UNIT" ]] && ! grep -q '^# Managed by MerryGift footage bootstrap\.' "$UNIT"; then
  echo 'An unmanaged footage unit already exists; review it before deploying.' >&2
  exit 2
fi
missing=()
for pkg in python3 python3-venv ffmpeg ca-certificates; do
  [[ $(dpkg-query -W -f='${db:Status-Status}' "$pkg" 2>/dev/null || true) == installed ]] || missing+=("$pkg")
done
if [[ ${#missing[@]} -gt 0 ]]; then
  DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l apt-get update
  DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l apt-get install -y --no-install-recommends "${missing[@]}"
fi
if ! id mg-footage >/dev/null 2>&1; then
  useradd --system --user-group --home-dir /var/lib/merrygift-footage --no-create-home --shell /usr/sbin/nologin mg-footage
fi
[[ $(getent passwd mg-footage | cut -d: -f6) == /var/lib/merrygift-footage && $(id -u mg-footage) -ne 0 && $(id -gn mg-footage) == mg-footage ]] || { echo 'Existing mg-footage account has unexpected ownership/home.' >&2; exit 2; }
for path in /opt/merrygift-footage /opt/merrygift-footage/releases /var/lib/merrygift-footage /var/cache/merrygift-footage /var/cache/merrygift-footage/jobs /var/cache/merrygift-footage/huggingface; do
  [[ ! -L "$path" ]] || { echo "Refusing symlink directory: $path" >&2; exit 2; }
done
install -d -m 0755 /opt/merrygift-footage /opt/merrygift-footage/releases
install -d -m 0700 -o mg-footage -g mg-footage /var/lib/merrygift-footage /var/cache/merrygift-footage /var/cache/merrygift-footage/jobs /var/cache/merrygift-footage/huggingface
DEST=/opt/merrygift-footage/releases/$RELEASE
[[ ! -L "$DEST" ]] || { echo 'Release path must not be a symlink.' >&2; exit 2; }
manifest() {
  for file in worker.py requirements.txt; do
    printf '%s  %s\n' "$(sha256sum "$SOURCE_ROOT/processor/footage/$file" | cut -d' ' -f1)" "$file"
  done
  for file in "${support[@]}"; do
    printf '%s  deploy/%s\n' "$(sha256sum "$SCRIPT_DIR/$file" | cut -d' ' -f1)" "$file"
  done
}
if [[ -e "$DEST/.source.sha256" ]]; then
  cmp -s <(manifest) "$DEST/.source.sha256" || { echo 'Release ID already has different source; use a new ID.' >&2; exit 2; }
elif [[ -e "$DEST" ]]; then
  echo 'Release path exists without a managed manifest; review it before deploying.' >&2
  exit 2
else
  install -d -m 0755 "$DEST" "$DEST/deploy"
  for file in worker.py requirements.txt; do install -m 0644 "$SOURCE_ROOT/processor/footage/$file" "$DEST/$file"; done
  for file in "${support[@]}"; do install -m 0644 "$SCRIPT_DIR/$file" "$DEST/deploy/$file"; done
  chmod 0755 "$DEST/deploy/bootstrap-ubuntu.sh" "$DEST/deploy/login.sh"
  manifest > "$DEST/.source.sha256"
fi
(cd "$DEST" && sha256sum --check --status .source.sha256)
if [[ ! -e "$DEST/.ready" ]]; then
  python3 -m venv "$DEST/.venv"
  "$DEST/.venv/bin/python" -m pip install --disable-pip-version-check -r "$DEST/requirements.txt"
  "$DEST/.venv/bin/python" -m pip check
  "$DEST/.venv/bin/python" -m pip freeze > "$DEST/installed-requirements.txt"
  runuser -u mg-footage -- env HOME=/var/lib/merrygift-footage HF_HOME=/var/cache/merrygift-footage/huggingface PYTHONDONTWRITEBYTECODE=1 \
    "$DEST/.venv/bin/python" "$DEST/deploy/technical_smoke.py" --worker "$DEST/worker.py" --scratch-root /var/cache/merrygift-footage/jobs --require-asr-package
  touch "$DEST/.ready"
fi
CURRENT=/opt/merrygift-footage/current
[[ ! -e "$CURRENT" || -L "$CURRENT" ]] || { echo 'current must be a managed symlink.' >&2; exit 2; }
[[ ! -e /opt/merrygift-footage/previous || -L /opt/merrygift-footage/previous ]] || { echo 'previous must be a managed symlink.' >&2; exit 2; }
if [[ -L "$CURRENT" ]]; then
  OLD=$(readlink -f "$CURRENT")
  [[ "$OLD" == /opt/merrygift-footage/releases/* && -d "$OLD" ]] || { echo 'Unexpected current target.' >&2; exit 2; }
  if [[ "$OLD" != "$DEST" ]]; then ln -sfn "$OLD" /opt/merrygift-footage/previous; fi
fi
ln -s "$DEST" "/opt/merrygift-footage/.current-$$"
mv -Tf "/opt/merrygift-footage/.current-$$" "$CURRENT"
install -m 0644 "$DEST/deploy/merrygift-footage.service" "$UNIT"
systemctl daemon-reload
echo "SETUP_OK release=$RELEASE"
echo 'Service remains stopped and is not enabled by this script.'
echo 'In your SSH terminal: /opt/merrygift-footage/current/deploy/login.sh YOUR_SYSTEM_USERNAME'
echo 'Start the service only after the application migration and one-job validation are ready.'
