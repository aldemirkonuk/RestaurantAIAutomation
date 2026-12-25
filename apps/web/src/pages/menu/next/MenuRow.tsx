/**
 * One line of the current menu: its name and prices to read down, and
 * everything else about it (what the menu prints, the till, its actions) in
 * the row it opens.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { MenuLine } from '../../../services/api/menus';
import { Collapse } from '@/components/mudavym/Collapse';
import { formatMoney } from '@/lib/currency';
import { housePriceHint } from '@/lib/house-number';
import { isKitchenLine } from '../../../lib/firstProof';
import { PrintedSizes } from './PrintedSizes';
import { optionsBeside } from './printed-options-words';
import { lineStatusWords } from './menu-line-status';
import { CorrectBox, CorrectNote, correctDraftOf, planCorrection, type CorrectDraft } from './MenuLineCorrect';
import { MenuAct } from './MenuAct';

export interface PriceColumns {
  glass: boolean
  bottle: boolean
  /** The bottle column's word: a dish has a price, not a bottle. */
  bottleWord: string
}

export function priceColumns(lines: Array<Pick<MenuLine, 'by_glass_price' | 'bottle_price'>>, kitchen: boolean): PriceColumns {
  const glass = lines.some((l) => l.by_glass_price !== null && l.by_glass_price !== undefined);
  const bottle = lines.some((l) => l.bottle_price !== null && l.bottle_price !== undefined);
  return { glass, bottle: bottle || !glass, bottleWord: glass || (bottle && !kitchen) ? 'Bottle' : 'Price' };
}

/** What a line's answer said, under the line it is about. */
export interface LineNote { testId: string; tone: 'alert' | 'said'; text: string }

/** Where a line's marks come from, said plainly: a scan's marks were read, a file's were typed in the file. */
function marksNote(source: string | undefined): string {
  return source === 'scan' ? 'as read from the scan, check them on the menu' : 'as printed on the menu';
}

/**
 * Whether a line on the current menu is a dish (a kitchen line): the gateway's
 * own word when it sends one (menu-line-view.ts isKitchenLine), else the same
 * test here. A kitchen line stays on the menu and is carried nowhere (#1085);
 * the page sets it apart from the drinks instead of listing a dessert among
 * the wines (menu walk 2026-11-11).
 */
export function isKitchenMenuLine(line: MenuLine): boolean {
  if (typeof line.kitchen_line === 'boolean') return line.kitchen_line;
  return isKitchenLine({
    category: line.category,
    rawText: null,
    name: line.name,
    producer: line.producer,
    vintage: line.vintage,
    region: line.region,
    grapeVariety: line.grape_variety,
  });
}

/** The line prints a price of its own: a glass, a bottle or a size. */
function printsPrice(line: MenuLine): boolean {
  return line.by_glass_price != null || line.bottle_price != null || !!line.printed_sizes?.length;
}

/** The line prints no price, or one of its prices was left blank. */
export function needsPrice(line: MenuLine): boolean {
  return !!line.price_flag || !printsPrice(line);
}

/** The reader was not sure of the line and nobody has looked since. */
export function needsLook(line: MenuLine): boolean {
  return line.status === 'in_review' || (line.status === 'flagged' && !lineStatusWords(line).sealed && line.flag_reason !== 'past_free_limit');
}

export function money(v: number | null, currency: string | null): string {
  if (v === null) return '—';
  return formatMoney(v, currency);
}

/**
 * A price as the edit box starts it: the number the line holds, in the house's
 * form ("45,50" in a lira house, which the gateway's parseMenuPrice reads), or
 * empty. It was `String(v)`, so a lira owner opened "45.5" (r23 walk).
 */
export function priceText(v: number | null, currency: string | null): string {
  return v === null || v === undefined ? '' : housePriceHint(v, currency);
}

/**
 * A price in a column that already says its money (the page's standing line):
 * the figure is what the eye runs down; the currency is still read out.
 */
export function Figure({ amount, currency }: { amount: number | null | undefined; currency: string | null }) {
  if (amount === null || amount === undefined) return null;
  const whole = formatMoney(amount, currency);
  const at = whole.search(/\d/);
  const last = whole.length - [...whole].reverse().join('').search(/\d/);
  const bare = whole.replace(/\s*\(.*\)$/, '');
  const end = bare === whole ? last : bare.length;
  return (
    <>
      {at > 0 ? <span className="sr-only">{whole.slice(0, at)}</span> : null}
      {whole.slice(Math.max(at, 0), end)}
      {end < whole.length ? <span className="sr-only">{whole.slice(end)}</span> : null}
    </>
  );
}

