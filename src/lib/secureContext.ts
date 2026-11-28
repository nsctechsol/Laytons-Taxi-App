/**
 * Browsers only expose geolocation on a secure origin (`https://` or
 * `localhost`). A phone opening `http://192.168.90.123:3000` therefore gets a
 * blanket permission error that looks like the user denied something — the
 * usual reason "the mobile app doesn't work".
 */
export function insecureLocationHint(): string | null {
  if (typeof window === 'undefined') return null;
  if (window.isSecureContext) return null;
  return 'This page is served over plain http://, and browsers only share GPS with https:// pages. Use the Android or iOS app, or run "npm run dev:https" and open the https:// address.';
}
