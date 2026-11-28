import crypto from 'node:crypto';

const bundleId = 'com.laytons.taxi';
const description =
  "Layton's Taxi beta for customers and drivers in Truro. Book a trip, track the driver, and confirm the pickup.";
const feedbackEmail = 'admin@laytonstaxi.com';

function token() {
  const header = Buffer.from(
    JSON.stringify({
      alg: 'ES256',
      kid: process.env.APPSTORE_API_KEY_ID,
      typ: 'JWT',
    })
  ).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      iss: process.env.APPSTORE_ISSUER_ID,
      iat: now,
      exp: now + 600,
      aud: 'appstoreconnect-v1',
    })
  ).toString('base64url');
  const signingInput = `${header}.${payload}`;
  let pem = process.env.APPSTORE_API_PRIVATE_KEY.trim().replace(/\\n/g, '\n');
  if (!pem.includes('BEGIN')) {
    pem = `-----BEGIN PRIVATE KEY-----\n${pem}\n-----END PRIVATE KEY-----`;
  }
  const signature = crypto.sign('sha256', Buffer.from(signingInput), {
    key: crypto.createPrivateKey(pem),
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${signature.toString('base64url')}`;
}

async function api(path, options = {}) {
  const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token()}`,
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`${options.method ?? 'GET'} ${path} failed (${response.status}): ${body}`);
  }
  return body ? JSON.parse(body) : {};
}

const apps = await api(`/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}`);
const app = (apps.data ?? []).find((item) => item.attributes?.bundleId === bundleId);
if (!app) {
  throw new Error(`No App Store Connect app found for ${bundleId}.`);
}

const existing = await api(`/v1/apps/${app.id}/betaAppLocalizations`);
if ((existing.data ?? []).length > 0) {
  console.log(`Test Information already exists for ${bundleId}.`);
  process.exit(0);
}

const locale = app.attributes?.primaryLocale || 'en-CA';
await api('/v1/betaAppLocalizations', {
  method: 'POST',
  body: JSON.stringify({
    data: {
      type: 'betaAppLocalizations',
      attributes: {
        locale,
        description,
        feedbackEmail,
      },
      relationships: {
        app: { data: { type: 'apps', id: app.id } },
      },
    },
  }),
});
console.log(`Test Information created for ${bundleId} (${locale}).`);
