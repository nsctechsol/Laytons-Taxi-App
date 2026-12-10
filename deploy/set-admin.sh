#!/usr/bin/env bash
# Change the dispatch-office email and password.
# Type them on this server. They are not stored in the project.
# Usage: sudo bash deploy/set-admin.sh

set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this with sudo: sudo bash deploy/set-admin.sh"
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -x "$ROOT/node_modules/.bin/tsx" ]]; then
  echo "Install the site first: sudo bash deploy/install.sh laytonstaxi.ca"
  exit 1
fi

read -r -p "Current office email [admin@laytonstaxi.com]: " CURRENT_EMAIL
CURRENT_EMAIL="${CURRENT_EMAIL:-admin@laytonstaxi.com}"
read -r -p "New email [${CURRENT_EMAIL}]: " NEW_EMAIL
NEW_EMAIL="${NEW_EMAIL:-$CURRENT_EMAIL}"
read -r -s -p "New password: " NEW_PASSWORD
echo
read -r -s -p "Repeat the new password: " NEW_PASSWORD_AGAIN
echo

if [[ "$NEW_PASSWORD" != "$NEW_PASSWORD_AGAIN" ]]; then
  echo "Those passwords do not match."
  unset NEW_PASSWORD NEW_PASSWORD_AGAIN
  exit 1
fi

systemctl stop laytons-taxi
trap 'systemctl start laytons-taxi' EXIT
printf '%s\n%s\n%s\n' "$CURRENT_EMAIL" "$NEW_EMAIL" "$NEW_PASSWORD" | sudo -u laytons "$ROOT/node_modules/.bin/tsx" "$ROOT/scripts/set-admin.ts"
unset NEW_PASSWORD NEW_PASSWORD_AGAIN CURRENT_EMAIL NEW_EMAIL
echo "The previous office password no longer works. Sign in again at https://laytonstaxi.ca/admin"
