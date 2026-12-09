#!/usr/bin/env bash
# Save the public Firebase web config and restart Layton's Taxi.
# These values identify the project. They are not a private key.
# Usage: sudo bash deploy/set-firebase.sh

set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this with sudo: sudo bash deploy/set-firebase.sh"
  exit 1
fi

ENV_FILE="/opt/laytons-taxi/.env"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE. Install the site first."
  exit 1
fi

echo "From Firebase, Project settings, Your apps, the web app config."
echo
read -r -p "apiKey: " API_KEY
read -r -p "authDomain: " AUTH_DOMAIN
read -r -p "projectId: " PROJECT_ID
read -r -p "appId: " APP_ID
read -r -p "messagingSenderId: " SENDER_ID

if [[ ! "$API_KEY" =~ ^AIza[0-9A-Za-z_-]{20,}$ ]]; then
  echo "The apiKey should start with AIza."
  exit 1
fi
if [[ ! "$AUTH_DOMAIN" =~ ^[a-z0-9-]+\.firebaseapp\.com$ ]]; then
  echo "The authDomain should look like your-project.firebaseapp.com."
  exit 1
fi
if [[ ! "$PROJECT_ID" =~ ^[a-z0-9-]{6,30}$ ]]; then
  echo "The projectId should be the short project name."
  exit 1
fi
if [[ ! "$APP_ID" =~ ^1:[0-9]+:web:[0-9a-f]+$ ]]; then
  echo "The appId should look like 1:1234567890:web:abc123."
  exit 1
fi
if [[ ! "$SENDER_ID" =~ ^[0-9]{6,20}$ ]]; then
  echo "The messagingSenderId should be numbers only."
  exit 1
fi

python3 - "$ENV_FILE" "$API_KEY" "$AUTH_DOMAIN" "$PROJECT_ID" "$APP_ID" "$SENDER_ID" <<'PY'
import sys
path, api_key, auth_domain, project_id, app_id, sender_id = sys.argv[1:7]
keep = {
    "FIREBASE_API_KEY": api_key,
    "FIREBASE_AUTH_DOMAIN": auth_domain,
    "FIREBASE_PROJECT_ID": project_id,
    "FIREBASE_APP_ID": app_id,
    "FIREBASE_MESSAGING_SENDER_ID": sender_id,
}
seen = set()
lines = []
with open(path, encoding="utf-8") as handle:
    for line in handle:
        if not line.endswith("\n"):
            line += "\n"
        name = line.split("=", 1)[0]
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
unset API_KEY AUTH_DOMAIN PROJECT_ID APP_ID SENDER_ID
systemctl restart laytons-taxi
echo "Firebase is connected. Register again and the code will arrive by text."
