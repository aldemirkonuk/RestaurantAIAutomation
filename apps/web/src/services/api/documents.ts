/**
 * Vendor documents API.
 *
 * The receiving screen reads these to pre-fill what the vendor billed and what
 * their packing slip says shipped, so a manager confirms numbers instead of
 * transcribing them.
 */

import { apiClient } from './client'

/**
 * The seal header, the request config that carries it, and the rule that keeps
 * the gateway's refusal sentence alive across the trip.
 *
 * All three moved to `./seal.ts` on 2026-09-11 (batch 69), unchanged, when the
 * two acts on ADR 0104's canonical face were sealed in `canonical.ts` and this
 * file's own note — "this is that rule, not a second copy of the policy" —
 * would otherwise have stopped being true.
 */
import { sealed, rethrowSpoken } from './seal'

export interface SealedChanges {
  stockValueDelta: string
  bottles: number
  salesCostDelta: string
  sales: number
  notKnown: number
  status: string
  currency: string | null
  orders: string[]
  /** How many deliveries the paper is linked to: a door delivery has lots but no order. */
  deliveries: number
  otherPapers: number
  /** r109 g3: the sales it re-costed, by table, newest first; latest event per sale, exact text. */
  salesList?: SettledSale[]
  /** Sales in the total that cannot be named (a delivery-path settlement carries no check). */
  salesUnnamed?: number
}

export interface SettledSale {
  id: string
  at: string | null
  wine: string | null
  quantity: number
  unit: string | null
  volumeMl: number
  voided: boolean
  table: string
  before: string | null
  after: string
}

/** r109 g2: how much of the till's drinks cost is exact, by basis, as exact decimal text. */
export interface SaleCostCoverage {
  days: number
  currency: string | null
  food: string
  total: string
  checked: string
  partial: string
  estimate: string
  other: string
  /** Drinks sold with a cost kept: the units rung on each line, not a count of lines. */
  sales: number
  /** Drinks sold whose cost was not kept (units, as above). */
  notKept: number
  /** Voided till lines (a count of lines; they rang no units). */
  voided: number
  estimateDeliveries: {
    orderId: string | null
    vendor: string | null
    deliveredAt: string | null
    cost: string
    sales: number
    paper: { state: 'in_review' | 'checked' | 'none'; documentId: string | null }
  }[]
}

export interface ProcurementDocument {
  id: string
  /** What the reader gave. The detail route sends it; a list row may leave it out. */
  extracted?: DocumentReading | null
  /** The rate the paper was filed at (newest conversion on its audit trail); null when never converted. */
  filedAt?: { from: string; to: string; rate: number; rateDate: string; sentence: string } | null
  /** Says so when that rate could not be read; a failed read is not "never converted". */
  filedAtReason?: string | null
  doc_type:
    | 'invoice'
    | 'packing_slip'
    | 'delivery_receipt'
    | 'credit_memo'
    | 'purchase_order'
    | 'statement'
    | 'sales_report'
    | 'unknown'
  source_channel: string
  doc_number: string | null
  doc_date: string | null
  status: 'received' | 'extracting' | 'needs_review' | 'verified' | 'rejected' | 'superseded'
  /**
   * ISO 4217 code the document is denominated in. Real column
   * (`procurement_documents.currency`, `varchar(3)`, defaulted to 'USD' but
   * NOT NULL-free), returned by the `select("*")` list endpoint and simply
   * absent from this type — which is why every money figure this client fed a
   * screen was printed with a hardcoded `$`. Nullable here because the column
   * is: a row inserted with an explicit NULL records no unit, and that is a
   * fact to state, not a dollar sign to assume.
   */
  currency?: string | null
  /**
   * Whether this document's money may be read, and the sentence saying why not.
   *
   * DERIVED BY THE GATEWAY, never here. `documentMoneyState` in
   * `procurement/documents/invoice-currency.ts` is the same function
   * `verifyReceipt` refuses a keyed-in unit price with, so the screen and the
   * gate cannot disagree about whether a document is held — a second
   * implementation in the browser is how a page comes to show an enabled field
   * the server will reject. Absent on responses from a gateway that predates it.
   */
  moneyState?: { priced: true } | { priced: false; reason: string }
  total: number | null
  freight: number | null
  fuel_surcharge: number | null
  split_case_fee: number | null
  delivery_fee: number | null
  tax: number | null
  other_charges: number | null
  ties_out: boolean | null
  tie_out_delta: number | null
  extraction_confidence: number | null
  notes: string | null
  created_at: string
  storage_path?: string | null
  /** Short-lived signed URL for the stored photo/PDF (detail endpoint only). */
  imageUrl?: string | null
  provider_id?: string | null
  order_id?: string | null
  /**
   * How many lines the paper has, from the list read. Null when the count did
   * not come back (unknown, not zero). Lets the page hold room for the lines
   * before they arrive.
   */
  line_count?: number | null
  filename?: string | null
}

