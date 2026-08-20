import type { CSSProperties, ReactNode } from 'react';

export function SummaryCard({ title, value, foot, trend, icon, color = '#FF6A00', soft = '#FFF3E8' }: {
  title: string; value: ReactNode; foot: string; trend?: string; icon: ReactNode; color?: string; soft?: string;
}) {
  return (
    <div className="metric-card" style={{ '--metric-color': color, '--metric-soft': soft } as CSSProperties}>
      <div className="metric-card__top"><span>{title}</span><span className="metric-card__icon">{icon}</span></div>
      <div className="metric-card__value">{value}</div>
      <div className="metric-card__foot">{trend ? <span className="metric-card__trend">{trend}</span> : null}<span>{foot}</span></div>
    </div>
  );
}
