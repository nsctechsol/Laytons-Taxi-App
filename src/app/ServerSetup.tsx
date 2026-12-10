import React, { useState } from 'react';
import { AidhBrandMark } from '../components/VehicleIcons.tsx';
import { apiBase, setApiBase } from '../lib/api.ts';
import type { PlatformConfig } from '../types.ts';

interface ServerSetupProps {
  config: PlatformConfig;
  onConnected: () => void;
}

/**
 * Shown on a device (Android app) when no backend address is known yet.
 *
 * The packaged app is served from `https://localhost`, so it has no same-origin
 * API. Instead of failing silently at the login screen we ask once for the
 * server address, verify it, and remember it on the device.
 */
export const ServerSetup: React.FC<ServerSetupProps> = ({ config, onConnected }) => {
  const [value, setValue] = useState(apiBase() || 'http://');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);

    const normalized = setApiBase(value);
    if (!normalized) {
      setBusy(false);
      setError('Enter the address of your Laytons Taxi server.');
      return;
    }

    try {
      const response = await fetch(`${normalized}/api/map/status`, {
        headers: { 'X-Requested-With': 'AidhTaxiApp' },
        cache: 'no-store',
      });
      if (!response.ok) {
        setApiBase('');
        setError(`${normalized} answered ${response.status}. Is that the Laytons Taxi server?`);
        return;
      }
      let data: { engine?: string };
      try {
        data = (await response.json()) as { engine?: string };
      } catch {
        setApiBase('');
        setError(`${normalized} did not answer like the Laytons Taxi server (no JSON).`);
        return;
      }
      if (data.engine !== 'atlas') {
        setApiBase('');
        setError(`${normalized} is a web server, but not Laytons Taxi (map engine: ${data.engine || 'none'}).`);
        return;
      }
      onConnected();
    } catch {
      setApiBase('');
      setError(
        `Could not reach ${normalized}. Check the address, that the server is running, and that this phone is on the same network.`
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[110] flex flex-col items-center justify-center overflow-y-auto bg-[#0b1220] px-6 py-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] text-white">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center">
          <AidhBrandMark logoUrl={config.app_logo} className="h-20 w-20 rounded-[1.4rem] shadow-2xl" />
          <h1 className="mt-5 text-lg font-extrabold tracking-tight">{config.app_name}</h1>
          <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.24em] text-amber-400">
            Connect to your server
          </p>
        </div>

        <form onSubmit={connect} className="mt-8 space-y-3">
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400" htmlFor="server-url">
            Server address
          </label>
          <input
            id="server-url"
            type="text"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
            placeholder="http://192.168.1.20:3000"
            className="w-full rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
          <p className="text-[11px] leading-relaxed text-slate-400">
            The host that runs Laytons Taxi — for example <code className="text-slate-300">http://192.168.1.20:3000</code> on
            your local network, or your public https:// address.
          </p>

          {error && (
            <div className="rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
              <p>{error}</p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-red-200/80">
                <li>Start the server on your computer: <code>npm run dev</code></li>
                <li>Use the address it prints as &quot;from this network&quot;</li>
                <li>Phone and computer on the same Wi-Fi, not a guest network</li>
                <li>Allow Node.js through the computer&apos;s firewall (private networks)</li>
              </ul>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-amber-400 px-4 py-3 text-sm font-bold text-slate-900 disabled:opacity-60"
          >
            {busy ? 'Checking…' : 'Connect'}
          </button>
        </form>

        <p className="mt-6 text-center text-[10px] text-slate-500">
          You can change this later with the <span className="text-slate-400">Server</span> button in the driver app.
        </p>
      </div>
    </div>
  );
};
