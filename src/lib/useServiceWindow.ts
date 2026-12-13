import { useEffect, useMemo, useState } from 'react';
import { pickupSlots, serviceWindow } from './serviceHours.ts';

/** Recompute the Nova Scotia window so the screen opens and closes on time. */
export function useServiceWindow(openRaw?: string, closeRaw?: string) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const hours = serviceWindow(openRaw, closeRaw, now);
  const slots = useMemo(() => pickupSlots(openRaw, closeRaw, now), [openRaw, closeRaw, now]);
  return { ...hours, slots, now };
}
