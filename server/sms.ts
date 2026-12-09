/**
 * Text-message verification via Talky.
 * The code is never logged and never returned to the browser.
 * Plain SMS is used so each code costs one text, not Talky's separate OTP product.
 */

export function smsConfigured(): boolean {
  return Boolean(process.env.TALKY_API_KEY);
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
  const key = process.env.TALKY_API_KEY || '';
  if (!key) {
    throw new Error('SMS is not configured.');
  }

  const content = `Layton's Taxi ${label} code: ${code}. It expires in 5 minutes.`;
  const response = await fetch('https://api.talky.ca/api/v1/messaging/send/', {
    method: 'POST',
    headers: {
      Authorization: `ApiKey ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      recipient: to,
      content,
      message_type: 'otp',
    }),
  });

  if (response.status === 402) {
    throw new Error('OUT_OF_CREDIT');
  }
  if (!response.ok) {
    // The reply can echo the text, so it stays off the logs and the client.
    throw new Error(`Text message was refused (${response.status}).`);
  }
}
