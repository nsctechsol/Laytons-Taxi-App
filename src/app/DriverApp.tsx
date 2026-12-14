import React, { useEffect, useRef, useState } from 'react';
import { Car, ChevronDown, Home, ShieldCheck } from 'lucide-react';
import { AuthPanel } from '../components/AuthPanel.tsx';
import { AidhBrandMark } from '../components/VehicleIcons.tsx';
import { DriverPortal } from '../portals/DriverPortal.tsx';
import { useServiceWindow } from '../lib/useServiceWindow.ts';
import { NightClosed } from './NightClosed.tsx';
import type { AuthUser, PlatformConfig } from '../types.ts';

interface DriverAppProps {
  config: PlatformConfig;
  user: AuthUser | null;
  token: string | null;
  onAuthenticated: (user: AuthUser, token: string) => void;
  onLogout: () => void;
  onExit: () => void;
  onChangeServer?: () => void;
}

const DriverMenu: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-sm font-semibold text-white cursor-pointer hover:bg-white/15"
      >
        Menu
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-48 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-slate-900 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onBack();
            }}
            className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold hover:bg-slate-50 cursor-pointer"
          >
            <Home className="h-4 w-4 text-amber-600" />
            Back to rides
          </button>
        </div>
      )}
    </div>
  );
};

export const DriverApp: React.FC<DriverAppProps> = ({
  config,
  user,
  token,
  onAuthenticated,
  onLogout,
  onExit,
  onChangeServer,
}) => {
  const hours = useServiceWindow(config.service_open_time, config.service_close_time);

  useEffect(() => {
    document.title = `${config.app_name} · Driver App`;
  }, [config.app_name]);

  return (
    <div className="min-h-dvh bg-slate-50 pt-[env(safe-area-inset-top)] lg:bg-slate-950 lg:pt-0">
      <div className="mx-auto flex h-[calc(100dvh-env(safe-area-inset-top))] w-full min-h-0 flex-col overflow-hidden bg-slate-50 lg:my-5 lg:h-[calc(100dvh-40px)] lg:max-w-[460px] lg:rounded-[2.25rem] lg:shadow-[0_30px_90px_-20px_rgba(0,0,0,0.75)] lg:ring-1 lg:ring-white/10">
        <header className="relative z-20 flex shrink-0 items-center justify-between gap-3 bg-slate-950 px-4 py-3 text-white">
          <button
            type="button"
            onClick={onExit}
            className="flex min-w-0 items-center gap-2.5 text-left cursor-pointer"
            title="Back to rides"
          >
            <AidhBrandMark logoUrl={config.app_logo} className="h-9 w-9 rounded-xl shadow-sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold tracking-tight">{config.app_name}</p>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-amber-400">Driver</p>
            </div>
          </button>
          <DriverMenu onBack={onExit} />
        </header>

        {user && token ? (
          <DriverPortal
            user={user}
            token={token}
            config={config}
            onLogout={onLogout}
            onChangeServer={onChangeServer}
          />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto pb-8">
            <div className="relative overflow-hidden bg-slate-950 px-5 pb-6 pt-4 text-white">
              <div
                className="pointer-events-none absolute inset-0 opacity-80"
                style={{
                  background:
                    'radial-gradient(360px circle at 10% 0%, rgba(245,158,11,0.28), transparent 60%)',
                }}
              />
              <div className="relative flex items-center gap-3">
                <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2 py-1 text-[9px] font-semibold text-slate-300">
                  <Car className="w-3 h-3" /> Sign in
                </span>
              </div>
              <p className="relative mt-3 text-[11px] leading-relaxed text-slate-400">
                {hours.open
                  ? `Sign in to go online, take rides, and share your location with the office in ${config.map_city || config.city || 'Truro'}.`
                  : `Night rides start from ${hours.openLabel}. Sign in only if you already have a ride.`}
              </p>
            </div>

            {!hours.open && (
              <NightClosed
                tone="light"
                openLabel={hours.openLabel}
                closeLabel={hours.closeLabel}
                nowLabel={hours.nowLabel}
              />
            )}

            <AuthPanel portal="driver" onAuthenticated={onAuthenticated} />

            <div className="mx-auto mt-2 flex max-w-2xl items-center justify-center gap-1.5 px-4 text-[10px] text-slate-500">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              The office sets up your account and assigns each ride.
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
