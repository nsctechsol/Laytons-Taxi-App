import React from 'react';
import { ArrowRight, Car, Clock3, MapPin, ShieldCheck } from 'lucide-react';
import { AdvancedMarker, AidhMap, AidhMapProvider, Pin } from '../components/MapsComponents.tsx';
import { NightClosed } from './NightClosed.tsx';
import { useServiceWindow } from '../lib/useServiceWindow.ts';
import type { AppRoute } from '../lib/router.ts';
import type { PlatformConfig } from '../types.ts';

interface LandingPageProps {
  config: PlatformConfig;
  onOpen: (route: AppRoute) => void;
}

const STEPS = [
  {
    title: 'Set the pickup',
    detail: 'Search a street in Truro, or use your location. Add the drop-off and see the distance.',
  },
  {
    title: 'Choose the car',
    detail: 'Economy, sedan, SUV, or van. The fare is shown before you confirm the booking.',
  },
  {
    title: 'Follow the trip',
    detail: 'A driver accepts, you see them on the map, and the trip stays on the screen until you arrive.',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({ config, onOpen }) => {
  const center = { lat: config.map_center_lat, lng: config.map_center_lng };
  const place = `${config.map_city || 'Truro'}, ${config.map_country || 'Canada'}`;
  const hours = useServiceWindow(config.service_open_time, config.service_close_time);

  return (
    <div className="bg-slate-950 text-white">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 pb-14 pt-10 sm:px-8 sm:pt-14 lg:grid-cols-[1.05fr_1fr] lg:items-center">
        <div>
          <p className={`text-[11px] font-semibold uppercase tracking-[0.22em] text-amber-300 ${hours.open ? '' : 'text-center'}`}>{place}</p>
          {hours.open ? (
            <>
              <h1 className="mt-4 font-display text-[2rem] font-extrabold leading-[1.05] tracking-tight min-[380px]:text-4xl sm:text-5xl">
                Book a taxi in Truro.
              </h1>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-300">
                Layton’s Taxi takes you across Truro and the surrounding area. Set your pickup, see the fare, and watch the driver on the way.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                <button
                  type="button"
                  onClick={() => onOpen('customer')}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-5 py-3 text-base font-bold text-slate-950 cursor-pointer hover:bg-amber-300 sm:w-auto"
                >
                  Book a ride
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpen('driver')}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-5 py-3 text-base font-semibold text-white cursor-pointer hover:bg-white/10 sm:w-auto"
                >
                  <Car className="h-4 w-4" />
                  Driver sign in
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center text-center">
              <NightClosed
                tone="dark"
                openLabel={hours.openLabel}
                closeLabel={hours.closeLabel}
                nowLabel={hours.nowLabel}
              />
              <button
                type="button"
                onClick={() => onOpen('driver')}
                className="inline-flex min-h-11 items-center text-sm font-semibold text-slate-300 underline underline-offset-4 cursor-pointer hover:text-white"
              >
                Already on a ride? Driver sign in
              </button>
            </div>
          )}

          <div className={`mt-8 flex flex-wrap gap-2 text-[12px] text-slate-300 ${hours.open ? '' : 'justify-center'}`}>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5">
              <MapPin className="h-3.5 w-3.5 text-amber-400" />
              Pickup anywhere in town
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5">
              <Clock3 className="h-3.5 w-3.5 text-amber-400" />
              Fare shown before you book
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-amber-400" />
              Drivers approved by the office
            </span>
          </div>
        </div>

        <div className="overflow-hidden rounded-3xl border border-white/10 bg-white/5 p-2">
          <div className="relative h-[240px] overflow-hidden rounded-2xl min-[380px]:h-[300px] sm:h-[420px]">
            <AidhMapProvider>
              <AidhMap defaultCenter={center} defaultZoom={config.map_default_zoom || 14} className="h-full w-full">
                <AdvancedMarker position={center} title="Truro">
                  <Pin background="#0f172a" borderColor="#f59e0b" glyphColor="#f59e0b" />
                </AdvancedMarker>
              </AidhMap>
            </AidhMapProvider>
            <div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-white/20 bg-slate-950/75 px-3 py-2 backdrop-blur">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-300">Service area</p>
              <p className="text-sm font-semibold text-white">{place}</p>
            </div>
          </div>
        </div>
      </div>

      {hours.open && (
      <div className="border-t border-white/10 bg-slate-900">
        <div className="mx-auto grid max-w-6xl gap-4 px-5 py-10 sm:px-8 sm:grid-cols-3">
          {STEPS.map((step, index) => (
            <div key={step.title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-amber-300">Step {index + 1}</p>
              <p className="mt-2 text-base font-semibold text-white">{step.title}</p>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">{step.detail}</p>
            </div>
          ))}
        </div>
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 pb-[max(2rem,env(safe-area-inset-bottom))] text-xs text-slate-500 sm:px-8">
          <p>Layton’s Taxi · Truro, Nova Scotia</p>
          <span className="inline-flex items-center gap-4">
            <button type="button" onClick={() => onOpen('privacy')} className="inline-flex min-h-11 items-center underline hover:text-slate-300 cursor-pointer">
              Privacy
            </button>
            <button type="button" onClick={() => onOpen('admin')} className="inline-flex min-h-11 items-center underline hover:text-slate-300 cursor-pointer">
              Dispatch office
            </button>
          </span>
        </div>
      </div>
      )}
      {!hours.open && (
        <div className="border-t border-white/10 bg-slate-900">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-8 pb-[max(2rem,env(safe-area-inset-bottom))] text-xs text-slate-500 sm:px-8">
            <p>Layton’s Taxi · Truro, Nova Scotia</p>
            <span className="inline-flex items-center gap-4">
              <button type="button" onClick={() => onOpen('privacy')} className="inline-flex min-h-11 items-center underline hover:text-slate-300 cursor-pointer">
                Privacy
              </button>
              <button type="button" onClick={() => onOpen('admin')} className="inline-flex min-h-11 items-center underline hover:text-slate-300 cursor-pointer">
                Dispatch office
              </button>
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
