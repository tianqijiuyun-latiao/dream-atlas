import React from 'react';
import { StreakIconKind } from '../core/streak';

interface StreakBadgeIconProps {
  kind: StreakIconKind;
  size?: number;
  glow?: boolean;
  className?: string;
}

export const StreakBadgeIcon: React.FC<StreakBadgeIconProps> = ({
  kind,
  size = 20,
  glow = true,
  className = ''
}) => {
  const glowCls = glow ? `streak-svg-glow ${kind === 'saturn' || kind === 'pulsar' || kind === 'fullmoon' ? 'is-orbit' : ''}` : '';

  if (kind === 'crescent') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`${glowCls} ${className}`}>
        <path
          d="M15.8 4.6A7.6 7.6 0 1 0 19.4 16.2 6.2 6.2 0 0 1 15.8 4.6Z"
          fill="#7e94ff"
          stroke="#c7d2fe"
          strokeWidth="1.2"
        />
        <circle cx="17.5" cy="7" r="1.2" fill="#38e2c7" />
      </svg>
    );
  }

  if (kind === 'constellation') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`${glowCls} ${className}`}>
        <path
          d="M4.5 15.5L9.5 10.5L14.5 13L19.5 6.5"
          stroke="#38e2c7"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeDasharray="2 1.5"
        />
        <circle cx="4.5" cy="15.5" r="1.8" fill="#7e94ff" />
        <circle cx="9.5" cy="10.5" r="2.1" fill="#38e2c7" />
        <circle cx="14.5" cy="13" r="1.7" fill="#b08eff" />
        <circle cx="19.5" cy="6.5" r="2.2" fill="#f5b971" />
      </svg>
    );
  }

  if (kind === 'saturn') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`${glowCls} ${className}`}>
        <defs>
          <linearGradient id="saturnBody" x1="6" y1="6" x2="18" y2="18" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#7e94ff" />
            <stop offset="55%" stopColor="#b08eff" />
            <stop offset="100%" stopColor="#38e2c7" />
          </linearGradient>
        </defs>
        <ellipse
          cx="12"
          cy="12"
          rx="9.8"
          ry="3.6"
          transform="rotate(-24 12 12)"
          stroke="#f5b971"
          strokeWidth="1.4"
          strokeOpacity="0.85"
        />
        <circle cx="12" cy="12" r="5.3" fill="url(#saturnBody)" stroke="#eef2ff" strokeWidth="0.9" />
        <path
          d="M4.3 15.4C7.2 14.5 16.8 10.2 19.7 8.6"
          stroke="#fde68a"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="18.6" cy="5.2" r="1.1" fill="#38e2c7" />
      </svg>
    );
  }

  if (kind === 'pulsar') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`${glowCls} ${className}`}>
        <circle cx="12" cy="12" r="8.5" stroke="#b08eff" strokeWidth="1.1" strokeDasharray="3 2" />
        <path
          d="M12 2.5L13.9 9.6L21 12L13.9 14.4L12 21.5L10.1 14.4L3 12L10.1 9.6Z"
          fill="#38e2c7"
          fillOpacity="0.88"
          stroke="#eef2ff"
          strokeWidth="0.9"
        />
        <circle cx="12" cy="12" r="2.2" fill="#f5b971" />
      </svg>
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`${glowCls} ${className}`}>
      <circle cx="12" cy="12" r="9.5" stroke="#f5b971" strokeWidth="1.2" strokeDasharray="2.5 2" />
      <circle cx="12" cy="12" r="6.5" fill="#f5b971" fillOpacity="0.24" stroke="#fde68a" strokeWidth="1.4" />
      <circle cx="10" cy="10" r="1.4" fill="#fde68a" fillOpacity="0.7" />
      <circle cx="14.2" cy="13.8" r="1.1" fill="#38e2c7" />
    </svg>
  );
};
