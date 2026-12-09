import { initializeApp, getApps, type FirebaseOptions } from 'firebase/app';
import {
  getAuth,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  type ConfirmationResult,
} from 'firebase/auth';

export type PhoneCodeSession = ConfirmationResult;

type VerifierSlot = { current: RecaptchaVerifier | null };

function explain(code: string): string {
  switch (code) {
    case 'auth/invalid-phone-number':
      return 'Enter the mobile number with the country code, like +19025550199.';
    case 'auth/too-many-requests':
      return 'Too many codes were requested. Wait a while and try again.';
    case 'auth/billing-not-enabled':
      return 'Firebase phone codes need the Blaze plan. Attach billing, then try again.';
    case 'auth/operation-not-allowed':
      return 'Phone sign-in is turned off in Firebase. Enable it, then try again.';
    case 'auth/captcha-check-failed':
    case 'auth/invalid-app-credential':
      return 'This website is not allowed to send codes yet. Add laytonstaxi.ca under Firebase authorized domains.';
    case 'auth/quota-exceeded':
      return 'The daily text limit was reached. Try again tomorrow.';
    case 'auth/invalid-verification-code':
      return 'That code is wrong. Check the text and try again.';
    case 'auth/code-expired':
      return 'That code expired. Request a new one.';
    case 'auth/missing-client-identifier':
      return 'The phone check could not start. Refresh the page and try again.';
    default:
      return 'The text message could not be sent. Try again in a minute.';
  }
}

async function firebaseConfig(): Promise<FirebaseOptions> {
  const response = await fetch('/api/public/firebase');
  const config = (await response.json()) as FirebaseOptions & { enabled?: boolean };
  if (!config.enabled || !config.apiKey || !config.projectId) {
    throw new Error('Phone codes are not connected yet. The office still needs to add the Firebase project.');
  }
  return config;
}

function authApp(config: FirebaseOptions) {
  const app = getApps()[0] ?? initializeApp(config);
  return getAuth(app);
}

export async function sendPhoneCode(phone: string, verifierSlot: VerifierSlot): Promise<PhoneCodeSession> {
  const compact = phone.trim().replace(/[\s().-]/g, '');
  const e164 = compact.startsWith('+')
    ? compact
    : compact.length === 10
      ? `+1${compact}`
      : compact.length === 11 && compact.startsWith('1')
        ? `+${compact}`
        : '';
  if (!/^\+[1-9][0-9]{9,14}$/.test(e164)) {
    throw new Error('Enter the mobile number with the country code, like +19025550199.');
  }

  try {
    const auth = authApp(await firebaseConfig());
    if (!verifierSlot.current) {
      verifierSlot.current = new RecaptchaVerifier(auth, 'firebase-recaptcha', { size: 'invisible' });
    }
    return await signInWithPhoneNumber(auth, e164, verifierSlot.current);
  } catch (err) {
    try {
      verifierSlot.current?.clear();
    } catch {
      // A failed check leaves the widget unusable.
    }
    verifierSlot.current = null;
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
    throw new Error(explain(code));
  }
}

export async function confirmPhoneCode(session: PhoneCodeSession, code: string): Promise<string> {
  try {
    const result = await session.confirm(code.trim());
    return await result.user.getIdToken();
  } catch (err) {
    const codeName = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
    throw new Error(explain(codeName));
  }
}
