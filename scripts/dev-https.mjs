/**
 * Dev HTTPS for phones on the same Wi-Fi.
 *
 *   npm run dev:https
 *
 * Browsers only allow geolocation (and PWA installation) on a secure origin.
 * `http://192.168.x.x:3000` is not one, so the driver flow cannot read GPS in a
 * phone browser. This script creates a self-signed certificate for this
 * machine's LAN address (into `certs/`, which is git-ignored) and starts the
 * server in HTTPS mode on port 3443.
 *
 * The phone will show "connection is not private" once — tap Advanced →
 * Proceed — and then the app behaves like a normal secure site.
 *
 * Requires the `openssl` binary (Git for Windows ships one; macOS/Linux have it).
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const certDir = path.join(root, 'certs');
const keyPath = path.join(certDir, 'dev-key.pem');
const certPath = path.join(certDir, 'dev-cert.pem');
const port = process.env.PORT || '3443';

function lanAddresses() {
  const found = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) found.push(entry.address);
    }
  }
  return found;
}

function hasOpenssl() {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const addresses = lanAddresses();

if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
  if (!hasOpenssl()) {
    console.error(`
  openssl was not found on this machine, so a certificate cannot be generated.

  Options:
    1. Use the packaged Android app instead — it is already a secure origin,
       so geolocation works there without any certificate.
    2. Install Git for Windows (it ships openssl) or run this on macOS/Linux.
    3. Put your own certificate at certs/dev-cert.pem + certs/dev-key.pem.
`);
    process.exit(1);
  }

  fs.mkdirSync(certDir, { recursive: true });
  const altNames = ['DNS:localhost', 'IP:127.0.0.1', ...addresses.map((address) => `IP:${address}`)].join(',');
  console.log(`Creating a self-signed certificate for ${altNames} …`);
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-sha256',
      '-days',
      '365',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-subj',
      '/CN=laytons-taxi-dev',
      '-addext',
      `subjectAltName=${altNames}`,
    ],
    { stdio: 'inherit' }
  );
}

console.log(`
  Starting Laytons Taxi over HTTPS on port ${port}.
  On your phone open:  https://${addresses[0] || '<your-lan-ip>'}:${port}
  Accept the certificate warning once (Advanced -> Proceed), then the driver
  flow can use GPS.
`);

const child = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['tsx', 'server.ts'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: String(port),
    HTTPS: '1',
    HTTPS_CERT: certPath,
    HTTPS_KEY: keyPath,
  },
});

child.on('exit', (code) => process.exit(code ?? 0));
