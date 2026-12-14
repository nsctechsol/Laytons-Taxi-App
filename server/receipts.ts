import { fareBreakdownLines, fareTotal, receiptSmsText, type FareLine } from '../src/lib/fareReceipt.ts';
import { db } from './db.ts';
import { sendPlainEmail, type MailSendResult } from './mail.ts';
import { sendTextMessage, type TextSendResult } from './sms.ts';

export interface StoredReceipt {
  channel: 'email' | 'sms';
  party: 'customer' | 'driver';
  recipient: string | null;
  status: 'sent' | 'failed' | 'skipped' | 'not_configured';
  reason: string | null;
  fare_total: number;
  created_at: string;
}

type DeliveryResult = MailSendResult | TextSendResult;

interface ReceiptParty {
  party: 'customer' | 'driver';
  name: string;
  email: string;
  phone: string;
}

function halifaxWhen(sqliteUtc: string | null): string {
  const raw = sqliteUtc && sqliteUtc.trim() ? sqliteUtc : new Date().toISOString();
  const iso = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const date = new Date(iso);
  const stamp = Number.isNaN(date.getTime())
    ? raw
    : date.toLocaleString('en-CA', { timeZone: 'America/Halifax', dateStyle: 'medium', timeStyle: 'short' });
  return `${stamp} AT`;
}

function money(amount: number, symbol: string): string {
  return `${symbol}${amount.toFixed(2)}`;
}

function receiptText(input: {
  rideId: number;
  bookingCode: string;
  when: string;
  pickup: string;
  dropoff: string;
  lines: FareLine[];
  totalLabel: string;
  symbol: string;
  parties: ReceiptParty[];
}): string {
  const breakdown = input.lines.map((line) => `${line.label}: ${money(line.amount, input.symbol)}`).join('\n');
  const addressed = input.parties.flatMap((party) => {
    const email = party.email || 'no email on file';
    const phone = party.phone || 'no phone on file';
    const label = party.party === 'customer' ? 'Customer' : 'Driver';
    return [`${label}: ${party.name}`, `  Email: ${email}`, `  Phone: ${phone}`];
  });
  return [
    "Layton's Taxi",
    'Ride receipt',
    '',
    `Ride id: ${input.rideId}`,
    `Booking: ${input.bookingCode}`,
    `When: ${input.when}`,
    '',
    `Pickup: ${input.pickup}`,
    `Drop-off: ${input.dropoff}`,
    '',
    breakdown,
    `Total: ${input.totalLabel}`,
    '',
    'This receipt was sent to:',
    ...addressed,
    '',
    "Layton's Taxi, Truro, Nova Scotia",
  ].join('\n');
}

function logAttempt(rideId: number, channel: string, party: string, result: DeliveryResult): void {
  const reason = result.reason ? ` ${result.reason}` : '';
  const line = `Ride ${rideId} receipt ${channel} for ${party}: ${result.status}.${reason}`;
  if (result.status === 'sent') console.info(line);
  else console.warn(line);
}

export function attachReceipts<T extends { id: number }>(rows: T[]): Array<T & { receipts: StoredReceipt[] }> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const deliveries = db
    .prepare(
      `SELECT ride_id, channel, party, recipient, status, reason, fare_total, created_at
       FROM receipt_deliveries
       WHERE ride_id IN (${ids.map(() => '?').join(', ')})
       ORDER BY id ASC`
    )
    .all(...ids) as Array<StoredReceipt & { ride_id: number }>;
  const grouped = new Map<number, StoredReceipt[]>();
  for (const row of deliveries) {
    const list = grouped.get(row.ride_id) || [];
    list.push({
      channel: row.channel,
      party: row.party,
      recipient: row.recipient,
      status: row.status,
      reason: row.reason,
      fare_total: row.fare_total,
      created_at: row.created_at,
    });
    grouped.set(row.ride_id, list);
  }
  return rows.map((row) => ({ ...row, receipts: grouped.get(row.id) || [] }));
}

