import React from 'react';
import { ChevronLeft } from 'lucide-react';
import { navigate } from '../lib/router.ts';

const CONTACT = 'info@laytonstaxi.ca';

export const PrivacyPage: React.FC<{ appName: string }> = ({ appName }) => (
  <div className="min-h-dvh bg-slate-50 text-slate-800">
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex h-14 max-w-2xl items-center px-4 pt-[env(safe-area-inset-top)]">
        <button
          type="button"
          onClick={() => navigate('home')}
          className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-slate-700 cursor-pointer"
        >
          <ChevronLeft className="h-4 w-4" />
          Home
        </button>
      </div>
    </header>
    <article className="mx-auto max-w-2xl px-5 py-8 pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:px-6">
      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-700">Layton’s Taxi</p>
      <h1 className="mt-2 font-display text-3xl font-extrabold tracking-tight text-slate-950">Privacy</h1>
      <p className="mt-3 text-sm leading-relaxed text-slate-600">
        {appName} is a taxi booking service in Truro, Nova Scotia. This page explains what the app and the website at laytonstaxi.ca keep, and why.
      </p>

      <h2 className="mt-8 text-base font-bold text-slate-950">What we keep</h2>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed">
        <li>Your name, phone number, and email address, so you can sign in and we can send a trip receipt.</li>
        <li>Pickup and drop-off addresses, the fare, and the trip history for that account.</li>
        <li>Your location while the app is open, so a customer can set a pickup and a driver can be seen on the way. We do not collect location when the app is closed.</li>
        <li>A profile photo, and for drivers the vehicle details and photos they upload for the office to approve.</li>
      </ul>

      <h2 className="mt-8 text-base font-bold text-slate-950">How it is used</h2>
      <p className="mt-3 text-sm leading-relaxed">
        The office uses this information to dispatch a car, show the trip on the map, and email a receipt from {CONTACT}. It stays on Layton’s Taxi’s own server. We do not sell it, and we do not send it to an advertising network.
      </p>

      <h2 className="mt-8 text-base font-bold text-slate-950">How long it stays</h2>
      <p className="mt-3 text-sm leading-relaxed">
        Account and trip records stay while the account is active, so you can look up a past ride and the office can answer a complaint. Email {CONTACT} to ask for an account to be closed and its personal details removed.
      </p>

      <h2 className="mt-8 text-base font-bold text-slate-950">Contact</h2>
      <p className="mt-3 text-sm leading-relaxed">
        Layton’s Taxi, Truro, Nova Scotia.{' '}
        <a className="font-semibold text-slate-950 underline" href={`mailto:${CONTACT}`}>{CONTACT}</a>
      </p>
    </article>
  </div>
);
