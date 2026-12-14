import fs from 'node:fs';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { db, getSettingsMap } from './db.ts';
import { englishList, readProviderEnv } from './providerEnv.ts';
import { renderRideMap, type MapPoint } from './rideMap.ts';

export interface MailResult {
  configured: boolean;
  sent: number;
  failed: number;
}

function sendmailBinary(): string | null {
  for (const candidate of ['/usr/sbin/sendmail', '/usr/bin/sendmail']) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function mailSettings(): {
  enabled: boolean;
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  sendmail: string | null;
  missingReason: string;
} {
  const host = readProviderEnv('SMTP_HOST');
  const user = readProviderEnv('SMTP_USER');
  const pass = readProviderEnv('SMTP_PASS');
  const portNumber = Number(readProviderEnv('SMTP_PORT') || 465);
  const port = Number.isFinite(portNumber) && portNumber > 0 ? portNumber : 465;
  const from =
    readProviderEnv('SMTP_FROM') ||
    (user ? `Layton's Taxi <${user}>` : "Layton's Taxi <info@laytonstaxi.ca>");
  const sendmail = host ? null : sendmailBinary();
  const localHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const authed = Boolean(host && user && pass);
  const openRelay = Boolean(localHost && !user && !pass);
  const enabled = authed || openRelay || Boolean(sendmail);
  const missing: string[] = [];
  if (!enabled) {
    if (!host) missing.push('SMTP_HOST');
    if (!user) missing.push('SMTP_USER');
    if (!pass) missing.push('SMTP_PASS');
  }
  const missingReason = `Mail is not configured. Missing ${englishList(missing)}.`;
  return { enabled, host, port, user, pass, from, sendmail, missingReason };
}

function createMailTransport(settings: ReturnType<typeof mailSettings>): Transporter {
  if (settings.sendmail) {
    return nodemailer.createTransport({
      sendmail: true,
      newline: 'unix',
      path: settings.sendmail,
    });
  }
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.port === 465,
    requireTLS: settings.port === 587,
    auth: settings.user && settings.pass ? { user: settings.user, pass: settings.pass } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

/** Why a receipt email cannot be attempted, or null when a transport is configured. */
export function mailConfigProblem(): string | null {
  const settings = mailSettings();
  return settings.enabled ? null : settings.missingReason;
}

export function mailTransportLabel(): string {
  const settings = mailSettings();
  if (!settings.enabled) return settings.missingReason;
  if (settings.sendmail) return 'local sendmail';
  if (!settings.user) return `SMTP ${settings.host}:${settings.port} without a mailbox login`;
  return `SMTP ${settings.host}:${settings.port}`;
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

export interface MailSendResult {
  status: 'sent' | 'failed' | 'skipped' | 'not_configured';
  reason: string | null;
}

function scrubProviderSecrets(message: string): string {
  let text = message.replace(/\s+/g, ' ').trim();
  for (const secret of [readProviderEnv('SMTP_PASS'), readProviderEnv('TWILIO_AUTH_TOKEN'), readProviderEnv('TWILIO_ACCOUNT_SID')]) {
    if (secret) text = text.split(secret).join('[redacted]');
  }
  return text.slice(0, 180);
}

function mailFailureReason(err: unknown): string {
  const code =
    typeof err === 'object' && err && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  const message = err instanceof Error ? err.message : 'Email send failed.';
  if (code === 'EAUTH' || /535|invalid login|authentication failed|username and password not accepted/i.test(message)) {
    return 'Mail authentication failed. The mailbox username or password was rejected.';
  }
  if (code === 'ETIMEDOUT' || code === 'ECONNECTION' || code === 'ESOCKET' || code === 'EDNS' || code === 'ENOTFOUND') {
    return 'Could not reach the mail server.';
  }
  return scrubProviderSecrets(message);
}

/** Plain receipt email. The text body is the receipt; HTML only repeats it. */
export async function sendPlainEmail(input: { to: string; subject: string; text: string }): Promise<MailSendResult> {
  const settings = mailSettings();
  const to = input.to.trim();
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return { status: 'skipped', reason: 'No email address on the account.' };
  }
  if (!settings.enabled) {
    return { status: 'not_configured', reason: settings.missingReason };
  }
  try {
    const transport = createMailTransport(settings);
    const html = `<pre style="font-family:sans-serif;font-size:15px;line-height:1.5;white-space:pre-wrap;color:#0f172a">${escapeHtml(
      input.text
    )}</pre>`;
    await transport.sendMail({
      from: settings.from,
      to,
      replyTo: settings.user || undefined,
      subject: input.subject.slice(0, 180),
      text: input.text,
      html,
    });
    return { status: 'sent', reason: null };
  } catch (err) {
    return { status: 'failed', reason: mailFailureReason(err) };
  }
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

  const transport = createMailTransport(settings);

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
          replyTo: settings.user || undefined,
          subject: input.title.slice(0, 180),
          text,
          html,
        });
        sent += 1;
      } catch (err) {
        failed += 1;
        console.error('Announcement email failed:', mailFailureReason(err));
      }
    }
  }

  const workers = Math.min(4, recipients.length);
  await Promise.all(Array.from({ length: workers }, () => sendNext()));
  return { configured: true, sent, failed };
}

