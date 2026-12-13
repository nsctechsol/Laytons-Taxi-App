import { useEffect, useState } from 'react';
import { serviceWindow } from './serviceHours.ts';

/** Recompute the Nova Scotia window so the screen opens and closes on time. */
export function useServiceWindow(openRaw?: string, closeRaw?: string) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return serviceWindow(openRaw, closeRaw, now);
}
