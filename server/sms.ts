/**
 * Text-message verification via Twilio.
 * The code is never logged and never returned to the browser.
 * The wording stays in the plain alphabet so the text is one segment.
 */

import { englishList, readProviderEnv } from './providerEnv.ts';

const SMS_KEYS = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER'] as const;

function smsCredentials(): { sid: string; token: string; from: string; missing: string[] } {
  const sid = readProviderEnv('TWILIO_ACCOUNT_SID');
  const token = readProviderEnv('TWILIO_AUTH_TOKEN');
  const from = readProviderEnv('TWILIO_FROM_NUMBER').replace(/[\s().-]/g, '');
  const missing = SMS_KEYS.filter((key) => {
    if (key === 'TWILIO_FROM_NUMBER') return !from;
    if (key === 'TWILIO_ACCOUNT_SID') return !sid;
    return !token;
  });
  return { sid, token, from, missing };
}

export function smsConfigured(): boolean {
  return smsCredentials().missing.length === 0;
}

/** Why a text cannot be attempted, or null when the three Twilio settings are present. */
export function smsConfigProblem(): string | null {
  const { missing } = smsCredentials();
  if (missing.length === 0) return null;
  return `SMS is not configured. Missing ${englishList(missing)}.`;
}

function twilioFailureReason(status: number, code: number): string {
  if (code === 20003 || status === 401) {
    return 'SMS authentication failed. The Twilio account SID or auth token was rejected.';
  }
  if (code === 21212 || code === 21606) return 'The SMS from-number was rejected.';
  if (code === 572006) return 'The SMS account can only send a sample template.';
  if (code === 21608) return 'The SMS account cannot text this number yet.';
  if (code === 20005 || status === 402) return 'The SMS account has no credit.';
  return `Text message was refused (${status}${code ? `/${code}` : ''}).`;
}

/** Turn a typed phone number into E.164. Canadian numbers may omit the +1. */
export function normalizeMobile(raw: string): string | null {
  const compact = raw.trim().replace(/[\s().-]/g, '');
  if (!/^\+?[0-9]{10,15}$/.test(compact)) return null;
  if (compact.startsWith('+')) return compact;
  if (compact.length === 10) return `+1${compact}`;
  if (compact.length === 11 && compact.startsWith('1')) return `+${compact}`;
  return `+${compact}`;
}

export interface TextSendResult {
  status: 'sent' | 'failed' | 'skipped' | 'not_configured';
  reason: string | null;
}

/** Send a plain text. Does not log the message body or provider credentials. */
export async function sendTextMessage(to: string, body: string): Promise<TextSendResult> {
  const normalized = normalizeMobile(to);
  if (!normalized) {
    return { status: 'skipped', reason: 'No phone number on the account.' };
  }
  const creds = smsCredentials();
  if (creds.missing.length > 0) {
    return { status: 'not_configured', reason: smsConfigProblem() };
  }

  try {
    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(creds.sid)}/Messages.json`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: `Basic ${Buffer.from(`${creds.sid}:${creds.token}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: normalized, From: creds.from, Body: body }),
      }
    );
    if (response.ok) return { status: 'sent', reason: null };

    let twilioCode = 0;
    try {
      const data = (await response.json()) as { code?: number };
      twilioCode = Number(data.code) || 0;
    } catch {
      twilioCode = 0;
    }
    return { status: 'failed', reason: twilioFailureReason(response.status, twilioCode) };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Text message failed.';
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    return {
      status: 'failed',
      reason: timedOut ? 'Could not reach the SMS provider.' : message.slice(0, 180),
    };
  }
}

export async function sendVerificationSms(to: string, code: string, label = 'account'): Promise<void> {
  const creds = smsCredentials();
  if (creds.missing.length > 0) {
    throw new Error('SMS is not configured.');
  }

  const content = `Layton's Taxi ${label} code: ${code}. It expires in 5 minutes.`;
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(creds.sid)}/Messages.json`,
    {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${creds.sid}:${creds.token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: to, From: creds.from, Body: content }),
    }
  );

  if (response.ok) return;

  let twilioCode = 0;
  try {
    const data = (await response.json()) as { code?: number };
    twilioCode = Number(data.code) || 0;
  } catch {
    twilioCode = 0;
  }

  if (twilioCode === 20003 || response.status === 401) throw new Error('AUTH_FAILED');
  if (twilioCode === 21212 || twilioCode === 21606) throw new Error('BAD_FROM_NUMBER');
  // 572006: a trial account only accepts a Twilio sample template, not our own wording.
  if (twilioCode === 572006) throw new Error('TRIAL_TEMPLATE');
  // 21608: a trial account may text only numbers verified inside Twilio.
  if (twilioCode === 21608) throw new Error('TRIAL_UNVERIFIED');
  // 20005: the Twilio account is not active, often because the balance is empty.
  if (twilioCode === 20005 || response.status === 402) throw new Error('OUT_OF_CREDIT');
  throw new Error(twilioFailureReason(response.status, twilioCode));
}