function money(amount: number, symbol: string): string {
  return `${symbol}${amount.toFixed(2)}`;
}

function firstName(fullName: string): string {
  const name = fullName.trim().split(/\s+/)[0];
  return name || 'there';
}

function placeRow(color: string, label: string, address: string): string {
  return `<tr>
    <td width="22" valign="top" style="padding:8px 8px 8px 0">
      <div style="width:12px;height:12px;border-radius:12px;background:${color};margin-top:3px"></div>
    </td>
    <td style="padding:6px 0">
      <div style="font-family:sans-serif;font-size:11px;letter-spacing:0.08em;font-weight:700;color:#64748b">${label}</div>
      <div style="font-family:sans-serif;font-size:15px;line-height:1.35;font-weight:700;color:#0f172a">${escapeHtml(address)}</div>
    </td>
  </tr>`;
}

function receiptHtml(input: {
  greeting: string;
  intro: string;
  fareLabel: string;
  fare: string;
  pickup: string;
  dropoff: string;
  map: boolean;
  lines: Array<[string, string]>;
  note: string;
}): string {
  const rows = input.lines
    .map(
      ([label, value]) =>
        `<tr><td style="padding:8px 0;color:#64748b;font-size:13px;width:120px;vertical-align:top">${escapeHtml(label)}</td><td style="padding:8px 0;color:#0f172a;font-size:14px;font-weight:600">${escapeHtml(value)}</td></tr>`
    )
    .join('');
  return `<!DOCTYPE html><html><body style="margin:0;background:#f8fafc">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;padding:24px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0">
        <tr><td style="background:#0f172a;padding:22px 28px">
          <p style="margin:0;font-family:sans-serif;font-size:13px;letter-spacing:0.16em;color:#fbbf24;font-weight:700">LAYTON'S TAXI</p>
          <p style="margin:8px 0 0;font-family:sans-serif;font-size:22px;line-height:1.3;color:#ffffff;font-weight:700">${escapeHtml(input.greeting)}</p>
        </td></tr>
        <tr><td style="padding:28px;font-family:sans-serif">
          <p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#334155">${escapeHtml(input.intro)}</p>
          <p style="margin:0;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#64748b;font-weight:700">${escapeHtml(input.fareLabel)}</p>
          <p style="margin:4px 0 18px;font-size:36px;line-height:1;color:#0f172a;font-weight:800">${escapeHtml(input.fare)}</p>
          ${
            input.map
              ? `<img src="cid:ride-map" width="464" alt="Map of the ride from pickup to drop-off" style="display:block;width:100%;max-width:464px;height:auto;border-radius:12px;border:1px solid #e2e8f0;margin:0 0 14px" />`
              : ''
          }
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 8px">
            ${placeRow('#16a34a', 'PICKUP', input.pickup)}
            ${placeRow('#d97706', 'DROP-OFF', input.dropoff)}
          </table>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e2e8f0">${rows}</table>
          <p style="margin:20px 0 0;font-size:13px;line-height:1.5;color:#64748b">${escapeHtml(input.note)}</p>
        </td></tr>
      </table>
      <p style="font-family:sans-serif;font-size:12px;color:#94a3b8;margin:16px 0 0">Layton's Taxi · Truro, Nova Scotia · info@laytonstaxi.ca</p>
    </td></tr>
  </table>
</body></html>`;
}