/** The glass and bottle boxes of a line being re-priced. Empty keeps the price. */
export interface PriceDraft {
  glass: string
  bottle: string
}

export function MenuRow({ line, currency, onDiscard, discarding, isNew = false, testId = 'menu-row', showSection = true, columns, tillShown = false, edit, correct, soldOut, till, tillPick, notes = [] }: {
  line: MenuLine
  /** False under a section's heading: the row would repeat it. */
  showSection?: boolean
  /** The price columns this group of rows shows. */
  columns: PriceColumns
  /** The till's sentence and tick stand under the name, not only in the opened row. */
  tillShown?: boolean
  /** r112 menu-g3: the sentence of what the till rang, when it differs from every printed price. */
  till?: string | null
  /** r113 menu-g2: the tick that puts this line's till price into a new draft; absent for staff. */
  tillPick?: { checked: boolean; onToggle: () => void } | null
  /** The line arrived after the list was first shown: it inks in (160 ms, no wash). */
  isNew?: boolean
  currency: string | null
  testId?: string
  /** Absent for a member who may not discard (ADR 0358 D2: owner or manager only). */
  onDiscard?: () => void
  discarding: boolean
  /** Absent for a member who may not change a price (owner or manager only, as the gateway checks). */
  edit?: {
    open: boolean
    saving: boolean
    onOpen: () => void
    onCancel: () => void
    onSave: (draft: PriceDraft) => void
  }
  /**
   * r112 menu-g1: "Sold out today", for every role. `live` while the mark has not ended;
   * the row then dims (160 ms, the pending-discard dim's curve; instant under reduced motion).
   */
  soldOut?: { live: boolean; saving: boolean; onToggle: () => void }
  /** Absent for a member who may not correct a line (owner or manager only). Name and section, in the row. */
  correct?: {
    open: boolean
    saving: boolean
    onOpen: () => void
    onCancel: () => void
    onSave: (draft: CorrectDraft) => void
  }
  notes?: LineNote[]
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const [draft, setDraft] = useState<PriceDraft>({ glass: priceText(line.by_glass_price, currency), bottle: priceText(line.bottle_price, currency) });
  const editing = !!edit?.open;
  const [cdraft, setCdraft] = useState<CorrectDraft>(correctDraftOf(line));
  const correcting = !!correct?.open;
  const firstCorrect = useRef<HTMLInputElement>(null);
  const correctButton = useRef<HTMLButtonElement>(null);
  const wasCorrecting = useRef(correcting);
  // The same hand-back as the price boxes: the cursor goes in on open and returns to "Correct" on close.
  useEffect(() => {
    if (correcting && !wasCorrecting.current) firstCorrect.current?.focus();
    if (!correcting && wasCorrecting.current) {
      const lost = !document.activeElement || document.activeElement === document.body;
      if (lost) correctButton.current?.focus();
    }
    wasCorrecting.current = correcting;
  }, [correcting]);
  const cancelCorrect = () => {
    setCdraft(correctDraftOf(line));
    correct?.onCancel();
  };
  const onCorrectKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (correct && !correct.saving) correct.onSave(cdraft);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (!correct?.saving) cancelCorrect();
    }
  };
  const cplan = correcting ? planCorrection(line, cdraft, isKitchenMenuLine(line)) : null;
  // r115: the row shows a price in its Glass or Bottle cell, or in its printed sizes (two or more).
  const showsPrice =
    (line.by_glass_price !== null && line.by_glass_price !== undefined) ||
    (line.bottle_price !== null && line.bottle_price !== undefined) ||
    (line.printed_sizes?.length ?? 0) >= 2;
  const options = optionsBeside(line.printed_options, showsPrice, currency);
  const firstBox = useRef<HTMLInputElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(editing);
  // r26: the boxes are not a <form> (they sit in two table cells), so Enter did
  // nothing (r24 walk). Opening puts the cursor in the first box; closing (saved,
  // cancelled, Escape) gives it back to "Change price" instead of dropping it on
  // the page, so a keyboard user stays on the line they were changing.
  useEffect(() => {
    if (editing && !wasEditing.current) firstBox.current?.focus();
    if (!editing && wasEditing.current) {
      const lost = !document.activeElement || document.activeElement === document.body;
      if (lost) changeButton.current?.focus();
    }
    wasEditing.current = editing;
  }, [editing]);
  const cancel = () => {
    setDraft({ glass: priceText(line.by_glass_price, currency), bottle: priceText(line.bottle_price, currency) });
    edit?.onCancel();
  };
  // Enter saves what both boxes hold, Escape puts both back and closes: the
  // same two keys as every other price box on /menu (the add form and the lock
  // forms submit on Enter; the lock forms close on Escape). A key pressed while
  // an input method is composing belongs to that method, not to the page.
  const onBoxKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (edit && !edit.saving) edit.onSave(draft);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (!edit?.saving) cancel();
    }
  };
  const box = (kind: 'glass' | 'bottle') => (
    <label className="menu-field">
      {kind === 'glass' ? 'Glass' : columns.bottleWord}
      <input
        ref={kind === 'glass' ? firstBox : undefined}
        className="cl-field cl-focus cl-num mdv-touch-field"
        inputMode="decimal"
        enterKeyHint="done"
        aria-label={`${kind === 'glass' ? 'Glass' : 'Bottle'} price of ${line.name}`}
        data-testid={`menu-price-${kind}`}
        value={draft[kind]}
        placeholder="keep"
        onChange={(e) => setDraft((d) => ({ ...d, [kind]: e.target.value }))}
        onKeyDown={onBoxKey}
      />
    </label>
  );
  const s = lineStatusWords(line);
  const from = [line.vintage, line.producer, line.region].filter(Boolean).join(', ');
  const about = showSection ? [line.category, from].filter(Boolean).join(' · ') : from;
  const chips = [
    soldOut?.live ? 'Sold out today' : null,
    !needsPrice(line) ? null : printsPrice(line) ? 'A price is blank' : 'No price',
    s.sealed ? null : s.words,
  ].filter((w): w is string => w !== null);
  const tillSaid = till ? (
    <div className="menu-line__till">
      <span className="cl-said" data-testid="menu-till-price">{till}</span>
      {tillPick ? (
        <label className="menu-tick">
          <input type="checkbox" checked={tillPick.checked} onChange={tillPick.onToggle} data-testid="menu-till-pick" />
          Use the till&apos;s price in a new draft
        </label>
      ) : null}
    </div>
  ) : null;
  const refused = (testId: string) => notes.some((n) => n.testId === testId && n.tone === 'alert');
  return (
    <li
      data-testid={testId}
      className="mdv-row menu-line"
      data-state={discarding ? 'pending' : undefined}
      data-new={isNew ? 'true' : undefined}
      data-sold-out={soldOut?.live ? 'true' : undefined}
      data-open={open ? 'true' : undefined}
    >
      <button type="button" className="menu-line__sum" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <span className="menu-line__name">
          <span className="menu-line__title">{line.name}</span>
          {about ? <span className="menu-line__about">{about}</span> : null}
          {chips.length > 0 ? (
            <span className="menu-line__chips">
              {chips.map((c) => (
                <span key={c} className="menu-chip">{c}</span>
              ))}
            </span>
          ) : null}
        </span>
        {columns.glass ? <span className="menu-line__price"><Figure amount={line.by_glass_price} currency={currency} /></span> : null}
        {columns.bottle ? <span className="menu-line__price"><Figure amount={line.bottle_price} currency={currency} /></span> : null}
        <span className="menu-chev" aria-hidden="true" />
      </button>
      {tillShown && !open ? <div className="menu-line__under">{tillSaid}</div> : null}
      <div id={id}>
        <Collapse open={open} unmountWhenClosed>
          <div className="menu-line__more">
            {editing || correcting ? null : (
              <div className="menu-line__facts">
                {/* The name in the menu's second printed language. */}
                {line.printed_name_alt ? <p data-testid="menu-line-name-alt">{line.printed_name_alt}</p> : null}
                {line.description ? <p data-testid="menu-line-description">{line.description}</p> : null}
                {options ? <p data-testid="menu-line-options">{options}</p> : null}
                {line.printed_marks && line.printed_marks.length > 0 ? (
                  // A scan's marks come from the same read as its line text, so nothing
                  // outside the read checked them: say "as read", not "as printed".
                  <p className="menu-line__marks" aria-label={`Marks ${marksNote(line.source)}: ${line.printed_marks.join(', ')}`} data-testid="menu-line-marks">
                    {line.printed_marks.map((m) => (
                      <span key={m} className="menu-chip">{m}</span>
                    ))}
                    <span className="cl-note">{marksNote(line.source)}</span>
                  </p>
                ) : null}
                <PrintedSizes sizes={line.printed_sizes} currency={currency} />
                {line.price_flag ? (
                  <p data-testid="menu-price-flag">{line.price_flag_note ?? 'A blank price kept the last known one.'}</p>
                ) : null}
                {tillSaid}
                <p className="menu-line__status">
                  <span className="menu-chip" data-seal={s.sealed ? 'true' : 'false'} title={s.why ?? undefined} data-testid="menu-line-status">
                    {s.words}
                  </span>
                  {s.why && !s.sealed ? <span data-testid="menu-line-status-why">{s.why}</span> : null}
                </p>
              </div>
            )}
            {correct && correcting ? (
              <div className="menu-line__form">
                {/* CorrectBox draws the input inside its label; the rule cannot see into it. */}
                {/* eslint-disable-next-line jsx-a11y/label-has-associated-control */}
                <label className="menu-field menu-field--wide">
                  Name
                  <CorrectBox line={line} field="name" value={cdraft.name} onChange={(v) => setCdraft((d) => ({ ...d, name: v }))} onKeyDown={onCorrectKey} inputRef={firstCorrect} />
                </label>
                {/* eslint-disable-next-line jsx-a11y/label-has-associated-control */}
                <label className="menu-field">
                  Section
                  <CorrectBox line={line} field="category" value={cdraft.category} onChange={(v) => setCdraft((d) => ({ ...d, category: v }))} onKeyDown={onCorrectKey} />
                </label>
                {cplan ? <CorrectNote plan={cplan} /> : null}
                <div className="menu-acts">
                  <MenuAct busy={correct.saving} failed={refused('menu-correct-note')} done="Saved" data-main="true" onClick={() => correct.onSave(cdraft)} data-testid="menu-correct-save">
                    Save
                  </MenuAct>
                  <button type="button" className="cl-btn cl-focus" disabled={correct.saving} onClick={cancelCorrect}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : edit && editing ? (
              <div className="menu-line__form">
                {box('glass')}
                {box('bottle')}
                <div className="menu-acts">
                  <MenuAct busy={edit.saving} failed={refused('menu-price-note')} done="Saved" data-main="true" onClick={() => edit.onSave(draft)} data-testid="menu-price-save">
                    Save price
                  </MenuAct>
                  <button type="button" className="cl-btn cl-focus" disabled={edit.saving} onClick={cancel}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="menu-acts">
                {edit ? (
                  <button
                    ref={changeButton}
                    type="button"
                    className="cl-btn cl-focus"
                    onClick={() => {
                      setDraft({ glass: priceText(line.by_glass_price, currency), bottle: priceText(line.bottle_price, currency) });
                      edit.onOpen();
                    }}
                    aria-label={`Change the price of ${line.name}`}
                    data-testid="menu-price-edit"
                  >
                    Change price
                  </button>
                ) : null}
                {soldOut ? (
                  <MenuAct busy={soldOut.saving} failed={refused('menu-sold-out-note')} done="Saved"
                    className="cl-btn cl-focus mdv-sold-out"
                    aria-pressed={soldOut.live}
                    onClick={soldOut.onToggle}
                    aria-label={soldOut.live ? `Put ${line.name} back on today` : `Mark ${line.name} sold out today`}
                    data-testid="menu-sold-out-toggle"
                  >
                    {soldOut.live ? 'Back on' : 'Sold out today'}
                  </MenuAct>
                ) : null}
                {correct ? (
                  <button
                    ref={correctButton}
                    type="button"
                    className="cl-btn cl-focus"
                    onClick={() => {
                      setCdraft(correctDraftOf(line));
                      correct.onOpen();
                    }}
                    aria-label={`Correct the name or section of ${line.name}`}
                    data-testid="menu-correct-open"
                  >
                    Correct
                  </button>
                ) : null}
                {onDiscard ? (
                  <MenuAct busy={discarding} done="Taken off" onClick={onDiscard} aria-label={`Discard ${line.name}`} data-testid="menu-discard-button">
                    Discard
                  </MenuAct>
                ) : null}
              </div>
            )}
          </div>
        </Collapse>
      </div>
      {/* Outside the fold: an answer about a price or a sale state is read whether or not the row is open. */}
      {notes.length > 0 ? (
        <div className="menu-line__notes">
          {notes.map((n) => (
            <p key={n.testId} role={n.tone === 'alert' ? 'alert' : 'status'} className="cl-said mdv-settle" data-testid={n.testId}>
              {n.text}
            </p>
          ))}
        </div>
      ) : null}
    </li>
  );
}
