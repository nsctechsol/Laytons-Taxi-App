#!/usr/bin/env bash
# Save Twilio text-message keys on this server and restart Layton's Taxi.
# The values are typed here and are not printed back.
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

echo "Create these in the Twilio console: Account SID, Auth Token, and a phone number that can text Canada."
echo "Type them here. They stay on this server."
echo
read -r -p "Twilio Account SID: " SID
read -r -s -p "Twilio Auth Token: " TOKEN
echo
read -r -p "Twilio phone number (example +19025550199): " FROM

if [[ ! "$SID" =~ ^AC[0-9a-fA-F]{32}$ ]]; then
  echo "The Account SID should start with AC and be 34 characters."
  exit 1
fi
if [[ ${#TOKEN} -lt 16 || "$TOKEN" == *$'\n'* ]]; then
  echo "The auth token does not look valid."
  exit 1
fi
if [[ ! "$FROM" =~ ^\+[1-9][0-9]{7,14}$ ]]; then
  echo "The phone number must include the country code, like +19025550199."
  exit 1
fi

python3 - "$ENV_FILE" "$SID" "$TOKEN" "$FROM" <<'PY'
import sys
path, sid, token, from_number = sys.argv[1:5]
keys = {
    "TWILIO_ACCOUNT_SID": sid,
    "TWILIO_AUTH_TOKEN": token,
    "TWILIO_FROM_NUMBER": from_number,
}
seen = set()
lines = []
with open(path, encoding="utf-8") as handle:
    for line in handle:
        if not line.endswith("\n"):
            line += "\n"
        key = line.split("=", 1)[0]
        if key in keys:
            lines.append(f"{key}={keys[key]}\n")
            seen.add(key)
        else:
            lines.append(line)
for key, value in keys.items():
    if key not in seen:
        lines.append(f"{key}={value}\n")
with open(path, "w", encoding="utf-8") as handle:
    handle.writelines(lines)
PY

chmod 600 "$ENV_FILE"
unset SID TOKEN FROM
systemctl restart laytons-taxi
echo "Text messages are connected. Register again and the code will arrive by text."
