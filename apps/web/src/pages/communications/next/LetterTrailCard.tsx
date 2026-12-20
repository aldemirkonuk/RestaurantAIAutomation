/**
 * How Mudavym got to this letter (ADR 0440): what it understood, its plan and
 * what it is not sure of, beside the draft it explains. Read from the record
 * the gateway saved with the draft; nothing here is written by a model.
 */
import { useState } from 'react';
import { MONO, SANS } from './cm-format';

interface Item {
  quote: string;
  act: string;
  about: string;
  sure: string;
}
export interface Trail {
  understood: Item[];
  goal: string;
  because: string;
  move: string;
  needsYou: string[];
  notSure: string[];
  noteText: string | null;
  noteMeans: string[];
  voice: string[];
  aiDisagreed: boolean;
  shop: string | null;
}

const ACT: Record<string, string> = {
  offers: 'an offer',
  asks: 'a question',
  agrees: 'a yes',
  refuses: 'a no',
  promises: 'a promise',
  changes: 'a change',
  complains: 'a complaint',
  informs: 'news',
};
const SURE: Record<string, string> = { soft: 'not firm', conditional: 'with a condition' };
const MOVE: Record<string, string> = {
  accept: 'Say it works, and that you will confirm',
  counter: 'Ask for a better price',
  clarify: 'Ask them to be clearer',
  escalate: 'Buy time and leave it to you',
};
const HOLD: Record<string, string> = {
  commitment_language: 'The letter sounds like a promise to buy.',
  payment_details: 'The letter has payment or sign-in details in it.',
  price_above_target: 'Their price is above your target.',
  qty_or_budget_change: 'They offer a different quantity.',
  max_rounds: 'This is the third letter or later.',
  sender_unverified: 'We could not check that this email is really from them.',
  price_inconsistent: 'Their case price and bottle price do not match.',
  moq_not_met: 'Your order is under their minimum.',
  currency_ambiguous: 'It is not clear which currency they mean.',
  tax_status_unknown: 'They do not say whether tax is included.',
  no_target: 'There is no target price to compare with.',
  plan_mismatch: 'The AI and our rules chose different next steps.',
  no_reading: 'The AI did not show how it read the email.',
};
/** A code this list has not caught up with is shown as itself. */
export const holdWords = (code: string): string => HOLD[code] ?? code.replace(/_/g, ' ');

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Null when the draft carries no record (older drafts, other writers). */
export function trailOf(flags: unknown): Trail | null {
  const t = (flags as { trail?: Record<string, any> } | null | undefined)?.trail;
  if (!t || typeof t !== 'object' || !t.plan || typeof t.plan !== 'object') return null;
  const web = t.web_price;
  return {
    understood: (Array.isArray(t.understood) ? t.understood : []).filter(
      (i: any) => i && typeof i.quote === 'string',
    ),
    goal: text(t.plan.goal),
    because: text(t.plan.because),
    move: text(t.plan.move),
    needsYou: strings(t.plan.needsYou),
    notSure: strings(t.plan.notSure),
    noteText: text(t.note?.text) || null,
    noteMeans: strings(t.note?.means),
    voice: strings(t.voice),
    aiDisagreed: t.agreed === false,
    shop:
      web && typeof web.median === 'number'
        ? `Shops sell it for about ${web.median.toFixed(2)} ${text(web.currency)} (${web.count} shops). Shop prices are not trade prices.`
        : null,
  };
}

const ink2 = 'var(--ink-2, #4F473C)';
const ink4 = 'var(--ink-4, #665D50)';
const head: React.CSSProperties = {
  fontFamily: MONO,
  fontSize: 9,
  fontWeight: 600,
  letterSpacing: '0.11em',
  textTransform: 'uppercase',
  color: ink4,
  margin: 0,
};
const list: React.CSSProperties = { listStyle: 'none', margin: '3px 0 0', padding: 0 };
const line: React.CSSProperties = { margin: '3px 0 0', fontSize: 12, color: ink2, overflowWrap: 'anywhere' };

