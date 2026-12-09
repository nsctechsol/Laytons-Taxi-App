import crypto from 'node:crypto';

const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

type CertCache = { keys: Record<string, string>; expiresAt: number };
let certCache: CertCache | null = null;

export function firebaseWebConfig(): {
  enabled: boolean;
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  appId?: string;
  messagingSenderId?: string;
} {
  const apiKey = process.env.FIREBASE_API_KEY || '';
  const authDomain = process.env.FIREBASE_AUTH_DOMAIN || '';
  const projectId = process.env.FIREBASE_PROJECT_ID || '';
  const appId = process.env.FIREBASE_APP_ID || '';
  const messagingSenderId = process.env.FIREBASE_MESSAGING_SENDER_ID || '';
  if (!apiKey || !authDomain || !projectId || !appId) return { enabled: false };
  return { enabled: true, apiKey, authDomain, projectId, appId, messagingSenderId };
}

function decodePart(part: string): unknown {
  const padded = part.replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

async function googleCerts(): Promise<Record<string, string>> {
  if (certCache && certCache.expiresAt > Date.now()) return certCache.keys;
  const response = await fetch(CERTS_URL);
  if (!response.ok) throw new Error('Could not check the phone code.');
  const maxAge = Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] || 3600);
  const keys = (await response.json()) as Record<string, string>;
  certCache = { keys, expiresAt: Date.now() + maxAge * 1000 };
  return keys;
}

/** Returns the E.164 phone number from a Firebase phone-auth ID token. */
export async function phoneFromFirebaseToken(idToken: string): Promise<string> {
  const projectId = process.env.FIREBASE_PROJECT_ID || '';
  if (!projectId) throw new Error('Phone codes are not connected yet.');
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('The phone check was not accepted.');
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodePart(encodedHeader) as { alg?: string; kid?: string };
  if (header.alg !== 'RS256' || !header.kid) throw new Error('The phone check was not accepted.');

  const cert = (await googleCerts())[header.kid];
  if (!cert) throw new Error('The phone check was not accepted.');
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${encodedHeader}.${encodedPayload}`);
  verifier.end();
  const signature = Buffer.from(encodedSignature.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (!verifier.verify(cert, signature)) throw new Error('The phone check was not accepted.');

  const payload = decodePart(encodedPayload) as {
    aud?: string;
    iss?: string;
    exp?: number;
    iat?: number;
    phone_number?: string;
    firebase?: { sign_in_provider?: string };
  };
  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) throw new Error('The phone check was not accepted.');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('The phone check was not accepted.');
  }
  if (!payload.exp || payload.exp < now || !payload.iat || payload.iat > now + 300) {
    throw new Error('The phone check expired. Request a new code.');
  }
  if (payload.firebase?.sign_in_provider !== 'phone' || !payload.phone_number) {
    throw new Error('The phone check was not accepted.');
  }
  return payload.phone_number;
}
