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

echo "From the Twilio console home, copy the Account SID and Auth Token."
echo "Also copy the Canadian phone number you bought, including +1."
echo "Type them here. They stay on this server."
echo
read -r -p "Twilio Account SID: " SID
read -r -s -p "Twilio Auth Token: " TOKEN
echo
read -r -p "Twilio phone number (example +19025550199): " FROM

# A pasted value often keeps a trailing carriage return. Twilio then rejects it as a bad token.
trim_env() {
  local value="$1"
  value="${value//$'\r'/}"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  printf '%s' "$value"
}
SID="$(trim_env "$SID")"
TOKEN="$(trim_env "$TOKEN")"
FROM="$(trim_env "$FROM")"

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
keep = {
    "TWILIO_ACCOUNT_SID": sid,
    "TWILIO_AUTH_TOKEN": token,
    "TWILIO_FROM_NUMBER": from_number,
}
drop = {"TALKY_API_KEY"}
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
unset SID TOKEN FROM
systemctl restart laytons-taxi
echo "Twilio is connected. A trial account only texts numbers you verified in Twilio."
echo "Upgrade the account before customers and drivers register. Then send one code to test."
