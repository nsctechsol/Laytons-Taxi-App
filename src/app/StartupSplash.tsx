import { useEffect, useState } from 'react';

const MOTION_MS = 2600;
const STILL_MS = 1100;

/**
 * Startup screen sized to the phone. The taxi animation fills the width, and
 * the slogan sits in the safe area so it stays clear of the island and the
 * home indicator on every iPhone.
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

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { StatusBar, Style } = await import('@capacitor/status-bar');
        if (!cancelled) await StatusBar.setStyle({ style: Style.Dark });
      } catch {
        // browser build has no status bar plugin
      }
    })();
    return () => {
      cancelled = true;
      void import('@capacitor/status-bar')
        .then(({ StatusBar, Style }) => StatusBar.setStyle({ style: Style.Light }))
        .catch(() => {});
    };
  }, []);

  return (
    <div
      className={`fixed inset-0 z-[120] flex flex-col bg-[#0b1220] text-white transition-opacity duration-300 ${
        leaving ? 'opacity-0' : 'opacity-100'
      }`}
      role="img"
      aria-label="Ride with Layton's Taxi. Truro, Nova Scotia."
    >
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
        <img
          src={reduced ? '/startup-poster.png' : '/startup.png'}
          alt=""
          className="startup-scene w-full max-w-xl object-contain"
        />
      <div className="w-full max-w-md pt-2 text-center">
        <p className="startup-copy text-[11px] font-semibold uppercase tracking-[0.28em] text-amber-400">
          Layton's Taxi
        </p>
        <h1 className="startup-copy mt-2 font-display text-[clamp(1.65rem,7.6vw,2.7rem)] font-extrabold leading-[1.05] tracking-tight">
          Ride with
          <br />
          Layton's Taxi
        </h1>
        <p className="startup-copy mt-3 text-sm font-medium text-slate-300">Truro, Nova Scotia</p>
        <div className="mx-auto mt-5 h-1 w-28 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
          <div className="startup-bar h-full rounded-full bg-amber-400" />
        </div>
      </div>
      </div>
    </div>
  );
};
