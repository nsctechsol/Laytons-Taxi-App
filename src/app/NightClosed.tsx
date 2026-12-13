import React from 'react';

export const NightClosed: React.FC<{
  openLabel: string;
  closeLabel: string;
  nowLabel: string;
  tone?: 'light' | 'dark';
}> = ({ openLabel, closeLabel, nowLabel, tone = 'light' }) => {
  const dark = tone === 'dark';
  return (
    <div className={`flex flex-col items-center justify-center px-6 py-8 text-center ${dark ? 'text-white' : 'text-slate-950'}`}>
      <p className={`text-[11px] font-semibold uppercase tracking-[0.22em] ${dark ? 'text-amber-300' : 'text-amber-700'}`}>
        Nova Scotia time · {nowLabel}
      </p>
      <h1 className="mt-3 max-w-xl font-display text-[2rem] font-extrabold leading-[1.05] tracking-tight sm:text-4xl">
        Layton's Taxi Night Rides
      </h1>
      <p className={`mt-4 text-xl font-semibold ${dark ? 'text-amber-300' : 'text-slate-800'}`}>Starts from {openLabel}</p>
      <p className={`mt-3 max-w-md text-sm leading-relaxed ${dark ? 'text-slate-300' : 'text-slate-600'}`}>
        Booking opens at {openLabel} and runs until {closeLabel}. The app stays closed until night rides begin.
      </p>
    </div>
  );
};
