/**
 * One button of this page whose request answers where it was pressed. The page
 * puts the reason of a refusal in its own words; the button only says that the
 * act was refused.
 */
import type { ButtonHTMLAttributes } from 'react';
import { ActButton, useAct } from '@/components/mudavym';

export interface ActProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> {
  /** Throws, or answers `false`, when the act did not happen. */
  run: () => unknown;
  /** The word beside the tick. */
  done: string;
}

/** A desk answers `false` for a refusal it has already put into words. */
export async function mustHold(answer: unknown): Promise<void> {
  if ((await answer) === false) throw new Error('refused');
}

/** A register's own re-read, as an act: a read that failed again is a refusal. */
export async function readAgain(refetch: () => unknown): Promise<void> {
  const read = (await refetch()) as { isError?: boolean } | undefined;
  if (read?.isError) throw new Error('refused');
}

export function Act({ run, done, className = 'rp-mini rp-ink rp-focus', children, ...rest }: ActProps) {
  const act = useAct(run);
  return (
    <ActButton {...rest} tone="none" className={className} state={act.state} doneLabel={done} onClick={() => void act.go()}>
      {children}
    </ActButton>
  );
}
