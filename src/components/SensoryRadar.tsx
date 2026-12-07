import React from 'react';
import { SENSORY_LIST, SensoryMap } from '../types/domain';

interface SensoryRadarProps {
  sensory: SensoryMap;
  size?: number;
}

export const SensoryRadar: React.FC<SensoryRadarProps> = ({ sensory, size = 188 }) => {
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.34;
  const n = SENSORY_LIST.length;

  const rings = [0.33, 0.66, 1].map(ratio =>
    SENSORY_LIST.map((_, i) => {
      const ang = (i / n) * Math.PI * 2 - Math.PI / 2;
      return `${(cx + Math.cos(ang) * maxR * ratio).toFixed(1)},${(cy + Math.sin(ang) * maxR * ratio).toFixed(1)}`;
    }).join(' ')
  );

  const dataPoints = SENSORY_LIST.map((ax, i) => {
    const val = Math.min(5, Math.max(0.4, Number(sensory[ax.key] ?? 0)));
    const r = (val / 5) * maxR;
    const ang = (i / n) * Math.PI * 2 - Math.PI / 2;
    return `${(cx + Math.cos(ang) * r).toFixed(1)},${(cy + Math.sin(ang) * r).toFixed(1)}`;
  }).join(' ');

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: 'block', margin: '0 auto' }}>
      {rings.map((pts, idx) => (
        <polygon key={idx} points={pts} fill="none" stroke="rgba(140,160,210,0.18)" strokeWidth={1} />
      ))}
      {SENSORY_LIST.map((ax, i) => {
        const ang = (i / n) * Math.PI * 2 - Math.PI / 2;
        const x2 = cx + Math.cos(ang) * maxR;
        const y2 = cy + Math.sin(ang) * maxR;
        const lx = cx + Math.cos(ang) * (maxR + 17);
        const ly = cy + Math.sin(ang) * (maxR + 17) + 4;
        return (
          <g key={ax.key}>
            <line
              x1={cx}
              y1={cy}
              x2={x2.toFixed(1)}
              y2={y2.toFixed(1)}
              stroke="rgba(140,160,210,0.16)"
              strokeWidth={1}
            />
            <text
              x={lx.toFixed(1)}
              y={ly.toFixed(1)}
              textAnchor="middle"
              fill="var(--text-secondary)"
              fontSize="10.5"
            >
              {ax.icon}
              {ax.label.slice(0, 2)}
            </text>
          </g>
        );
      })}
      <polygon points={dataPoints} fill="rgba(56, 226, 199, 0.24)" stroke="#38e2c7" strokeWidth={2} />
    </svg>
  );
};
