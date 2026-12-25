/** The three marks of an act: an arc while a request is out, a tick drawn once, a bar for a refusal. */
export type ActState = 'idle' | 'busy' | 'done' | 'failed';

export function ActGlyph({ state, size = 16 }: { state: Exclude<ActState, 'idle'>; size?: number }) {
  return (
    <svg
      className="mdv-glyph"
      data-glyph={state}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      {state === 'busy' ? <path className="mdv-glyph__arc" d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5" /> : null}
      {state === 'done' ? <path className="mdv-drawn" pathLength={1} d="m3.5 8.5 3 3 6-7" /> : null}
      {state === 'failed' ? <path d="M8 3.5v5.5M8 12.4v.1" /> : null}
    </svg>
  );
}
