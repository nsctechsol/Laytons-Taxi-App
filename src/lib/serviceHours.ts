/** Night-ride hours on the Nova Scotia clock (America/Halifax). */

export const NOVA_SCOTIA_TZ = 'America/Halifax';
export const DEFAULT_OPEN = '17:00';
export const DEFAULT_CLOSE = '06:00';

export function parseClock(value: string | undefined, fallback: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec((value || '').trim());
  if (!match) return fallback;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return fallback;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function isClock(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function clockToMinutes(hhmm: string): number {
  const [hour, minute] = hhmm.split(':').map(Number);
  return hour * 60 + minute;
}

export function minutesInNovaScotia(date: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: NOVA_SCOTIA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  let hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0');
  if (hour === 24) hour = 0;
  return hour * 60 + minute;
}

/** A window that passes midnight, such as 5:00 PM to 6:00 AM, stays open overnight. */
export function isWithinServiceHours(nowMin: number, openMin: number, closeMin: number): boolean {
  if (openMin === closeMin) return true;
  if (openMin < closeMin) return nowMin >= openMin && nowMin < closeMin;
  return nowMin >= openMin || nowMin < closeMin;
}

export function formatClockLabel(hhmm: string): string {
  const [hour, minute] = hhmm.split(':').map(Number);
  const period = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 || 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
}

export function serviceWindow(openRaw?: string, closeRaw?: string, date = new Date()) {
  const opensAt = parseClock(openRaw, DEFAULT_OPEN);
  const closesAt = parseClock(closeRaw, DEFAULT_CLOSE);
  const open = isWithinServiceHours(minutesInNovaScotia(date), clockToMinutes(opensAt), clockToMinutes(closesAt));
  const nowLabel = date.toLocaleTimeString('en-CA', {
    timeZone: NOVA_SCOTIA_TZ,
    hour: 'numeric',
    minute: '2-digit',
  });
  return {
    timezone: NOVA_SCOTIA_TZ,
    opensAt,
    closesAt,
    openLabel: formatClockLabel(opensAt),
    closeLabel: formatClockLabel(closesAt),
    nowLabel,
    open,
  };
}
