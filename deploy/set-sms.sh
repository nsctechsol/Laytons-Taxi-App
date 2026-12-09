#!/usr/bin/env bash
# Save the Talky text-message key on this server and restart Layton's Taxi.
# The key is typed here and is not printed back.
# Usage: sudo bash deploy/set-sms.sh

set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this with sudo: sudo bash deploy/set-sms.sh"
  exit 1
fi

ENV_FILE="/opt/laytons-taxi/.env"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE. Install the site first."
  exit 1
fi

echo "In Talky, open API Keys and create a key that can send texts."
echo "Type that key here. It stays on this server."
echo
read -r -s -p "Talky API key: " KEY
echo

if [[ ! "$KEY" =~ ^tk_[^[:space:]]{16,}$ ]]; then
  echo "The key should start with tk_ and have no spaces."
  exit 1
fi

python3 - "$ENV_FILE" "$KEY" <<'PY'
import sys
path, key = sys.argv[1:3]
keep = {"TALKY_API_KEY": key}
drop = {"TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER"}
seen = set()
lines = []
with open(path, encoding="utf-8") as handle:
    for line in handle:
        if not line.endswith("\n"):
            line += "\n"
        name = line.split("=", 1)[0]
        if name in drop:
            continue
        if name in keep:
            lines.append(f"{name}={keep[name]}\n")
            seen.add(name)
        else:
            lines.append(line)
for name, value in keep.items():
    if name not in seen:
        lines.append(f"{name}={value}\n")
with open(path, "w", encoding="utf-8") as handle:
    handle.writelines(lines)
PY

chmod 600 "$ENV_FILE"
unset KEY
systemctl restart laytons-taxi
echo "Talky is connected. Register again and the code will arrive by text."
