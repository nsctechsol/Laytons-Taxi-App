import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, MapPin } from 'lucide-react';
import { AuthPanel } from './components/AuthPanel.tsx';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton.tsx';
import { AidhBrandMark } from './components/VehicleIcons.tsx';
import { apiFetch, clearPortalSession, getPortalSession, hasApiBase } from './lib/api.ts';
import { type AppRoute, isNativeApp, navigate, useRoute } from './lib/router.ts';
import { RoleChooser, type AppRole } from './app/RoleChooser.tsx';
import { ServerSetup } from './app/ServerSetup.tsx';
import { hideNativeSplash } from './lib/nativeSplash.ts';
import { configureTiles } from './map/tiles.ts';
import { AdminPortal } from './portals/AdminPortal.tsx';
import { CustomerPortal } from './portals/CustomerPortal.tsx';
import { DriverApp } from './app/DriverApp.tsx';
import { LandingPage } from './app/LandingPage.tsx';
import { PrivacyPage } from './app/PrivacyPage.tsx';
import { StartupSplash } from './app/StartupSplash.tsx';
import type { AuthUser, PlatformConfig, PortalRole } from './types.ts';

const DEFAULT_CONFIG: PlatformConfig = {
  app_name: 'LAYTONS TAXI',
  app_logo: '',
  currency: 'CAD',
  currency_symbol: '$',
  country: 'Canada',
  city: 'Truro',
  default_search_radius_km: 5,
  driver_request_timeout_sec: 60,
  gps_update_interval_sec: 4,
  notifications_enabled: true,
  sound_alerts_enabled: true,
  fcm_vapid_key: '',
  maps_api_key: '',
  map_engine: 'atlas',
  map_style: 'streets',
  map_tile_url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  map_tile_attribution: '© OpenStreetMap contributors',
  map_tile_max_zoom: 19,
  map_center_lat: 45.3649,
  map_center_lng: -63.2806,
  map_default_zoom: 14,
  map_city: 'Truro',
  map_country: 'Canada',
  map_country_iso2: 'CA',
  service_open_time: '17:00',
  service_close_time: '06:00',
};

const APP_ROLE_KEY = 'aidh_app_role';

/** Which half of the app the device chose on its first launch. */
function readAppRole(): AppRole | null {
  try {
    const stored = localStorage.getItem(APP_ROLE_KEY);
    return stored === 'customer' || stored === 'driver' ? stored : null;
  } catch {
    return null;
  }
}

function writeAppRole(role: AppRole | null): void {
  try {
    if (role) localStorage.setItem(APP_ROLE_KEY, role);
    else localStorage.removeItem(APP_ROLE_KEY);
  } catch {
    // storage unavailable - the choice still applies for this session
  }
}

const ROUTE_LABEL: Record<AppRoute, string> = {
  home: 'Truro, Nova Scotia',
  customer: 'Book a ride',
  driver: 'Driver',
  admin: 'Dispatch office',
  privacy: 'Privacy',
};

