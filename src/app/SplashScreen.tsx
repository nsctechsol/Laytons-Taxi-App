import React, { useEffect, useState } from 'react';
import { AidhBrandMark } from '../components/VehicleIcons.tsx';
import { isNativeApp } from '../lib/router.ts';
import type { PlatformConfig } from '../types.ts';

interface SplashScreenProps {
  config: PlatformConfig;
  onDone: () => void;
  durationMs?: number;
}

/**
 * Android launch screen: the uploaded app logo first, then the driver flow.
 */
export const SplashScreen: React.FC<SplashScreenProps> = ({ config, onDone, durationMs = 2100 }) => {
  const [leaving, setLeaving] = useState(false);

  // The native splash shows the same logo on the same background, so hand off
  // to the React splash as soon as it paints to keep the launch seamless.
  useEffect(() => {
    if (!isNativeApp()) return;
    let cancelled = false;
    void (async () => {
      try {
        const { hideNativeSplash } = await import('../lib/nativeSplash.ts');
        if (!cancelled) await hideNativeSplash();
      } catch {
        // native plugin unavailable (plain browser build)
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const leaveTimer = window.setTimeout(() => setLeaving(true), Math.max(600, durationMs - 320));
    const doneTimer = window.setTimeout(onDone, durationMs);
    return () => {
      clearTimeout(leaveTimer);
      clearTimeout(doneTimer);
    };
  }, [durationMs, onDone]);

  return (
    <div
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#0b1220] text-white transition-opacity duration-300 ${
        leaving ? 'opacity-0' : 'opacity-100'
      }`}
    >
      <div
        className="absolute inset-0 opacity-70"
        style={{
          background:
            'radial-gradient(600px circle at 50% 22%, rgba(245,158,11,0.20), transparent 60%), radial-gradient(500px circle at 80% 90%, rgba(251,191,36,0.12), transparent 55%)',
        }}
      />

      <div className="relative flex flex-col items-center px-8">
        <div className="splash-logo relative">
          <div className="absolute inset-0 -m-6 rounded-[2rem] bg-amber-400/10 blur-2xl" />
          <AidhBrandMark logoUrl={config.app_logo} className="w-24 h-24 rounded-[1.6rem] shadow-2xl" />
        </div>

        <h1 className="mt-7 text-[26px] font-extrabold tracking-tight text-white text-center">
          {config.app_name}
        </h1>
        <p className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.28em] text-amber-400">
          Driver Partner App
        </p>

        <div className="mt-9 h-1 w-40 overflow-hidden rounded-full bg-white/10">
          <div className="splash-progress h-full w-1/3 rounded-full bg-gradient-to-r from-amber-400 to-amber-200" />
        </div>

        <p className="mt-4 text-[10px] font-medium text-slate-400">
          {config.map_city || config.city || 'Doha'}, {config.map_country || config.country || 'Qatar'}
        </p>
      </div>

      <div className="absolute bottom-8 flex flex-col items-center gap-1">
        <span className="text-[9px] font-semibold uppercase tracking-[0.3em] text-slate-500">
          ATLAS map engine
        </span>
        <span className="text-[9px] text-slate-600">Self-hosted maps · no Google Maps</span>
      </div>
    </div>
  );
};
