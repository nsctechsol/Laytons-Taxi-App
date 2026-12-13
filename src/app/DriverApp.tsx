import React, { useEffect, useState } from 'react';
import { ArrowLeft, Car, ShieldCheck, Signal, Wifi } from 'lucide-react';
import { AuthPanel } from '../components/AuthPanel.tsx';
import { AidhBrandMark } from '../components/VehicleIcons.tsx';
import { DriverPortal } from '../portals/DriverPortal.tsx';
import { isNativeApp } from '../lib/router.ts';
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

const isNative = isNativeApp();

export const DriverApp: React.FC<DriverAppProps> = ({
  config,
  user,
  token,
  onAuthenticated,
  onLogout,
  onExit,
  onChangeServer,
}) => {
  const [clock, setClock] = useState(() => new Date());
  const hours = useServiceWindow(config.service_open_time, config.service_close_time);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    document.title = `${config.app_name} · Driver App`;
  }, [config.app_name]);

  return (
    <div className="min-h-dvh bg-slate-50 pt-[env(safe-area-inset-top)] lg:bg-slate-950 lg:pt-0">
      <div className="mx-auto flex min-h-[calc(100dvh-env(safe-area-inset-top))] w-full flex-col overflow-hidden bg-slate-50 lg:my-5 lg:min-h-[calc(100dvh-40px)] lg:max-w-[460px] lg:rounded-[2.25rem] lg:shadow-[0_30px_90px_-20px_rgba(0,0,0,0.75)] lg:ring-1 lg:ring-white/10">
        {!isNative && (
          <div className="hidden items-center justify-between bg-slate-950 px-4 py-1.5 text-[10px] font-semibold text-slate-300 lg:flex">
            <span className="font-mono-num">
              {clock.toLocaleTimeString('en-CA', {
                timeZone: 'America/Halifax',
                hour: 'numeric',
                minute: '2-digit',
              })}{' '}
              NS
            </span>
            <span className="flex items-center gap-2 text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Signal className="w-3 h-3" />
                <Wifi className="w-3 h-3" />
              </span>
              <button
                type="button"
                onClick={onExit}
                title="Back to web home"
                className="inline-flex min-h-11 items-center gap-1 rounded-full border border-white/10 bg-white/5 px-3 text-xs uppercase tracking-wide hover:bg-white/10 cursor-pointer"
              >
                <ArrowLeft className="w-2.5 h-2.5" />
                web
              </button>
            </span>
          </div>
        )}

        {user && token ? (
          <DriverPortal
            user={user}
            token={token}
            config={config}
            onLogout={onLogout}
            onChangeServer={onChangeServer}
          />
        ) : (
          <div className="flex-1 pb-8">
            <div className="relative overflow-hidden bg-slate-950 px-5 pb-6 pt-6 text-white">
              <div
                className="pointer-events-none absolute inset-0 opacity-80"
                style={{
                  background:
                    'radial-gradient(360px circle at 10% 0%, rgba(245,158,11,0.28), transparent 60%)',
                }}
              />
              <div className="relative flex items-center gap-3">
                <AidhBrandMark logoUrl={config.app_logo} className="h-12 w-12 rounded-2xl shadow-lg" />
                <div className="min-w-0">
                  <p className="truncate text-base font-extrabold tracking-tight">{config.app_name}</p>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-amber-400">
                    Driver Partner
                  </p>
                </div>
                <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2 py-1 text-[9px] font-semibold text-slate-300">
                  <Car className="w-3 h-3" /> Driver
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
