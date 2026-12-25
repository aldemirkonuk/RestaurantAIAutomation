/**
 * A write on this page, answered on the button that made it. `run` resolves
 * false when the gateway refused; the reason is said by the caller, in place
 * or in the note bar.
 */
import type { ReactNode } from 'react';
import { ActButton, useAct } from '@/components/mudavym';

export function RcAct({
  run,
  className = 'rc-quiet',
  busyLabel,
  doneLabel,
  failedLabel = 'Not saved',
  disabled,
  children,
}: {
  run: () => Promise<boolean | void> | void;
  className?: string;
  busyLabel?: string;
  doneLabel?: string;
  failedLabel?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const act = useAct(async () => {
    if ((await run()) === false) throw new Error(failedLabel);
  });
  return (
    <ActButton
      tone="none"
      className={className}
      state={act.state}
      busyLabel={busyLabel}
      doneLabel={doneLabel}
      failedLabel={failedLabel}
      disabled={disabled}
      onClick={() => void act.go()}
    >
      {children}
    </ActButton>
  );
}
