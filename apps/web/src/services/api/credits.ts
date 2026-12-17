/**
 * Vendor credit claims API — the money a distributor owes back.
 *
 * CLAIMED IS NOT RECOVERED. Recovery means a credit memo exists. The
 * `credited` transition requires both the amount allowed and the credit-memo
 * document id; the server refuses anything less.
 */

import { apiClient } from './client'

export type CreditState =
  | 'open'
  | 'requested'
  | 'promised'
  | 'credited'
  | 'rejected'
  | 'written_off'

/** `procurement_credits_reason_check` — the seven reasons a claim can carry. */
export type CreditReason =
  | 'overbilled_vs_ship'
  | 'qty_short'
  | 'short_shipped'
  | 'damaged'
  | 'price_variance'
  | 'never_ordered'
  | 'other'

/**
 * One house letter that belongs to a claim (ADR 0230). Moving a claim to
 * `requested` drafts one; its `status` is the letter book's own word —
 * `HOUSE_DRAFT` (not sent), `HOUSE_QUEUED` (inside its undo window), `SENT`,
 * `HOUSE_CANCELLED`, `HOUSE_FAILED`.
 */
export interface CreditLetterRef {
  id: string
  status: string
  to: string | null
  sentAt: string | null
  createdAt: string | null
}

/** What asking the vendor did to the letter book, returned with the move. */
export interface CreditLetterOutcome {
  state: 'drafted' | 'drafted_no_address' | 'no_vendor' | 'existing' | 'failed'
  id: string | null
  to: string | null
  says: string
}

export interface ProcurementCredit {
  id: string
  restaurant_id: string
  provider_id: string | null
  order_id: string | null
  document_id: string | null
  /** The invoice line the claim was raised on, when it was raised on one. */
  document_line_id?: string | null
  state: CreditState
  claimed_amount: number
  /** Bottles the claim is for, when the discrepancy was a count. */
  claimed_qty?: number | null
  credited_amount: number | null
  credit_document_id: string | null
  /**
   * The claim's own ISO 4217 code (`procurement_credits.currency`, NOT NULL).
   * Always in the `select("*")` payload and absent from this type until the
   * credits lane on the rebuilt /receipts, which is why the legacy tab printed
   * every claim in dollars.
   */
  currency?: string | null
  /** A reason CODE (`CreditReason`), not a sentence — see `summary`. */
  reason: string | null
  /** The matcher's own sentence for the discrepancy, written when the claim opened. */
  summary?: string | null
  notes: string | null
  self_evidenced: boolean
  opened_at: string
  requested_at: string | null
  promised_at: string | null
  settled_at: string | null
  /**
   * This claim's letters, newest first (ADR 0230). `null` means they could not
   * be read — unknown, never "none". Absent from a gateway older than the field.
   */
  letters?: CreditLetterRef[] | null
}

export interface RecoveryFigures {
  recovered: number
  outstanding: number
  promised: number
  rejected: number
  openClaims: number
  oldestOpenDays: number | null
  settlementRate: number | null
}

/**
 * The `byCurrency` key the gateway uses for claims that carry no currency
 * (`CURRENCY_UNRECORDED` in procurement/documents/credit-ledger.ts). An
 * engineering key, not an ISO code: read it back as "not recorded".
 */
export const CURRENCY_UNRECORDED = 'UNRECORDED'

/** A `byCurrency` key as the code a screen prints: null when none was recorded. */
export function claimCurrencyCode(key: string): string | null {
  return key === CURRENCY_UNRECORDED ? null : key
}

export interface CreditStats extends RecoveryFigures {
  selfEvidencedOpen: number
  /**
   * The same figures kept apart by the claim's currency. The top-level ones add
   * every claim together whatever its currency; nothing converts, so a screen
   * that prints money reads these. Absent from a gateway older than this field.
   * A claim with no stated currency is keyed `CURRENCY_UNRECORDED`, which is
   * not a currency and must never be printed as one.
   */
  byCurrency?: Record<string, RecoveryFigures>
  /** Rows the figures were computed from. Absent from an older gateway. */
  rowsCounted?: number
  /** True when those rows filled the server's window, so every figure is a floor. */
  capped?: boolean
}

export const creditsApi = {
  async list(opts: { state?: CreditState; providerId?: string } = {}): Promise<ProcurementCredit[]> {
    const { data } = await apiClient.get('/procurement/credits', {
      params: { state: opts.state, providerId: opts.providerId },
    })
    return data.items ?? []
  },

  async stats(): Promise<CreditStats> {
    const { data } = await apiClient.get('/procurement/credits/stats')
    return data
  },

  async transition(
    id: string,
    body: {
      to: CreditState
      creditedAmount?: number
      creditDocumentId?: string
      notes?: string
    },
  ): Promise<ProcurementCredit & { letter?: CreditLetterOutcome; recost?: CreditRecost }> {
    const { data } = await apiClient.post(`/procurement/credits/${id}/transition`, body)
    return data
  },

  /** Draft the letter again for a claim already asked for (ADR 0230). */
  async requestLetter(id: string): Promise<CreditLetterOutcome> {
    const { data } = await apiClient.post(`/procurement/credits/${id}/request-letter`)
    return data.letter
  },
}

export default creditsApi

/**
 * r110 (DD-r109-29): what recording a credit did to the cost of the bottles it
 * covers. `ok:false` is a re-cost that failed; the credit still stands.
 */
export type CreditRecost =
  | { ok: false; error: string }
  | {
      ok: true
      costField: boolean
      note?: string
      deliveries: {
        recosted: unknown[]
        kept: { inventoryId: string; reason: string }[]
        salesRestated: number
        note?: string
      }[]
    }
