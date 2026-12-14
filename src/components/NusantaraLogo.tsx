import React from 'react';
import {
  DEFAULT_NMSA_LOGO_URL,
  handleCorporateImageError,
  normalizeCorporateImageUrl,
} from '../utils';

interface LogoProps {
  className?: string;
  imgClassName?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  companyName?: string;
  logoUrl?: string;
}

export const VOUCHER_LOGO_IMG_CLASS =
  'h-32 w-auto max-w-[380px] -mt-2.5 -mb-2 shrink-0 object-contain object-left';

export const NusantaraLogo: React.FC<LogoProps> = ({ 
  className = '', 
  imgClassName,
  size = 'md', 
  companyName,
  logoUrl: customLogoUrl 
}) => {
  const dimensions = {
    xs: 'h-8 w-auto max-w-[110px]',
    sm: 'h-12 w-auto max-w-[150px]',
    md: 'h-20 w-auto max-w-[240px]',
    lg: 'h-28 w-auto max-w-[320px]',
    xl: 'h-36 w-auto max-w-[360px]',
    '2xl': 'h-44 w-auto max-w-[420px]',
  };

  const dimClass = imgClassName || dimensions[size] || dimensions.md;

  const normalizedCustom = normalizeCorporateImageUrl(customLogoUrl);
  const effectiveLogoUrl = normalizedCustom || DEFAULT_NMSA_LOGO_URL;

  return (
    <div className={`flex items-center shrink-0 select-none ${className}`}>
      <img
        src={effectiveLogoUrl}
        alt={companyName || 'PT Nusantara Mineral Sukses Abadi'}
        className={`company-logo-img ${dimClass} object-contain object-left shrink-0`}
        style={{ imageRendering: '-webkit-optimize-contrast' }}
        referrerPolicy="no-referrer"
        onError={(e) => handleCorporateImageError(e.currentTarget, DEFAULT_NMSA_LOGO_URL)}
      />
    </div>
  );
};

