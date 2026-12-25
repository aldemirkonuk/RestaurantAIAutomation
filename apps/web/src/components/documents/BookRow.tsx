import { useId, type ReactNode } from 'react';

/**
 * One line that opens: a name, what it says in a word or a figure, and the rest
 * under it only when asked. Its height is the same before and after the answer.
 */
export function BookRow({
  name,
  sub,
  figure,
  tone,
  open,
  onToggle,
  children,
}: {
  name: string;
  sub?: ReactNode;
  figure?: ReactNode;
  tone?: 'wrong' | 'ok';
  open?: boolean;
  /** Left out when there is nothing under the line: it is then a line, not a button. */
  onToggle?: () => void;
  children?: ReactNode;
}) {
  const id = useId();
  const words = (
    <>
      <span className="bk-main">
        <span className="bk-name">{name}</span>
        {sub ? <span className="bk-sub">{sub}</span> : null}
      </span>
      {figure ? <span className="bk-end bk-chip" data-tone={tone}>{figure}</span> : null}
    </>
  );
  if (!onToggle) return <div className="bk-row bk-row--still">{words}</div>;
  return (
    <>
      <button type="button" className="bk-row" aria-expanded={!!open} aria-controls={open ? id : undefined} onClick={onToggle}>
        {words}
        <span className="bk-chevron" aria-hidden="true" />
      </button>
      {open && (
        <div id={id} className="bk-body">
          {children}
        </div>
      )}
    </>
  );
}
