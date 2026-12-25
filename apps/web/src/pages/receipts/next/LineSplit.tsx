/**
 * SPLIT INTO GOODS (r111 invoices-r111-g5, web half).
 *
 * A "Mixed case ×1 180.00" paper line can hold 6 Malbec and 6 Chardonnay. The
 * matcher pairs one paper line with one order line, so before a split one good
 * took all 12 bottles at the line's price and the other's order line read as
 * not invoiced. The split names each good's order line and its bottles; the
 * gateway shares the line's money to the cent by bottles (largest remainder),
 * or takes the paper's own per-part prices when every part has one.
 *
 * The paper line stays as printed (ADR 0104): the parts sit UNDER it, and the
 * line's own pairing is hidden while it is split, because every reader reads
 * the parts in its place.
 *
 * MOTION (MOTIONS.md `rc-split-part`, ADR 0112): none. Each part row is a
 * fixed 44 px; adding one grows the card by exactly that, with no height
 * tween, no fade and no exit on removal. Reduced motion has nothing to stop.
 */
import { ActButton } from '../../../components/mudavym/ActButton';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  documentsApi,
  type LinePart,
  type ProcurementDocumentLine,
  type SplitChoice,
} from '../../../services/api/documents';
import { EM, fmtMoney, sentence, serverMessage } from './rc2-format';

/** The fixed height of one part row, editor or saved. */
export const PART_ROW_PX = 44;
/** The gateway's own cap (`line-parts.controller.ts` MAX_PARTS). */
const MAX_PARTS = 24;
/** Counted in these, a line is not a case of bottles (`line-parts.ts` OPAQUE_UOMS). */
const OPAQUE_UOMS = new Set(['keg', 'liter']);

/** A line may be split when it holds a whole number of at least two bottles. */
export function splittable(line: Pick<ProcurementDocumentLine, 'qty_bottles' | 'uom'>): boolean {
  const n = Number(line.qty_bottles);
  if (!Number.isInteger(n) || n < 2) return false;
  return !OPAQUE_UOMS.has(String(line.uom ?? '').toLowerCase());
}

interface Draft {
  key: number;
  orderLineId: string;
  qty: string;
  printed: string;
}

/** Bottles the drafts hold so far; a row that is not a whole count of at least one adds nothing. */
export function placedBottles(rows: Array<{ qty: string }>): number {
  let sum = 0;
  for (const r of rows) {
    const n = Number(r.qty);
    if (r.qty.trim() !== '' && Number.isInteger(n) && n >= 1) sum += n;
  }
  return sum;
}

/** Save is offered only when every part names an order line and holds whole bottles, and they hold exactly the line's. */
export function canSaveSplit(rows: Array<{ orderLineId: string; qty: string }>, lineBottles: number): boolean {
  if (rows.length < 2) return false;
  for (const r of rows) {
    const n = Number(r.qty);
    if (!r.orderLineId || r.qty.trim() === '' || !Number.isInteger(n) || n < 1) return false;
  }
  return placedBottles(rows) === lineBottles;
}

function choiceName(c: SplitChoice | undefined): string {
  if (!c) return 'an order line this card could not name';
  const name = c.name ?? 'the order does not name the item';
  return c.vintage ? `${name} ${c.vintage}` : name;
}

const rowStyle = {
  height: PART_ROW_PX,
  boxSizing: 'border-box' as const,
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  borderTop: '1px dashed var(--paper-2, #EAE4D8)',
  fontSize: 12,
};

/**
 * The slot under one paper line: its saved parts, or the editor that makes
 * them. Rendered as one table row spanning the line's columns.
 */
