import nodemailer from 'nodemailer';

export interface MailResult {
  configured: boolean;
  sent: number;
  failed: number;
}

function mailSettings(): {
  enabled: boolean;
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
} {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = process.env.SMTP_PASS || '';
  const port = Number(process.env.SMTP_PORT || 465);
  const from = (process.env.SMTP_FROM || 'Layton\'s Taxi <info@laytonstaxi.ca>').trim();
  return { enabled: Boolean(host && user && pass), host, port, user, pass, from };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function isMailConfigured(): boolean {
  return mailSettings().enabled;
}

export async function sendAnnouncementEmails(input: {
  title: string;
  message: string;
  recipients: string[];
}): Promise<MailResult> {
  const settings = mailSettings();
  const recipients = [...new Set(input.recipients.map((address) => address.trim().toLowerCase()))].filter((address) =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)
  );
  if (!settings.enabled) {
    return { configured: false, sent: 0, failed: 0 };
  }
  if (recipients.length === 0) {
    return { configured: true, sent: 0, failed: 0 };
  }

  const transport = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.port === 465,
    auth: { user: settings.user, pass: settings.pass },
  });

  const text = `${input.message}\n\n— Layton's Taxi, Truro`;
  const html = `<p style="font-family:sans-serif;font-size:16px;line-height:1.5;color:#0f172a">${escapeHtml(
    input.message
  ).replace(/\n/g, '<br>')}</p><p style="font-family:sans-serif;font-size:13px;color:#64748b">Layton's Taxi, Truro</p>`;

  let sent = 0;
  let failed = 0;
  let cursor = 0;

  async function sendNext(): Promise<void> {
    while (cursor < recipients.length) {
      const to = recipients[cursor];
      cursor += 1;
      try {
        await transport.sendMail({
          from: settings.from,
          to,
          replyTo: settings.user,
          subject: input.title.slice(0, 180),
          text,
          html,
        });
        sent += 1;
      } catch (err) {
        failed += 1;
        console.error('Announcement email failed:', err instanceof Error ? err.message : err);
      }
    }
  }

  const workers = Math.min(4, recipients.length);
  await Promise.all(Array.from({ length: workers }, () => sendNext()));
  return { configured: true, sent, failed };
}