function Part({ title, rows }: { title: string; rows: string[] }) {
  if (!rows.length) return null;
  return (
    <section>
      <h3 style={head}>{title}</h3>
      <ul style={list}>
        {rows.map((r) => (
          <li key={r} style={line}>
            {r}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function LetterTrailCard({ trail: t }: { trail: Trail }) {
  return (
    <div
      data-testid="letter-trail"
      style={{
        display: 'grid',
        gap: 10,
        marginTop: 12,
        padding: '10px 12px',
        borderRadius: 6,
        border: '1px solid var(--paper-2, #EAE4D8)',
        background: 'var(--paper-0, #FAF7F1)',
        fontFamily: SANS,
      }}
    >
      <Part
        title="Understood"
        rows={
          t.understood.length
            ? t.understood.map((i) =>
                [`“${i.quote}”: ${ACT[i.act] ?? i.act} about ${i.about}`, SURE[i.sure]]
                  .filter(Boolean)
                  .join(', '),
              )
            : ['Nothing clear was found in their email.']
        }
      />
      <section>
        <h3 style={head}>Plan</h3>
        <p style={line}>
          <strong style={{ fontWeight: 600 }}>{MOVE[t.move] ?? t.move}.</strong> {t.because}
        </p>
        {t.shop && <p style={line}>{t.shop}</p>}
      </section>
      <Part title="Not sure" rows={t.notSure} />
      <Part title="Needs you" rows={t.needsYou} />
      {t.noteText && (
        <Part
          title="Your note"
          rows={[
            `“${t.noteText}”`,
            ...(t.noteMeans.length
              ? t.noteMeans.map((m) => `Read as: ${m}`)
              : ['We have no set meaning for this, so the AI followed your words as they are.']),
          ]}
        />
      )}
      {t.voice.length > 0 && <Part title="Written your way" rows={[t.voice.join('. ') + '.']} />}
    </div>
  );
}

/** A sentence from the manager, in their own words, for another letter. */
export function RewriteBox({
  busy,
  edited,
  onAsk,
}: {
  busy: boolean;
  edited: boolean;
  onAsk: (note: string) => Promise<string | null>;
}) {
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const ask = async () => {
    const words = note.trim();
    if (!words || busy) return;
    setProblem(null);
    setAsking(true);
    setProblem(await onAsk(words));
    setAsking(false);
  };
  return (
    <div style={{ marginTop: 12 }}>
      <label htmlFor="draft-rewrite" style={{ ...head, display: 'block', marginBottom: 3 }}>
        Want another letter? Say it your way
      </label>
      <div className="flex gap-2">
        <input
          id="draft-rewrite"
          data-testid="draft-rewrite-note"
          value={note}
          maxLength={500}
          disabled={busy}
          placeholder="push back a bit, keep it short"
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void ask();
            }
          }}
          style={{
            width: '100%',
            fontFamily: SANS,
            fontSize: 12.5,
            padding: '6px 8px',
            borderRadius: 6,
            border: '1px solid var(--paper-2, #EAE4D8)',
            background: 'var(--paper-0, #FAF7F1)',
            color: 'var(--ink-1, #211C16)',
          }}
        />
        <button
          type="button"
          data-testid="draft-rewrite"
          disabled={busy || !note.trim()}
          onClick={() => void ask()}
          style={{
            fontFamily: SANS,
            fontSize: 12,
            padding: '6px 10px',
            borderRadius: 3,
            border: '1px solid var(--paper-2, #EAE4D8)',
            background: 'transparent',
            color: ink2,
            cursor: busy || !note.trim() ? 'not-allowed' : 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          {asking ? 'Writing' : 'Write it again'}
        </button>
      </div>
      {edited && note.trim() !== '' && (
        <p style={{ ...line, fontSize: 11 }}>The new letter replaces the changes you typed above.</p>
      )}
      {problem && (
        <p role="alert" data-testid="draft-rewrite-problem" style={{ ...line, fontSize: 11.5 }}>
          {problem}
        </p>
      )}
    </div>
  );
}
