import { useEffect, useState } from 'react';

const MOTION_MS = 2600;
const STILL_MS = 1100;

/**
 * Full-screen startup card. The picture is an animated PNG: a taxi drives
 * in, then “Ride with Layton’s Taxi” appears. It plays once.
 */
export const StartupSplash: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [leaving, setLeaving] = useState(false);
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = reduced ? STILL_MS : MOTION_MS;

  useEffect(() => {
    const leaveTimer = window.setTimeout(() => setLeaving(true), Math.max(400, duration - 280));
    const doneTimer = window.setTimeout(onDone, duration);
    return () => {
      window.clearTimeout(leaveTimer);
      window.clearTimeout(doneTimer);
    };
  }, [duration, onDone]);

  return (
    <div
      className={`fixed inset-0 z-[120] flex items-center justify-center bg-[#0b1220] transition-opacity duration-300 ${
        leaving ? 'opacity-0' : 'opacity-100'
      }`}
      role="img"
      aria-label="Ride with Layton's Taxi. Truro, Nova Scotia."
    >
      <img
        src={reduced ? '/startup-poster.png' : '/startup.png'}
        alt=""
        className="h-full max-h-[100dvh] w-full object-contain"
      />
    </div>
  );
};