export interface ProcurementDocumentLine {
  id: string
  line_no: number
  vendor_sku: string | null
  description: string | null
  vintage: number | null
  qty: number
  uom: string
  pack_size: number
  qty_bottles: number
  free_goods_qty: number
  unit_price: number | null
  line_total: number | null
  /**
   * What `unit_price` is quoted per, when the paper printed a basis: the price
   * is for `price_base_qty` of `price_base_uom` (e.g. 142 per 12 bottles).
   * Null or 1 means per invoiced unit.
   */
  price_base_qty?: number | null
  price_base_uom?: string | null
  allowance: number | null
  order_line_id: string | null
  /**
   * How sure the pairing is, 0–1 (`numeric(4,3)`). `1` after a human confirms
   * (documents.controller.ts:244). Null when nothing is paired — and null is
   * NOT zero: "no pairing" and "a pairing nobody scored" are different facts.
   */
  match_confidence?: number | null
  /** vendor_sku | description | qty_price | manual | edi_reference. */
  match_method?: 'vendor_sku' | 'description' | 'qty_price' | 'manual' | 'edi_reference' | null
}

/** One pairing the matcher produced, applied or merely suggested. */
export interface DocumentLineMatch {
  documentLineId: string
  orderLineId: string
  confidence: number
  substitution: boolean
  reason: string
  method?: string
}

/** Decision E49 — absence is never agreement. Render nulls as an em dash, never as a pass. */
export function dashNull(value: string | number | null | undefined): string {
  if (value == null || value === '') return '—'
  return String(value)
}

/**
 * What the ORDER a document is filed against was placed in (B4, founder
 * 2026-09-06 batch 65: "we will have time To make sure that the invoice is good
 * with the order we had").
 *
 * `failure` is not decoration. A read that broke and an order that named no
 * currency both arrive as `currency: null`, and only one of them means the
 * comparison can be trusted (ADR 0067).
 */
export interface OrderCurrencyBlock {
  id: string
  currency: string | null
  currencySource: 'vendor_usual' | 'typed' | null
  orderNumber: string | null
  failure: string | null
}

/** `GET /procurement/documents/:id/held-costs` (r107, DD-r106-23). */
export interface HeldCostsAnswer {
  taxBasisKnown: boolean
  held: Array<{
    deliveryIds: string[]
    inventoryId: string
    why: string
    /** Why it is held (r108): only `tax_basis` is about the house's tax. */
    cause: 'tax_basis' | 'currency' | 'lines' | 'other'
  }>
}

/** What `POST /procurement/documents` answers that a caller here reads. */
export interface UploadedPaper {
  documentId: string
  duplicate?: boolean
  storageError?: string
}

export interface ListOpts {
  status?: string
  docType?: string
  limit?: number
  /** Part of a vendor's name or a document number (r104 g2). */
  q?: string
  /** Only papers created before this time: the older page (r104 g2). */
  before?: string
  /** The last row's id, to break a tie on `before` (r106). */
  beforeId?: string
}

export interface DocumentsPage {
  items: ProcurementDocument[]
  hasMore: boolean
}

async function fetchDocumentsPage(opts: ListOpts): Promise<DocumentsPage> {
  const { data } = await apiClient.get('/procurement/documents', {
    params: {
      status: opts.status,
      docType: opts.docType,
      limit: opts.limit ?? 100,
      // SUMMARY rows (r41 invoices gap 2): no `extracted` / `raw_payload`; the
      // gateway derives verdict, vendor name and money state first. `forOrder`
      // keeps the full rows for the receiving workspace's pre-fill.
      view: 'summary',
      q: opts.q || undefined,
      before: opts.before,
      beforeId: opts.beforeId,
    },
  })
  return { items: data.items ?? [], hasMore: data.hasMore === true }
}

/** `GET /procurement/documents/:id/recipe-impact` (recipe-impact.reader.ts `RecipeImpact`). */
export interface RecipeImpact {
  drinks: Array<{
    cocktailId: string
    name: string
    goods: string[]
    before: number | null
    after: number | null
    change: number | null
    sentence: string
  }>
  held: Array<{ inventoryId: string; why: string }>
  sentence: string
  scope: string
}

/** GET/PUT procurement/documents/export/account-codes (gateway #3171). */
export interface BillAccountCodes {
  classes: string[]
  codes: Array<{ class: string; account_code: string; tax_type: string | null }>
}

/** GET procurement/documents/export/bills (gateway #3171). */
export interface BillsForBooks {
  format: 'xero' | 'qbo'
  csv: string
  bills: number
  creditNotes: number
  held: Array<{ documentId: string; docNumber: string | null; vendor: string | null; reason: string }>
  from: string
  to: string
  filename: string
}

