import React from 'react';
import { Car, ChevronRight, Server, UserRound } from 'lucide-react';
import { AidhBrandMark } from '../components/VehicleIcons.tsx';
import { apiBase } from '../lib/api.ts';
import type { PlatformConfig } from '../types.ts';

export type AppRole = 'customer' | 'driver';

interface RoleChooserProps {
  config: PlatformConfig;
  onPick: (role: AppRole) => void;
  onChangeServer: () => void;
}

/**
 * First screen of the packaged Android app: the same app serves riders and
 * drivers, so the user says who they are before signing in or registering.
 * The choice is remembered per device (see src/App.tsx).
 */
export const RoleChooser: React.FC<RoleChooserProps> = ({ config, onPick, onChangeServer }) => {
  return (
    <div className="fixed inset-0 z-[105] flex flex-col overflow-y-auto bg-[#0b1220] text-white">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-72 opacity-90"
        style={{ background: 'radial-gradient(420px circle at 50% -10%, rgba(245,158,11,0.35), transparent 65%)' }}
      />

      <div className="relative mx-auto flex w-full max-w-md flex-1 flex-col px-6 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2.5rem,env(safe-area-inset-top))]">
        <div className="flex flex-col items-center text-center">
          <AidhBrandMark logoUrl={config.app_logo} className="h-20 w-20 rounded-[1.4rem] shadow-2xl" />
          <h1 className="mt-5 text-2xl font-extrabold tracking-tight">{config.app_name}</h1>
          <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.24em] text-amber-400">
            {config.map_city || config.city}, {config.map_country || config.country}
          </p>
          <p className="mt-3 text-xs text-slate-400">Choose how you want to sign in.</p>
        </div>

        <div className="mt-7 space-y-3">
          <button
            type="button"
            onClick={() => onPick('customer')}
            className="group flex w-full items-center gap-4 rounded-2xl border border-white/10 bg-white/5 p-4 text-left transition hover:border-amber-400/60 hover:bg-white/10 active:scale-[0.99] cursor-pointer"
          >
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-400 text-slate-900">
              <UserRound className="h-6 w-6" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base font-bold">Customer</span>
              <span className="mt-0.5 block text-[11px] text-slate-400">
                Book a ride · track your driver · your trips
              </span>
              <span className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-amber-400">
                Login / Register <ChevronRight className="h-3 w-3" />
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => onPick('driver')}
            className="group flex w-full items-center gap-4 rounded-2xl border border-white/10 bg-white/5 p-4 text-left transition hover:border-amber-400/60 hover:bg-white/10 active:scale-[0.99] cursor-pointer"
          >
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-slate-700 text-amber-400">
              <Car className="h-6 w-6" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base font-bold">Driver</span>
              <span className="mt-0.5 block text-[11px] text-slate-400">
                Go online · accept rides · earnings and documents
              </span>
              <span className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-amber-400">
                Login / Register <ChevronRight className="h-3 w-3" />
              </span>
            </span>
          </button>
        </div>

        <div className="mt-auto pt-8">
          <button
            type="button"
            onClick={onChangeServer}
            className="mx-auto flex max-w-full items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[10px] font-semibold text-slate-400 hover:bg-white/10 cursor-pointer"
            title="Change the server this app connects to"
          >
            <Server className="h-3 w-3 shrink-0" />
            <span className="truncate">{apiBase() || 'no server set'}</span>
          </button>
          <p className="mt-3 text-center text-[10px] text-slate-600">
            You can switch between customer and driver later.
          </p>
        </div>
      </div>
    </div>
  );
};