export function LineSplitRow({
  docId,
  line,
  currency,
  parts,
  editing,
  canEdit,
  choices,
  choicesError,
  onClose,
  onSaved,
}: {
  docId: string;
  line: ProcurementDocumentLine;
  currency: string | null | undefined;
  parts: LinePart[];
  editing: boolean;
  canEdit: boolean;
  choices: SplitChoice[] | undefined;
  choicesError: unknown;
  onClose: () => void;
  onSaved: () => void;
}) {
  const lineBottles = Number(line.qty_bottles);
  const [nextKey, setNextKey] = useState(3);
  const [rows, setRows] = useState<Draft[]>([
    { key: 1, orderLineId: '', qty: '', printed: '' },
    { key: 2, orderLineId: '', qty: '', printed: '' },
  ]);
  const [error, setError] = useState<string | null>(null);
  const byId = new Map((choices ?? []).map((c) => [c.orderLineId, c]));

  const save = useMutation({
    mutationFn: (body: Parameters<typeof documentsApi.setLineParts>[2]) =>
      documentsApi.setLineParts(docId, line.id, body),
    onSuccess: () => {
      setError(null);
      onSaved();
    },
    // The gateway's sentence, verbatim: the sum guard, another house's order
    // line (404), an order line already met (409) each say their own words.
    onError: (e) => setError(sentence(serverMessage(e, 'The split did not save. Nothing was split.'))),
  });

  const set = (key: number, patch: Partial<Draft>) =>
    setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const placed = placedBottles(rows);
  const ready = canSaveSplit(rows, lineBottles);

  const submit = () =>
    save.mutate(
      rows.map((r) => ({
        orderLineId: r.orderLineId,
        inventoryId: byId.get(r.orderLineId)?.inventoryId ?? null,
        qtyBottles: Number(r.qty),
        printedAmount: r.printed.trim() === '' ? null : r.printed.trim(),
      })),
    );

  return (
    <tr role="row" data-split-of={line.line_no}>
      <td role="cell" colSpan={5} style={{ padding: '0 6px 6px 18px' }}>
        {parts.length > 0 && !editing && (
          <div role="list" aria-label={`Line ${line.line_no}, split into goods`}>
            {parts.map((p) => (
              <div key={p.partNo} role="listitem" data-part-row style={rowStyle}>
                <span style={{ color: 'var(--ink-4, #665D50)', minWidth: 72 }}>
                  {p.qtyBottles} bottle{p.qtyBottles === 1 ? '' : 's'}
                </span>
                <span style={{ flex: 1, color: 'var(--ink-1, #211C16)' }}>
                  {p.orderLineId ? choiceName(byId.get(p.orderLineId)) : 'no order line named'}
                </span>
                <span style={{ color: 'var(--ink-1, #211C16)' }}>
                  {p.amount == null ? EM : fmtMoney(Number(p.amount), currency)}
                  <span style={{ color: 'var(--ink-4, #665D50)' }}>
                    {p.amountSource === 'printed'
                      ? ' · as printed'
                      : p.amountSource === 'shared'
                        ? ' · shared by bottles'
                        : ' · the line prints no total'}
                  </span>
                </span>
              </div>
            ))}
            {canEdit && (
              <ActButton className="bk-link"
                tone="none"
                state={save.isPending ? 'busy' : error ? 'failed' : 'idle'}
                doneLabel=""
                failedLabel=""
                onClick={() => save.mutate([])}
                aria-label={`Undo the split of line ${line.line_no}`}
                style={{ marginTop: 4 }}
              >
                Undo split
              </ActButton>
            )}
          </div>
        )}
        {editing && (
          <div role="group" aria-label={`Split line ${line.line_no} into goods`}>
            {choicesError ? (
              <p role="alert" style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: '6px 0' }}>
                {sentence(serverMessage(choicesError, "This paper's order lines could not be read"))} Nothing can be
                split until they are.
              </p>
            ) : choices === undefined ? (
              <p style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', margin: '6px 0' }}>Reading the order lines…</p>
            ) : choices.length < 2 ? (
              <p style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '6px 0' }}>
                {choices.length === 0 ? 'No order is linked to this paper' : 'Only one order line is linked to this paper'}, so
                there are not two order lines to split into. Link the orders this case filled first.
              </p>
            ) : (
              <>
                {rows.map((r, i) => (
                  <div key={r.key} data-part-row style={rowStyle}>
                    <select className="bk-field"
                      aria-label={`Good of part ${i + 1}`}
                      value={r.orderLineId}
                      onChange={(e) => set(r.key, { orderLineId: e.target.value })}
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      <option value="">Choose the order line</option>
                      {choices.map((c) => (
                        <option key={c.orderLineId} value={c.orderLineId}>
                          {choiceName(c)}
                          {c.bottles == null ? '' : ` · ${c.bottles} ordered`}
                        </option>
                      ))}
                    </select>
                    <input className="bk-field"
                      aria-label={`Bottles of part ${i + 1}`}
                      inputMode="numeric"
                      value={r.qty}
                      onChange={(e) => set(r.key, { qty: e.target.value })}
                      style={{ width: 52, textAlign: 'right' }}
                    />
                    <input className="bk-field"
                      aria-label={`Price on the paper for part ${i + 1}, if it prints one`}
                      placeholder="price on paper"
                      inputMode="decimal"
                      value={r.printed}
                      onChange={(e) => set(r.key, { printed: e.target.value })}
                      style={{ width: 92, textAlign: 'right' }}
                    />
                    {rows.length > 2 && (
                      <button className="bk-link"
                        type="button"
                        onClick={() => setRows((cur) => cur.filter((x) => x.key !== r.key))}
                        aria-label={`Remove part ${i + 1}`}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
                <div style={{ ...rowStyle, borderTop: 'none' }}>
                  <span role="status" style={{ color: 'var(--ink-2, #4F473C)', flex: 1 }}>
                    {placed} of {lineBottles} bottles placed
                  </span>
                  {rows.length < Math.min(MAX_PARTS, lineBottles) && (
                    <button className="bk-link"
                      type="button"
                      onClick={() => {
                        setRows((cur) => [...cur, { key: nextKey, orderLineId: '', qty: '', printed: '' }]);
                        setNextKey((k) => k + 1);
                      }}
                    >
                      Add a good
                    </button>
                  )}
                  <button className="bk-link" type="button" onClick={onClose} >
                    Cancel
                  </button>
                  <ActButton className="bk-btn"
                    tone="none"
                    state={save.isPending ? 'busy' : error ? 'failed' : 'idle'}
                    doneLabel=""
                    failedLabel=""
                    onClick={submit}
                    disabled={!ready}
                  >
                    Save the split
                  </ActButton>
                </div>
              </>
            )}
          </div>
        )}
        {error && (
          <p role="alert" style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: '4px 0 0' }}>
            {error}
          </p>
        )}
      </td>
    </tr>
  );
}
