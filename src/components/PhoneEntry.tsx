import React from 'react';

export const PHONE_COUNTRIES = [
  { iso: 'CA', name: 'Canada', dial: '+1' },
  { iso: 'US', name: 'United States', dial: '+1' },
  { iso: 'GB', name: 'United Kingdom', dial: '+44' },
  { iso: 'IN', name: 'India', dial: '+91' },
  { iso: 'PK', name: 'Pakistan', dial: '+92' },
  { iso: 'PH', name: 'Philippines', dial: '+63' },
  { iso: 'MX', name: 'Mexico', dial: '+52' },
  { iso: 'CN', name: 'China', dial: '+86' },
] as const;

export function dialFor(iso: string): string {
  return PHONE_COUNTRIES.find((country) => country.iso === iso)?.dial ?? '+1';
}

export function toE164(iso: string, digits: string): string {
  const national = digits.replace(/\D/g, '');
  if (!national) return '';
  return `${dialFor(iso)}${national}`;
}

interface PhoneEntryProps {
  iso: string;
  digits: string;
  onIso: (iso: string) => void;
  onDigits: (digits: string) => void;
  required?: boolean;
}

export const PhoneEntry: React.FC<PhoneEntryProps> = ({ iso, digits, onIso, onDigits, required = true }) => {
  const dial = dialFor(iso);
  const tenDigits = dial === '+1';

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row">
      <label className="sr-only" htmlFor="phone-country">
        Country
      </label>
      <select
        id="phone-country"
        value={iso}
        onChange={(event) => onIso(event.target.value)}
        className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base focus:border-slate-900 focus:outline-none sm:w-44"
      >
        {PHONE_COUNTRIES.map((country) => (
          <option key={country.iso} value={country.iso}>
            {country.name}
          </option>
        ))}
      </select>
      <div className="flex min-w-0 flex-1">
        <span className="inline-flex min-h-12 items-center rounded-l-lg border border-r-0 border-slate-300 bg-slate-100 px-3 text-base font-semibold text-slate-700">
          {dial}
        </span>
        <input
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          required={required}
          value={digits}
          maxLength={tenDigits ? 10 : 14}
          placeholder={tenDigits ? '9025550100' : 'Mobile number'}
          onChange={(event) => {
            const next = event.target.value.replace(/\D/g, '').slice(0, tenDigits ? 10 : 14);
            onDigits(next);
          }}
          className="min-h-12 w-full min-w-0 rounded-r-lg border border-slate-300 bg-white px-3 py-3 text-base focus:border-slate-900 focus:outline-none"
        />
      </div>
    </div>
  );
};
