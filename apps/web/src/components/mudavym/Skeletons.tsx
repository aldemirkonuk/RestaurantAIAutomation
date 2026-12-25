/**
 * What a page shows while its answer is on the way: the shape of the answer,
 * at the size of the answer, so nothing jumps when it lands. Give each one the
 * row count and heights the real list has.
 *
 * `Arriving` does the handover: skeleton, then content fading in over the same
 * place. It never decides what is true; an unread register still says so in
 * its own words (ADR 0020).
 */
import type { CSSProperties, ReactNode } from 'react';
import './house-page-loader.css';
import './skeletons.css';

const WIDTHS = [62, 48, 70, 40, 56, 66, 44, 52];
const many = (n: number) => Array.from({ length: Math.max(0, n) }, (_, i) => i);

export function SkeletonHead() {
  return (
    <div className="mdv-sk__head">
      <div className="mdv-skel__line mdv-sk__title" />
      <div className="mdv-skel__line mdv-skel__line--narrow" />
    </div>
  );
}

export function SkeletonRows({ rows = 5, rowHeight }: { rows?: number; rowHeight?: number }) {
  return (
    <div className="mdv-sk__rows" style={rowHeight ? ({ '--sk-row': `${rowHeight}px` } as CSSProperties) : undefined}>
      {many(rows).map((i) => (
        <div key={i} className="mdv-sk__row">
          <div className="mdv-skel__line" style={{ width: `${WIDTHS[i % WIDTHS.length]}%` }} />
          <div className="mdv-skel__line" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonCards({ cards = 4, height }: { cards?: number; height?: number }) {
  return (
    <div className="mdv-sk__cards">
      {many(cards).map((i) => (
        <div key={i} className="mdv-skel__block mdv-sk__card" style={height ? { height } : undefined} />
      ))}
    </div>
  );
}

export function SkeletonChart({ bars = 12, height }: { bars?: number; height?: number }) {
  return (
    <div className="mdv-sk__chart" style={height ? ({ '--sk-chart': `${height}px` } as CSSProperties) : undefined}>
      {many(bars).map((i) => (
        <i key={i} style={{ height: `${WIDTHS[(i * 3) % WIDTHS.length]}%` }} />
      ))}
    </div>
  );
}

/** A page whose shape is not known yet: a head, a row of figures, a list. */
export function RoomSkeleton() {
  return (
    <div className="mdv-sk" aria-hidden="true">
      <SkeletonHead />
      <SkeletonCards />
      <SkeletonRows />
    </div>
  );
}

export interface ArrivingProps {
  ready: boolean;
  /** One or more of the skeletons above. */
  shape: ReactNode;
  /** What a screen reader hears while it waits. */
  label?: string;
  children: ReactNode;
}

export function Arriving({ ready, shape, label = 'Reading…', children }: ArrivingProps) {
  if (ready) return <div className="mdv-handed">{children}</div>;
  return (
    <div className="mdv-arriving" aria-busy="true">
      <span className="sr-only" role="status">
        {label}
      </span>
      <div className="mdv-sk" aria-hidden="true">
        {shape}
      </div>
    </div>
  );
}