function recordAttempt(input: {
  rideId: number;
  channel: 'email' | 'sms';
  party: 'customer' | 'driver';
  recipient: string | null;
  result: DeliveryResult;
  total: number;
  breakdownJson: string;
}): void {
  logAttempt(input.rideId, input.channel, input.party, input.result);
  db.prepare(
    `INSERT INTO receipt_deliveries
       (ride_id, channel, party, recipient, status, fare_total, breakdown_json, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    input.rideId,
    input.channel,
    input.party,
    input.recipient,
    input.result.status,
    input.total,
    input.breakdownJson,
    input.result.reason
  );
}

/** Email and text the fare receipt, and store every attempt even when a provider is not set up. */
export async function deliverCompletedRideReceipts(rideId: number): Promise<Record<string, unknown> | null> {
  const ride = db
    .prepare(
      `SELECT r.id, r.booking_code, r.pickup_address, r.destination_address, r.completed_at,
              r.final_fare, r.estimated_fare, r.actual_distance_km, r.estimated_distance_km,
              r.actual_duration_min, r.estimated_duration_min, r.status,
              cu.full_name AS customer_name, cu.email AS customer_email, cu.mobile AS customer_phone,
              du.full_name AS driver_name, du.email AS driver_email, du.mobile AS driver_phone,
              ft.base_fare, ft.distance_fare, ft.time_fare, ft.waiting_fare, ft.additional_charges,
              ft.minimum_fare_applied, ft.total_fare
       FROM rides r
       INNER JOIN customers c ON c.id = r.customer_id
       INNER JOIN users cu ON cu.id = c.user_id
       LEFT JOIN drivers d ON d.id = r.driver_id
       LEFT JOIN users du ON du.id = d.user_id
       LEFT JOIN fare_transactions ft ON ft.ride_id = r.id
       WHERE r.id = ?`
    )
    .get(rideId) as
    | {
        id: number;
        booking_code: string;
        pickup_address: string;
        destination_address: string;
        completed_at: string | null;
        final_fare: number | null;
        estimated_fare: number;
        actual_distance_km: number | null;
        estimated_distance_km: number;
        actual_duration_min: number | null;
        estimated_duration_min: number;
        status: string;
        customer_name: string;
        customer_email: string | null;
        customer_phone: string | null;
        driver_name: string | null;
        driver_email: string | null;
        driver_phone: string | null;
        base_fare: number | null;
        distance_fare: number | null;
        time_fare: number | null;
        waiting_fare: number | null;
        additional_charges: number | null;
        minimum_fare_applied: number | null;
        total_fare: number | null;
      }
    | undefined;

  if (!ride) return null;

  const symbol = (db.prepare("SELECT setting_value FROM admin_settings WHERE setting_key = 'currency_symbol'").get() as
    | { setting_value: string }
    | undefined)?.setting_value || '$';
  const lines = fareBreakdownLines(ride);
  const total = fareTotal(ride);
  const totalLabel = money(total, symbol);
  const when = halifaxWhen(ride.completed_at);
  const parties: ReceiptParty[] = [
    {
      party: 'customer',
      name: ride.customer_name || 'Customer',
      email: (ride.customer_email || '').trim(),
      phone: (ride.customer_phone || '').trim(),
    },
    {
      party: 'driver',
      name: ride.driver_name || 'Driver',
      email: (ride.driver_email || '').trim(),
      phone: (ride.driver_phone || '').trim(),
    },
  ];
  const text = receiptText({
    rideId: ride.id,
    bookingCode: ride.booking_code,
    when,
    pickup: ride.pickup_address,
    dropoff: ride.destination_address,
    lines,
    totalLabel,
    symbol,
    parties,
  });
  const breakdownJson = JSON.stringify({
    lines,
    total,
    currency_symbol: symbol,
    when,
    pickup: ride.pickup_address,
    dropoff: ride.destination_address,
  });
  const sms = receiptSmsText({
    rideId: ride.id,
    totalLabel,
    lines,
    money: (amount) => money(amount, symbol),
  });
  const subject = `Layton's Taxi receipt · Ride ${ride.id} · ${totalLabel}`;

  for (const party of parties) {
    const emailResult = party.email
      ? await sendPlainEmail({ to: party.email, subject, text })
      : ({ status: 'skipped', reason: 'No email address on the account.' } as const);
    recordAttempt({
      rideId,
      channel: 'email',
      party: party.party,
      recipient: party.email || null,
      result: emailResult,
      total,
      breakdownJson,
    });

    const smsResult = party.phone
      ? await sendTextMessage(party.phone, sms)
      : ({ status: 'skipped', reason: 'No phone number on the account.' } as const);
    recordAttempt({
      rideId,
      channel: 'sms',
      party: party.party,
      recipient: party.phone || null,
      result: smsResult,
      total,
      breakdownJson,
    });
  }

  const view = attachReceipts([
    {
      id: ride.id,
      booking_code: ride.booking_code,
      status: ride.status,
      pickup_address: ride.pickup_address,
      destination_address: ride.destination_address,
      completed_at: ride.completed_at,
      final_fare: ride.final_fare,
      estimated_fare: ride.estimated_fare,
      actual_distance_km: ride.actual_distance_km,
      estimated_distance_km: ride.estimated_distance_km,
      actual_duration_min: ride.actual_duration_min,
      estimated_duration_min: ride.estimated_duration_min,
      customer_name: ride.customer_name,
      base_fare: ride.base_fare,
      distance_fare: ride.distance_fare,
      time_fare: ride.time_fare,
      waiting_fare: ride.waiting_fare,
      additional_charges: ride.additional_charges,
      minimum_fare_applied: ride.minimum_fare_applied,
      total_fare: ride.total_fare,
    },
  ])[0];
  return view;
}
