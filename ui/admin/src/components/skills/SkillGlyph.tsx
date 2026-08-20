import type { CSSProperties, ReactNode } from 'react';

const svgProps = {
  viewBox: '0 0 24 24',
  width: 24,
  height: 24,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

const glyphs: Record<string, ReactNode> = {
  'product-intelligence': (
    <svg {...svgProps}>
      <path d="M4.75 7.4 12 3.25l7.25 4.15v9.2L12 20.75 4.75 16.6Z" />
      <path d="M4.75 7.4 12 11.6l7.25-4.2M12 11.6v9.15" />
      <path d="m8.1 6.2 7.3 4.2" opacity=".45" />
    </svg>
  ),
  'official-data-sync': (
    <svg {...svgProps}>
      <ellipse cx="12" cy="6" rx="6.4" ry="2.75" />
      <path d="M5.6 6v4.4c0 1.5 2.85 2.75 6.4 2.75 1.1 0 2.14-.12 3.05-.35" />
      <path d="M5.6 10.4v4.2c0 1.5 2.85 2.75 6.4 2.75" />
      <path d="M15.55 15.65h3.2v-3.2M18.55 15.4a4.5 4.5 0 0 1-7.45 3.35" />
    </svg>
  ),
  'content-publishing': (
    <svg {...svgProps}>
      <path d="M4.25 4.5h9.2a2 2 0 0 1 2 2v3.1" />
      <path d="M6.4 8h5.1M6.4 11h3.8M6.4 14h2.2" opacity=".55" />
      <path d="m11 14.45 8.75-3.7-3.7 8.75-1.2-3.85Z" />
      <path d="m14.85 15.65 4.9-4.9" />
    </svg>
  ),
  'support-assistant': (
    <svg {...svgProps}>
      <path d="M5.1 5.1h13.8a2 2 0 0 1 2 2v8.1a2 2 0 0 1-2 2h-7.1l-4.7 3v-3H5.1a2 2 0 0 1-2-2V7.1a2 2 0 0 1 2-2Z" />
      <path d="M7.2 10.95h.01M12 10.95h.01M16.8 10.95h.01" strokeWidth="2.3" />
    </svg>
  ),
  'task-scheduler': (
    <svg {...svgProps}>
      <circle cx="12" cy="12" r="8.25" />
      <path d="M12 7.4v4.95l3.15 1.85" />
      <path d="M7.3 3.9 5.4 2.8M16.7 3.9l1.9-1.1" opacity=".55" />
    </svg>
  ),
};

const palettes: Record<string, { color: string; soft: string }> = {
  'product-intelligence': { color: '#E85D00', soft: '#FFF1E6' },
  'official-data-sync': { color: '#1677FF', soft: '#EAF3FF' },
  'content-publishing': { color: '#F05A28', soft: '#FFF0EA' },
  'support-assistant': { color: '#7C3AED', soft: '#F2EDFF' },
  'task-scheduler': { color: '#0F9F6E', soft: '#E9F8F2' },
};

export function SkillGlyph({ skillId }: { skillId: string }) {
  const palette = palettes[skillId] || { color: '#FF6A00', soft: '#FFF3E8' };
  const style = {
    '--skill-icon-color': palette.color,
    '--skill-icon-soft': palette.soft,
  } as CSSProperties;

  return (
    <span className="skill-card__icon" style={style} aria-label={`${skillId} 图标`}>
      {glyphs[skillId] || (
        <svg {...svgProps}>
          <path d="M12 3.5 14 9l5.5 2-5.5 2-2 5.5-2-5.5-5.5-2L10 9Z" />
        </svg>
      )}
    </span>
  );
}
