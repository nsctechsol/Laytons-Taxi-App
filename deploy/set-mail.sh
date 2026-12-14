#!/usr/bin/env bash
# Connect info@laytonstaxi.ca so office announcements are emailed.
# Type the mailbox password on this server. Do not paste it into chat.
# Usage: sudo bash deploy/set-mail.sh

set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this with sudo: sudo bash deploy/set-mail.sh"
  exit 1
fi

ENV_FILE="/opt/laytons-taxi/.env"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE. Install the site first."
  exit 1
fi

read -r -p "Mail host [smtp.hostinger.com]: " SMTP_HOST
SMTP_HOST="${SMTP_HOST:-smtp.hostinger.com}"
read -r -p "Port [465]: " SMTP_PORT
SMTP_PORT="${SMTP_PORT:-465}"
read -r -p "Mailbox [info@laytonstaxi.ca]: " SMTP_USER
SMTP_USER="${SMTP_USER:-info@laytonstaxi.ca}"
read -r -s -p "Mailbox password: " SMTP_PASS
echo

# A pasted value often keeps a trailing carriage return, which the mailbox then rejects.
trim_env() {
  local value="$1"
  value="${value//$'\r'/}"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  printf '%s' "$value"
}
SMTP_HOST="$(trim_env "$SMTP_HOST")"
SMTP_PORT="$(trim_env "$SMTP_PORT")"
SMTP_USER="$(trim_env "$SMTP_USER")"
SMTP_PASS="$(trim_env "$SMTP_PASS")"

if [[ ! "$SMTP_PORT" =~ ^[0-9]+$ ]]; then
  echo "The port should be a number, usually 465."
  unset SMTP_PASS
  exit 1
fi
if [[ ! "$SMTP_USER" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]]; then
  echo "The mailbox should look like info@laytonstaxi.ca."
  unset SMTP_PASS
  exit 1
fi
if [[ -z "$SMTP_PASS" ]]; then
  echo "The mailbox password is required."
  exit 1
fi

SMTP_FROM="Layton's Taxi <${SMTP_USER}>"

printf '%s\n' "$SMTP_HOST" "$SMTP_PORT" "$SMTP_USER" "$SMTP_PASS" "$SMTP_FROM" | python3 - "$ENV_FILE" <<'PY'
import sys
path = sys.argv[1]
host, port, user, password, sender = sys.stdin.read().split("\n", 4)
sender = sender.rstrip("\n")

def env_value(value: str) -> str:
    if any(char in value for char in " \t#\"'\\$<>"):
        return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'
    return value

keep = {
    "SMTP_HOST": host,
    "SMTP_PORT": port,
    "SMTP_USER": user,
    "SMTP_PASS": password,
    "SMTP_FROM": sender,
}
seen = set()
lines = []
with open(path, encoding="utf-8") as handle:
    for line in handle:
        if not line.endswith("\n"):
            line += "\n"
        name = line.split("=", 1)[0]
        if name in keep:
            lines.append(f"{name}={env_value(keep[name])}\n")
            seen.add(name)
        else:
            lines.append(line)
for name, value in keep.items():
    if name not in seen:
        lines.append(f"{name}={env_value(value)}\n")
with open(path, "w", encoding="utf-8") as handle:
    handle.writelines(lines)
PY

chmod 600 "$ENV_FILE"
unset SMTP_PASS
systemctl restart laytons-taxi
echo "Announcements will now also be emailed from ${SMTP_USER}."
