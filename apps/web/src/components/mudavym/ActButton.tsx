/**
 * A button that answers where it was pressed: busy, done (a tick drawn once)
 * or refused (one short shake, and the label is back so it can be tried again).
 * Its width never changes. Pair it with `useAct`.
 *
 * It says only that the act answered; what did not happen is the caller's to
 * put into words next to it.
 */
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { ActGlyph, type ActState } from './ActGlyph';

export interface ActButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  state: ActState;
  /** The word beside the tick, "Saved". Read out as well. */
  doneLabel?: string;
  busyLabel?: string;
  /** Read out on a refusal. */
  failedLabel?: string;
  /** `seal` is the filled one. A page's own classes go in `className`. */
  tone?: 'seal' | 'plain' | 'none';
}

const TONE = { seal: 'mdv-btn mdv-btn--seal mdv-press mdv-press--lift', plain: 'mdv-btn mdv-press', none: '' } as const;

export const ActButton = forwardRef<HTMLButtonElement, ActButtonProps>(function ActButton(
  { state, doneLabel = 'Done', busyLabel = '', failedLabel = 'That did not go through', tone = 'plain', className, children, onClick, type = 'button', ...rest },
  ref,
) {
  const busy = state === 'busy';
  return (
    <>
      <button
        ref={ref}
        type={type}
        {...rest}
        className={`mdv-act ${TONE[tone]}${className ? ` ${className}` : ''}`}
        data-state={state}
        aria-busy={busy || undefined}
        onClick={(e) => {
          if (busy) e.preventDefault();
          else onClick?.(e);
        }}
      >
        <span className="mdv-act__label">{children}</span>
        <span className="mdv-act__said mdv-act__said--busy" aria-hidden="true">
          {busy ? <ActGlyph state="busy" /> : null}
          {busy ? busyLabel : null}
        </span>
        <span className="mdv-act__said mdv-act__said--done" aria-hidden="true">
          <span className="mdv-act__slot">{state === 'done' ? <ActGlyph state="done" /> : null}</span>
          {doneLabel}
        </span>
      </button>
      {doneLabel || failedLabel ? (
        <span className="sr-only" role="status">
          {state === 'done' ? doneLabel : state === 'failed' ? failedLabel : ''}
        </span>
      ) : null}
    </>
  );
});

export default ActButton;
