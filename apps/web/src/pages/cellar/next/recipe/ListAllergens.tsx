/**
 * The allergen column of /dishes and /cocktails, and the allergen check above
 * them (r36 recipes audit, gap 8): staff answer "which dishes have nuts"
 * without opening every sheet. The words are the sheet's (WhatIsInAServe):
 * an allergen is free only when every line states it free, and a line that
 * states nothing is named, so a row never reads as allergen-free because
 * nothing was recorded.
 *
 * The check hides only the rows that state the chosen allergen free. A row
 * that contains it, may contain it, does not say, has no recipe yet or could
 * not be read stays shown: for a guest's allergy, "not known" is never "free".
 */
import { useId } from 'react';
import type { RowAllergens } from '../../../../services/api/recipes';
import { EM } from '../cellar-format';
import { phraseWords, unstatedPhrases } from './WhatIsInAServe';
import { ALLERGEN_KEYS, allergenVerdict } from './allergenRule';

/** EU 1169/2011 Annex II, in the gateway's order (recipe-nutrition.ts ALLERGENS). */
export { ALLERGEN_KEYS };

/** "tree nuts", as the sheet writes it. */
export const allergenWord = (a: string) => a.replace('_', ' ');

/** The cell's sentence, or null for no recipe (or an older gateway). */
export function allergenSentence(a: RowAllergens | null | undefined): string | null {
  if (!a) return null;
  const v = allergenVerdict(a);
  if (v.kind === 'unread') return 'Could not be read';
  if (v.kind === 'free') return 'Free of all 14';
  if (v.kind === 'unknown') return 'Not known';
  const of = (s: string) => v.stated.filter(([, st]) => st === s).map(([k]) => allergenWord(k));
  const parts: string[] = [];
  const contains = of('contains');
  const may = of('may_contain');
  if (contains.length) parts.push(`Contains ${contains.join(', ')}`);
  if (may.length) parts.push(`May contain ${may.join(', ')}`);
  // The sheet's goods (r111 g5): the good inside a batch, never the batch.
  const { silent, unread, silentCount } = unstatedPhrases(a.readable ? a.unstatedGoods : undefined, v.unstatedBy);
  const silentWords = silent.map(phraseWords).join(', ');
  const unreadWords = unread.map(phraseWords).join(', ');
  if (silent.length || unread.length) {
    const lead = parts.length > 0;
    if (silent.length) parts.push(lead ? `not known for ${silentWords}` : `Not known: ${silentWords} say${silentCount === 1 ? 's' : ''} nothing`);
    if (unread.length) parts.push(lead || silent.length ? `${unreadWords} could not be read` : `Not known: ${unreadWords} could not be read`);
  } else if (!parts.length) {
    parts.push('Not known');
  }
  return parts.join('; ');
}

/**
 * The same verdict in one line, for a phone's card that has no column head
 * over it. Lines that say nothing are "the rest not known" here
 * and named once the row is open; no recipe is "not known", never a blank.
 */
export function allergenLine(a: RowAllergens | null | undefined): string {
  const v = a ? allergenVerdict(a) : null;
  if (v?.kind === 'unread') return 'Allergens could not be read';
  if (v?.kind === 'free') return 'Free of all 14 allergens';
  if (!a || !v || v.kind === 'unknown') return 'Allergens not known';
  const whole = allergenSentence(a) ?? '';
  const stated = whole.split('; ').filter((p) => /^(Contains|May contain) /.test(p));
  if (stated.length === 0) return 'Allergens not known';
  return stated.join('; ') + (stated.length === whole.split('; ').length ? '' : '; the rest not known');
}

export function AllergenCell({ id, a, line }: { id: string; a: RowAllergens | null | undefined; /** The phone's one line; empty while it is read. */ line?: string }) {
  if (line !== undefined) return <td data-testid={`allergens-${id}`} className="cl-allergen-line">{line}</td>;
  return <FullCell id={id} a={a} />;
}

function FullCell({ id, a }: { id: string; a: RowAllergens | null | undefined }) {
  const said = allergenSentence(a);
  return (
    <td data-testid={`allergens-${id}`} style={{ fontSize: 12 }}>
      {said === null ? (
        <span className="cl-dim">{EM}</span>
      ) : a && a.readable ? (
        // "Not known: A, B say nothing" is two lines at most in the cell, whatever the recipe holds, so the row is 53 px
        // when the figures land and not 90 (r113 drinks-3). The verdict leads the sentence; the whole of it is the title
        // and the sheet's. A stated allergen ("Contains ...") is never cut.
        said.startsWith('Not known:') ? <span className="cl-allergen-unknown" title={said}>{said}</span> : said
      ) : (
        <span className="cl-dim">{said}</span>
      )}
    </td>
  );
}

/** False only when the row states the allergen free; kept otherwise (see the header). */
export function keptFor(a: RowAllergens | null | undefined, allergen: string): boolean {
  if (!allergen) return true;
  return !(a && a.readable && a.status[allergen] === 'free');
}

/**
 * The check: "Every one" or one of the 14. `hidden` is how many rows the
 * check hides; `noun` is "dishes" or "drinks".
 */
export function AllergenCheck({
  value,
  onChange,
  hidden,
  noun,
}: {
  value: string;
  onChange: (v: string) => void;
  hidden: number;
  noun: 'dishes' | 'drinks';
}) {
  const id = useId();
  const word = value ? allergenWord(value) : '';
  return (
    <div className="cl-allergen-check" style={{ marginTop: 12 }} data-testid="allergen-check">
      <label htmlFor={`${id}-a`} className="cl-said">
        Check an allergen{' '}
        <select id={`${id}-a`} className="cl-field cl-focus" value={value} onChange={(e) => onChange(e.target.value)} style={{ width: 'auto' }}>
          <option value="">Show every one</option>
          {ALLERGEN_KEYS.map((k) => (
            <option key={k} value={k}>
              {allergenWord(k)}
            </option>
          ))}
        </select>
      </label>
      {value ? (
        <p className="cl-note" role="status" style={{ marginTop: 6 }} data-testid="allergen-check-said">
          Showing the {noun} that contain {word}, may contain it, or do not say.{' '}
          {hidden === 0
            ? `None says it is free of ${word}.`
            : `${hidden} ${hidden === 1 ? (noun === 'dishes' ? 'dish says it is' : 'drink says it is') : `${noun} say they are`} free of ${word} and ${hidden === 1 ? 'is' : 'are'} hidden.`}
        </p>
      ) : null}
    </div>
  );
}
