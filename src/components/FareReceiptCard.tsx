import { fareBreakdownLines, fareTotal } from '../lib/fareReceipt.ts';
import { formatMoney } from '../lib/api.ts';
import type { ReceiptDelivery, Ride } from '../types.ts';

function halifaxWhen(value?: string | null): string {
  if (!value) return '';
  const iso = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.toLocaleString('en-CA', {
    timeZone: 'America/Halifax',
    dateStyle: 'medium',
    timeStyle: 'short',
  })} AT`;
}

function deliveryLabel(row: ReceiptDelivery): string {
  const who = row.party === 'driver' ? 'driver' : 'customer';
  const channel = row.channel === 'sms' ? 'Text' : 'Email';
  if (row.status === 'sent') return `${channel} to the ${who}: sent`;
  if (row.status === 'not_configured') {
    return row.channel === 'sms'
      ? `Text to the ${who}: waiting on SMS setup`
      : `Email to the ${who}: waiting on mail setup`;
  }
  if (row.status === 'skipped') {
    return `${channel} to the ${who}: skipped${row.reason ? ` — ${row.reason}` : ''}`;
  }
  return `${channel} to the ${who}: not sent${row.reason ? ` — ${row.reason}` : ''}`;
}

export function FareReceiptCard({ ride, symbol }: { ride: Ride; symbol: string }) {
  const lines = fareBreakdownLines(ride);
  const total = fareTotal(ride);
  const when = halifaxWhen(ride.completed_at);
  const receipts = ride.receipts || [];

  return (
    <section
      data-fare-receipt="true"
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
    >
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-700">Layton's Taxi</p>
        <h3 className="text-lg font-bold text-slate-900">Fare receipt</h3>
        <p className="text-xs text-slate-500">
          Ride {ride.id}
          {ride.booking_code ? ` · ${ride.booking_code}` : ''}
          {when ? ` · ${when}` : ''}
        </p>
      </div>
      <p data-fare-total="true" className="text-3xl font-bold font-mono-num text-slate-900">
        {formatMoney(total, symbol)}
      </p>
      <div className="space-y-1.5 text-sm">
        <p className="text-slate-700">
          <span className="text-slate-500">Pickup · </span>
          {ride.pickup_address}
        </p>
        <p className="text-slate-700">
          <span className="text-slate-500">Drop-off · </span>
          {ride.destination_address}
        </p>
      </div>
      <dl className="space-y-1.5 border-t border-slate-200 pt-3 text-sm">
        {lines.map((line) => (
          <div key={line.label} className="flex items-center justify-between gap-3 text-slate-700">
            <dt>{line.label}</dt>
            <dd className="font-mono-num font-semibold text-slate-900">{formatMoney(line.amount, symbol)}</dd>
          </div>
        ))}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-2 text-base font-bold text-slate-900">
          <dt>Total</dt>
          <dd className="font-mono-num">{formatMoney(total, symbol)}</dd>
        </div>
      </dl>
      {receipts.length > 0 && (
        <ul className="space-y-1 border-t border-slate-100 pt-3 text-xs text-slate-600">
          {receipts.map((row) => (
            <li key={`${row.channel}-${row.party}-${row.created_at}`}>{deliveryLabel(row)}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
