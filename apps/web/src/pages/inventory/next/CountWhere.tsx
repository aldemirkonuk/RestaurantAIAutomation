/**
 * "Count" asks one thing: which shelf. Every choice opens the same sealed
 * count sheet (CountMany) with just that shelf's goods.
 */
import { Sheet } from '@/components/mudavym';
import { fmtCount, type InvRow } from './useInventoryNextData';

export interface CountChoice {
  key: string;
  label: string;
  rows: InvRow[];
  /** The rest of "Count …" in the sheet's own title. */
  what: string;
}

export default function CountWhere({
  choices,
  zonesUnread,
  onPick,
  onClose,
}: {
  choices: CountChoice[];
  zonesUnread: boolean;
  onPick: (choice: CountChoice) => void;
  onClose: () => void;
}) {
  return (
    <Sheet open onClose={onClose} label="Choose what to count" title="What are you counting?" bodyClassName="iv-sheet-body">
      <ul className="iv-picks" data-testid="count-where">
        {choices.map((c) => (
          <li key={c.key}>
            <button type="button" className="iv-pick iv-focus" disabled={c.rows.length === 0} onClick={() => onPick(c)}>
              <span>{c.label}</span>
              <span className="iv-num">{fmtCount(c.rows.length)}</span>
            </button>
          </li>
        ))}
      </ul>
      {zonesUnread ? (
        <p className="iv-note" role="status">
          The shelves could not be read, so only whole lists are offered.
        </p>
      ) : null}
    </Sheet>
  );
}
