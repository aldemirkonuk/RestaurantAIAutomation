/**
 * A menu button whose request answers on itself: busy, done once the server
 * said so, or refused. The words for a refusal stay beside it, where the page
 * already says them. `busy` and `failed` are the caller's own read of the
 * request; the button only shows them when it was the one pressed, so a row of
 * buttons sharing one request does not light up together.
 */
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type Ref } from 'react';
import { ActButton } from '@/components/mudavym';

const DONE_MS = 1600;

export interface MenuActProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  busy: boolean;
  failed?: boolean;
  /** The word beside the tick. */
  done?: string;
  buttonRef?: Ref<HTMLButtonElement>;
}

export function MenuAct({ busy, failed = false, done = 'Done', disabled, className = 'cl-btn cl-focus', onClick, buttonRef, ...rest }: MenuActProps) {
  const mine = useRef(false);
  const [settled, setSettled] = useState<'idle' | 'done' | 'failed'>('idle');
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !busy && mine.current) {
      mine.current = false;
      setSettled(failed ? 'failed' : 'done');
    }
    was.current = busy;
  }, [busy, failed]);
  useEffect(() => {
    if (settled !== 'done') return;
    const t = setTimeout(() => setSettled('idle'), DONE_MS);
    return () => clearTimeout(t);
  }, [settled]);
  const waiting = busy && mine.current;
  return (
    <ActButton
      {...rest}
      ref={buttonRef}
      tone="none"
      className={className}
      state={waiting ? 'busy' : settled}
      doneLabel={done}
      disabled={disabled || (busy && !waiting)}
      onClick={(e) => {
        mine.current = true;
        setSettled('idle');
        onClick?.(e);
      }}
    />
  );
}
