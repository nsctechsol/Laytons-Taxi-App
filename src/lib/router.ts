import { useEffect, useState } from 'react';

export type AppRoute = 'home' | 'customer' | 'driver' | 'admin' | 'privacy';

const ROUTE_PATHS: Record<AppRoute, string> = {
  home: '/',
  customer: '/customer',
  driver: '/driver',
  admin: '/admin',
  privacy: '/privacy',
};

const PATH_ROUTES: Record<string, AppRoute> = {
  '': 'home',
  '/': 'home',
  '/customer': 'customer',
  '/ride': 'customer',
  '/driver': 'driver',
  '/driver-app': 'driver',
  '/app': 'driver',
  '/android': 'driver',
  '/admin': 'admin',
  '/console': 'admin',
  '/privacy': 'privacy',
};

function currentPath(): string {
  const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
  let pathname = window.location.pathname;
  if (base && pathname.startsWith(base)) {
    pathname = pathname.slice(base.length) || '/';
  }
  return pathname.replace(/\/+$/, '') || '/';
}

export function routeFromLocation(): AppRoute {
  return PATH_ROUTES[currentPath()] || 'home';
}

export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const capacitor = (window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  }).Capacitor;
  if (!capacitor) return false;
  if (typeof capacitor.isNativePlatform === 'function') return capacitor.isNativePlatform();
  if (typeof capacitor.getPlatform === 'function') {
    const platform = capacitor.getPlatform();
    return platform === 'android' || platform === 'ios';
  }
  return false;
}

export function navigate(route: AppRoute, replace = false): void {
  const path = ROUTE_PATHS[route];
  if (replace) window.history.replaceState({ route }, '', path);
  else window.history.pushState({ route }, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function useRoute(): AppRoute {
  const [route, setRoute] = useState<AppRoute>(() => routeFromLocation());

  useEffect(() => {
    const onChange = () => setRoute(routeFromLocation());
    window.addEventListener('popstate', onChange);
    window.addEventListener('app:navigate', onChange);
    return () => {
      window.removeEventListener('popstate', onChange);
      window.removeEventListener('app:navigate', onChange);
    };
  }, []);

  return route;
}
