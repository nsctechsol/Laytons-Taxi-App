import React from 'react';

export const AidhBrandMark: React.FC<{ logoUrl?: string; className?: string }> = ({
  logoUrl,
  className = 'w-8 h-8',
}) => {
  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt="LAYTONS TAXI logo"
        referrerPolicy="no-referrer"
        className={`${className} rounded-lg object-cover border border-slate-200`}
      />
    );
  }

  return (
    <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
      <rect width="40" height="40" rx="10" fill="#0F172A" />
      <rect x="7" y="15" width="26" height="13" rx="4" fill="#F59E0B" />
      <path d="M12 15L15 10.5C15.7 9.5 16.8 9 18 9H22C23.2 9 24.3 9.5 25 10.5L28 15H12Z" fill="#FBBF24" />
      <rect x="16" y="6.5" width="8" height="2.5" rx="1" fill="#FFFFFF" />
      <circle cx="12.5" cy="28" r="3" fill="#0F172A" stroke="#FFFFFF" strokeWidth="1.5" />
      <circle cx="27.5" cy="28" r="3" fill="#0F172A" stroke="#FFFFFF" strokeWidth="1.5" />
      <rect x="11" y="18" width="18" height="3.5" rx="1" fill="#0F172A" />
    </svg>
  );
};

export const VehicleCategoryIcon: React.FC<{
  iconKey?: string;
  className?: string;
  color?: string;
}> = ({ iconKey = 'sedan', className = 'w-7 h-7', color = '#0F172A' }) => {
  switch (iconKey) {
    case 'economy':
      return (
        <svg viewBox="0 0 36 24" fill="none" className={className} aria-hidden="true">
          <path d="M5 15L8 8.5C8.6 7.3 9.8 6.5 11.2 6.5H22.5C24 6.5 25.3 7.2 26.2 8.4L29 12.5L31.5 13.5C32.4 13.9 33 14.8 33 15.8V17.5C33 18.3 32.3 19 31.5 19H29.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <path d="M5 15C3.9 15 3 15.9 3 17V18C3 18.6 3.4 19 4 19H6.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <path d="M12.5 19H23.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <circle cx="9.5" cy="18.5" r="2.8" fill="#F59E0B" stroke={color} strokeWidth="1.8" />
          <circle cx="26.5" cy="18.5" r="2.8" fill="#F59E0B" stroke={color} strokeWidth="1.8" />
          <path d="M11 11.5H24.5" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case 'suv':
      return (
        <svg viewBox="0 0 36 24" fill="none" className={className} aria-hidden="true">
          <path d="M4 16V9.5C4 7.8 5.3 6.5 7 6.5H24C25.5 6.5 26.8 7.3 27.6 8.6L30 12.5L32.2 13.5C32.7 13.8 33 14.3 33 14.9V17.5C33 18.3 32.3 19 31.5 19H29.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <path d="M4 16V17.5C4 18.3 4.7 19 5.5 19H6.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <path d="M12.5 19H23.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <circle cx="9.5" cy="18.5" r="3" fill="#0EA5E9" stroke={color} strokeWidth="1.8" />
          <circle cx="26.5" cy="18.5" r="3" fill="#0EA5E9" stroke={color} strokeWidth="1.8" />
          <path d="M8.5 11.5H25.5" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case 'premium':
      return (
        <svg viewBox="0 0 36 24" fill="none" className={className} aria-hidden="true">
          <path d="M4.5 15L8.2 8.5C9 7.2 10.4 6.5 11.9 6.5H23.5C25 6.5 26.4 7.2 27.2 8.5L29.5 12L32 13.2C32.6 13.5 33 14.1 33 14.8V17.5C33 18.3 32.3 19 31.5 19H29.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <path d="M12.5 19H23.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <path d="M4.5 15C3.6 15.2 3 16 3 16.9V17.8C3 18.5 3.5 19 4.2 19H6.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <circle cx="9.5" cy="18.5" r="2.8" fill="#0F172A" stroke={color} strokeWidth="1.8" />
          <circle cx="26.5" cy="18.5" r="2.8" fill="#0F172A" stroke={color} strokeWidth="1.8" />
          <path d="M16 4L18 2L20 4" stroke="#D97706" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'van':
      return (
        <svg viewBox="0 0 36 24" fill="none" className={className} aria-hidden="true">
          <path d="M3.5 17.5V8.5C3.5 6.8 4.8 5.5 6.5 5.5H25C26.7 5.5 28.2 6.5 28.9 8L31.5 13C32.4 13.5 33 14.5 33 15.5V17.5C33 18.3 32.3 19 31.5 19H29.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <path d="M3.5 17.5C3.5 18.3 4.2 19 5 19H6.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <path d="M12.5 19H23.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <circle cx="9.5" cy="18.5" r="2.8" fill="#10B981" stroke={color} strokeWidth="1.8" />
          <circle cx="26.5" cy="18.5" r="2.8" fill="#10B981" stroke={color} strokeWidth="1.8" />
          <path d="M7.5 10.5H26" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 36 24" fill="none" className={className} aria-hidden="true">
          <path d="M4.5 14.8L8.2 8.5C8.9 7.3 10.2 6.5 11.6 6.5H22.8C24.2 6.5 25.5 7.2 26.3 8.4L29 12.2L31.8 13.4C32.5 13.7 33 14.4 33 15.2V17.5C33 18.3 32.3 19 31.5 19H29.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <path d="M4.5 14.8C3.6 15.1 3 15.9 3 16.8V17.8C3 18.5 3.5 19 4.2 19H6.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <path d="M12.5 19H23.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <circle cx="9.5" cy="18.5" r="2.8" fill="#F59E0B" stroke={color} strokeWidth="1.8" />
          <circle cx="26.5" cy="18.5" r="2.8" fill="#F59E0B" stroke={color} strokeWidth="1.8" />
          <path d="M10.5 11.5H24.5" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
  }
};
