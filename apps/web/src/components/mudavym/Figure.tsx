/**
 * A figure that says when it changed. The new value stands in the page, exact,
 * from the first frame; the old one leaves the way the new one comes (up for
 * more, down for less). No number that was never true is ever drawn, which is
 * why it does not count through the values between.
 *
 * `value: null` is "not read": it shows `empty` and turns nothing.
 */
import { useRef } from 'react';

export interface FigureProps {
  value: number | null;
  format?: (n: number) => string;
  /** Shown for null. Default an em dash. */
  empty?: string;
  className?: string;
}

export function Figure({ value, format = String, empty = '—', className }: FigureProps) {
  const shown = useRef(value);
  const turned = useRef<{ was: string; way: 'up' | 'down'; n: number } | null>(null);
  if (shown.current !== value) {
    const before = shown.current;
    shown.current = value;
    turned.current =
      before === null || value === null || format(before) === format(value)
        ? null
        : { was: format(before), way: value > before ? 'up' : 'down', n: (turned.current?.n ?? 0) + 1 };
  }
  const t = turned.current;
  return (
    <span className={`mdv-figure${className ? ` ${className}` : ''}`} data-turn={t?.way}>
      <span key={t?.n ?? 0} className="mdv-figure__now">
        {value === null ? empty : format(value)}
      </span>
      {t ? <span key={`was-${t.n}`} className="mdv-figure__was" aria-hidden="true" data-was={t.was} /> : null}
    </span>
  );
}