async function deliver(
  messages: Array<{ to: string; subject: string; text: string; html: string }>,
  mapPng: Buffer | null
): Promise<void> {
  const settings = mailSettings();
  if (!settings.enabled || messages.length === 0) return;
  const transport: Transporter = createMailTransport(settings);
  for (const message of messages) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(message.to)) continue;
    try {
      await transport.sendMail({
        from: settings.from,
        to: message.to,
        replyTo: settings.user || undefined,
        subject: message.subject.slice(0, 180),
        text: message.text,
        html: message.html,
        attachments: mapPng
          ? [{ filename: 'ride-map.png', content: mapPng, cid: 'ride-map', contentDisposition: 'inline' as const }]
          : undefined,
      });
    } catch (err) {
      console.error('Trip email failed:', mailFailureReason(err));
    }
  }
}

/** Email the customer and the driver a receipt when a trip ends or is cancelled. */
export async function notifyTripByEmail(rideId: number, kind: 'completed' | 'cancelled'): Promise<void> {
  const ride = db
    .prepare(
      `SELECT r.booking_code, r.pickup_address, r.pickup_lat, r.pickup_lng,
              r.destination_address, r.destination_lat, r.destination_lng, r.final_fare, r.estimated_fare,
              r.actual_distance_km, r.estimated_distance_km, r.cancellation_reason, r.cancelled_by,
              cu.full_name AS customer_name, cu.email AS customer_email,
              du.full_name AS driver_name, du.email AS driver_email,
              vc.name AS category_name,
              ft.base_fare, ft.distance_fare, ft.time_fare, ft.waiting_fare, ft.additional_charges, ft.cancellation_fee
       FROM rides r
       INNER JOIN customers c ON c.id = r.customer_id
       INNER JOIN users cu ON cu.id = c.user_id
       LEFT JOIN drivers d ON d.id = r.driver_id
       LEFT JOIN users du ON du.id = d.user_id
       LEFT JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
       LEFT JOIN fare_transactions ft ON ft.ride_id = r.id
       WHERE r.id = ?`
    )
    .get(rideId) as
    | {
        booking_code: string;
        pickup_address: string;
        pickup_lat: number;
        pickup_lng: number;
        destination_address: string;
        destination_lat: number;
        destination_lng: number;
        final_fare: number | null;
        estimated_fare: number;
        actual_distance_km: number | null;
        estimated_distance_km: number;
        cancellation_reason: string | null;
        cancelled_by: string | null;
        customer_name: string;
        customer_email: string | null;
        driver_name: string | null;
        driver_email: string | null;
        category_name: string | null;
        base_fare: number | null;
        distance_fare: number | null;
        time_fare: number | null;
        waiting_fare: number | null;
        additional_charges: number | null;
        cancellation_fee: number | null;
      }
    | undefined;

  if (!ride || !isMailConfigured()) return;

  const symbol = getSettingsMap().currency_symbol || '$';
  const fareAmount = Number(ride.final_fare ?? 0);
  const fare = money(fareAmount, symbol);
  const distanceKm = Number(ride.actual_distance_km ?? ride.estimated_distance_km ?? 0);
  const when = new Date().toLocaleString('en-CA', {
    timeZone: 'America/Halifax',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const lines: Array<[string, string]> = [
    ['Vehicle', ride.category_name || 'Taxi'],
    ['Distance', `${distanceKm.toFixed(1)} km`],
    ['Booking', ride.booking_code],
    ['When', `${when} AT`],
  ];
  if (kind === 'completed' && ride.base_fare != null) {
    lines.push(
      ['Base', money(Number(ride.base_fare), symbol)],
      ['Distance fare', money(Number(ride.distance_fare || 0), symbol)],
      ['Time', money(Number(ride.time_fare || 0), symbol)]
    );
    if (Number(ride.waiting_fare) > 0) lines.push(['Waiting', money(Number(ride.waiting_fare), symbol)]);
    if (Number(ride.additional_charges) > 0) lines.push(['Extra', money(Number(ride.additional_charges), symbol)]);
  }

  const pickupPoint: MapPoint = { lat: ride.pickup_lat, lng: ride.pickup_lng };
  const dropoffPoint: MapPoint = { lat: ride.destination_lat, lng: ride.destination_lng };
  const tracked = db
    .prepare('SELECT latitude, longitude FROM ride_tracking WHERE ride_id = ? ORDER BY id ASC')
    .all(rideId) as Array<{ latitude: number; longitude: number }>;
  const driven = tracked
    .filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
    .map((point) => ({ lat: point.latitude, lng: point.longitude }));
  const mapPng = await renderRideMap({
    pickup: pickupPoint,
    dropoff: dropoffPoint,
    path: driven.length > 1 ? driven : undefined,
  });

  const messages: Array<{ to: string; subject: string; text: string; html: string }> = [];
  const customerEmail = (ride.customer_email || '').trim();
  const driverEmail = (ride.driver_email || '').trim();

  if (kind === 'completed') {
    if (customerEmail) {
      const greeting = `Thanks for riding, ${firstName(ride.customer_name)}`;
      const intro = 'Your trip with Layton\'s Taxi is complete. The fare for this ride is below.';
      messages.push({
        to: customerEmail,
        subject: `Thanks for riding with Layton's Taxi · ${fare}`,
        text: `${greeting}.\n\n${intro}\n\nTotal fare: ${fare}\nPickup: ${ride.pickup_address}\nDrop-off: ${ride.destination_address}\nBooking: ${ride.booking_code}\nA map of the route is included.\n`,
        html: receiptHtml({
          greeting,
          intro,
          fareLabel: 'Total fare',
          fare,
          pickup: ride.pickup_address,
          dropoff: ride.destination_address,
          map: Boolean(mapPng),
          lines,
          note: 'Thank you for choosing Layton\'s Taxi in Truro. We hope to see you on the next ride.',
        }),
      });
    }
    if (driverEmail) {
      const greeting = `Thanks for the trip, ${firstName(ride.driver_name || '')}`;
      const intro = 'This trip is complete. The fare collected for the ride is below.';
      messages.push({
        to: driverEmail,
        subject: `Trip complete · ${fare}`,
        text: `${greeting}.\n\n${intro}\n\nFare: ${fare}\nPickup: ${ride.pickup_address}\nDrop-off: ${ride.destination_address}\nBooking: ${ride.booking_code}\nA map of the route is included.\n`,
        html: receiptHtml({
          greeting,
          intro,
          fareLabel: 'Fare',
          fare,
          pickup: ride.pickup_address,
          dropoff: ride.destination_address,
          map: Boolean(mapPng),
          lines,
          note: 'Thank you for driving with Layton\'s Taxi.',
        }),
      });
    }
  } else {
    const who =
      ride.cancelled_by === 'customer' ? 'the rider' : ride.cancelled_by === 'driver' ? 'the driver' : 'the office';
    const reason = ride.cancellation_reason ? ` Reason: ${ride.cancellation_reason}.` : '';
    const fareLabel = fareAmount > 0 ? 'Cancellation fee' : 'Fare';
    if (customerEmail) {
      const greeting = `Trip cancelled, ${firstName(ride.customer_name)}`;
      const intro = `This trip was cancelled by ${who}.${reason} Thank you for using Layton's Taxi.`;
      messages.push({
        to: customerEmail,
        subject: `Trip cancelled · ${fare}`,
        text: `${greeting}.\n\n${intro}\n\n${fareLabel}: ${fare}\nPickup: ${ride.pickup_address}\nDrop-off: ${ride.destination_address}\nBooking: ${ride.booking_code}\nA map of the route is included.\n`,
        html: receiptHtml({
          greeting,
          intro,
          fareLabel,
          fare,
          pickup: ride.pickup_address,
          dropoff: ride.destination_address,
          map: Boolean(mapPng),
          lines,
          note: 'Thank you for using Layton\'s Taxi. You can book another ride whenever you are ready.',
        }),
      });
    }
    if (driverEmail) {
      const greeting = `Trip cancelled, ${firstName(ride.driver_name || '')}`;
      const intro = `This trip was cancelled by ${who}.${reason} Thank you for being available.`;
      messages.push({
        to: driverEmail,
        subject: `Trip cancelled · ${fare}`,
        text: `${greeting}.\n\n${intro}\n\n${fareLabel}: ${fare}\nPickup: ${ride.pickup_address}\nDrop-off: ${ride.destination_address}\nBooking: ${ride.booking_code}\nA map of the route is included.\n`,
        html: receiptHtml({
          greeting,
          intro,
          fareLabel,
          fare,
          pickup: ride.pickup_address,
          dropoff: ride.destination_address,
          map: Boolean(mapPng),
          lines,
          note: 'Thank you for driving with Layton\'s Taxi.',
        }),
      });
    }
  }

  await deliver(messages, mapPng);
}
