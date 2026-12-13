/** Night-ride hours on the Nova Scotia clock (America/Halifax). */

export const NOVA_SCOTIA_TZ = 'America/Halifax';
export const DEFAULT_OPEN = '17:00';
export const DEFAULT_CLOSE = '06:00';
const SLOT_MINUTES = 15;

export type PickupSlot = { value: string; label: string; asap?: boolean };

type CivilDate = { year: number; month: number; day: number };

type HalifaxParts = CivilDate & { hour: number; minute: number };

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

export function clockToMinutes(hhmm: string): number {
  const [hour, minute] = hhmm.split(':').map(Number);
  return hour * 60 + minute;
}

function minutesToClock(total: number): string {
  const wrapped = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const hour = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function halifaxParts(date: Date): HalifaxParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: NOVA_SCOTIA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '0';
  let hour = Number(get('hour'));
  if (hour === 24) hour = 0;
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour,
    minute: Number(get('minute')),
  };
}

export function minutesInNovaScotia(date: Date): number {
  const parts = halifaxParts(date);
  return parts.hour * 60 + parts.minute;
}

/** Convert a Nova Scotia wall time to a UTC Date. */
export function fromHalifaxLocal(year: number, month: number, day: number, hour: number, minute: number): Date {
  let utc = Date.UTC(year, month - 1, day, hour, minute, 0);
  for (let i = 0; i < 4; i += 1) {
    const got = halifaxParts(new Date(utc));
    const gotMs = Date.UTC(got.year, got.month - 1, got.day, got.hour, got.minute);
    const wantMs = Date.UTC(year, month - 1, day, hour, minute);
    const diff = wantMs - gotMs;
    if (diff === 0) break;
    utc += diff;
  }
  return new Date(utc);
}

function addCalendarDays(date: CivilDate, delta: number): CivilDate {
  const next = new Date(Date.UTC(date.year, date.month - 1, date.day + delta));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}

