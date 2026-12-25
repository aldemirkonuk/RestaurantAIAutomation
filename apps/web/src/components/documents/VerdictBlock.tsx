/**
 * VerdictBlock — Direction B's block, on top of A's sheet (ADR 0104 D13).
 *
 * THE VERDICT COMES FIRST (D4). Before the parties, before the lines, before the
 * total: how many lines differ, how much money is at risk, and what the clock is
 * doing. Each exception is NAMED — "line 4 billed 12, received 10" — in words
 * AND numbers, never in colour alone: every state here reads correctly in
 * greyscale, printed, and to a screen reader, because the sentence carries the
 * meaning and the tint only repeats it.
 *
 * CONFIDENCE IS NEVER A NUMBER (D4, founder). There is no percentage anywhere in
 * this component and no code path that could produce one: the only numbers it
 * prints are quantities and money, both taken from the document.
 *
 * THE THIRD STATE IS NOT A PASS. `tiesOut: null` means the arithmetic could not
 * be tested (no stated total), and it renders as its own sentence. Folding it
 * into the green tick is the absence-as-health fault this repository names.
 */

import type {
  AdjudicatedLine,
  CanonicalDocument,
} from '../../services/api/canonical'
import { EM, fmtMoney, fmtQty, fmtReceived, unitWord } from './canonical-format'

/** The unit words live in canonical-format (moved at W22, one source). */
function unitSuffix(unit: string, qty: unknown): string {
  if (!unit) return ''
  return ` ${unitWord(unit, qty)}`
}

/**
 * Whether this line had anything to be compared AGAINST.
 *
 * ADR 0103 A6, applied to the verdict rather than to the door column. A line
 * with no order line, no despatch line and no door count has three empty
 * columns and one billed quantity — there is no comparison to pass or fail, and
 * `received === 'not_counted'` is the explicit statement that nobody counted.
 */
export function hasComparisonSource(l: AdjudicatedLine): boolean {
  // OUR OWN DOOR COUNT IS NOT ITS OWN COMPARISON (2026-09-06, finding 3). Once
  // a `receiving_advice` puts the counted number in `received` where it belongs,
  // `received !== 'not_counted'` alone would read as "something was compared" on
  // a document whose other three columns are empty — the count grading itself.
  if (l.ordered == null && l.shipped == null && l.billed == null) return false
  return l.ordered != null || l.shipped != null || l.received !== 'not_counted'
}

/** The exception sentences, in the order a manager should read them. */
export function exceptionSentences(doc: CanonicalDocument): {
  lineNo: number
  kind: string
  sentence: string
  money: number | null
  compared: boolean
  /** Our own door count on a line nothing else speaks for: the card is the only place that says "counted". */
  counted?: boolean
}[] {
  const currency = doc.layer1.currency.value
  return doc.layer3.lines
    .filter((l) => l.verdict !== 'ok')
    .map((l: AdjudicatedLine) => {
      const line = doc.layer1.lines[l.lineIndex]
      const name = line?.description.value ?? `Line ${l.lineIndex + 1}`
      const unit = line?.unit.value ?? ''
      const billedUnit = unitSuffix(unit, l.billed)
      const receivedUnit = unitSuffix(unit, l.received)
      /**
       * NOT COMPARED IS NOT A DIFFERENCE.
       *
       * Caught on screen 2026-09-04: three documents with no order and no door
       * count rendered "4 lines differ from the delivery" and a
       * `NOT ADJUDICATED` chip on every line — the word ADJUDICATED asserting
       * that something had been judged, when nothing had been compared. The
       * mirror of absence-as-health: an absent comparison read as a finding.
       */
      if (!hasComparisonSource(l))
        return {
          lineNo: l.lineIndex + 1,
          kind: 'not compared',
          // A door count and a vendor document are not the same absence: on our
          // own count the number IS the count, and saying "billed —" about it
          // would be the same mis-column the four-way table just stopped making.
          sentence:
            l.billed == null && l.received !== 'not_counted'
              ? `${name} — counted ${fmtReceived(l.received, currency)}${receivedUnit} at the door. Nothing has been ordered, despatched or billed against it, so nothing was compared.`
              : `${name} — billed ${fmtQty(l.billed, currency)}${billedUnit}. Nothing was ordered, despatched or counted against it, so nothing was compared.`,
          money: null,
          compared: false,
          counted: l.billed == null && l.received !== 'not_counted',
        }
      let sentence: string
      switch (l.verdict) {
        case 'short_ship':
          sentence = `${name} — billed ${fmtQty(l.billed, currency)}${billedUnit}, received ${fmtReceived(l.received, currency)}${l.received === 'not_counted' ? '' : receivedUnit}.`
          break
        case 'over_ship':
          sentence = `${name} — received ${fmtReceived(l.received, currency)}${receivedUnit} against ${fmtQty(l.billed, currency)}${billedUnit} billed.`
          break
        case 'price_variance':
          sentence = `${name} — the unit price differs from what was agreed.`
          break
        case 'substitution':
          sentence = `${name} — a different item arrived. That is a decision, not a tolerance.`
          break
        default:
          sentence = `${name} — ${l.reason ?? l.verdict}.`
      }
      return {
        lineNo: l.lineIndex + 1,
        kind: l.verdict.replace(/_/g, ' '),
        sentence,
        money: l.moneyAtRisk,
        compared: true,
      }
    })
}