export const documentsApi = {
  /**
   * The one web upload of a paper (DD-r108-24; /house's folio 0 reuses it,
   * DD-r108-10). `POST /procurement/documents` stores it for review against
   * the SESSION's house, which the gateway reads from the token, never from
   * the body. It writes no stock, cost or order. Identical bytes are kept once
   * per house.
   *
   * The desk (proposal-receipt row 3.1 surface) files a photo, a PDF, or an
   * e-invoice (UBL-TR XML, or the zip it came in) through this same call. The
   * reply is passed through whole, so the strip can say every outcome the
   * gateway names: filed, already on file (with the earlier paper), or a link
   * it refused to make.
   */
  async upload(
    params: {
      /** One file's bytes; OR `pages`, never both. */
      contentBase64?: string
      /** 2 to 10 photos of one paper, base64 JPEG/PNG in page order; the gateway composes one PDF. */
      pages?: string[]
      filename?: string
      mimeType?: string
      source?: 'upload' | 'photo'
    },
    /** 0..1 of the bytes sent so far; the read that follows is not part of it. */
    onProgress?: (sent: number) => void,
  ): Promise<DeskUploadReply & Pick<UploadedPaper, 'storageError'>> {
    // 150 s covers the gateway's 120 s read (document-extractor.service.ts)
    // with margin: the intake reads before it files, so the client's default
    // 30 s reported a long invoice as "not filed" when it was.
    const { data } = await apiClient.post(
      '/procurement/documents',
      { ...params, source: params.source ?? 'upload' },
      {
        timeout: 150_000,
        onUploadProgress: (e) => {
          if (onProgress && e.total) onProgress(Math.min(1, e.loaded / e.total))
        },
      },
    )
    return data
  },

  /** Documents linked to one order. Empty when none are attached yet. */
  async forOrder(orderId: string): Promise<ProcurementDocument[]> {
    const { data } = await apiClient.get('/procurement/documents', {
      params: { orderId, limit: 50 },
    })
    return data.items ?? []
  },

  /**
   * The same list, plus the order's OWN currency, for the surface that
   * reconciles an invoice against its order.
   *
   * One request rather than two so the two halves of the comparison come from
   * one moment: an invoice read now against an order read a second later can
   * show a mismatch that a restatement in between had already resolved.
   */
  async forOrderWithCurrency(orderId: string): Promise<{
    documents: ProcurementDocument[]
    order: OrderCurrencyBlock | null
  }> {
    const { data } = await apiClient.get('/procurement/documents', {
      params: { orderId, limit: 50 },
    })
    return { documents: data.items ?? [], order: data.order ?? null }
  },

  /** All documents for the restaurant, optionally filtered by status (needs_review / verified). */
  async list(opts: ListOpts = {}): Promise<ProcurementDocument[]> {
    return (await fetchDocumentsPage(opts)).items
  },

  /** One page with the server's own answer to "are there older ones" (r106): never guessed from a full page. */
  async listPage(opts: ListOpts = {}): Promise<DocumentsPage> {
    return fetchDocumentsPage(opts)
  },

  /**
   * How many documents the house has in one status: the number alone, no
   * documents (r41 inventory audit gap 2). A failed count rejects; it never
   * resolves to 0.
   */
  async count(opts: { status?: ProcurementDocument['status'] } = {}): Promise<number> {
    const { data } = await apiClient.get('/procurement/documents/count', {
      params: { status: opts.status },
    })
    if (typeof data?.count !== 'number') throw new Error('the document count came back in a shape this page cannot read')
    return data.count
  },

  async detail(id: string): Promise<{
    document: ProcurementDocument
    lines: ProcurementDocumentLine[]
    links: unknown[]
    /** Set when this session does not hold the house's money: the paper's and its lines' amounts are left out. */
    amountsWithheld?: true
  }> {
    const { data } = await apiClient.get(`/procurement/documents/${id}`)
    return data
  },

  /**
   * What sealing this paper changed (r108 g17): stock value and the till's
   * cost of sales, as exact decimal text in the house's money. Owners and
   * managers only; anyone else is refused in words.
   */
  async saleCostCoverage(days: 7 | 30): Promise<SaleCostCoverage> {
    try {
      const { data } = await apiClient.get('/procurement/documents/sale-cost-coverage', { params: { days } })
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  async sealedChanges(id: string): Promise<SealedChanges> {
    try {
      const { data } = await apiClient.get(`/procurement/documents/${id}/changes`)
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * Which drinks' cost a serve sealing this paper would move (r113 invoices-r113-3a,
   * gateway #3010). Owners and managers only; anyone else is refused (403). Every
   * sentence is the server's: the page does no arithmetic on these figures.
   */
  async recipeImpact(id: string): Promise<RecipeImpact> {
    try {
      const { data } = await apiClient.get(`/procurement/documents/${id}/recipe-impact`)
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * Lines whose price moved against the good's last other verified paper (r104 g4, r108 g15).
   * Information only: it never blocks a verification and never changes a cost.
   */
  async priceMoves(id: string): Promise<{
    thresholdPct: number
    paperCurrency?: string | null
    houseCurrency?: string | null
    lines: Array<
      | { lineId: string; lineNo: number; description: string | null; compared: false; reason: string }
      | {
          lineId: string
          lineNo: number
          description: string | null
          compared: true
          moved: boolean
          pct: number
          sentence: string | null
        }
    >
  }> {
    try {
      const { data } = await apiClient.get(`/procurement/documents/${id}/price-moves`)
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * Every verified paper of this house as one CSV (r108). Fetched through the
   * client because the route needs the bearer token a plain link would not
   * carry. A refusal (403) or an unreadable book arrives in the gateway's own
   * words, never as an empty file.
   */
  async verifiedCsv(opts: { lines?: boolean } = {}): Promise<string> {
    try {
      // `lines` (r110 g4): one row per line with its category, rate, net,
      // tax and deposit, and a total per money.
      const url = `/procurement/documents/export/verified.csv${opts.lines ? '?lines=1' : ''}`
      const { data } = await apiClient.get<string>(url, {
        responseType: 'text',
        transformResponse: [(raw: unknown) => raw],
      })
      if (typeof data !== 'string') throw new Error('the gateway answered without the file')
      return data
    } catch (error) {
      // The body was asked for as text, so a refusal's JSON arrives as a
      // string; read it back so the gateway's own sentence reaches the page
      // instead of "refused and gave no reason".
      const res = (error as { response?: { data?: unknown } } | null)?.response
      if (res && typeof res.data === 'string') {
        try {
          res.data = JSON.parse(res.data)
        } catch {
          /* not JSON: leave the body as it came */
        }
      }
      return rethrowSpoken(error)
    }
  },

  /**
   * Another vendor's last price for each paired line (r108 g14). Owner and
   * manager only: the gateway answers anyone else with a 403 in words.
   */
  async vendorPrices(id: string): Promise<{
    paperCurrency: string | null
    providerId: string | null
    notCompared: 'currency_unknown' | 'vendor_unknown' | null
    lines: Array<
      | { lineId: string; lineNo: number; description: string | null; compared: false; reason: string }
      | {
          lineId: string
          lineNo: number
          description: string | null
          compared: true
          cheaper: boolean
          thisPaper: number
          sentence: string | null
        }
    >
  }> {
    try {
      const { data } = await apiClient.get(`/procurement/documents/${id}/vendor-prices`)
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * What the house bought in a period, by category, per money (r110 g4,
   * #2661). Owner and manager only; a refusal (403) and a missing period (400)
   * arrive in the gateway's own words. Amounts are integer cents.
   */
  async purchasesByCategory(from: string, to: string): Promise<PurchasesByCategory> {
    try {
      const { data } = await apiClient.get<PurchasesByCategory>('/procurement/documents/purchases-by-category', {
        params: { from, to },
      })
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * The deposits each vendor holds for the house, one figure per money (r113
   * g5, gateway `deposits-held.ts`). Owner and manager only; a refusal arrives
   * in the gateway's own words. Amounts are integer cents.
   */
  async depositsHeld(): Promise<DepositsHeld> {
    try {
      const { data } = await apiClient.get<DepositsHeld>('/procurement/documents/deposits-held')
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * The account each bill row class posts to (r115 invoices-r115-5, gateway
   * #3171). Owner and manager only: anyone else gets a 403 in words.
   */
  async billAccountCodes(): Promise<BillAccountCodes> {
    try {
      const { data } = await apiClient.get<BillAccountCodes>('/procurement/documents/export/account-codes')
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * Set the codes, one entry per class; an empty code clears that class. The
   * gateway checks every class before it writes any, and answers the codes as
   * they now stand.
   */
  async setBillAccountCodes(codes: Array<{ class: string; accountCode: string; taxType: string }>): Promise<BillAccountCodes> {
    try {
      const { data } = await apiClient.put<BillAccountCodes>('/procurement/documents/export/account-codes', { codes })
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * The house's checked papers in a period as bills for Xero: the file, its
   * counts and every paper held with the gateway's reason. Nothing is summed
   * here; the gateway ties each bill to its paper to the cent or holds it.
   */
  async billsForXero(from: string, to: string): Promise<BillsForBooks> {
    try {
      const { data } = await apiClient.get<BillsForBooks>('/procurement/documents/export/bills', {
        params: { format: 'xero', from, to },
      })
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * Whether this session may take the verified CSV, in the gateway's own
   * money-role answer (r108). Anything but a plain yes reads as no, so a
   * failed or older gateway shows no link rather than one that refuses.
   */
  async verifiedCsvAllowed(): Promise<boolean> {
    const { data } = await apiClient.get<{ allowed?: unknown }>(
      '/procurement/documents/export/verified.csv/allowed',
    )
    return data?.allowed === true
  },

  /**
   * A vendor's statement against this house's papers (r109 g5): matched by
   * document number, never by amount alone. Owner and manager only.
   */
  async statementTieout(id: string): Promise<StatementTieout> {
    try {
      const { data } = await apiClient.get(`/procurement/documents/${id}/statement-tieout`)
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * Mint the one-time seal a VERIFICATION has to carry back — at the moment the
   * confirm gesture BEGINS.
   *
   * THE SEAL IS REDEEMED, NOT ASSERTED (founder, 2026-09-06 batch 64: "Decide as
   * a module: seal all three"). The gateway mints a token bound to (this
   * reviewer, this document, "verify", and the whole transcription as it stands)
   * and redeems it exactly once, so a verification proves a person did it rather
   * than asserting one did — and a line corrected between the gesture and the
   * write refuses the seal instead of putting a reviewer's name on a figure they
   * never read.
   *
   * It MUST be called when the gesture starts, never at the moment of confirm: a
   * token this request fetched for itself is the assertion model with extra
   * steps. `SwipeToConfirm`/`HoldToApprove`'s `onChallenge` is the hook that
   * guarantees the timing, and a mint that fails or returns null does NOT
   * verify.
   */
  /**
   * Which items on this paper could not be costed (their lots stay provisional),
   * and whether the house has said how it treats tax (r107, DD-r106-23).
   * Owners and managers only: anyone else gets a refusal, which the page treats
   * as "not shown to you", never as "nothing held".
   */
  async heldCosts(id: string): Promise<HeldCostsAnswer> {
    let data: unknown
    try {
      const res = await apiClient.get(`/procurement/documents/${id}/held-costs`)
      data = res.data
    } catch (error) {
      return rethrowSpoken(error)
    }
    // An answer without its list is a failed read, never "nothing held" — and
    // it must not reach the note as data, where `held.length` would take the
    // whole page down with it.
    const answer = data as { taxBasisKnown?: unknown; held?: unknown } | null
    if (
      !answer ||
      typeof answer !== 'object' ||
      typeof answer.taxBasisKnown !== 'boolean' ||
      !Array.isArray(answer.held)
    ) {
      throw new Error('Whether this paper’s cost is held could not be read.')
    }
    return answer as HeldCostsAnswer
  },

  async mintVerifySeal(id: string): Promise<string | null> {
    try {
      const { data } = await apiClient.post<{ challenge?: string }>(
        `/procurement/documents/${id}/verify-seal-challenge`,
        {},
      )
      return data?.challenge ?? null
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * Confirm the extraction is a faithful transcription of the paper document,
   * carrying the seal minted when the gesture began.
   *
   * `challenge` is not optional in practice — the gateway refuses a verification
   * without one, in words. It is typed optional so a caller that does not yet
   * mint keeps COMPILING and receives the gateway's refusal sentence rather than
   * a type error. That refusal is the honest outcome: it says, in words, that
   * the seal has to be proven and that nothing was changed.
   */
  async verify(id: string, challenge?: string | null): Promise<void> {
    try {
      await apiClient.post(
        `/procurement/documents/${id}/verify`,
        {},
        sealed(challenge),
      )
    } catch (error) {
      rethrowSpoken(error)
    }
  },

  /**
   * RULE 3 — restate what currency this invoice's money is in.
   *
   * Founder, 2026-09-06: the house may deliberately change it when the invoice
   * is other than their default. Managers and owners only; the gateway refuses
   * anyone else in a sentence, and the page disables the control with that
   * sentence rather than hiding it.
   *
   * The gateway writes the audit row FIRST and does not change the currency if
   * the log cannot be written, so a resolved promise here means both landed.
   * `sentence` is what moved, in the server's own words — rendered verbatim
   * rather than paraphrased, because it names figures this client does not have.
   */
  async restateCurrency(
    id: string,
    currency: string,
    reason?: string,
    challenge?: string | null,
    /**
     * A CONVERSION (r104 g1): the paper's own currency, the manager's rate
     * (house units per one unit of it) and the day it is from. All three or
     * none; the gateway refuses half of them in words.
     */
    fx?: { fromCurrency: string; rate: number; rateDate: string } | null,
  ): Promise<{
    currency: string
    previousCurrency: string | null
    sentence: string
    moneyRefiled: boolean
    linesRefiled: number
    lineFailures: string[]
    filedAt?: { sentence: string } | null
  }> {
    try {
      const { data } = await apiClient.patch(
        `/procurement/documents/${id}/currency`,
        { currency, reason, ...(fx ?? {}) },
        sealed(challenge),
      )
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * The house's own currency code, for the rate field. `null` when it is not
   * stated or could not be read: the rate field is then not offered, and the
   * restatement stays the plain relabel.
   */
  async houseCurrency(): Promise<string | null> {
    try {
      const { data } = await apiClient.get<{ code?: string | null; readable?: boolean }>(
        '/settings/currency',
      )
      return data?.readable !== false && data?.code ? data.code : null
    } catch {
      return null
    }
  },

  /**
   * Mint the one-time seal a RESTATEMENT has to carry back.
   *
   * The currency is named at the MINT as well as at the write, because the seal
   * is bound to the pair (the code being written, the code the document carries
   * now): a seal obtained to move a held invoice to EUR cannot be spent after
   * somebody else already filed it in USD.
   *
   * It is also the first refusal a person meets. The gateway will not mint a
   * seal for a restatement it would refuse — a caller who is not a manager or an
   * owner, or a code that is not a currency — so the hold fails at its start
   * with the reason rather than at its end after a second of ceremony.
   */
  async mintCurrencySeal(id: string, currency: string): Promise<string | null> {
    try {
      const { data } = await apiClient.post<{ challenge?: string }>(
        `/procurement/documents/${id}/currency-seal-challenge`,
        { currency },
      )
      return data?.challenge ?? null
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * Correct one extracted line by hand (pre-verification only). Returns the
   * updated line and the document's recomputed tie-out, so the caller can
   * show the arithmetic move immediately.
   *
   * NO CONCURRENCY PRECONDITION, and there is nothing to build one from.
   * `procurement_document_lines` carries `created_at` and no `updated_at`
   * (baseline_from_production.sql:4377-4400), so there is no version, no
   * etag, and no mtime to send an `If-Match` on. Two managers on one document
   * are last-write-wins. Rather than invent a column here, the page detects
   * the collision AFTER the fact: it sends one field per PATCH and compares
   * every field it did NOT send against its own cached copy of the row, so a
   * value that moved underneath is said out loud instead of silently winning.
   * A real precondition needs a migration; filed as a page-note gap.
   *
   * THE SEAL IS NOW THAT PRECONDITION, and it is stronger than the after-the-fact
   * comparison this comment describes. Since 2026-09-06 the mint hashes the line
   * AS IT STANDS together with the exact patch, so a correction written on top of
   * somebody else's is REFUSED rather than reported once it has already landed.
   * The collision notice below stays: it is what a person reads when the refusal
   * arrives, and it names which field moved.
   */
  async editLine(
    documentId: string,
    lineId: string,
    patch: Partial<
      Pick<
        ProcurementDocumentLine,
        'qty' | 'description' | 'vintage' | 'uom'
      > & { unitPrice: number | null; lineTotal: number | null; packSize: number }
    >,
    challenge?: string | null,
  ): Promise<{
    line: ProcurementDocumentLine
    tieOut: { computedLinesTotal: number; tieOutDelta: number | null; tiesOut: boolean | null }
  }> {
    try {
      const { data } = await apiClient.patch(
        `/procurement/documents/${documentId}/lines/${lineId}`,
        patch,
        sealed(challenge),
      )
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * Mint the one-time seal a LINE CORRECTION has to carry back.
   *
   * THE PATCH GOES TO THE MINT TOO, and that is the point: the seal is taken over
   * the correction about to be made, so a gesture obtained for "qty 14" cannot be
   * spent to write 140. The caller must send the SAME patch object to both — the
   * page does, because both come from one commit.
   */
  async mintLineEditSeal(
    documentId: string,
    lineId: string,
    patch: Record<string, unknown>,
  ): Promise<string | null> {
    try {
      const { data } = await apiClient.post<{ challenge?: string }>(
        `/procurement/documents/${documentId}/lines/${lineId}/edit-seal-challenge`,
        patch,
      )
      return data?.challenge ?? null
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * Run the line matcher.
   *
   * `applied` pairings were **written to the database** by this call —
   * unambiguous vendor-SKU matches above the auto threshold
   * (line-matcher.ts:282-296, documents.controller.ts:209-224). They are a
   * fait accompli, not a proposal, so a caller that shows them must also offer
   * to undo them (`linkLine(…, null)`). `suggested` is the half that is never
   * persisted until a human confirms it.
   */
  async match(id: string): Promise<{
    applied: DocumentLineMatch[]
    suggested: DocumentLineMatch[]
    unmatchedDocumentLineIds: string[]
    unmatchedOrderLineIds: string[]
  }> {
    const { data } = await apiClient.post(`/procurement/documents/${id}/match`, {})
    return data
  },

  /** Confirm (or clear) one suggested line pairing. */
  async linkLine(documentId: string, lineId: string, orderLineId: string | null): Promise<void> {
    await apiClient.post(`/procurement/documents/${documentId}/lines/${lineId}/link`, {
      orderLineId,
    })
  },

  /**
   * What became of each file that arrived by email (proposal-receipt row 1.2):
   * the gateway records an outcome per attachment, so a file that was not
   * filed is named with its reason instead of simply being absent.
   */
  async arrivals(limit = 30): Promise<{ items: EmailArrival[]; more: boolean }> {
    const { data } = await apiClient.get('/procurement/documents/arrivals', {
      params: { limit },
    })
    return { items: data.items ?? [], more: Boolean(data.more) }
  },

  /**
   * MONTH CLOSE (r112 invoices-r112-1, gateway #2804). Owners and managers
   * read; the gateway refuses staff in words. Money is six places rounded once
   * to a decimal string server-side, so it is printed as sent, never summed.
   */
  async costPeriods(from?: string, to?: string): Promise<CostPeriods> {
    try {
      const { data } = await apiClient.get<CostPeriods>('/procurement/cost-periods', {
        params: { from, to },
      })
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * PRICE MOVERS (r112 invoices-r112-2, gateway #2794 + #2833): what each
   * price change cost the house over a window (from/to YYYY-MM-DD). Owners and
   * managers; the gateway refuses staff in words. Money is exact decimal
   * strings: print them as sent, never parseFloat and add them.
   */
  async priceMovers(from: string, to: string): Promise<PriceMovers> {
    try {
      const { data } = await apiClient.get<PriceMovers>('/procurement/documents/price-movers', {
        params: { from, to },
      })
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },
  /** The owner closes a month (YYYY-MM). A 403 or 409 keeps the gateway's words. */
  async closeMonth(month: string): Promise<{
    month: string
    closed: true
    salesCost: string | null
    salesUncosted: number
    goodsCounted: number
  }> {
    try {
      const { data } = await apiClient.post('/procurement/cost-periods/close', { month })
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /** The owner reopens the latest closed month (YYYY-MM). */
  async reopenMonth(
    month: string,
  ): Promise<{ month: string; closed: false; correctionsFoldedBack: number }> {
    try {
      const { data } = await apiClient.post('/procurement/cost-periods/reopen', { month })
      return data
    } catch (error) {
      return rethrowSpoken(error)
    }
  },

  /**
   * Split a mixed-case line into the goods it holds (r111 invoices-r111-g5).
   * The parts must hold exactly the line's bottles; an empty list clears the
   * split. The answer carries each part's money, shared to the cent.
   */
  async setLineParts(documentId: string, lineId: string, parts: LinePartRequest[]): Promise<{ lineNo: number; parts: LinePart[] }> {
    const { data } = await apiClient.put(`/procurement/documents/${documentId}/lines/${lineId}/parts`, { parts })
    return data
  },

  /**
   * Read a kept but unread paper's own file once more. It writes the paper's
   * lines and no stock, cost or order. As long as an upload's read: the gateway
   * allows the model 120 s.
   */
  async readAgain(documentId: string): Promise<DeskUploadReply> {
    const { data } = await apiClient.post(`/procurement/documents/${documentId}/read-again`, {}, { timeout: 150_000 })
    return data
  },

  /** Every split line of this paper, by line then part. */
  async lineParts(documentId: string): Promise<{ parts: LinePart[] }> {
    const { data } = await apiClient.get(`/procurement/documents/${documentId}/parts`)
    return data
  },

  /** The order lines a split may name: every line of every order linked to the paper. */
  async splitChoices(documentId: string): Promise<{ orderLines: SplitChoice[] }> {
    const { data } = await apiClient.get(`/procurement/documents/${documentId}/split-choices`)
    return data
  },
}

/** The gateway's answer to one desk upload (`POST /procurement/documents`). */
export interface DeskUploadReply {
  documentId: string | null
  duplicate: boolean
  document: {
    docType?: string
    docNumber?: string | null
    warnings?: string[]
    einvoice?: { kind: string; signed: boolean; signatureChecked: false } | null
  } | null
  duplicateOf?: { documentId: string; docNumber: string; reason: string }
  linkRefused?: string[]
  amountsWithheld?: true
  /** The paper is kept but nobody read it, and why (the reader was off or busy). */
  unread?: string
}

/** What the reader was unsure of; `lineNo` null is the paper as a whole. */
export interface FieldCheck {
  lineNo: number | null
  field: string
  why: string
}

/**
 * The paper as the reader gave it. Only the keys a page reads are named. Staff
 * get the lines without `fieldChecks`, whose sentences may hold amounts.
 */
export interface DocumentReading {
  fieldChecks?: FieldCheck[]
  /** `unreadQty`: the stored 0 is a quantity nobody read. It goes once a person types one. */
  lines?: Array<{ lineNo: number; unreadQty?: true } & Record<string, unknown>>
}

/** One emailed attachment and what became of it. */
export interface EmailArrival {
  id: string
  filename: string | null
  mimeType: string | null
  sizeBytes: number | null
  arrivedAt: string
  state: 'pending' | 'ingested' | 'duplicate' | 'failed' | 'not_a_document' | 'backlog'
  documentId: string | null
  reason: string | null
  attempts: number
}

/** One month of GET /procurement/cost-periods; money as exact decimal strings. */
export interface CostPeriodMonth {
  month: string
  closed: boolean
  closedAt: string | null
  closedBy: string | null
  salesCost: string | null
  adjustments: string | null
  corrections: number
  costOfGoods: string | null
  salesUncosted: number
  /** "includes N corrections to closed months", else null. */
  note: string | null
}

export interface CostPeriods {
  /** True when the house has no usable clock; `message` says so in words. */
  timeZoneMissing: boolean
  message?: string
  timeZone?: string
  months: CostPeriodMonth[]
  latestClosed: string | null
  nextToClose: string | null
  canClose: boolean
  canReopen: boolean
}

export type PriceMoverCause = 'no_currency' | 'no_tax_basis' | 'no_price' | 'unit_differs'

export interface PriceMover {
  inventoryId: string
  formatMl: number | null
  name: string
  currency: string
  taxBasis: 'inclusive' | 'exclusive'
  /** Exact decimal strings, e.g. "12.40" and "-3.10". */
  first: string
  last: string
  impact: string
  lines: number
}

export interface PriceMovers {
  from: string
  to: string
  increases: PriceMover[]
  decreases: PriceMover[]
  all: PriceMover[]
  hiddenUnderThreshold: number
  totals: { currency: string; taxBasis: 'inclusive' | 'exclusive'; impact: string }[]
  notCompared: { lineId: string; goodName: string; cause: PriceMoverCause }[]
  papers?: number
  lines?: number
  unmapped?: number
  creditsNotApplied?: number
}


/** One part of a split line, as the gateway sends it. Money is a string to the cent. */
export interface LinePart {
  lineNo: number
  partNo: number
  inventoryId: string | null
  orderLineId: string | null
  qtyBottles: number
  amount: string | null
  amountSource: 'printed' | 'shared' | null
  allowance: string | null
  deposit: string | null
}

export interface LinePartRequest {
  inventoryId?: string | null
  orderLineId?: string | null
  qtyBottles: number
  printedAmount?: string | null
}

export interface SplitChoice {
  orderLineId: string
  inventoryId: string | null
  name: string | null
  vintage: number | null
  bottles: number | null
}

/**
 * Pick the document to trust for each role.
 *
 * Newest wins, and a human-verified document beats an unverified one regardless
 * of age — a manager who has checked a transcription against the paper has said
 * something stronger than "this arrived more recently".
 */
export function pickDocuments(docs: ProcurementDocument[]) {
  const usable = docs.filter((d) => d.status !== 'rejected' && d.status !== 'superseded')
  const best = (type: ProcurementDocument['doc_type']) =>
    usable
      .filter((d) => d.doc_type === type)
      .sort((a, b) => {
        const av = a.status === 'verified' ? 1 : 0
        const bv = b.status === 'verified' ? 1 : 0
        if (av !== bv) return bv - av
        return b.created_at.localeCompare(a.created_at)
      })[0] ?? null

  return {
    invoice: best('invoice'),
    packingSlip: best('packing_slip'),
    creditMemo: best('credit_memo'),
  }
}

/**
 * Charges to fold into landed cost.
 *
 * Freight, fuel surcharge and split-case fees are cost components, not price
 * variances — treating them as a price deviation makes every delivery from a
 * house that charges freight look like a vendor error. Tax is excluded on
 * purpose: it is not part of the cost of the goods.
 */
export function allocatedChargesFor(doc: ProcurementDocument | null): number {
  if (!doc) return 0
  return (
    (doc.freight ?? 0) +
    (doc.fuel_surcharge ?? 0) +
    (doc.split_case_fee ?? 0) +
    (doc.delivery_fee ?? 0) +
    (doc.other_charges ?? 0)
  )
}

export default documentsApi

/** r109 g5: one statement row against the house's paper of that number. */
export interface StatementTieoutRow {
  docNumber: string | null
  docDate: string | null
  kind: 'invoice' | 'credit'
  amount: string | null
  verdict: 'checked_same' | 'on_file_not_checked' | 'amount_differs' | 'never_received' | 'not_compared'
  /** Statement minus paper; only for amount_differs. */
  differsBy: string | null
  reason: string | null
  paperId: string | null
}

export interface StatementTieout {
  currency: string | null
  providerId: string | null
  notCompared: 'vendor_unknown' | null
  entriesRead: number
  rows: StatementTieoutRow[]
  /** Only papers in the statement's money; each row says its own money (r110 F3). */
  notOnStatement: { id: string; docNumber: string | null; docDate: string | null; total: string | null; currency: string | null; kind: 'invoice' | 'credit' }[]
  /** Papers left out of notOnStatement because their money is another or not known. */
  notOnStatementOtherMoney?: number
  paymentsIgnored: number
}

/** What one vendor holds in one money (gateway `deposits-held.ts`). Cents. */
export interface VendorDeposits {
  vendorId: string | null
  /** null when the papers name no vendor. */
  vendor: string | null
  currency: string
  /** Deposits paid less deposits credited back. */
  held: number
  /** CRV paid: back only if the house redeems the containers. */
  crv: number
  papers: number
}
export interface DepositsHeld {
  vendors: VendorDeposits[]
  papersWithoutCurrency: number
}

/** One money's purchases (gateway `purchases-by-category.ts`). Cents. */
export interface CurrencyPurchases {
  currency: string
  papers: number
  /** Every class, 0 when none bought; charges and paper tax spread in. */
  classes: Record<string, number>
  /** Deposits, kept out of cost. */
  deposits: number
  /** Σ classes + deposits: the papers' totals to the cent. */
  total: number
  vat: Array<{ rate: string; net: number }>
  taxPrinted: number
}
export interface PurchasesByCategory {
  currencies: CurrencyPurchases[]
  papersWithoutCurrency: number
  /** Checked papers with no date: they fall in no period (gateway `papersWithoutDate`). */
  papersWithoutDate?: number
}
