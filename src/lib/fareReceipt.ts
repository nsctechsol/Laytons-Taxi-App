export interface FareLine {
  label: string;
  amount: number;
}

export interface FareParts {
  base_fare?: number | null;
  distance_fare?: number | null;
  time_fare?: number | null;
  waiting_fare?: number | null;
  additional_charges?: number | null;
  minimum_fare_applied?: number | boolean | null;
  final_fare?: number | null;
  total_fare?: number | null;
}

function round2(value: number | null | undefined): number {
  return Number(Number(value || 0).toFixed(2));
}

export function fareTotal(parts: FareParts): number {
  return round2(parts.final_fare ?? parts.total_fare);
}

/** Line items stored on the finished ride. Both screens and the receipt use this list. */
export function fareBreakdownLines(parts: FareParts): FareLine[] {
  const base = round2(parts.base_fare);
  const distance = round2(parts.distance_fare);
  const time = round2(parts.time_fare);
  const waiting = round2(parts.waiting_fare);
  const extra = round2(parts.additional_charges);
  const total = fareTotal(parts);
  const lines: FareLine[] = [
    { label: 'Base fare', amount: base },
    { label: 'Distance', amount: distance },
    { label: 'Time', amount: time },
    { label: 'Waiting', amount: waiting },
    { label: 'Extras', amount: extra },
  ];
  const subtotal = round2(base + distance + time + waiting + extra);
  const minimumApplied = parts.minimum_fare_applied === true || Number(parts.minimum_fare_applied) === 1;
  if (minimumApplied && total - subtotal > 0.009) {
    lines.push({ label: 'Minimum fare', amount: round2(total - subtotal) });
  }
  return lines;
}

const SMS_LABEL: Record<string, string> = {
  'Base fare': 'Base',
  Distance: 'Distance',
  Time: 'Time',
  Waiting: 'Waiting',
  Extras: 'Extras',
  'Minimum fare': 'Minimum',
};

/** One or two text segments. The total is near the start so it stays in the message. */
export function receiptSmsText(input: {
  rideId: number;
  totalLabel: string;
  lines: FareLine[];
  money: (amount: number) => string;
}): string {
  const bits = input.lines.map((line) => `${SMS_LABEL[line.label] || line.label} ${input.money(line.amount)}`);
  const text = `Layton's Taxi receipt. Ride ${input.rideId}. Total ${input.totalLabel}. ${bits.join(', ')}.`;
  if (text.length <= 306) return text;
  return `${text.slice(0, 303)}...`;
}