/**
 * THE SHEET MUST FLAG ITS OWN INCONSISTENCY.
 *
 * `layer3.tiesOut` is the DOOR's tie-out: the extractor's line sum against the
 * document's stated total, computed at intake. It says nothing about the ladder
 * this sheet actually prints. Measured on screen 2026-09-05: the Turkish
 * invoice `b1e02edf` rendered Lines ₺9.352,00 + Charges ₺180,00 = Before tax
 * ₺9.532,00, Tax ₺1.834,40 — a ladder totalling ₺11.366,40 — with the stated
 * total ₺11.186,40 printed directly beneath it, and this block said "The lines
 * add up to the stated total." The page contradicted itself in two adjacent
 * rows and reported health.
 *
 * So the printed ladder is checked against the printed total, here, from the
 * same envelopes the totals block renders. Returns null when the two agree to
 * the cent, and null when any of the three is absent — an ABSENT number is not
 * a disagreement, and claiming one would be the mirror fault.
 */
export function ladderDisagreement(doc: CanonicalDocument): {
  computed: number
  stated: number
  delta: number
} | null {
  const t = doc.layer1.totals
  const before = t.taxExclusiveAmount.value
  const tax = t.taxAmount.value
  const stated = t.taxInclusiveAmount.value
  if (before == null || tax == null || stated == null) return null
  const computed = Math.round((before + tax) * 100) / 100
  const delta = Math.round((stated - computed) * 100) / 100
  return Math.abs(Math.round(delta * 100)) <= 1 ? null : { computed, stated, delta }
}

export function ladderSentence(l: NonNullable<ReturnType<typeof ladderDisagreement>>, currency: string | null): string {
  return `The stated total ${fmtMoney(l.stated, currency)} does not match the lines plus charges plus tax, ${fmtMoney(l.computed, currency)} — off by ${fmtMoney(Math.abs(l.delta), currency)}.`
}

/**
 * What the comparison came to, worked out once for the full block and for the
 * line Receipts prints above its confirm, so the two never disagree.
 */
export function deliveryVerdict(doc: CanonicalDocument) {
  const exceptions = exceptionSentences(doc)
  const differing = exceptions.filter((e) => e.compared)
  /** Nothing read is not nothing wrong, and neither is nothing compared. */
  const nothingRead = doc.layer1.lines.length === 0
  const nothingCompared = !nothingRead && !doc.layer3.lines.some(hasComparisonSource)
  return {
    exceptions,
    differing,
    nothingRead,
    nothingCompared,
    clean: differing.length === 0 && !nothingRead && !nothingCompared,
    atRisk: exceptions.reduce((sum, e) => sum + (e.money ?? 0), 0),
    anyMoneyKnown: exceptions.some((e) => e.money != null),
  }
}

/** "3 lines differ from the delivery." */
export const differSentence = (n: number) => `${n} ${n === 1 ? 'line differs' : 'lines differ'} from the delivery.`

/** The money those lines put at risk, or why no amount is printed. */
export function atRiskWords(
  v: Pick<ReturnType<typeof deliveryVerdict>, 'atRisk' | 'anyMoneyKnown'>,
  currency: string | null,
  amountsWithheld: boolean,
): string {
  if (amountsWithheld) return 'the amount at risk is for owners and managers'
  return v.anyMoneyKnown ? `${fmtMoney(v.atRisk, currency)} at risk` : 'the amount at risk is not yet computed'
}

export interface VerdictBlockProps {
  doc: CanonicalDocument
  /** The delivery states this document's event is in, for the clock chip. */
  states?: string[]
  /**
   * The sentence that says why prices were not compared against earlier costs
   * when the paper is in another money than the house costs in. It is its own
   * line under the heading and never replaces it: the heading's fact (no order
   * or door count, or N lines differ) is a different fact from the money one,
   * and a paper paired with an order still needs this line, or silence reads
   * as "nothing moved".
   */
  foreignMoney?: string | null
  /**
   * The gateway withheld the amounts from this reader (B4 verify 3): every
   * figure below came back null because of WHO reads, so the block names no
   * amount and never says one is "not yet computed".
   */
  amountsWithheld?: boolean
}

