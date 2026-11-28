#!/usr/bin/env bash
# Installs the ATC actuator bridge on the Raspberry Pi as the systemd service atc-bridge,
# for the user who runs it. Run it on the Pi, from a folder holding atc-bridge.py and
# atc-bridge.service (task atc:bridge:install copies them to ~/atc-actuator/incoming).
# The files the service runs, in ~/atc-actuator, change only on a real install.
# Usage: ./install-bridge.sh [--dry-run] [--force]
#   --dry-run  prints what would be done, changing nothing
#   --force    restarts the bridge even while a client is connected
set -Eeuo pipefail

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  GREEN=$'\e[32m'; RED=$'\e[31m'; YELLOW=$'\e[33m'; CYAN=$'\e[36m'; RESET=$'\e[0m'
else
  GREEN=""; RED=""; YELLOW=""; CYAN=""; RESET=""
fi
ok() { echo "${GREEN}OK:${RESET} $*"; }
warn() { echo "${YELLOW}WARN:${RESET} $*"; }
fail() { echo "${RED}ERROR:${RESET} $*" >&2; exit 1; }
step() { echo "${CYAN}==> $*${RESET}"; }
trap 'echo "${RED}ERROR:${RESET} command failed at line ${LINENO}" >&2' ERR

DRY_RUN=0
FORCE=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --force) FORCE=1 ;;
    *) fail "unknown option: $arg (usage: $0 [--dry-run] [--force])" ;;
  esac
done

run() { if [[ $DRY_RUN -eq 1 ]]; then echo "[dry-run] $*"; else "$@"; fi; }

USER_NAME="$(id -un)"
HOME_DIR="$(getent passwd "$USER_NAME" | cut -d: -f6)"
TARGET="${HOME_DIR}/atc-actuator"
SRC="$(cd "$(dirname "$0")" && pwd)"
UNIT=atc-bridge.service
PORT=2230

step "Preconditions"
[[ $EUID -ne 0 ]] || fail "run as the user the bridge runs as, not as root"
for f in atc-bridge.py atc-bridge.service; do
  [[ -f "$SRC/$f" ]] || fail "$SRC/$f not found"
done
command -v python3 >/dev/null || fail "python3 not found"
id -nG "$USER_NAME" | grep -qw dialout || warn "$USER_NAME is not in the dialout group: the serial port will be refused"
if ! systemctl is-active --quiet "$UNIT" && ss -Hltn "( sport = :$PORT )" | grep -q .; then
  fail "port $PORT is already in use by another program; stop it first"
fi
if systemctl is-active --quiet "$UNIT" && ss -Htn state established "( sport = :$PORT )" | grep -q .; then
  [[ $FORCE -eq 1 ]] || fail "a client is connected to the bridge; restarting would cut it without STOP (use --force)"
  warn "a client is connected; restarting anyway (--force)"
fi
ok "user $USER_NAME, folder $TARGET"

step "Files and Python environment"
run mkdir -p "$TARGET"
[[ "$SRC" == "$TARGET" ]] || run cp "$SRC/atc-bridge.py" "$TARGET/atc-bridge.py"
[[ -x "$TARGET/venv/bin/python" ]] || run python3 -m venv "$TARGET/venv"
run "$TARGET/venv/bin/pip" install --quiet pyserial==3.5

step "Service"
UNIT_TEXT="$(sed -e "s|@USER@|$USER_NAME|g" -e "s|@DIR@|$TARGET|g" "$SRC/atc-bridge.service")"
if [[ $DRY_RUN -eq 1 ]]; then
  echo "[dry-run] write /etc/systemd/system/$UNIT:"
  echo "$UNIT_TEXT"
else
  echo "$UNIT_TEXT" | sudo tee "/etc/systemd/system/$UNIT" >/dev/null
fi
run sudo systemctl daemon-reload
run sudo systemctl enable "$UNIT"
run sudo systemctl restart "$UNIT"

if [[ $DRY_RUN -eq 1 ]]; then
  ok "dry run finished, nothing changed"
else
  ok "$UNIT installed; log: journalctl -u $UNIT -f"
fi
