import React from 'react';
import {
  ArrowUpRight,
  Car,
  CheckCircle2,
  Globe2,
  Layers,
  MapPin,
  ShieldCheck,
  Smartphone,
  User,
} from 'lucide-react';
import { AdvancedMarker, AidhMap, AidhMapProvider, Pin } from '../components/MapsComponents.tsx';
import { AidhBrandMark } from '../components/VehicleIcons.tsx';
import type { AppRoute } from '../lib/router.ts';
import type { PlatformConfig } from '../types.ts';

interface LandingPageProps {
  config: PlatformConfig;
  onOpen: (route: AppRoute) => void;
}

const APPS: Array<{
  route: AppRoute;
  name: string;
  tagline: string;
  detail: string;
  icon: React.ReactNode;
  accent: string;
  button: string;
}> = [
  {
    route: 'customer',
    name: 'Customer App',
    tagline: 'Book a ride, track it live',
    detail: 'Pickup & drop-off search, fare estimate, nearby cars and live driver tracking.',
    icon: <User className="w-5 h-5" />,
    accent: 'from-slate-900 to-slate-700',
    button: 'Open booking app',
  },
  {
    route: 'driver',
    name: 'Driver Android App',
    tagline: 'Logo launch → go online',
    detail: 'Native Android project, app-logo splash, driver sign-in and the full dispatch flow.',
    icon: <Car className="w-5 h-5" />,
    accent: 'from-amber-500 to-amber-400',
    button: 'Open driver app',
  },
  {
    route: 'admin',
    name: 'Admin Console',
    tagline: 'Dispatch & fleet control',
    detail: 'Live fleet map, drivers & documents, bookings, fares, reports and platform settings.',
    icon: <ShieldCheck className="w-5 h-5" />,
    accent: 'from-slate-900 to-slate-700',
    button: 'Open console',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({ config, onOpen }) => {
  const center = { lat: config.map_center_lat, lng: config.map_center_lng };

  return (
    <div className="relative overflow-hidden bg-slate-950 text-white">
      <div
        className="pointer-events-none absolute inset-0 opacity-80"
        style={{
          background:
            'radial-gradient(1000px circle at 15% -10%, rgba(245,158,11,0.18), transparent 55%), radial-gradient(900px circle at 90% 0%, rgba(56,189,248,0.12), transparent 55%)',
        }}
      />

      <div className="relative mx-auto max-w-6xl px-5 sm:px-8 pt-10 pb-12 sm:pt-14">
        <div className="grid gap-10 lg:grid-cols-[1.05fr_1fr] lg:items-center">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.22em] text-amber-300">
              <Layers className="w-3.5 h-3.5" />
              One platform · three focused apps
            </span>

            <h1 className="mt-5 font-display text-4xl sm:text-5xl font-extrabold leading-[1.05] tracking-tight">
              {config.app_name}
              <span className="mt-2 block text-lg sm:text-xl font-semibold text-slate-300">
                Ride booking, driver dispatch and fleet control — with a map you own.
              </span>
            </h1>

            <p className="mt-4 max-w-xl text-sm leading-relaxed text-slate-400">
              No portal tabs in the header anymore. Each app has its own URL, its own layout and its own
              device target — while the ATLAS map engine powers all three.
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-2.5 text-[11px] font-medium text-slate-300">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5">
                <MapPin className="w-3.5 h-3.5 text-amber-400" />
                {config.map_city || config.city}, {config.map_country || config.country}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5">
                <Globe2 className="w-3.5 h-3.5 text-emerald-400" />
                Map follows Admin → Map &amp; Location
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5">
                <Smartphone className="w-3.5 h-3.5 text-sky-400" />
                Android project included
              </span>
            </div>

            <div className="mt-8 grid gap-3 sm:grid-cols-3">
              {APPS.map((app) => (
                <button
                  key={app.route}
                  type="button"
                  onClick={() => onOpen(app.route)}
                  className={`group relative overflow-hidden rounded-2xl bg-gradient-to-br ${app.accent} p-[1px] text-left cursor-pointer transition-transform hover:-translate-y-0.5`}
                >
                  <div className="h-full rounded-2xl bg-slate-950/85 p-4">
                    <div
                      className={`inline-flex h-9 w-9 items-center justify-center rounded-xl ${
                        app.route === 'driver' ? 'bg-amber-400 text-slate-950' : 'bg-white/10 text-white'
                      }`}
                    >
                      {app.icon}
                    </div>
                    <p className="mt-3 text-sm font-bold text-white">{app.name}</p>
                    <p className="mt-0.5 text-[11px] text-slate-400">{app.tagline}</p>
                    <span className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300">
                      {app.button}
                      <ArrowUpRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <div className="overflow-hidden rounded-3xl border border-white/10 bg-white/5 p-2 shadow-2xl">
              <div className="relative h-[340px] sm:h-[420px] overflow-hidden rounded-2xl">
                <AidhMapProvider>
                  <AidhMap defaultCenter={center} defaultZoom={13} className="w-full h-full">
                    <AdvancedMarker position={center} title="Service area">
                      <Pin background="#0f172a" borderColor="#f59e0b" glyphColor="#f59e0b" />
                    </AdvancedMarker>
                    <AdvancedMarker position={{ lat: center.lat + 0.012, lng: center.lng + 0.015 }} title="Driver">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-amber-500 shadow-lg">
                        <Car className="w-4 h-4 text-white" />
                      </div>
                    </AdvancedMarker>
                    <AdvancedMarker position={{ lat: center.lat - 0.009, lng: center.lng - 0.013 }} title="Driver">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-slate-900 bg-white shadow-lg">
                        <Car className="w-4 h-4 text-slate-900" />
                      </div>
                    </AdvancedMarker>
                  </AidhMap>
                </AidhMapProvider>
                <div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-white/20 bg-slate-950/70 px-2.5 py-1.5 backdrop-blur">
                  <p className="text-[9px] font-bold uppercase tracking-[0.24em] text-amber-300">ATLAS</p>
                  <p className="text-[10px] font-medium text-white">Own map engine</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-[10px] text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  Self-hosted vector tiles, geocoder &amp; router
                </span>
                <span>Natural Earth / GeoNames</span>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-xs text-slate-400">
              <div className="flex items-center gap-2">
                <AidhBrandMark logoUrl={config.app_logo} className="h-8 w-8 rounded-lg" />
                <div>
                  <p className="text-[11px] font-semibold text-white">App logo uploaded in Admin</p>
                  <p className="text-[10px] text-slate-500">Splash screen, header and app icon use it.</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-12 grid gap-3 sm:grid-cols-3">
          {APPS.map((app) => (
            <div
              key={`${app.route}-detail`}
              className="rounded-2xl border border-white/10 bg-white/[0.03] p-4"
            >
              <div className="flex items-center gap-2 text-white">
                <span className="text-amber-300">{app.icon}</span>
                <p className="text-xs font-bold uppercase tracking-wide">{app.name}</p>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-400">{app.detail}</p>
            </div>
          ))}
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-white/5 pt-5 text-[10px] font-medium uppercase tracking-[0.18em] text-slate-500">
          <span>No Google Maps</span>
          <span>No Mapbox</span>
          <span>No tile-server API keys</span>
          <span>Routes computed on your server</span>
        </div>
      </div>
    </div>
  );
};