export function VerdictBlock({ doc, states = [], foreignMoney = null, amountsWithheld = false }: VerdictBlockProps) {
  const currency = doc.layer1.currency.value
  const verdict = deliveryVerdict(doc)
  /**
   * NOTHING READ IS NOT NOTHING WRONG.
   *
   * Caught on screen 2026-09-04: three real documents that extraction could not
   * read came back with zero lines, zero exceptions — and this block announced
   * "Nothing on this document differs from the delivery." A comparison that
   * never ran had rendered as a clean bill of health, which is this
   * repository's absence-as-health fault appearing in the one place it is most
   * expensive: the sentence a manager reads first.
   */
  const { exceptions, differing, nothingRead, nothingCompared, clean } = verdict
  /** The sheet's own rows against the sheet's own stated total. */
  const ladder = ladderDisagreement(doc)
  /**
   * NOTHING COMPARED IS NOT NOTHING WRONG EITHER — and it is not a difference.
   *
   * `differing` counts only lines that HAD a comparison source, so "N lines
   * differ" is said only when at least one line was genuinely compared. With no
   * order and no door count anywhere on the document the headline names the
   * absence instead, in the words ADR 0103 A6 uses on the door column.
   */

  return (
    <section
      className="cd-verdict"
      aria-label="Verdict"
      // Amber only when something differs: a paper nobody compared is neither clean nor wrong.
      data-tone={nothingCompared || nothingRead ? 'none' : clean ? 'ok' : 'differs'}
    >
      <h2>
        {nothingRead
          ? 'Nothing was read from this document, so nothing could be compared.'
          : nothingCompared
            ? 'Not compared — no order or door count to compare against.'
            : clean
              ? 'Nothing on this document differs from the delivery.'
              : differSentence(differing.length)}
      </h2>

      {nothingRead && (
        <p >
          This is an <strong>unread</strong> document, not a clean one. No line
          on it has been checked against what was ordered, shipped, received or
          billed, and no amount is being claimed or ruled out.
        </p>
      )}

      {foreignMoney && (
        <p
          data-testid="foreign-money-note"
          
        >
          {foreignMoney}
        </p>
      )}

      {nothingCompared && (
        <p
          data-testid="not-compared-note"
          
        >
          {/* Said once (walk-through W26, 2026-10-01): the heading names the
              absence, this line says what it is not, and the money line and
              the per-line cards no longer repeat either. */}
          That is not a discrepancy: no amount is claimed, and none is ruled
          out.
        </p>
      )}

      <p className="cd-verdict-money">
        {!clean && !nothingRead && !nothingCompared && (
          <>
            <span data-testid="money-at-risk">
              {atRiskWords(verdict, currency, amountsWithheld)}
            </span>
            {!amountsWithheld && ' · '}
          </>
        )}
        {/* Not "0.00 at risk", and not "nothing is being claimed" either: the
            note above already says no amount is claimed (W26). */}
        {!amountsWithheld && (
          <span>
            billed {fmtMoney(doc.layer1.totals.taxInclusiveAmount.value, currency)}
          </span>
        )}
        {states.length > 0 && (
          <>
            {/* Under withheld amounts the billed figure is gone, so the
                separator stands only where something precedes it. */}
            {(!amountsWithheld || (!clean && !nothingRead && !nothingCompared)) && ' · '}
            <span data-testid="clock-chip">{states.join(' · ')}</span>
          </>
        )}
      </p>

      {/* The arithmetic self-check, with its third state kept separate. The
          LADDER check comes first: a sheet whose own rows do not add up must
          say so before it reports on anybody else's arithmetic. */}
      <p
        data-testid="tie-out-sentence"
        
      >
        {nothingRead
          ? 'There are no lines to add up, so there is no arithmetic to check.'
          : ladder
            ? ladderSentence(ladder, currency)
            : doc.layer3.tiesOut === null
              ? 'The document states no total, so the arithmetic could not be checked. That is untested, not correct.'
              : doc.layer3.tiesOut
                ? 'The lines add up to the stated total.'
                : doc.layer3.tieOutDeltaCents == null
                  ? // Withheld, or never measured: no figure, never "off by 0,00".
                    'The lines do not add up to the stated total.'
                  : `The lines do not add up to the stated total (off by ${fmtMoney(doc.layer3.tieOutDeltaCents / 100, currency)}).`}
      </p>

      {/* With no line compared, a card per line would say the heading again
          once per line (W26); the four-way table already shows each billed
          quantity. A MIXED document keeps its not-compared cards, and so does
          our own door count, whose card is the only place that says "counted". */}
      {exceptions.length > 0 && (!nothingCompared || exceptions.some((e) => e.counted)) && (
        <ul className="cd-differs">
          {exceptions.map((e) => (
            <li
              key={`${e.lineNo}-${e.kind}`}
              data-testid={e.compared ? 'exception-card' : 'not-compared-card'}
              data-differs={e.compared || undefined}
            >
              <span className="bk-main">
                <span className="cd-kind">
                  {e.kind} · line {e.lineNo}
                </span>
                <span>{e.sentence}</span>
              </span>
              {/* No amount slot on a line nobody compared: there is nothing to work out. */}
              {e.compared && (
                <strong className="bk-sum">{e.money == null ? EM : fmtMoney(e.money, currency)}</strong>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export default VerdictBlock
