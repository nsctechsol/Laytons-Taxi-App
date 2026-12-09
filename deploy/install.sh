#!/usr/bin/env bash
# Install or update Laytons Taxi on an Ubuntu VPS.
# Usage, from a checkout of this repo:
#   sudo bash deploy/install.sh taxi.example.com

set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this with sudo: sudo bash deploy/install.sh taxi.example.com"
  exit 1
fi

HOST_NAME="${1:-}"
if [[ ! "$HOST_NAME" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]]; then
  echo "Usage: sudo bash deploy/install.sh taxi.example.com"
  echo "Point that name at this server before running it. Caddy will get the HTTPS certificate."
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_DIR="/opt/laytons-taxi"
PUBLIC_URL="https://${HOST_NAME}"

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl gnupg build-essential python3 debian-keyring debian-archive-keyring apt-transport-https

if ! command -v node >/dev/null 2>&1 || ! node -v | grep -q '^v22\.'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null 2>&1; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  apt-get install -y caddy
fi

id -u laytons >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin laytons

if [[ "$ROOT" == "$APP_DIR" && -d "$APP_DIR/.git" ]]; then
  # The app directory is owned by the service user, so root must name it safe.
  git -c safe.directory="$APP_DIR" -C "$APP_DIR" pull --ff-only
elif [[ "$ROOT" != "$APP_DIR" ]]; then
  mkdir -p "$APP_DIR"
  # Keep the live database and uploaded photos across updates.
  tar -C "$ROOT" \
    --exclude node_modules \
    --exclude dist \
    --exclude data \
    --exclude uploads \
    --exclude .env \
    -cf - . | tar -C "$APP_DIR" -xf -
fi

if [[ ! -f "$APP_DIR/.env" ]]; then
  SECRET="$(openssl rand -hex 32)"
  cat > "$APP_DIR/.env" <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
SESSION_SECRET=${SECRET}
PUBLIC_URL=${PUBLIC_URL}
EOF
  chmod 600 "$APP_DIR/.env"
else
  grep -q '^PUBLIC_URL=' "$APP_DIR/.env" || echo "PUBLIC_URL=${PUBLIC_URL}" >> "$APP_DIR/.env"
fi

chown -R laytons:laytons "$APP_DIR"
sudo -u laytons npm ci --legacy-peer-deps --prefix "$APP_DIR"
sudo -u laytons npm run build --prefix "$APP_DIR"

install -m 644 "$ROOT/deploy/laytons-taxi.service" /etc/systemd/system/laytons-taxi.service
systemctl daemon-reload
systemctl enable --now laytons-taxi
systemctl restart laytons-taxi

cat > /etc/caddy/Caddyfile <<EOF
${HOST_NAME} {
	reverse_proxy 127.0.0.1:3000
}
EOF
systemctl enable --now caddy
systemctl reload caddy

echo
echo "Laytons Taxi is at ${PUBLIC_URL}"
echo "Open that address in a browser. The iPhone app still asks for a server until the next TestFlight build is made with this address."