export default function App() {
  const route = useRoute();
  const native = isNativeApp();
  const [config, setConfig] = useState<PlatformConfig>(DEFAULT_CONFIG);
  // The packaged Android app has no same-origin API: ask once for the server.
  const [needsServer, setNeedsServer] = useState(() => native && !hasApiBase());
  const [starting, setStarting] = useState(() => native || (route !== 'admin' && route !== 'privacy'));
  // The app serves customers and drivers; the device picks one on first launch.
  const [appRole, setAppRole] = useState<AppRole | null>(() => (native ? readAppRole() : null));
  const effectiveRoute: AppRoute = native ? appRole ?? 'home' : route;

  const pickRole = useCallback((role: AppRole) => {
    writeAppRole(role);
    setAppRole(role);
    navigate(role, true);
  }, []);

  const switchRole = useCallback(() => {
    writeAppRole(null);
    setAppRole(null);
    navigate('home', true);
  }, []);

  const [sessions, setSessions] = useState<Record<PortalRole, { user: AuthUser | null; token: string | null }>>(() => ({
    customer: getPortalSession('customer'),
    driver: getPortalSession('driver'),
    admin: getPortalSession('admin'),
  }));

  const loadConfig = useCallback(async () => {
    try {
      const data = await apiFetch<PlatformConfig>(null, '/api/public/config');
      setConfig({ ...DEFAULT_CONFIG, ...data, maps_api_key: '' });
    } catch {
      // Keep the bundled defaults while the server restarts.
    }
  }, []);

  useEffect(() => {
    // Nothing to load until the packaged app knows which server to talk to.
    if (!needsServer) void loadConfig();
  }, [loadConfig, needsServer]);

  useEffect(() => {
    if (needsServer) return;
    const timer = window.setInterval(() => void loadConfig(), 60_000);
    return () => window.clearInterval(timer);
  }, [loadConfig, needsServer]);

  // Whatever screen the app opens on (chooser, customer, driver), drop the
  // native launch image as soon as React has painted something.
  useEffect(() => {
    if (native) void hideNativeSplash();
  }, [native]);

  // Admin chooses between a normal tiled street map and the self-hosted engine.
  useEffect(() => {
    configureTiles(
      config.map_style === 'atlas'
        ? null
        : {
            url: config.map_tile_url || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
            attribution: config.map_tile_attribution || '© OpenStreetMap contributors',
            maxZoom: config.map_tile_max_zoom || 19,
          }
    );
  }, [config.map_style, config.map_tile_url, config.map_tile_attribution, config.map_tile_max_zoom]);

  useEffect(() => {
    document.title =
      effectiveRoute === 'home'
        ? `${config.app_name} — Ride booking, dispatch & admin`
        : `${config.app_name} · ${ROUTE_LABEL[effectiveRoute]}`;
  }, [effectiveRoute, config.app_name]);

  const handleAuthenticated = (portal: PortalRole, user: AuthUser, token: string) => {
    setSessions((prev) => ({ ...prev, [portal]: { user, token } }));
  };

  const handleLogout = (portal: PortalRole) => {
    setSessions((prev) => ({ ...prev, [portal]: { user: null, token: null } }));
  };

  const startup = starting ? <StartupSplash onDone={() => setStarting(false)} /> : null;

  if (!native && route === 'privacy') {
    return <PrivacyPage appName={config.app_name} />;
  }

  if (needsServer) {
    return (
      <>
        <OfflineBanner />
        <ServerSetup
          config={config}
          onConnected={() => {
            setNeedsServer(false);
            void loadConfig();
          }}
        />
        {startup}
      </>
    );
  }

  if (native && !appRole) {
    return (
      <>
        <OfflineBanner />
        <RoleChooser config={config} onPick={pickRole} onChangeServer={() => setNeedsServer(true)} />
        {startup}
      </>
    );
  }

  if (effectiveRoute === 'driver') {
    return (
      <>
        <OfflineBanner />
        <DriverApp
          config={config}
          user={sessions.driver.user}
          token={sessions.driver.token}
          onAuthenticated={(user, token) => handleAuthenticated('driver', user, token)}
          onLogout={() => handleLogout('driver')}
          onChangeServer={
            native
              ? () => {
                  // Tokens belong to the old server: drop them before switching.
                  clearPortalSession('driver');
                  setSessions((prev) => ({ ...prev, driver: { user: null, token: null } }));
                  setNeedsServer(true);
                }
              : undefined
          }
          onExit={() => (native ? switchRole() : navigate('home'))}
        />
        {startup}
      </>
    );
  }

  const portalRoute = effectiveRoute === 'customer' || effectiveRoute === 'admin' ? effectiveRoute : null;
  const currentSession = portalRoute ? sessions[portalRoute] : null;

  return (
    <>
    <div className="flex min-h-dvh flex-col bg-slate-50 text-slate-900">
      <OfflineBanner />

      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/85 backdrop-blur-xl">
        <div className="pt-[env(safe-area-inset-top)]">
        <div className="flex h-14 items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6">
        <button
          type="button"
          onClick={() => (native ? switchRole() : navigate('home'))}
          className="flex min-h-11 shrink-0 items-center gap-2.5 cursor-pointer group"
          title={native ? 'Choose customer or driver' : 'Layton’s Taxi home'}
        >
          <AidhBrandMark logoUrl={config.app_logo} className="h-8 w-8 shadow-sm" />
          <div className="text-left leading-tight">
            <span className="block max-w-[9.5rem] truncate text-[15px] font-bold tracking-tight text-slate-900 group-hover:text-slate-700 min-[360px]:max-w-none">
              {config.app_name}
            </span>
            <span className="hidden text-[10px] font-medium text-slate-500 sm:block">
              {ROUTE_LABEL[effectiveRoute]}
            </span>
          </div>
        </button>

        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-[10px] font-semibold text-slate-600 md:inline-flex">
            <MapPin className="h-3.5 w-3.5 text-amber-600" />
            {config.map_city || config.city}, {config.map_country || config.country}
          </span>
          {(native || effectiveRoute !== 'home') && (
            <button
              type="button"
              onClick={() => (native ? switchRole() : navigate('home'))}
              className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              title={native ? 'Switch between customer and driver' : 'Back to the home page'}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              {native ? 'Switch' : 'Home'}
            </button>
          )}
          <PWAInstallButton />
        </div>
        </div>
        </div>
      </header>

      <main className="flex-1">
        {effectiveRoute === 'home' ? (
          <LandingPage config={config} onOpen={navigate} />
        ) : !currentSession || !currentSession.user || !currentSession.token ? (
          <AuthPanel
            portal={effectiveRoute === 'admin' ? 'admin' : 'customer'}
            onAuthenticated={(user, token) => handleAuthenticated(effectiveRoute === 'admin' ? 'admin' : 'customer', user, token)}
          />
        ) : effectiveRoute === 'customer' ? (
          <CustomerPortal
            user={currentSession.user}
            token={currentSession.token}
            config={config}
            onLogout={() => handleLogout('customer')}
          />
        ) : (
          <AdminPortal
            user={currentSession.user}
            token={currentSession.token}
            config={config}
            onConfigUpdated={() => void loadConfig()}
            onLogout={() => handleLogout('admin')}
          />
        )}
      </main>
    </div>
    {startup}
    </>
  );
}
