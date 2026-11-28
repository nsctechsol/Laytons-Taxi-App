import { useEffect, useRef, useState } from 'react';
import type { AuthUser, PortalRole } from '../types.ts';

/**
 * Base URL for the backend.
 *
 * Resolution order:
 *   1. `VITE_API_BASE` baked in at build time,
 *   2. an address saved on the device (Android app: "Server address" screen),
 *   3. empty = same origin (browser / PWA).
 *
 * A packaged WebView is served from `https://localhost`, so it has no
 * same-origin API and needs one of the first two.
 */
const ENV = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env) || {};
const API_BASE_KEY = 'aidh_api_base';

function normalizeBase(value: string | null | undefined): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  return withScheme.replace(/\/+$/, '');
}

function storedBase(): string {
  try {
    return normalizeBase(localStorage.getItem(API_BASE_KEY));
  } catch {
    return '';
  }
}

export const ENV_API_BASE = normalizeBase(ENV.VITE_API_BASE);

let currentBase = ENV_API_BASE || storedBase();

export function apiBase(): string {
  return currentBase;
}

export function hasApiBase(): boolean {
  return currentBase.length > 0;
}

/** Persist a server address on the device (Android app). */
export function setApiBase(url: string): string {
  const normalized = normalizeBase(url);
  currentBase = normalized;
  try {
    if (normalized) localStorage.setItem(API_BASE_KEY, normalized);
    else localStorage.removeItem(API_BASE_KEY);
  } catch {
    // storage unavailable - the value still applies for this session
  }
  return normalized;
}

export function apiUrl(path: string): string {
  return `${currentBase}${path}`;
}

const TOKEN_PREFIX = 'aidh_token_';
const USER_PREFIX = 'aidh_user_';

export function getPortalSession(portal: PortalRole): { token: string | null; user: AuthUser | null } {
  try {
    const token = sessionStorage.getItem(`${TOKEN_PREFIX}${portal}`);
    const rawUser = sessionStorage.getItem(`${USER_PREFIX}${portal}`);
    return {
      token,
      user: rawUser ? (JSON.parse(rawUser) as AuthUser) : null,
    };
  } catch {
    return { token: null, user: null };
  }
}

export function savePortalSession(portal: PortalRole, token: string, user: AuthUser): void {
  sessionStorage.setItem(`${TOKEN_PREFIX}${portal}`, token);
  sessionStorage.setItem(`${USER_PREFIX}${portal}`, JSON.stringify(user));
}

export function clearPortalSession(portal: PortalRole): void {
  sessionStorage.removeItem(`${TOKEN_PREFIX}${portal}`);
  sessionStorage.removeItem(`${USER_PREFIX}${portal}`);
}

export async function apiFetch<T = Record<string, unknown>>(
  portal: PortalRole | null,
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'AidhTaxiApp');

  if (portal) {
    const { token } = getPortalSession(portal);
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(apiUrl(url), {
    ...options,
    headers,
    credentials: currentBase ? 'include' : 'same-origin',
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };

  if (!res.ok) {
    throw Object.assign(new Error(data.error || `Request failed (${res.status})`), {
      status: res.status,
      data,
    });
  }

  return data;
}

export function usePortalWebSocket(
  token: string | null,
  onEvent: (event: string, payload: Record<string, unknown>) => void
) {
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!token) {
      setConnected(false);
      return;
    }

    let closed = false;
    let reconnectTimer: number | undefined;
    let delay = 1500;

    function connect() {
      if (closed) return;
      // Nothing to do while the tab is in the background or the device is
      // offline: reconnecting then just fills the console with errors.
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        reconnectTimer = window.setTimeout(connect, 5000);
        return;
      }
      const base = currentBase || window.location.origin;
      const wsBase = base.replace(/^http/, 'ws');
      const ws = new WebSocket(`${wsBase}/ws?token=${encodeURIComponent(token!)}`);
      wsRef.current = ws;

      ws.onopen = () => {
        delay = 1500;
        setConnected(true);
      };
      ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(evt.data) as { event: string; payload: Record<string, unknown> };
          if (parsed.event) {
            onEventRef.current(parsed.event, parsed.payload || {});
          }
        } catch {
          // ignore invalid frames
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (closed) return;
        // Exponential backoff: a server that is down for a minute should not
        // produce a hundred failed handshakes.
        reconnectTimer = window.setTimeout(connect, delay);
        delay = Math.min(30_000, Math.round(delay * 1.7));
      };
    }

    const resume = () => {
      if (closed || wsRef.current?.readyState === WebSocket.OPEN) return;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      delay = 1500;
      connect();
    };
    window.addEventListener('online', resume);
    window.addEventListener('visibilitychange', resume);

    connect();

    return () => {
      closed = true;
      window.removeEventListener('online', resume);
      window.removeEventListener('visibilitychange', resume);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const socket = wsRef.current;
      wsRef.current = null;
      if (socket) {
        // Closing a socket that is still CONNECTING logs
        // "closed before the connection was established"; wait for it instead.
        if (socket.readyState === WebSocket.CONNECTING) socket.onopen = () => socket.close();
        else socket.close();
      }
      setConnected(false);
    };
  }, [token]);

  const sendMessage = (type: string, payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type, payload }));
      return true;
    }
    return false;
  };

  return { connected, sendMessage };
}

export function playRideAlertSound(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + duration);
    };
    playTone(784, 0, 0.18);
    playTone(1046.5, 0.2, 0.28);
    playTone(784, 0.55, 0.18);
    playTone(1046.5, 0.75, 0.32);
  } catch {
    // Audio playback blocked before user gesture
  }
}

export function formatMoney(amount: number | null | undefined, symbol = '$'): string {
  const val = Number(amount || 0);
  return `${symbol}${val.toFixed(2)}`;
}
