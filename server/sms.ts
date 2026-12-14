/**
 * Text-message verification via Twilio.
 * The code is never logged and never returned to the browser.
 * The wording stays in the plain alphabet so the text is one segment.
 */

export function smsConfigured(): boolean {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER
  );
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
  if (!smsConfigured()) {
    return {
      status: 'not_configured',
      reason: 'SMS is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER.',
    };
  }

  const sid = process.env.TWILIO_ACCOUNT_SID || '';
  const token = process.env.TWILIO_AUTH_TOKEN || '';
  const from = process.env.TWILIO_FROM_NUMBER || '';
  try {
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: normalized, From: from, Body: body }),
    });
    if (response.ok) return { status: 'sent', reason: null };

    let twilioCode = 0;
    try {
      const data = (await response.json()) as { code?: number };
      twilioCode = Number(data.code) || 0;
    } catch {
      twilioCode = 0;
    }
    if (twilioCode === 572006) return { status: 'failed', reason: 'The SMS account can only send a sample template.' };
    if (twilioCode === 21608) return { status: 'failed', reason: 'The SMS account cannot text this number yet.' };
    if (twilioCode === 20005 || response.status === 402) return { status: 'failed', reason: 'The SMS account has no credit.' };
    return {
      status: 'failed',
      reason: `Text message was refused (${response.status}${twilioCode ? `/${twilioCode}` : ''}).`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Text message failed.';
    return { status: 'failed', reason: message.slice(0, 180) };
  }
}

export async function sendVerificationSms(to: string, code: string, label = 'account'): Promise<void> {
  const sid = process.env.TWILIO_ACCOUNT_SID || '';
  const token = process.env.TWILIO_AUTH_TOKEN || '';
  const from = process.env.TWILIO_FROM_NUMBER || '';
  if (!sid || !token || !from) {
    throw new Error('SMS is not configured.');
  }

  const content = `Layton's Taxi ${label} code: ${code}. It expires in 5 minutes.`;
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ To: to, From: from, Body: content }),
  });

  if (response.ok) return;

  let twilioCode = 0;
  try {
    const data = (await response.json()) as { code?: number };
    twilioCode = Number(data.code) || 0;
  } catch {
    twilioCode = 0;
  }

  // 572006: a trial account only accepts a Twilio sample template, not our own wording.
  if (twilioCode === 572006) throw new Error('TRIAL_TEMPLATE');
  // 21608: a trial account may text only numbers verified inside Twilio.
  if (twilioCode === 21608) throw new Error('TRIAL_UNVERIFIED');
  // 20005: the Twilio account is not active, often because the balance is empty.
  if (twilioCode === 20005 || response.status === 402) throw new Error('OUT_OF_CREDIT');
  throw new Error(`Text message was refused (${response.status}${twilioCode ? `/${twilioCode}` : ''}).`);
}
