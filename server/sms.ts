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
