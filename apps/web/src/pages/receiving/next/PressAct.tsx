/**
 * One button that owns one act: `ActButton` and `useAct` together, for the
 * common case where the words about a refusal are already on the page.
 *
 * `onAct` returns the request's promise. It must reject when the act did not
 * happen; a value handed back at once would draw a tick for nothing.
 * `disabled` never applies to the button that is itself out: it stays where
 * the focus is and ignores a second press.
 */
import { ActButton, type ActButtonProps } from '@/components/mudavym/ActButton';
import { useAct } from '@/components/mudavym/useAct';

export interface PressActProps extends Omit<ActButtonProps, 'state' | 'onClick'> {
  onAct: () => unknown;
}

export function PressAct({ onAct, disabled, tone = 'none', ...rest }: PressActProps) {
  const act = useAct(onAct);
  return (
    <ActButton
      {...rest}
      tone={tone}
      state={act.state}
      disabled={disabled && act.state !== 'busy'}
      onClick={() => void act.go()}
    />
  );
}
