import React, { useEffect, useState } from 'react';
import { LogoDisplayMode } from '../types';
import { DEFAULT_BRAND_NAME } from '../utils/appearanceConfig';

interface BrandLogoProps {
  className?: string;
  src?: string;
  alt?: string;
  wide?: boolean;
}

export const DefaultBrandSvg: React.FC<{ className?: string }> = ({ className = 'w-8 h-8' }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <defs>
      <linearGradient
        id="brand-logo-bg"
        x1="6"
        y1="4"
        x2="58"
        y2="60"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor="#2563EB" />
        <stop offset="100%" stopColor="#1E3A8A" />
      </linearGradient>
      <linearGradient
        id="brand-logo-badge"
        x1="38"
        y1="36"
        x2="58"
        y2="56"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor="#22C55E" />
        <stop offset="100%" stopColor="#15803D" />
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#brand-logo-bg)" />
    <rect
      x="3"
      y="3"
      width="58"
      height="58"
      rx="14"
      stroke="#FFFFFF"
      strokeOpacity="0.18"
      strokeWidth="1.5"
    />
    <path
      d="M24 21V17.5C24 15.567 25.567 14 27.5 14H36.5C38.433 14 40 15.567 40 17.5V21"
      stroke="#FFFFFF"
      strokeWidth="3.6"
      strokeLinecap="round"
    />
    <rect x="13" y="21" width="38" height="27" rx="6" fill="#FFFFFF" />
    <path d="M13 31.5H51" stroke="#DBEAFE" strokeWidth="2.5" />
    <rect x="27.5" y="28.5" width="9" height="6" rx="2" fill="#1D4ED8" />
    <circle
      cx="47.5"
      cy="46.5"
      r="11"
      fill="url(#brand-logo-badge)"
      stroke="#1E3A8A"
      strokeWidth="2.5"
    />
    <path
      d="M42.8 46.7L46 49.9L52.6 43.2"
      stroke="#FFFFFF"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const BrandLogo: React.FC<BrandLogoProps> = ({
  className = 'w-8 h-8',
  src,
  alt = DEFAULT_BRAND_NAME,
  wide = false,
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={
          wide
            ? `shrink-0 object-contain object-left ${className}`
            : `shrink-0 rounded-lg object-contain ${className}`
        }
      />
    );
  }

  return <DefaultBrandSvg className={wide ? 'w-8 h-8' : className} />;
};

interface BrandLockupProps {
  brandName: string;
  brandLogoUrl?: string;
  brandIconUrl?: string;
  logoDisplayMode?: LogoDisplayMode;
  size?: 'sidebar' | 'login';
}

export const BrandLockup: React.FC<BrandLockupProps> = ({
  brandName,
  brandLogoUrl,
  brandIconUrl,
  logoDisplayMode = 'icon_and_text',
  size = 'sidebar',
}) => {
  const displayName = brandName.trim() || DEFAULT_BRAND_NAME;
  const effectiveLogo = brandLogoUrl || brandIconUrl || '';

  if (logoDisplayMode === 'logo_only' && brandLogoUrl) {
    return (
      <div className="flex items-center min-w-0">
        <BrandLogo
          src={brandLogoUrl}
          alt={displayName}
          wide
          className={size === 'login' ? 'h-11 max-w-[240px]' : 'h-9 max-w-[180px]'}
        />
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <BrandLogo
        src={effectiveLogo}
        alt={displayName}
        className={size === 'login' ? 'w-10 h-10' : 'w-8 h-8'}
      />
      <span
        className={
          size === 'login'
            ? 'text-base font-bold tracking-tight text-[#0F172A] truncate'
            : 'text-[15px] font-bold tracking-tight text-[#0F172A] truncate whitespace-nowrap'
        }
        title={displayName}
      >
        {displayName}
      </span>
    </div>
  );
};
