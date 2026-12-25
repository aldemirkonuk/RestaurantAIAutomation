/**
 * DeliveryGates — AGREED and VERIFIED, with the gate explained on screen.
 *
 * ADR 0103 D1 keeps the two apart and D6 makes both human. This component's job
 * is to make that legible BEFORE anyone presses anything:
 *
 *   AGREED    is about the DOCUMENT — both sides' positions are on the record,
 *             or this vendor's signed delivery ticket is final and one was
 *             signed. The screen says which of the two routes is available.
 *   VERIFIED  is about the GOODS and the BOOKS — a named person asserts they
 *             received them, and only from AGREED.
 *
 * THE SERVER'S REFUSAL IS SHOWN VERBATIM. When `agree` comes back 409 it names
 * exactly what is missing ("the vendor's position is not on the record — attach
 * the document they issued…"), and paraphrasing that into "cannot agree" would
 * throw away the only sentence that tells someone what to do next. Nothing here
 * re-implements D3: the gateway decides, this reports.
 *
 * WHAT A LAPSE SAYS. A LAPSED delivery prints what the LAW deems, in words, and
 * the sentence that inventory did not move — because a lapse is a measurable
 * failure of the venue's process (D9 clause 6) and the product must say so
 * rather than absorb it.
 */

import type { DeliveryEvent } from '../../services/api/deliveries'
import { Why } from '../mudavym/Why'
import { fmtStamp } from './canonical-format'

export interface DeliveryGatesProps {
  delivery: DeliveryEvent
  onAgree?: () => Promise<void>
  onVerify?: () => Promise<void>
  busy?: boolean
  /** The gateway's own words when it refused. Never paraphrased. */
  error?: string | null
}

const AGREE_RULES: Record<string, string> = {
  both_sides_recorded:
    'both sides were on the record and nothing was left open',
  signed_ticket_is_final:
    'the signed delivery ticket is final for this vendor, and one was signed at the door',
}

export function DeliveryGates({
  delivery,
  onAgree,
  onVerify,
  busy,
  error,
}: DeliveryGatesProps) {
  const agreed = !!delivery.agreedAt
  const verified = !!delivery.verifiedAt
  const lapsed = delivery.state === 'LAPSED' || delivery.state === 'LAPSED_AMENDED'

  return (
    <section data-testid="delivery-gates" aria-label="The two gates" className="cd-gates">
      {delivery.provenance === 'UNORDERED' && (
        <p
          data-testid="unordered-mark"
          className="cd-warn"
        >
          No order preceded this delivery. That mark is permanent — accepting it
          is a human decision, and reporting has to be able to say what share of
          spend was never ordered.
        </p>
      )}

      {lapsed && (
        <p
          data-testid="lapse-notice"
          className="cd-alarm"
        >
          {delivery.lapseDeemed ??
            'A clock on this delivery expired and what the law deems was not recorded.'}{' '}
          Nothing was posted to inventory or cost.
          {delivery.amendedAt
            ? ' A later document has amended it; what was deemed on the lapse date still stands.'
            : ''}
        </p>
      )}

      <div className="cd-gate">
        <div>
          <h3>Agreed</h3>
          <p>
            {agreed ? (
              <>
                {fmtStamp(delivery.agreedAt, delivery.jurisdiction)}, because{' '}
                <strong data-testid="agreed-rule">
                  {AGREE_RULES[delivery.agreedRule ?? ''] ??
                    `the rule recorded is “${delivery.agreedRule ?? 'not recorded'}”`}
                </strong>
                .
              </>
            ) : (
              'Not yet'
            )}
          </p>
        </div>
        {!agreed && onAgree && (
          <button
            type="button"
            data-testid="agree-button"
            className="bk-btn bk-btn--main cd-no-print"
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={() => void onAgree()}
          >
            {busy ? 'Checking the gate…' : 'Agree this delivery'}
          </button>
        )}
      </div>
      <div className="cd-gate">
        <div>
          <h3>Verified</h3>
          <p>
            {verified
              ? `${fmtStamp(delivery.verifiedAt, delivery.jurisdiction)}, by a named person. Nothing was posted to inventory or cost by this step on this build.`
              : agreed
                ? 'A named person asserts the goods arrived.'
                : 'Only an agreed delivery can be verified.'}
          </p>
        </div>
        {agreed && !verified && onVerify && (
          <button
            type="button"
            data-testid="verify-button"
            className="bk-btn bk-btn--main cd-no-print"
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={() => void onVerify()}
          >
            {busy ? 'Recording…' : 'I received these goods'}
          </button>
        )}
      </div>
      {!verified && (
        <Why label="What each step means">
          Agreeing needs the restaurant’s position AND the vendor’s on the record with nothing left open — or, where this
          vendor’s signed ticket is final, a signed door document. Vendor silence is never agreement here, whatever the
          law deems. Agreement is about the document; verification is about the goods and the books, and the two are never collapsed.
        </Why>
      )}

      {error && (
        <p
          data-testid="gate-error"
          role="alert"
          className="cd-alarm"
        >
          {error}
        </p>
      )}
    </section>
  )
}

export default DeliveryGates