function civilKey(date: CivilDate): number {
  return date.year * 10_000 + date.month * 100 + date.day;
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

export function parseStoredUtc(value: string | null | undefined): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  const iso = /T/.test(trimmed) ? trimmed : `${trimmed.replace(' ', 'T')}${/[zZ]$/.test(trimmed) ? '' : 'Z'}`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function toSqliteUtc(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

export function formatPickupAt(value: string | Date | null | undefined): string {
  const date = value instanceof Date ? value : parseStoredUtc(value);
  if (!date) return '';
  return date.toLocaleString('en-US', {
    timeZone: NOVA_SCOTIA_TZ,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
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

export function serviceWindowBounds(openRaw?: string, closeRaw?: string, now = new Date()) {
  const opensAt = parseClock(openRaw, DEFAULT_OPEN);
  const closesAt = parseClock(closeRaw, DEFAULT_CLOSE);
  const openMin = clockToMinutes(opensAt);
  const closeMin = clockToMinutes(closesAt);
  const nowParts = halifaxParts(now);
  const nowMin = nowParts.hour * 60 + nowParts.minute;
  const today: CivilDate = { year: nowParts.year, month: nowParts.month, day: nowParts.day };

  if (openMin === closeMin) {
    return { start: now, end: new Date(now.getTime() + 24 * 60 * 60 * 1000), always: true as const };
  }

  const inWindow = isWithinServiceHours(nowMin, openMin, closeMin);
  let startDay = today;
  if (openMin > closeMin) {
    if (inWindow && nowMin < closeMin) startDay = addCalendarDays(today, -1);
  } else if (nowMin >= closeMin) {
    startDay = addCalendarDays(today, 1);
  }

  const openHour = Math.floor(openMin / 60);
  const openMinute = openMin % 60;
  const closeHour = Math.floor(closeMin / 60);
  const closeMinute = closeMin % 60;
  const endDay = openMin > closeMin ? addCalendarDays(startDay, 1) : startDay;
  return {
    start: fromHalifaxLocal(startDay.year, startDay.month, startDay.day, openHour, openMinute),
    end: fromHalifaxLocal(endDay.year, endDay.month, endDay.day, closeHour, closeMinute),
    always: false as const,
  };
}

function dayWord(slot: Date, now: Date): string {
  const slotDay = halifaxParts(slot);
  const nowDay = halifaxParts(now);
  const today = civilKey(nowDay);
  const target = civilKey(slotDay);
  if (target === today) return 'Today';
  if (target === civilKey(addCalendarDays(nowDay, 1))) return 'Tomorrow';
  return slot.toLocaleDateString('en-US', { timeZone: NOVA_SCOTIA_TZ, weekday: 'short', month: 'short', day: 'numeric' });
}

function addHalifaxMinutes(date: Date, minutes: number): Date {
  const parts = halifaxParts(date);
  const total = parts.hour * 60 + parts.minute + minutes;
  const dayDelta = Math.floor(total / (24 * 60));
  const clock = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const nextDay = addCalendarDays(parts, dayDelta);
  return fromHalifaxLocal(nextDay.year, nextDay.month, nextDay.day, Math.floor(clock / 60), clock % 60);
}

function roundUpHalifax(date: Date, step: number): Date {
  const parts = halifaxParts(date);
  const total = parts.hour * 60 + parts.minute;
  const rounded = Math.ceil(total / step) * step;
  if (rounded === total) return fromHalifaxLocal(parts.year, parts.month, parts.day, parts.hour, parts.minute);
  return addHalifaxMinutes(fromHalifaxLocal(parts.year, parts.month, parts.day, 0, 0), rounded);
}

function slotLabel(slot: Date, now: Date): string {
  const clock = formatClockLabel(minutesToClock(minutesInNovaScotia(slot)));
  return `${dayWord(slot, now)}, ${clock}`;
}

/** Allowed pickup times in the current or next evening shift. */
export function pickupSlots(openRaw?: string, closeRaw?: string, now = new Date()): PickupSlot[] {
  const hours = serviceWindow(openRaw, closeRaw, now);
  const bounds = serviceWindowBounds(openRaw, closeRaw, now);
  const slots: PickupSlot[] = [];

  if (hours.open) {
    slots.push({
      value: now.toISOString(),
      label: `As soon as possible · ${formatClockLabel(minutesToClock(minutesInNovaScotia(now)))}`,
      asap: true,
    });
  }

  let cursor = hours.open ? roundUpHalifax(now, SLOT_MINUTES) : bounds.start;
  if (cursor.getTime() < bounds.start.getTime()) cursor = bounds.start;
  const endMs = bounds.end.getTime();
  while (cursor.getTime() < endMs) {
    const iso = cursor.toISOString();
    const alreadyAsap =
      hours.open && slots[0]?.asap && Math.abs(cursor.getTime() - now.getTime()) < SLOT_MINUTES * 60 * 1000;
    if (!alreadyAsap) {
      slots.push({ value: iso, label: slotLabel(cursor, now) });
    }
    cursor = addHalifaxMinutes(cursor, SLOT_MINUTES);
  }
  return slots;
}

export function isValidPickupAt(iso: string, openRaw?: string, closeRaw?: string, now = new Date()): boolean {
  const pickup = parseStoredUtc(iso);
  if (!pickup) return false;
  if (pickup.getTime() < now.getTime() - 2 * 60 * 1000) return false;
  const hours = serviceWindow(openRaw, closeRaw, now);
  const bounds = serviceWindowBounds(openRaw, closeRaw, now);
  if (pickup.getTime() >= bounds.end.getTime()) return false;
  if (pickup.getTime() < bounds.start.getTime() - 2 * 60 * 1000) return false;
  return isWithinServiceHours(
    minutesInNovaScotia(pickup),
    clockToMinutes(hours.opensAt),
    clockToMinutes(hours.closesAt)
  );
}
