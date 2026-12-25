import { lineGeometryForPdf } from "../canonical/pdf-line-geometry";
import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { createHash } from "crypto";
import { DatabaseService } from "../../database/database.service";
import {
  DocumentExtractorService,
  stripJsonFence,
} from "./document-extractor.service";
import { normalizeUom, SourceChannel, toBottles } from "./document-types";
import {
  applyCurrencyRules,
  planRefile,
  refilingSentence,
  type DocumentMoney,
  type RefilePlan,
  type RefileSource,
} from "./invoice-currency";
import { filedAtSentence } from "./fx-convert";
import { applyTieOut, moneyEquals, ParsedDocument, ParsedLine } from "./parsed-document";
import { UnreadableFileError } from "./photo-file";
import { readSupplierSheet } from "./sheet/supplier-sheet";
import {
  ModelClientError,
  ModelSpendCeilingError,
  ModelSpendLedgerUnreadableError,
} from "../../common/model-client/model-client.service";
import { parsedFromDocumentRows, withQtyAnswered } from "../canonical/from-document-rows";
import { LineMatch, matchLines, MatchLinesResult } from "./line-matcher";
import { looksLikeX12, parseX12 } from "./x12";
import { readEinvoiceFile } from "./efatura";
import { normalizeTaxId } from "../vendor-identity/tax-identity";
// A pure reader, no Nest dependency and no network: the 832 the document door
// stores and the 832 `distributor-feed` prices are read by ONE parser, so a
// catalogue cannot be classified one way here and another way there.
import {
  looksLikeEdi832,
  readEdi832Header,
} from "../../distributor-feed/parse-edi832";
import { runWithNewCorrelationId } from "../../common/model-client/correlation";
import {
  CanonicalDocumentService,
  ReadResult,
} from "../canonical/canonical-document.service";
import {
  DocumentStamp,
  isSameNumberCollision,
  duplicateReason,
  VendorResolution,
  VendorResolutionService,
} from "../vendor-identity/vendor-resolution.service";

/**
 * The earlier paper a duplicate answer names (proposal-receipt §3, Phase 1A
 * row 1.4; QA round 3 on PR #775). `reason` is the sentence written on the
 * paper; `keptVerdict` is a stronger verdict the paper already carried, which
 * a number collision did not replace.
 */
export interface DuplicateOf {
  documentId: string;
  docNumber: string;
  reason: string;
  keptVerdict?: string;
}

/** What the vendor stamp came to, in the shape the intake replies carry. */
function stampAnswer(stamp: DocumentStamp | null): {
  duplicateOf?: DuplicateOf;
  vendorStampError?: string;
} {
  if (!stamp || stamp.kind === "stamped") return {};
  if (stamp.kind === "failed") return { vendorStampError: stamp.error };
  return {
    duplicateOf: {
      documentId: stamp.earlier.documentId,
      docNumber: stamp.earlier.docNumber,
      reason: stamp.reason,
      ...(stamp.keptVerdict ? { keptVerdict: stamp.keptVerdict } : {}),
    },
    ...(stamp.recordError ? { vendorStampError: stamp.recordError } : {}),
  };
}

/**
 * DocumentIntakeService — the single door every vendor document comes through.
 *
 * Four channels feed it (email attachment, photo at the door, web upload, EDI /
 * SFTP drop) and they converge here into one `procurement_documents` row before
 * anything else in procurement sees them. Keeping the convergence this early is
 * the point: the four-way match, line matching and the credit ledger must be
 * unable to tell how a document arrived, because the moment a verdict depends on
 * the channel, "we photographed it" and "they sent it electronically" start
 * producing different answers about the same delivery — and the restaurant loses
 * that argument with its distributor.
 *
 * NOTHING HERE WRITES STOCK, COST OR ORDERS. Intake produces a document and its
 * lines, at status `received` or `needs_review`. Applying it to a delivery is a
 * separate, human-initiated step. The feature this replaces (InvoiceScannerModal,
 * 487 lines pointed at a 404) was built the other way round: it would have posted
 * whatever a model read off a photograph straight into inventory, bypassing the
 * match engine entirely.
 *
 * IDEMPOTENT BY CONTENT. Documents are keyed on sha256 per restaurant, so every
 * channel can retry freely without coordinating, and the same invoice arriving
 * by email, by photograph and as an 810 is one row rather than three. Content
 * addressing rather than doc_number, because a photographed packing slip often
 * carries no number and two distributors happily reuse each other's numbering.
 */

export interface IntakeInput {
  restaurantId: string;
  providerId?: string | null;
  orderId?: string | null;
  source: SourceChannel;
  /** Raw bytes. Either this or `text` must be given. */
  buffer?: Buffer | null;
  /** Already-decoded text, for EDI arriving as a string. */
  text?: string | null;
  filename?: string | null;
  mimeType?: string | null;
  /** Where this came from — attachment id, message id, upload id. */
  sourceRef?: string | null;
  /** Object path in the vendor-attachments bucket, when already stored. */
  storagePath?: string | null;
}

export interface IntakeResult {
  documentId: string | null;
  parsed: ParsedDocument | null;
  /**
   * True when this exact content was already ingested — or when this paper's
   * (vendor, type, number) is already on file, which `duplicateOf` then names.
   */
  duplicate: boolean;
  /**
   * The earlier live paper holding this paper's vendor, type and number. Set
   * when the vendor stamp collided (`documentId` is then THIS paper, stored
   * with no vendor and a `duplicate` verdict) and when the insert itself
   * collided because the caller named the vendor (`documentId` is then the
   * earlier paper, and no second row was written).
   */
  duplicateOf?: DuplicateOf;
  /**
   * The vendor was resolved and could NOT be written on the paper, or a
   * duplicate was found and could not be recorded on it. The document is on
   * the record; this says what is missing from it (ADR 0067).
   */
  vendorStampError?: string;
  error?: string;
  /**
   * The original bytes arrived and could NOT be stored (ADR 0067).
   *
   * Distinct from `error`, which means the document itself did not land. This
   * one says: the document is on the record and readable, and the file beside
   * it is missing because a write failed — never because none was sent. Absent
   * when the upload succeeded or when the channel carried no bytes to store.
   */
  storageError?: string;
  /**
   * ADR 0104 D15 — what resolving the vendor from the seller party answered.
   *
   * Present on every ingest that produced a document, including the refusals:
   * `unresolved` (the paper names no identity we can verify) and `unavailable`
   * (we could not look) are answers, and omitting them would leave the caller
   * unable to tell either from "resolution never ran".
   */
  vendor?: VendorResolution;
  /**
   * The paper is on file and nobody has read it, because the reader was off or
   * did not answer. The sentence to show, whoever is asking.
   */
  unread?: string;
}

/** What the extraction door reports back beyond the document itself. */
export interface ExternalExtractionResult {
  warnings: string[];
  tieOut: {
    computedLinesTotal: number | null;
    tieOutDelta: number | null;
    tiesOut: boolean | null;
  };
  /**
   * The append-only revision this apply wrote (ADR 0104 D5), or the reason it
   * could not be written. NEVER omitted on failure: a document whose lines
   * landed and whose revision did not is a different thing from one where both
   * did, and collapsing them is this repository's absence-as-health fault.
   */
  revision: ReadResult<{ revision: number; id: string }>;
  /** ADR 0104 D15 — what resolving the vendor answered on this read. */
  vendor?: VendorResolution;
  /** As on `IntakeResult`: the paper this one's number collided with. */
  duplicateOf?: DuplicateOf;
  /** As on `IntakeResult`: the vendor stamp, or its record, did not land. */
  vendorStampError?: string;
}

/** How many link writes the pairing check keeps in flight at once. */
const LINK_WRITE_GROUP = 8;

@Injectable()
export class DocumentIntakeService {
  private readonly logger = new Logger(DocumentIntakeService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly extractor: DocumentExtractorService,
    private readonly canonical: CanonicalDocumentService,
    private readonly vendorResolution: VendorResolutionService,
  ) {}

  /**
   * A DOOR COUNT — a document we AUTHOR, not one we read (ADR 0104 D2/D11, S6).
   *
   * Every other path through this service reads a document somebody else wrote
   * and records how confident it is about what it read. This one records what a
   * person standing at the door SAYS they counted. Nothing is extracted, so:
   *
   *   * `extraction_confidence` and `extraction_model` are **NULL, not 0**. A
   *     zero would be a confidence somebody computed; NULL is "nothing read
   *     this, so there is no such number".
   *   * `direction = issued_by_us` (S6). A receiving advice is ours. Reading it
   *     as a vendor document would put our own count behind the vendor's
   *     authority in every comparison the delivery makes.
   *   * `doc_number` stays NULL. Nobody printed a number on it, and the partial
   *     unique index on (restaurant, provider, type, number) would otherwise
   *     make a second count of the same vendor a duplicate-key error.
   *   * `status = 'received'`, never `verified`. A count one person typed has
   *     not been checked by anyone else, and `verified` is the word this
   *     product uses for a human standing behind a document.
   *
   * A LINE NOBODY COUNTED IS ABSENT, NOT ZERO (ADR 0103 A6). The door screen
   * submits only the lines somebody actually counted; a line missing from this
   * document keeps the canonical `received: "not_counted"` it already has. That
   * is why there is no `notCounted` flag here and why a body with zero lines is
   * refused — an empty count is not a count, and a truck that arrived empty is a
   * rejection, which is a different door.
   *
   * THE SIGNATURE IS EVIDENCE, AND IT GATES AGREEMENT. `signedBy` is stored in
   * the `extracted` snapshot because ADR 0103 D3's second route to `AGREED` is
   * "a door signature where a per-vendor setting says the signed delivery ticket
   * is final". `DeliveryService.agree` reads it from there, and a count with no
   * signature simply cannot reach that rule.
   */
  async recordDoorCount(input: {
    restaurantId: string;
    providerId?: string | null;
    countedBy: string | null;
    countedAt?: string | null;
    lines: {
      lineNo: number;
      description?: string | null;
      vendorSku?: string | null;
      qty: number;
      uom: string;
      packSize?: number | null;
      vintage?: number | null;
      formatMl?: number | null;
      /** The shelf this line is about, when the door knows it (ADR 0103 A1). */
      inventoryId?: string | null;
    }[];
    /** Who signed the vendor's ticket at the door, when anyone did. */
    signedBy?: string | null;
    note?: string | null;
    /** One photograph of the goods, as evidence. */
    photo?: {
      bytes: Buffer;
      filename?: string | null;
      mimeType?: string | null;
    } | null;
    /** The paper this count is of (r24); its lines keep the paper's line numbers. */
    countedFor?: string | null;
  }): Promise<IntakeResult> {
    if (!input.lines.length)
      return {
        documentId: null,
        parsed: null,
        duplicate: false,
        error:
          "A door count with no lines is not a count. Submit the lines somebody counted; a line nobody counted is simply absent and stays 'not counted'.",
      };

    const countedAt = input.countedAt ?? new Date().toISOString();
    const lines: ParsedLine[] = input.lines.map((l) => {
      const uom = (normalizeUom(l.uom) ?? "bottle") as ParsedLine["uom"];
      const packSize = l.packSize && l.packSize >= 1 ? l.packSize : 1;
      return {
        lineNo: l.lineNo,
        vendorSku: l.vendorSku ?? null,
        description: l.description ?? null,
        vintage: l.vintage ?? null,
        formatMl: l.formatMl ?? null,
        qty: l.qty,
        uom,
        packSize,
        qtyBottles: toBottles(l.qty, uom, packSize),
        freeGoodsQty: 0,
        // NO MONEY AT THE DOOR (D11). Not zero — absent. A price of 0.00 on a
        // receiving advice is a claim that the goods were free.
        unitPrice: null,
        lineTotal: null,
        allowance: null,
        deposit: null,
        priceBaseQty: null,
        priceBaseUom: null,
      };
    });

    const parsed: ParsedDocument = applyTieOut({
      docType: "receiving_advice",
      docNumber: null,
      docDate: countedAt.slice(0, 10),
      deliveredDate: countedAt.slice(0, 10),
      referencesDocNumber: null,
      poNumber: null,
      vendorName: null,
      vendorAccount: null,
      // A door count carries no money, so it carries no currency either.
      currency: null,
      subtotal: null,
      freight: null,
      fuelSurcharge: null,
      splitCaseFee: null,
      deliveryFee: null,
      depositTotal: null,
      tax: null,
      otherCharges: null,
      discountTotal: null,
      total: null,
      lines,
      computedLinesTotal: null,
      tieOutDelta: null,
      tiesOut: null,
      confidence: 0,
      warnings: [],
      extractionModel: null,
    } as unknown as ParsedDocument);

    /**
     * Content-addressed, INCLUDING the moment it was stated.
     *
     * A re-count an hour later is a different document even when every number
     * is the same — the fact being recorded is "this is what we counted at
     * 09:41", and hashing only the numbers would make the second count
     * disappear as a duplicate of the first.
     */
    const sha256 = createHash("sha256")
      .update(
        JSON.stringify({
          restaurantId: input.restaurantId,
          providerId: input.providerId ?? null,
          countedAt,
          lines: input.lines,
        }),
      )
      .digest("hex");

    /**
     * THE SAME COUNT, TWICE, IS ANSWERED — NOT LEAKED (v3.0-TECH-DEBT 2026-09-06,
     * finding 4).
     *
     * `uq_pd_restaurant_sha256` catches this correctly, but a receiver who
     * pressed the button twice was told `duplicate key value violates unique
     * constraint "uq_pd_restaurant_sha256"` with a 422 indistinguishable from a
     * malformed body. The sentence that matters is: this exact count is already
     * recorded, and here it is. The read is not a substitute for the index —
     * the index is still what makes it true under a race, and the 23505 below
     * comes back through this same sentence.
     */
    const already = await this.db
      .getClient()
      .from("procurement_documents")
      .select("id")
      .eq("restaurant_id", input.restaurantId)
      .eq("sha256", sha256)
      .maybeSingle();
    if (already.error)
      return {
        documentId: null,
        parsed: null,
        duplicate: false,
        error: `the door count could not be recorded: the duplicate check failed (${already.error.message}), and a count written without it could silently double a document`,
      };
    if (already.data?.id)
      return {
        documentId: (already.data as { id: string }).id,
        parsed,
        duplicate: true,
      };

    let storagePath: string | null = null;
    let storageError: string | undefined;
    if (input.photo?.bytes?.length) {
      const stored = await this.persistOriginalBytes(
        {
          restaurantId: input.restaurantId,
          source: "manual",
          buffer: input.photo.bytes,
          filename: input.photo.filename ?? "door-count.png",
          mimeType: input.photo.mimeType ?? null,
        },
        sha256,
        input.photo.bytes,
      );
      storagePath = stored.path;
      if (stored.failure) storageError = stored.failure;
    }

    const snapshot = {
      ...(parsed as unknown as Record<string, unknown>),
      countedAt,
      countedBy: input.countedBy,
      // The paper read back by its own sheet to say what each line received.
      countedFor: input.countedFor ?? null,
      note: input.note ?? null,
      // ADR 0103 D3's second route to AGREED reads this. Absent means nobody
      // signed, which is a fact about the door, not a missing field.
      signature: input.signedBy
        ? { signedBy: input.signedBy, signedAt: countedAt }
        : null,
    };

    // Inline literals, never a spread: `check_order_capture_contract.py` can
    // only read a write whose column names are literal.
    const { data, error } = await this.db
      .getClient()
      .from("procurement_documents")
      .insert({
        restaurant_id: input.restaurantId,
        provider_id: input.providerId ?? null,
        doc_type: "receiving_advice",
        direction: "issued_by_us",
        source_channel: "manual",
        doc_number: null,
        doc_date: countedAt.slice(0, 10),
        references_doc_number: null,
        storage_path: storagePath,
        content_type: input.photo?.mimeType ?? null,
        file_bytes: input.photo?.bytes?.length ?? null,
        raw_payload: null,
        extracted: snapshot,
        // NULL, NOT 0 — see the header. Nothing read this document.
        extraction_confidence: null,
        extraction_model: null,
        currency: null,
        subtotal: null,
        total: null,
        computed_lines_total: null,
        tie_out_delta: null,
        ties_out: null,
        status: "received",
        source_ref: input.countedBy ? `user:${input.countedBy}` : null,
        sha256,
        notes: input.note ?? null,
      })
      .select("id")
      .single();

    if (error) {
      // The race the pre-check cannot close: two receivers pressing at once.
      // The index is what makes the guarantee; this turns its 23505 into the
      // same sentence rather than a constraint name.
      if (error.code === "23505") {
        const raced = await this.db
          .getClient()
          .from("procurement_documents")
          .select("id")
          .eq("restaurant_id", input.restaurantId)
          .eq("sha256", sha256)
          .maybeSingle();
        if (raced.data?.id)
          return {
            documentId: (raced.data as { id: string }).id,
            parsed,
            duplicate: true,
          };
      }
      return {
        documentId: null,
        parsed: null,
        duplicate: false,
        error: `the door count could not be recorded: ${error.message}`,
      };
    }
    if (!data)
      return {
        documentId: null,
        parsed: null,
        duplicate: false,
        error:
          "the door count insert returned no row and no error, so it cannot be reported as recorded",
      };

    const documentId = (data as { id: string }).id;
    const lineErr = await this.insertDocumentLines(
      documentId,
      input.restaurantId,
      lines,
      null,
    );
    if (lineErr)
      return {
        documentId,
        parsed,
        duplicate: false,
        // The document row exists; the lines do not. Saying "the count failed"
        // would leave a caller believing nothing was written.
        error: `the door count document ${documentId} was written but its lines were not: ${lineErr.message}`,
      };

    // WHICH SHELF EACH COUNTED LINE IS ABOUT (ADR 0103 A1).
    //
    // Written here rather than through `ParsedLine`, deliberately: a parsed
    // document is what a DOCUMENT said, and no document says which of this
    // restaurant's items a line is. The door knows because a person picked it.
    // A line with no id keeps NULL and the booking path reports it as not
    // booked, with the reason — it is never matched by description.
    for (const l of input.lines) {
      if (!l.inventoryId) continue;
      const linked = await this.db
        .getClient()
        .from("procurement_document_lines")
        .update({ inventory_id: l.inventoryId })
        .eq("document_id", documentId)
        .eq("line_no", l.lineNo);
      if (linked.error)
        return {
          documentId,
          parsed,
          duplicate: false,
          error: `the door count document ${documentId} was written but line ${l.lineNo} could not be linked to item ${l.inventoryId}: ${linked.error.message}. Nothing was booked — booking onto a line whose item is unknown is the failure this refuses.`,
        };
    }

    return {
      documentId,
      parsed,
      duplicate: false,
      ...(storageError ? { storageError } : {}),
    };
  }

  /**
   * Ingest one document. Never throws — intake sits behind an email webhook and
   * a receiving screen, and a document it cannot read must not take down the
   * path that delivered it. Failures come back in `error` and are recorded on
   * the row so a human can see the thing exists and needs attention, rather than
   * it vanishing.
   */
  async ingest(input: IntakeInput): Promise<IntakeResult> {
    try {
      const bytes =
        input.buffer ??
        (input.text != null ? Buffer.from(input.text, "utf8") : null);
      if (!bytes?.length)
        return {
          documentId: null,
          parsed: null,
          duplicate: false,
          error: "empty document",
        };

      const sha256 = createHash("sha256").update(bytes).digest("hex");

      const existing = await this.db
        .getClient()
        .from("procurement_documents")
        .select("id, provider_id, doc_type, status, extraction_confidence, storage_path")
        .eq("restaurant_id", input.restaurantId)
        .eq("sha256", sha256)
        .maybeSingle();
      if (existing.data?.id) {
        const again = await this.readUnreadPaper(existing.data as UnreadPaperRow, input, bytes);
        if (again && !("stillUnread" in again)) return again;
        return {
          documentId: existing.data.id,
          parsed: null,
          duplicate: true,
          ...unreadNote(again?.stillUnread),
        };
      }

      // Decision E47 — the photo and upload channels arrive as a `buffer`
      // with no `storagePath` of their own (the email channel already has
      // one, set when rabbitmq-bridge persisted the attachment). Without
      // this, storage_path lands NULL and the receipts page has nothing to
      // show beside the extracted lines, and a disputed credit has no
      // photograph to point a distributor at.
      const stored = await this.persistOriginalBytes(input, sha256, bytes);
      const resolvedInput: IntakeInput = { ...input, storagePath: stored.path };

      const parsed = await this.route(input, bytes);
      // A failed upload travels on the document's own warnings, so it reaches
      // `notes` on the row and the canonical page's read-notes strip. It is
      // NOT folded into `error`: the document itself was read and stored, and
      // failing the ingest would discard a readable document over a photo.
      const twin = await this.unsettledTwin(input, parsed);
      const said = [stored.failure, twin].filter((w): w is string => !!w);
      const parsedWithStorage = said.length
        ? { ...parsed, warnings: [...parsed.warnings, ...said] }
        : parsed;
      // THE SAME E-INVOICE AGAIN IS THE SAME PAPER (ADR 0261 W43). Its ETTN is
      // unique per house; a second file carrying it (re-sent mail, the zip
      // and the bare XML, another integrator's copy) is answered with the
      // paper already on file. The unique index catches a race (`persist`).
      if (parsedWithStorage.ettn) {
        const earlier = await this.paperWithEttn(
          input.restaurantId,
          parsedWithStorage.ettn,
        );
        if (earlier)
          return {
            documentId: earlier.documentId,
            parsed: parsedWithStorage,
            duplicate: true,
            duplicateOf: earlier,
            ...(stored.failure ? { storageError: stored.failure } : {}),
          };
      }

      const persisted = await this.persist(
        resolvedInput,
        sha256,
        bytes,
        parsedWithStorage,
      );
      // The caller named the vendor and the number is already on file under
      // it: no second row exists, so the answer is the earlier paper.
      if (persisted.duplicateOf)
        return {
          documentId: persisted.documentId,
          parsed: parsedWithStorage,
          duplicate: true,
          duplicateOf: persisted.duplicateOf,
          ...(stored.failure ? { storageError: stored.failure } : {}),
        };
      // Another path filed these exact bytes between the sha check above and
      // the insert: the answer is that row, as a duplicate, and it is never
      // resolved or stamped a second time.
      if (persisted.sameBytes)
        return {
          documentId: persisted.documentId,
          parsed: null,
          duplicate: true,
          ...(stored.failure ? { storageError: stored.failure } : {}),
        };
      const documentId = persisted.documentId;

      /**
       * ADR 0104 D15 — the vendor, from the seller party the document PRINTED.
       *
       * Runs here rather than inside `persist` because resolution needs the
       * document's own id: rule 2 writes `created_from_document_id` and the
       * append-only log is keyed on the document. It is deliberately not
       * allowed to fail the ingest — a document whose vendor we could not
       * resolve is still a document, and D15's answer for that case is
       * `unresolved` with a sentence, never a discarded upload.
       */
      const resolved = documentId
        ? await this.resolveVendorFor(
            documentId,
            resolvedInput,
            parsedWithStorage,
          )
        : null;
      const stamped = stampAnswer(resolved?.stamp ?? null);

      return {
        documentId,
        parsed: persisted.linesFailure
          ? { ...parsedWithStorage, warnings: [...parsedWithStorage.warnings, persisted.linesFailure] }
          : parsedWithStorage,
        duplicate: Boolean(stamped.duplicateOf),
        ...unreadNote(parsedWithStorage.warnings),
        ...(stored.failure ? { storageError: stored.failure } : {}),
        ...(resolved ? { vendor: resolved.vendor } : {}),
        ...stamped,
      };
    } catch (err: any) {
      this.logger.warn(`ingest failed: ${err?.message}`);
      return {
        documentId: null,
        parsed: null,
        duplicate: false,
        error: err?.message ?? "unknown error",
      };
    }
  }

  /**
   * Read a paper stored unread once more, from the file already kept for it.
   *
   * The one way back for a paper that arrived while the reader was off: nobody
   * has to find the file and send it again. Only a paper that was never read is
   * read, so nothing a person corrected can be overwritten.
   */
  async readStoredPaper(restaurantId: string, documentId: string): Promise<ReadAgainResult> {
    const refuse = (status: ReadAgainRefusal["status"], refused: string): ReadAgainRefusal => ({ ok: false, status, refused });
    const client = this.db.getClient();
    const { data: row, error } = await client
      .from("procurement_documents")
      .select("id, provider_id, doc_type, status, extraction_confidence, storage_path")
      .eq("id", documentId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) {
      this.logger.warn(`document ${documentId} could not be looked up to read it again: ${error.message}`);
      return refuse(502, "This paper could not be looked up just now. Nothing was changed. Try again.");
    }
    if (!row) return refuse(404, "This paper is not on file here.");
    const paper = row as UnreadPaperRow;
    if (!isUnread(paper))
      return refuse(409, "This paper was already read, so it was not read again. Correct a line on the paper itself.");
    if (!paper.storage_path)
      return refuse(422, "No file was kept for this paper, so it cannot be read again. Take a new photo of it and send that.");

    // The order it was sent for decides the currency its money is filed in.
    const links = await client
      .from("procurement_document_links")
      .select("order_id")
      .eq("document_id", documentId)
      .eq("restaurant_id", restaurantId)
      .limit(2);
    const file = await client.storage.from("vendor-attachments").download(paper.storage_path);
    if (links.error || file.error || !file.data) {
      this.logger.warn(`document ${documentId} could not be fetched to read it again: ${links.error?.message ?? file.error?.message ?? "no bytes came back"}`);
      return refuse(502, "This paper's file could not be opened just now. Nothing was changed. Try again.");
    }
    const orders = (links.data ?? []) as Array<{ order_id: string }>;
    const bytes = Buffer.from(await file.data.arrayBuffer());
    const read = await this.readUnreadPaper(
      paper,
      {
        restaurantId,
        providerId: paper.provider_id,
        orderId: orders.length === 1 ? orders[0].order_id : null,
        source: "upload",
        buffer: bytes,
        filename: paper.storage_path.split("/").pop() ?? null,
        mimeType: file.data.type || null,
        storagePath: paper.storage_path,
      },
      bytes,
    );
    // Somebody else's read of it landed first.
    if (!read) return refuse(409, "This paper was read by somebody else just now. Open it again.");
    if ("stillUnread" in read) {
      const off = unreadNote(read.stillUnread).unread;
      if (off) return refuse(503, off);
      return {
        ...refuse(422, read.stillUnread.join(" ") || "Nothing could be read off this paper. Take a new photo of it and send that."),
        quotesPaper: true,
      };
    }
    if (read.error) return refuse(409, read.error);
    return { ok: true, result: read };
  }

  /**
   * The same file again, after a first try that could not be read.
   *
   * The model being down, or out of credit, stores the paper unread. Sending
   * the file again used to answer "already on file", so that paper could never
   * be read. A paper that was read is still only a duplicate.
   */
  private async readUnreadPaper(
    row: UnreadPaperRow,
    input: IntakeInput,
    bytes: Buffer,
  ): Promise<IntakeResult | StillUnread | null> {
    if (!isUnread(row)) return null;
    const unfinished = (why: string): IntakeResult => ({
      documentId: row.id,
      parsed: null,
      duplicate: true,
      error: `This paper is already on file, but ${why}`,
    });
    // Asked before the model is: a paper whose header failed after its lines
    // landed cannot be filled again, and reading it again would cost for nothing.
    const { data: held, error: heldErr } = await this.db
      .getClient()
      .from("procurement_document_lines")
      .select("id")
      .eq("document_id", row.id)
      .eq("restaurant_id", input.restaurantId)
      .limit(1);
    if (heldErr) {
      this.logger.warn(`document ${row.id}: its lines could not be looked up: ${heldErr.message}`);
      return unfinished("it could not be checked whether it was read. Try again in a moment.");
    }
    if ((held ?? []).length)
      return unfinished("an earlier read saved its lines and not its header. Do not book it from there; take a new photo of it.");

    const read = await this.route(input, bytes);
    if (read.docType === "unknown" || !read.lines.length) return { stillUnread: read.warnings };
    if (row.provider_id && read.docNumber) {
      // This row already names its vendor, so writing the number on it can meet
      // the one-number-per-vendor rule after the lines are in.
      const earlier = await this.vendorResolution.findSameNumberPaper(
        input.restaurantId,
        row.provider_id,
        read.docType,
        fit(read.docNumber, 120) as string,
        row.id,
      );
      if (!earlier.ok) {
        this.logger.warn(`document ${row.id}: this vendor's papers could not be looked up: ${earlier.error}`);
        return unfinished("it could not be checked against this vendor's other papers. Try again in a moment.");
      }
      if (earlier.paper)
        return {
          documentId: earlier.paper.documentId,
          parsed: read,
          duplicate: true,
          duplicateOf: {
            ...earlier.paper,
            reason: duplicateReason(earlier.paper.docNumber, earlier.paper.documentId),
          },
        };
    }
    const twin = await this.unsettledTwin({ ...input, providerId: row.provider_id ?? input.providerId }, read);
    const said = [row.storage_path ? null : "This paper has no stored file to show beside its lines.", twin].filter(
      (w): w is string => !!w,
    );
    const parsed = said.length ? { ...read, warnings: [...read.warnings, ...said] } : read;
    try {
      const filled = await this.fillUnreadPaper(
        input.restaurantId,
        row.id,
        parsed,
        read.extractionModel ?? null,
        null,
        { orderId: input.orderId ?? null, providerId: row.provider_id ? null : (input.providerId ?? null) },
      );
      return {
        documentId: row.id,
        parsed,
        duplicate: Boolean(filled.duplicateOf),
        ...(filled.vendor ? { vendor: filled.vendor } : {}),
        ...(filled.duplicateOf ? { duplicateOf: filled.duplicateOf } : {}),
        ...(filled.vendorStampError ? { vendorStampError: filled.vendorStampError } : {}),
      };
    } catch (err: any) {
      this.logger.warn(`document ${row.id} was read again and could not be filled: ${err?.message}`);
      // Two people sending it at once: the second meets the first one's lines,
      // and the header those lines belong to may still be on its way.
      if (/lines could not be written.*duplicate key/i.test(String(err?.message))) return null;
      const { data: now, error: nowErr } = await this.db
        .getClient()
        .from("procurement_documents")
        .select("id, doc_type")
        .eq("id", row.id)
        .eq("restaurant_id", input.restaurantId)
        .maybeSingle();
      if (!nowErr && now && now.doc_type !== "unknown") return null;
      return unfinished("this read of it could not be saved whole. Do not book it before checking it.");
    }
  }

  /**
   * A paper of the same kind, number and total already on file. The database
   * refuses the copy only when both papers have the same vendor settled; a
   * photo with no tax number on it has none, so a second photo of one receipt
   * was filed, and could be booked, twice. Said, never refused: two vendors may
   * both have a no. 12.
   */
  private async unsettledTwin(
    input: IntakeInput,
    parsed: ParsedDocument,
  ): Promise<string | null> {
    const total = parsed.total ?? parsed.moneyWithheld?.total ?? null;
    if (input.providerId || parsed.ettn || !parsed.docNumber || total === null) return null;
    const unchecked = (why: string) =>
      `It could not be checked whether paper no. ${parsed.docNumber} is already on file (${why}). Look for it before booking this one.`;
    // This only adds a sentence, so its failure must never cost the paper.
    const { data, error } = await this.sameNumberRows(input.restaurantId, parsed).catch(
      (err: Error) => ({ data: null, error: { message: err.message } }),
    );
    if (error) return unchecked(error.message);
    const same = ((data ?? []) as Array<{ id: string; total: number | string | null }>).some(
      (d) => d.total != null && moneyEquals(Number(d.total), total),
    );
    return same
      ? `A paper with the same number (${parsed.docNumber}) and the same total is already on file. If this is another photo of it, do not book it a second time.`
      : null;
  }

  private async sameNumberRows(restaurantId: string, parsed: ParsedDocument) {
    return this.db
      .getClient()
      .from("procurement_documents")
      .select("id, total")
      .eq("restaurant_id", restaurantId)
      .eq("doc_type", parsed.docType)
      .eq("doc_number", fit(parsed.docNumber, 120) as string)
      .neq("status", "superseded")
      .order("created_at", { ascending: false })
      .limit(20);
  }

  /**
   * Persist the original bytes to the private `vendor-attachments` bucket so
   * a photographed or hand-uploaded document has an image to show beside its
   * extracted lines, same as the email channel already gets from
   * rabbitmq-bridge. Content-addressed at
   * `{restaurantId}/documents/{sha256}/{filename}` — the same bytes ingested
   * twice (retry, or the same invoice arriving by two channels) land at the
   * same path, so this is a plain `upsert`, never a growing pile of
   * duplicates.
   *
   * Best-effort ABOUT THE INGEST, never about the record: a storage failure
   * must not throw away a readable document, since the extraction and the
   * four-way match evidence do not depend on the photo existing — but it must
   * not disappear either. Skipped entirely when the caller already resolved a
   * storagePath (email channel) or when there are no original bytes to store
   * (EDI/SFTP text, which keeps its full content in `raw_payload` instead).
   *
   * A FAILED UPLOAD IS A FAILED WRITE, AND IT SAYS SO (ADR 0067).
   *
   * This used to return NULL on failure, indistinguishable from "this channel
   * had no bytes to store" — so `storage_path` landed null, `GET :id` answered
   * "no original was stored for this document", and nothing anywhere recorded
   * that bytes HAD arrived and the write had broken. That is the
   * absence-as-health shape at its most expensive: the one screen a
   * disputed-credit conversation depends on says the paper never existed.
   *
   * Two rules hold from here on:
   *   1. `path` is returned ONLY when the object is in the bucket. A document
   *      never claims a `storage_path` it does not have.
   *   2. `failure` is a SENTENCE, carried onto the document's own `notes` and
   *      out through the ingest result, so a failed write reads as a failed
   *      write rather than as an absent file.
   */
  private async persistOriginalBytes(
    input: IntakeInput,
    sha256: string,
    bytes: Buffer,
  ): Promise<{ path: string | null; failure: string | null }> {
    if (input.storagePath) return { path: input.storagePath, failure: null };
    if (!input.buffer?.length) return { path: null, failure: null };

    // The ending says how the file is read again, so a long name loses its middle.
    const cleanName = (input.filename || "document").replace(/[^\w.-]+/g, "_");
    const safeName = cleanName.length > 120 ? cleanName.slice(0, 100) + cleanName.slice(-20) : cleanName;
    const path = `${input.restaurantId}/documents/${sha256}/${safeName}`;

    const failed = (why: string) => {
      const failure =
        `The original bytes could not be stored (${safeName}): ${why}. ` +
        `This document has no file to show beside its lines, and that is a ` +
        `failed write, not a document that arrived without one.`;
      this.logger.warn(`persistOriginalBytes: ${failure}`);
      return { path: null, failure };
    };

    try {
      const { error } = await this.db
        .getClient()
        .storage.from("vendor-attachments")
        .upload(path, bytes, {
          contentType: input.mimeType || "application/octet-stream",
          upsert: true,
        });
      if (error) return failed(error.message);
      return { path, failure: null };
    } catch (err: any) {
      return failed(err?.message ?? "unknown error");
    }
  }

  /**
   * Decide which parser reads this document.
   *
   * The X12 sniff is deliberately strict (a segment tag at the start, not merely
   * the letters "ISA" somewhere). A PDF coerced through the EDI parser comes back
   * as a document with no lines and no total, which reads downstream as a vendor
   * who billed nothing rather than as a routing mistake.
   *
   * THE 832 IS ASKED ABOUT FIRST, AND IT IS NOT AN INVOICE (ADR 0126, batch 56).
   * `looksLikeX12`'s `ST` alternation is `8[015][0-9]|997`, so a bare `ST*832`
   * is not recognised at all, and an 832 inside an ISA envelope reaches
   * `parseX12`'s `default` branch and comes back as "an unsupported set" — a
   * house's real price catalogue stored as an unreadable document. It is a
   * `price_list`, one of the twelve doc types this spine already admits, and it
   * is stored as one. Its PRICES are a separate act with a separate failure
   * mode: they are admitted only under the code meanings a manager of the house
   * has stated (`distributor-feed/catalog-ingest.service.ts`), which is why
   * this method reads the header and stops rather than returning lines.
   */
  private async route(
    input: IntakeInput,
    bytes: Buffer,
  ): Promise<ParsedDocument> {
    const mime = (input.mimeType || "").toLowerCase();
    const name = (input.filename || "").toLowerCase();
    const isEdiName = /\.(edi|x12|810|832|856|812|txt|dat)$/.test(name);

    // What this HOUSE says its money is, read once for whichever parser runs.
    // Founder, 2026-09-06: an 810 with no CUR takes the house's own currency.
    // A read that FAILS is not an absent currency, and `houseCurrency` says
    // which of the two it got (ADR 0067).
    const house = await this.houseCurrency(input.restaurantId);
    // B3 (founder, 2026-09-06 batch 65): the currency of the order this document
    // is being filed against. Read here, beside the house's, so the EDI path and
    // the model path get the same input and cannot answer differently.
    const order = await this.matchedOrderCurrency(
      input.restaurantId,
      input.orderId,
    );

    /*
     * THE E-INVOICE FILE IS READ AS WRITTEN (proposal-receipt rows 2.3 and
     * 3.3). A UBL-TR XML (e-Fatura, e-Arşiv, e-İrsaliye), or a zip holding
     * one, is read field by field and never sent to the model. A file that
     * claims to be one and is not is stored unread with the reason.
     */
    const einvoice = readEinvoiceFile(bytes, input.filename, input.mimeType);
    if (einvoice.kind === "refused") return this.unreadable(einvoice.reason);
    if (einvoice.kind === "read") {
      // WHICH SIDE OF IT IS THIS HOUSE (batch review on PR 1043). An
      // e-invoice the house ISSUED — a catering sale, its own İADE to a
      // vendor — is not a purchase. It is kept, with its ETTN so a re-sent
      // copy is still the same paper, but read into no lines, so nothing on
      // it can be matched to an order or booked as stock or cost.
      const side = await this.einvoiceSide(input.restaurantId, einvoice.doc);
      if (side.issuedByHouse)
        return {
          ...this.unreadable(side.issuedByHouse),
          docNumber: einvoice.doc.docNumber,
          docDate: einvoice.doc.docDate,
          ettn: einvoice.doc.ettn,
          einvoice: einvoice.doc.einvoice,
        };
      const failures = [house.failure, order.failure, side.warning].filter(
        (f): f is string => typeof f === "string",
      );
      // A despatch note carries no money, so no currency is filed for it.
      const ruled =
        einvoice.doc.docType === "delivery_note"
          ? einvoice.doc
          : applyCurrencyRules({
              doc: einvoice.doc,
              houseCurrency: house.code,
              orderCurrency: order.code,
              hasMatchedOrder: order.matched,
              orderLabel: order.label,
              fileField: "DocumentCurrencyCode",
            });
      return failures.length
        ? { ...ruled, warnings: [...ruled.warnings, ...failures] }
        : ruled;
    }

    if (mime.startsWith("text/") || isEdiName || input.text != null) {
      const text = bytes.toString("utf8");
      if (looksLikeEdi832(text)) return this.priceCatalogue(text);
      if (looksLikeX12(text)) {
        const result = parseX12(text, {
          houseCurrency: house.code,
          orderCurrency: order.code,
          hasMatchedOrder: order.matched,
          orderLabel: order.label,
        });
        if (result.documents.length) {
          const failures = [house.failure, order.failure].filter(
            (f): f is string => typeof f === "string",
          );
          return failures.length
            ? {
                ...result.documents[0],
                warnings: [...result.documents[0].warnings, ...failures],
              }
            : result.documents[0];
        }
        // Recognised as EDI but produced nothing usable — a 997 or an
        // unsupported set. Say so rather than silently returning an empty invoice.
        return this.unreadable(
          result.skipped.length
            ? `EDI file contained only ${result.skipped.map((s) => s.setType).join(", ")}, which carry nothing the match consumes.`
            : "EDI file produced no readable transaction sets.",
        );
      }
    }

    // A supplier's spreadsheet is read by its own column names, as the
    // e-invoice file is, and never sent to the model unless they are unknown.
    const sheet = await readSupplierSheet(bytes, input.filename, input.mimeType);
    if (sheet.kind === "refused") return this.unreadable(sheet.reason);
    if (sheet.kind === "read") {
      const ruled = applyCurrencyRules({
        doc: sheet.doc,
        houseCurrency: house.code,
        orderCurrency: order.code,
        hasMatchedOrder: order.matched,
        orderLabel: order.label,
        fileField: "price column's currency",
      });
      const failures = [house.failure, order.failure].filter(
        (f): f is string => typeof f === "string",
      );
      return failures.length
        ? { ...ruled, warnings: [...ruled.warnings, ...failures] }
        : ruled;
    }

    if (!this.extractor.available()) return this.unreadable(READER_OFF);

    try {
      const extracted =
        sheet.kind === "unknown_columns"
          ? await this.extractor.extractText(sheet.text, input.restaurantId)
          : await this.extractor.extract(
              bytes.toString("base64"),
              input.mimeType,
              input.restaurantId,
            );
      /*
       * Rules 1 and 2, on the model path (founder, 2026-09-06).
       *
       * The SAME function the 810 runs, for the reason `ParsedDocument`'s
       * header gives: a verdict that depends on the channel makes "we
       * photographed it" and "they sent it electronically" produce different
       * answers about one delivery. What differs is only the input — a
       * photographed invoice has a `currencySeen` because a model read the
       * page, and an 810 never does.
       */
      const ruled = applyCurrencyRules({
        doc: extracted,
        houseCurrency: house.code,
        orderCurrency: order.code,
        hasMatchedOrder: order.matched,
        orderLabel: order.label,
        fileField: "printed currency",
      });
      const failures = [house.failure, order.failure].filter(
        (f): f is string => typeof f === "string",
      );
      return failures.length
        ? { ...ruled, warnings: [...ruled.warnings, ...failures] }
        : ruled;
    } catch (err: any) {
      /**
       * ADR 0104 D6 — "when extraction runs and FAILS, the template degrades to
       * original + header fields + an explicit NOT EXTRACTED banner".
       *
       * Before this, an extractor that threw took the whole ingest down: the
       * caller got a 422, no `procurement_documents` row was written, and the
       * original bytes — already uploaded a few lines earlier — were left in
       * the bucket with nothing pointing at them. The restaurant had handed us
       * their paper and we kept neither the paper nor the fact that they had.
       *
       * MEASURED, not hypothetical (2026-09-04): three synthetic PDFs pushed at
       * the local gateway came back
       * `422 Anthropic 400: Your credit balance is too low`. A billing problem
       * at the model vendor must not be able to discard a restaurant's invoice.
       *
       * The failure is NAMED on the document (it becomes a warning, so the row
       * lands in `needs_review` with the reason in `notes`) and returned to the
       * uploader in the same response. It is never silently an empty invoice.
       * The provider's own words go to the log only.
       */
      if (err instanceof UnreadableFileError) return this.unreadable(err.message);
      const reason = err?.message ?? "unknown error";
      this.logger.warn(
        `extraction failed, storing the document unread: ${reason}`,
      );
      return this.unreadable(readerFailureWords(err));
    }
  }

  /**
   * What currency this HOUSE says it reports in, and whether we could ask.
   *
   * `restaurants.currency` carries no default since
   * `20260905120000_a_house_names_its_money.sql`, so NULL is a real and common
   * state: it means the question has not been answered, and every reader must
   * say "currency not recorded" rather than print a dollar sign.
   *
   * A FAILED READ IS NEVER AN EMPTY ONE (ADR 0067). supabase-js resolves
   * `{ data, error }` and never throws, so a dead connection and a house that
   * has stated nothing arrive here identically unless the error is looked at.
   * They are not the same: the first must not be allowed to REFUSE an invoice's
   * money on the strength of an answer nobody actually got. So a failed read
   * returns `code: null` AND a sentence, and the sentence travels onto the
   * document's warnings — the refusal that follows then says, in the document's
   * own notes, that it may be a failure rather than a fact.
   */
  /**
   * Is this house the buyer on the e-invoice, the seller, or can that not be
   * told? (Batch review on PR 1043: the reader filed the house's own outgoing
   * e-Fatura as a purchase from "vendor" = the house.)
   *
   * Evidence, in order:
   *   1. The house's own tax number (`restaurants.tax_id_normalized`, ADR 0104
   *      D15). Seller = house → issued by the house. Buyer = house → a
   *      purchase. Neither → a warning that it may not be this house's paper.
   *   2. When the house's number is not on file: the BUYER carries the tax
   *      number of one of this house's own vendors → the house is not the
   *      buyer, so this is not a purchase paper. The SELLER being one of its
   *      vendors → a purchase, nothing to say.
   *   3. Otherwise a warning that the side could not be checked.
   *
   * A failed read is a warning in words, never a silent "it is a purchase",
   * and never a block: a block on a failed read would turn every e-invoice
   * away whenever the database blinks.
   *
   * The session's call (2026-11-11, under the 2026-11-07 /goal): keep the
   * house's own paper, unread into lines, with the reason. Rejected: refusing
   * it (the house may need its own sale on file, and a refusal leaves the
   * emailed file with no paper to point at); filing it with lines and a
   * warning (verify and line-matching would still treat the sale's lines as
   * goods bought).
   */
  private async einvoiceSide(
    restaurantId: string,
    doc: ParsedDocument,
  ): Promise<{ issuedByHouse?: string; warning?: string }> {
    const country = doc.vendorCountry ?? "TR";
    const seller = normalizeTaxId(doc.vendorTaxId, country);
    const buyer = normalizeTaxId(doc.buyerTaxId, country);
    if (!seller.ok && !buyer.ok)
      return {
        warning:
          "The file names no tax number for either party, so it was not checked that this e-invoice was issued to this house.",
      };

    const house = await this.houseTaxIdentity(restaurantId);
    if (house.failure)
      return {
        warning: `This house's own tax number could not be read (${house.failure}), so it was not checked that this e-invoice was issued to the house.`,
      };
    if (house.normalized) {
      if (seller.ok && seller.identity.normalized === house.normalized)
        return {
          issuedByHouse: `This e-invoice was issued BY this house (the seller's tax number ${seller.identity.printed} is the house's own), so it is a sale or a return the house sent, not a purchase. It is kept with this reason, and nothing on it is read into lines to book.`,
        };
      if (buyer.ok && buyer.identity.normalized === house.normalized) return {};
      return {
        warning: `Neither party on this e-invoice carries this house's tax number (the buyer is ${buyer.ok ? buyer.identity.printed : "not named by tax number"}); check it was sent to this house before it is booked.`,
      };
    }

    const known = await this.providerTaxIdentities(
      restaurantId,
      [seller, buyer].flatMap((r) => (r.ok ? [r.identity.normalized] : [])),
    );
    if (known.failure)
      return {
        warning: `This house's vendors could not be read (${known.failure}), so it was not checked that this e-invoice was issued to the house.`,
      };
    if (seller.ok && known.ids.has(seller.identity.normalized)) return {};
    if (buyer.ok && known.ids.has(buyer.identity.normalized))
      return {
        issuedByHouse: `The buyer on this e-invoice (tax number ${buyer.identity.printed}) is one of this house's own vendors, so the house did not buy on it: it is a sale or a return, not a purchase. It is kept with this reason, and nothing on it is read into lines to book.`,
      };
    return {
      warning:
        "This house's own tax number is not on file, and the seller is not one of its vendors yet, so it was not checked that this e-invoice was issued to the house. A sale or a return the house issued itself would read as a purchase; check the buyer before it is booked.",
    };
  }

  /** `restaurants.tax_id_normalized`, or the read failure in words. */
  private async houseTaxIdentity(
    restaurantId: string,
  ): Promise<{ normalized: string | null; failure: string | null }> {
    const { data, error } = await this.db
      .getClient()
      .from("restaurants")
      .select("tax_id_normalized")
      .eq("id", restaurantId)
      .maybeSingle();
    // Before ADR 0104 D15's migration the column does not exist: no number.
    if (error?.code === "42703" || error?.code === "PGRST204")
      return { normalized: null, failure: null };
    if (error) return { normalized: null, failure: error.message };
    return {
      normalized:
        (data as { tax_id_normalized?: string | null } | null)
          ?.tax_id_normalized ?? null,
      failure: null,
    };
  }

  /** Which of these normalized tax numbers this house's live vendors carry. */
  private async providerTaxIdentities(
    restaurantId: string,
    normalized: string[],
  ): Promise<{ ids: Set<string>; failure: string | null }> {
    if (!normalized.length) return { ids: new Set(), failure: null };
    const { data, error } = await this.db
      .getClient()
      .from("providers")
      .select("tax_id_normalized")
      .eq("restaurant_id", restaurantId)
      .in("tax_id_normalized", normalized)
      .is("deleted_at", null)
      .limit(10);
    if (error) return { ids: new Set(), failure: error.message };
    return {
      ids: new Set(
        ((data ?? []) as Array<{ tax_id_normalized: string | null }>)
          .map((r) => r.tax_id_normalized)
          .filter((v): v is string => Boolean(v)),
      ),
      failure: null,
    };
  }

  private async houseCurrency(
    restaurantId: string,
  ): Promise<{ code: string | null; failure: string | null }> {
    const { data, error } = await this.db
      .getClient()
      .from("restaurants")
      .select("currency")
      .eq("id", restaurantId)
      .maybeSingle();

    if (error) {
      const failure =
        `This house's own currency could not be read (${error.message}), so ` +
        `a document that states none had nothing to fall back to. That is a ` +
        `FAILED READ, not a house without a currency — re-upload once the ` +
        `read works, or name the currency on the document.`;
      this.logger.warn(`houseCurrency: ${failure}`);
      return { code: null, failure };
    }

    const code = (data as { currency?: string | null } | null)?.currency ?? null;
    return { code, failure: null };
  }

  /**
   * B3 — the currency of the ORDER this document is being filed against, and
   * whether there is an order at all.
   *
   * THE THREE OUTCOMES ARE ALL DIFFERENT AND ALL SAID OUT LOUD:
   *   * `{ matched: false }` — no order was named on the intake. The house's
   *     currency is then the next rung and the filed-from sentence says so.
   *   * `{ matched: true, code: null }` — an order, which named no currency.
   *     Also falls to the house, with a different sentence, because a person who
   *     sees "the order it is matched to names no currency" knows where to fix
   *     it and a person who sees "matched to no order" does not.
   *   * `{ matched: true, code: "EUR" }` — the rung answers.
   *
   * A FAILED READ IS NEVER AN EMPTY ONE (ADR 0067), and here it is worse than
   * usual: an outage that read as "the order names no currency" would let an
   * invoice be filed under the HOUSE's currency when the order it belongs to
   * says otherwise — silently converting a EUR purchase into a TRY one on the
   * price ladder. So the failure returns `matched: false, code: null` and a
   * sentence that travels onto the document's warnings.
   *
   * ONLY THE ORDER NAMED ON THE INTAKE IS READ. A document that is linked to an
   * order LATER (by the auto-matcher, or by a person on the receipts screen) was
   * already filed by then, and re-filing it is the restatement act, not this
   * one. That is a real limit and it is stated in the page notes rather than
   * papered over.
   */
  private async matchedOrderCurrency(
    restaurantId: string,
    orderId: string | null | undefined,
  ): Promise<{
    code: string | null;
    matched: boolean;
    label: string | null;
    failure: string | null;
  }> {
    if (!orderId)
      return { code: null, matched: false, label: null, failure: null };

    const { data, error } = await this.db
      .getClient()
      .from("procurement_orders")
      .select("order_number, currency")
      .eq("id", orderId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();

    if (error) {
      const failure =
        `The order this document was filed against could not be read ` +
        `(${error.message}), so its currency was NOT used. That is a FAILED ` +
        `READ, not an order without a currency: if this invoice states no ` +
        `currency of its own it has been filed under this house's, which may ` +
        `not be what the order was placed in. Check it, and restate the ` +
        `currency if it is wrong.`;
      this.logger.warn(`matchedOrderCurrency: ${failure}`);
      return { code: null, matched: false, label: null, failure };
    }

    const row = data as {
      order_number?: string | null;
      currency?: string | null;
    } | null;
    // A document naming an order that does not belong to this house is not
    // matched to anything this rule may read.
    if (!row) return { code: null, matched: false, label: null, failure: null };

    return {
      code: row.currency ?? null,
      matched: true,
      label: row.order_number ?? null,
      failure: null,
    };
  }

  /**
   * An EDI 832 price/sales catalogue, as a stored document.
   *
   * IT CARRIES NO LINES ON PURPOSE, and the warning says so. A `price_list`
   * document's lines would be prices, and a price this house may see is one
   * admitted under a code meaning a manager of the house has stated — a
   * judgement `procurement_document_lines` has no column for and this parser
   * has no standing to make. So the document records what the catalogue says
   * about ITSELF (its number, its version, its sender, its currency, its
   * effective date, how many lines it holds) and the prices are admitted
   * separately, where the refusals can be named one by one.
   *
   * `currency` falls back to the empty string rather than "USD" when the file
   * states none: `own-paper-sighting.ts`'s `?? "USD"` is the measured defect
   * that stamps every Turkish and British sighting as dollars (ADR 0117), and a
   * catalogue is exactly the document that would spread it. The warning names
   * the absence.
   */
  private priceCatalogue(text: string): ParsedDocument {
    const header = readEdi832Header(text);
    const warnings = [
      `This is an EDI 832 price/sales catalogue, not an invoice. It is stored as a price list and NOTHING on it has been priced by storing it: ${header.lineCount} catalogue ${header.lineCount === 1 ? "line was" : "lines were"} read, and each one is admitted to this house's price register only under a price code a manager of this house has stated the meaning of (ADR 0126).`,
    ];
    if (!header.currency)
      warnings.push(
        // A CUR02 that names no currency is not "no CUR" (2026-09-11, audit of
        // b6d2e4b4): saying the file states none would be a false sentence
        // about a file that states ZZZ.
        header.currencyAsPrinted
          ? `The catalogue's CUR segment states ${header.currencyAsPrinted}, which names no currency, so no currency was filed for it. Nothing was assumed and there is deliberately no USD default here; every line will be refused until the file is sent again with a real currency.`
          : "The catalogue states no CUR currency segment. No currency was assumed — there is deliberately no USD default here — so every line will be refused until one is declared with the file.",
      );
    if (!header.catalogNumber)
      warnings.push(
        "The catalogue states no BCT02 number, so it cannot be told apart from another edition by its own header.",
      );
    return {
      docType: "price_list",
      docNumber: header.catalogNumber,
      docDate: header.effectiveDate,
      referencesDocNumber: null,
      poNumber: null,
      vendorName: header.senderName,
      vendorAccount: null,
      currency: header.currency ?? "",
      subtotal: null,
      freight: null,
      fuelSurcharge: null,
      splitCaseFee: null,
      deliveryFee: null,
      depositTotal: null,
      tax: null,
      otherCharges: null,
      discountTotal: null,
      total: null,
      lines: [],
      computedLinesTotal: null,
      tieOutDelta: null,
      tiesOut: null,
      // Low, and it is about the PARSE, not the file: everything below the
      // header was deliberately left unread here.
      confidence: 0.4,
      warnings,
    };
  }

  private unreadable(reason: string): ParsedDocument {
    return {
      docType: "unknown",
      docNumber: null,
      docDate: null,
      referencesDocNumber: null,
      poNumber: null,
      vendorName: null,
      vendorAccount: null,
      // A document nobody could read states no currency, and it never states
      // dollars. This was the literal `"USD"` until 2026-09-06 — an unread
      // file asserting a currency is a claim about a vendor made by a parser
      // that read nothing at all.
      currency: "",
      subtotal: null,
      freight: null,
      fuelSurcharge: null,
      splitCaseFee: null,
      deliveryFee: null,
      depositTotal: null,
      tax: null,
      otherCharges: null,
      discountTotal: null,
      total: null,
      lines: [],
      computedLinesTotal: null,
      tieOutDelta: null,
      tiesOut: null,
      confidence: 0,
      warnings: [reason],
    };
  }

  /**
   * Write the document and its lines.
   *
   * Status is `needs_review` whenever the document did not tie out, came back
   * unknown, or carries warnings — anything a person should look at before it is
   * used to argue with a distributor. `verified` is never set here; only a human
   * sets that.
   */
  /**
   * Where each read line sits on a PDF original, kept in the intake snapshot so
   * a rebuild-from-columns can still draw the box. PDFs only; a photo, a scan
   * with no text layer, an ambiguous row or any failure leaves the line with no
   * geometry, which the pane says in words. It never fails the intake and never
   * changes a value — it only adds `geometry` to the snapshot's lines.
   */
  private async withLineGeometry(
    input: IntakeInput,
    bytes: Buffer,
    parsed: ParsedDocument,
  ): Promise<ParsedDocument> {
    const isPdf =
      (input.mimeType || "").toLowerCase() === "application/pdf" ||
      (input.filename || "").toLowerCase().endsWith(".pdf");
    if (!isPdf || !parsed.lines.length) return parsed;
    try {
      const found = await lineGeometryForPdf(
        bytes,
        parsed.lines.map((l) => ({
          lineNo: l.lineNo,
          description: l.description,
          lineTotal: l.lineTotal,
          printed: l.printed,
        })),
      );
      if (!found) return parsed;
      return {
        ...parsed,
        lines: parsed.lines.map((l) => {
          const g = found.get(l.lineNo);
          return g ? { ...l, geometry: g } : l;
        }),
      };
    } catch {
      return parsed;
    }
  }

  private async persist(
    input: IntakeInput,
    sha256: string,
    bytes: Buffer,
    parsed: ParsedDocument,
  ): Promise<{
    documentId: string | null;
    duplicateOf?: DuplicateOf;
    /** Another path filed these exact bytes first; `documentId` is that row. */
    sameBytes?: true;
    /** The paper landed and its lines did not, in words. */
    linesFailure?: string;
  }> {
    const needsReview = this.needsReview(parsed);

    /**
     * The columns migration 20260904120000 adds. Held apart so a database that
     * has not applied it yet is TOLD APART from a document that printed no
     * price base — the same distinction the read side makes.
     *
     * A write fallback is a heavier thing than a read fallback, so it does two
     * things a silent retry would not: it names the loss in the document's own
     * `notes` (which the canonical page renders), and it logs at warn level.
     * This shape exists only for the window between this branch and its merge;
     * once the migration is on every database the retry can never fire, and
     * `v3.0-TECH-DEBT.md` carries the note to delete it.
     */
    let schemaLagNote: string | null = null;

    /**
     * The parser's own snapshot, cast ONCE up here rather than inline in the
     * payload. `check_order_capture_contract.py` splits a write payload on
     * top-level commas and does not know that `Record<string, unknown>` has one
     * inside it — so an inline cast made this whole insert unreadable to the
     * guard, and a column the table does not have could be written through it
     * without CI noticing. Hoisting the cast is what makes the payload
     * checkable; it changes nothing at runtime.
     */
    const extractedSnapshot = (await this.withLineGeometry(
      input,
      bytes,
      parsed,
    )) as unknown as Record<string, unknown>;

    let { data, error } = await this.db
      .getClient()
      .from("procurement_documents")
      .insert({
        // Inline, never spread: `check_order_capture_contract.py` can only read
        // a write whose column names are literal, and a payload it cannot read
        // is a payload it cannot check for a column the table does not have.
        printed: parsed.printed ?? null,
        ettn: parsed.ettn ?? null,
        restaurant_id: input.restaurantId,
        provider_id: input.providerId ?? null,
        doc_type: parsed.docType,
        source_channel: input.source,
        doc_number: fit(parsed.docNumber, 120),
        doc_date: parsed.docDate,
        references_doc_number: fit(parsed.referencesDocNumber, 120),
        storage_path: input.storagePath ?? null,
        content_type: input.mimeType ?? null,
        file_bytes: bytes.length,
        // Only EDI keeps its raw payload — it is small, textual and the
        // authoritative record. A PDF's bytes live in object storage; putting
        // them in a jsonb-adjacent column would bloat every row read.
        raw_payload:
          input.source === "edi" || input.source === "sftp"
            ? bytes.toString("utf8").slice(0, 500_000)
            : null,
        extracted: extractedSnapshot,
        extraction_confidence: parsed.confidence,
        // ADR 0059 (L5, L6). Both were reachable all along and neither was
        // written: `extraction_model` has had a column and no writer since the
        // document spine, and there was no `event_id` column at all — so no
        // extraction in this product could ever be attributed to a model.
        //
        // NULL on both is honest and expected for EDI and for an unreadable
        // document: no model ran. It is the invoice photograph reading NULL
        // that was the defect.
        extraction_model: parsed.extractionModel ?? null,
        event_id: parsed.eventId ?? null,
        // NULL, not `''` and never `'USD'`, when the money was refused or held
        // (founder, 2026-09-06; `invoice-currency.ts`). NULL is the state
        // `restaurants.currency` and `price_history.currency` already use for
        // "not recorded" and the one `formatMoney` renders as the sentence
        // rather than a symbol. An explicit null in the payload overrides the
        // column's `DEFAULT 'USD'`, which only applies to an OMITTED column —
        // omitting it here would put the defect straight back.
        currency: parsed.currency || null,
        subtotal: parsed.subtotal,
        freight: parsed.freight,
        fuel_surcharge: parsed.fuelSurcharge,
        split_case_fee: parsed.splitCaseFee,
        delivery_fee: parsed.deliveryFee,
        deposit_total: parsed.depositTotal,
        tax: parsed.tax,
        other_charges: parsed.otherCharges,
        discount_total: parsed.discountTotal,
        total: parsed.total,
        computed_lines_total: parsed.computedLinesTotal,
        tie_out_delta: parsed.tieOutDelta,
        ties_out: parsed.tiesOut,
        status: needsReview ? "needs_review" : "received",
        source_ref: input.sourceRef ?? null,
        sha256,
        notes: parsed.warnings.length ? parsed.warnings.join("\n") : null,
      })
      .select("id")
      .single();

    // 42703 is Postgres's `undefined_column`; PGRST204 is PostgREST's own answer
    // when an INSERT payload names a column missing from its schema cache. The
    // insert path returns the SECOND one — measured 2026-09-04 — so a retry
    // keyed only on 42703 would never fire.
    if (error?.code === "42703" || error?.code === "PGRST204") {
      schemaLagNote =
        "The price base and the printed literals were read but could not be " +
        "stored: this database has not applied migration 20260904120000" +
        (parsed.ettn
          ? " or 20270729100900 (the e-invoice's ETTN stays in the read snapshot only)."
          : ".");
      this.logger.warn(schemaLagNote);
      ({ data, error } = await this.db
        .getClient()
        .from("procurement_documents")
        .insert({
          restaurant_id: input.restaurantId,
          provider_id: input.providerId ?? null,
          doc_type: parsed.docType,
          source_channel: input.source,
          doc_number: fit(parsed.docNumber, 120),
          doc_date: parsed.docDate,
          references_doc_number: fit(parsed.referencesDocNumber, 120),
          storage_path: input.storagePath ?? null,
          content_type: input.mimeType ?? null,
          file_bytes: bytes.length,
          raw_payload:
            input.source === "edi" || input.source === "sftp"
              ? bytes.toString("utf8").slice(0, 500_000)
              : null,
          extracted: extractedSnapshot,
          extraction_confidence: parsed.confidence,
          extraction_model: parsed.extractionModel ?? null,
          event_id: parsed.eventId ?? null,
          currency: parsed.currency || null,
          subtotal: parsed.subtotal,
          freight: parsed.freight,
          fuel_surcharge: parsed.fuelSurcharge,
          split_case_fee: parsed.splitCaseFee,
          delivery_fee: parsed.deliveryFee,
          deposit_total: parsed.depositTotal,
          tax: parsed.tax,
          other_charges: parsed.otherCharges,
          discount_total: parsed.discountTotal,
          total: parsed.total,
          computed_lines_total: parsed.computedLinesTotal,
          tie_out_delta: parsed.tieOutDelta,
          ties_out: parsed.tiesOut,
          status: needsReview ? "needs_review" : "received",
          source_ref: input.sourceRef ?? null,
          sha256,
          notes: [...parsed.warnings, schemaLagNote].join("\n"),
        })
        .select("id")
        .single());
    }

    if (error) {
      // The caller named the vendor, and this (house, vendor, type, number)
      // is already on file: `uq_pd_restaurant_provider_type_number` refused
      // the row. The answer is the earlier paper, said as a duplicate — never
      // a null id under a 200 (QA round 3 on PR #775, item 2).
      if (isSameNumberCollision(error) && input.providerId && parsed.docNumber)
        return this.earlierSameNumberPaper(input, parsed, input.providerId);
      // Another path filed this e-invoice's ETTN first.
      if (
        error.code === "23505" &&
        parsed.ettn &&
        String(error.message ?? "").includes("uq_pd_restaurant_ettn")
      ) {
        const earlier = await this.paperWithEttn(input.restaurantId, parsed.ettn);
        if (!earlier)
          throw new Error(
            `This e-invoice (ETTN ${parsed.ettn}) is already on file by the database's own rule, but no earlier paper holds it on a second read.`,
          );
        return { documentId: earlier.documentId, duplicateOf: earlier };
      }
      // A unique violation on the BYTES means another path won the race on
      // the same file. That is the dedupe working, not a failure — but only
      // when a second read finds the row that won. Any other 23505 (another
      // index, or a sha race whose winner cannot be read back) is an error
      // in words: answering `documentId: null` with no error is the silent
      // drop proposal-receipt row 1.1 closes ("no path returns a null id
      // without an error").
      if (error.code === "23505") {
        if (!String(error.message ?? "").includes("uq_pd_restaurant_sha256"))
          throw new Error(
            `This paper could not be filed: the database refused it as a duplicate of something it did not name (${error.message}). Nothing was written; the file is kept in storage.`,
          );
        const dup = await this.db
          .getClient()
          .from("procurement_documents")
          .select("id")
          .eq("restaurant_id", input.restaurantId)
          .eq("sha256", sha256)
          .maybeSingle();
        if (dup.error)
          throw new Error(
            `This file is already on file, but the earlier copy could not be read back: ${dup.error.message}.`,
          );
        if (!dup.data?.id)
          throw new Error(
            "This file is already on file by the database's own rule, but no earlier copy holds it on a second read.",
          );
        return { documentId: dup.data.id as string, sameBytes: true };
      }
      throw new Error(error.message);
    }
    // `error` null AND `data` null cannot happen through `.single()` (PostgREST
    // raises PGRST116 instead), but reporting a document id we never received
    // would be a fabricated success and a TypeError here would surface as a 500
    // with no mention of the write.
    if (!data)
      throw new Error(
        `procurement_documents insert returned no row and no error for sha256 ${sha256}`,
      );

    const documentId = data.id as string;

    const lineErr = await this.insertDocumentLines(
      documentId,
      input.restaurantId,
      parsed.lines,
      schemaLagNote,
    );
    let linesFailure: string | undefined;
    if (lineErr) {
      this.logger.warn(
        `document ${documentId} stored but its lines failed: ${lineErr.message}`,
      );
      // A paper with no lines reads as one that billed nothing.
      linesFailure = `The ${parsed.lines.length} line(s) read from this paper could not be saved, so it shows none. That is a failed write, not a paper without lines. Do not book it from here.`;
      const { error: markErr } = await this.db
        .getClient()
        .from("procurement_documents")
        .update({
          status: "needs_review",
          notes: [...parsed.warnings, linesFailure].join("\n"),
        })
        .eq("id", documentId)
        .eq("restaurant_id", input.restaurantId);
      if (markErr)
        this.logger.error(`document ${documentId} could not be marked as missing its lines: ${markErr.message}`);
    }

    await this.linkAndMatch(
      documentId,
      input.restaurantId,
      input.orderId ?? null,
      parsed,
    );

    return { documentId, ...(linesFailure ? { linesFailure } : {}) };
  }

  /**
   * The live paper in this house carrying this ETTN, or null when none does.
   * A failed read THROWS: answering "none" would file a second copy of an
   * e-invoice the house already holds.
   */
  private async paperWithEttn(
    restaurantId: string,
    ettn: string,
  ): Promise<DuplicateOf | null> {
    const { data, error } = await this.db
      .getClient()
      .from("procurement_documents")
      .select("id, doc_number")
      .eq("restaurant_id", restaurantId)
      .eq("ettn", ettn)
      .neq("status", "superseded")
      .limit(1)
      .maybeSingle();
    // Before migration 20270729100900 no paper can carry an ETTN, so none
    // holds this one: that is a true "none", not a failed read.
    if (error?.code === "42703" || error?.code === "PGRST204") return null;
    if (error)
      throw new Error(
        `Whether this e-invoice (ETTN ${ettn}) is already on file could not be read: ${error.message}. It was not filed.`,
      );
    if (!data?.id) return null;
    const number = (data.doc_number as string | null) ?? ettn;
    return {
      documentId: data.id as string,
      docNumber: number,
      reason: `This e-invoice (ETTN ${ettn}) is already on file as paper no. ${number} (document ${data.id}), so it was not filed a second time.`,
    };
  }

  /**
   * The insert collided on the number index. Name the paper that holds the
   * number; a look-up that cannot is a THROWN sentence, so `ingest` answers
   * with an error instead of a document id it does not have.
   */
  private async earlierSameNumberPaper(
    input: IntakeInput,
    parsed: ParsedDocument,
    providerId: string,
  ): Promise<{ documentId: string; duplicateOf: DuplicateOf }> {
    const said = `this vendor's paper no. ${parsed.docNumber} is already on file`;
    const found = await this.vendorResolution.findSameNumberPaper(
      input.restaurantId,
      providerId,
      parsed.docType,
      parsed.docNumber as string,
      null,
    );
    if (!found.ok)
      throw new Error(
        `${said}, but the earlier paper could not be read: ${found.error}`,
      );
    if (!found.paper)
      throw new Error(
        `${said} by the database's own rule, but no earlier paper holds it on a second read`,
      );
    return {
      documentId: found.paper.documentId,
      duplicateOf: {
        documentId: found.paper.documentId,
        docNumber: found.paper.docNumber,
        reason: duplicateReason(found.paper.docNumber, found.paper.documentId),
      },
    };
  }

  /**
   * `needs_review` whenever the document did not tie out, came back unknown, or
   * carries warnings — anything a person should look at before it is used to
   * argue with a distributor.
   *
   * ONE RULE, TWO CALLERS. Intake writes it on insert; the extraction door
   * writes it on update. Two copies would drift, and the drift would be
   * invisible: a document that skipped review because the second copy forgot a
   * clause looks exactly like one that passed it.
   */
  /**
   * ADR 0104 D15 — run resolution for one document and write what it answered.
   *
   * One place, called from BOTH doors (the ingest above and the external
   * extraction below), because two copies would drift and the second copy is
   * always the one that stops checking whether the document is self-billed.
   *
   * `applyToDocument` writes `provider_id` only where it is still NULL, so a
   * vendor a caller named is never overwritten by a reading of the paper; the
   * disagreement is recorded in the log instead.
   */
  private async resolveVendorFor(
    documentId: string,
    input: { restaurantId: string; providerId?: string | null },
    parsed: ParsedDocument,
    actorUserId: string | null = null,
  ): Promise<{ vendor: VendorResolution; stamp: DocumentStamp | null }> {
    try {
      const resolution = await this.vendorResolution.resolveVendor({
        restaurantId: input.restaurantId,
        documentId,
        seller: {
          name: parsed.vendorName ?? null,
          taxId: parsed.vendorTaxId ?? null,
          taxOffice: parsed.vendorTaxOffice ?? null,
          address: parsed.vendorAddress ?? null,
          country: parsed.vendorCountry ?? null,
        },
        buyerTaxId: parsed.buyerTaxId ?? null,
        // The extraction contract carries no UNCL1001 code, so the self-billed
        // case reaches the resolver through the OTHER two catches (the buyer id
        // and the venue's own recorded identity) rather than through a code we
        // would have to invent. `typeCode` stays a real input for the callers
        // that do have one — the canonical object's BT-3.
        typeCode: null,
        existingProviderId: input.providerId ?? null,
        actorUserId,
      });
      const stamp = await this.vendorResolution.applyToDocument(
        input.restaurantId,
        documentId,
        resolution,
      );
      return { vendor: resolution, stamp };
    } catch (err: any) {
      // A THROW here is our own failure, not the document's, so it is reported
      // as `unavailable` rather than swallowed — `unresolved` would blame the
      // paper for something we broke.
      this.logger.warn(
        `vendor resolution threw for document ${documentId}: ${err?.message}`,
      );
      return {
        vendor: {
          state: "unavailable",
          providerId: null,
          source: null,
          identity: null,
          reason: `The vendor could not be resolved because the resolution itself failed: ${err?.message ?? "unknown error"}`,
        },
        stamp: null,
      };
    }
  }

  private needsReview(parsed: ParsedDocument): boolean {
    return (
      parsed.docType === "unknown" ||
      parsed.tiesOut === false ||
      parsed.warnings.length > 0 ||
      parsed.lines.length === 0
    );
  }

  /**
   * Write a document's lines. Shared by intake and by the extraction door, so
   * a line written through either carries the same columns.
   *
   * Returns the error rather than acting on it: intake WARNS (a document is
   * still worth keeping without its lines, and failing the ingest would lose
   * the paper), while the door THROWS (its entire purpose is to put lines on a
   * document, so a silent success there would be a fabricated one).
   */
  private async insertDocumentLines(
    documentId: string,
    restaurantId: string,
    lines: ParsedLine[],
    schemaLagNote: string | null,
  ): Promise<{ message: string } | null> {
    if (!lines.length) return null;

    const { error: lineErr } = await this.db
      .getClient()
      .from("procurement_document_lines")
      .insert(
        // TWO INLINE LITERALS, not one with a conditional spread.
        // `check_order_capture_contract.py` reads write payloads only when the
        // column names are literal; a spread makes the whole write invisible
        // to it, which is how a column the table does not have gets written in
        // production. The second branch is the pre-migration fallback (see
        // `schemaLagNote` above) and disappears with it.
        //
        // BT-149 / BT-150 and the printed literals (ADR 0104 D1, migration
        // 20260904120000): before those columns existed the extractor read all
        // three and threw them away at the end of the request, so
        // `142,00 / KS(12)` and `142,00` were indistinguishable the moment the
        // document was read back.
        //
        // order_line_id is left NULL on purpose in both. Matching lines to a
        // PO is a separate, ranked step, and a low-confidence guess written
        // here silently corrupts cost basis for months before anyone notices.
        lines.map((l) =>
          schemaLagNote
            ? {
                document_id: documentId,
                restaurant_id: restaurantId,
                line_no: l.lineNo,
                vendor_sku: fit(l.vendorSku, 120),
                description: fit(l.description, 500),
                vintage: l.vintage,
                format_ml: l.formatMl,
                qty: l.qty,
                uom: l.uom,
                pack_size: l.packSize,
                qty_bottles: l.qtyBottles,
                free_goods_qty: l.freeGoodsQty,
                unit_price: l.unitPrice,
                line_total: l.lineTotal,
                allowance: l.allowance,
                deposit: l.deposit,
                order_line_id: null,
              }
            : {
                document_id: documentId,
                restaurant_id: restaurantId,
                line_no: l.lineNo,
                vendor_sku: fit(l.vendorSku, 120),
                description: fit(l.description, 500),
                vintage: l.vintage,
                format_ml: l.formatMl,
                qty: l.qty,
                uom: l.uom,
                pack_size: l.packSize,
                qty_bottles: l.qtyBottles,
                free_goods_qty: l.freeGoodsQty,
                unit_price: l.unitPrice,
                line_total: l.lineTotal,
                allowance: l.allowance,
                deposit: l.deposit,
                price_base_qty: l.priceBaseQty ?? null,
                price_base_uom: l.priceBaseUom ?? null,
                printed: l.printed ?? null,
                order_line_id: null,
              },
        ),
      );
    return lineErr ? { message: lineErr.message } : null;
  }

  /**
   * The post-extraction tail: attach the document to an order, then pair its
   * lines with what was ordered.
   *
   * Shared with the extraction door so a document filled from outside the
   * gateway is matched by exactly the code that matches one the gateway read
   * itself. Without the link step the matcher returns empty — it looks up order
   * lines THROUGH `procurement_document_links` — so "same matching" has to mean
   * both halves or it means nothing.
   *
   * Best-effort throughout: a document is still useful unmatched, and failing
   * over line pairing would lose the thing that was already written.
   */
  private async linkAndMatch(
    documentId: string,
    restaurantId: string,
    orderId: string | null,
    parsed: ParsedDocument,
  ): Promise<void> {
    if (orderId) {
      // A manual link names an order the caller chose (r111 g2, "Attach a
      // paper"). Both ids must be this house's: the document was just written
      // under it, and the order is read here under it. An order of another
      // house, or one that could not be read, links nothing; the paper stays
      // in the queue to be matched by hand.
      const { data: own, error: ownError } = await this.db
        .getClient()
        .from("procurement_orders")
        .select("id")
        .eq("id", orderId)
        .eq("restaurant_id", restaurantId)
        .maybeSingle();
      if (ownError || !own)
        this.logger.warn(
          `document ${documentId} names order ${orderId}, which ${ownError ? `could not be read (${ownError.message})` : "is not this house's"}; it was not linked.`,
        );
      else await this.link(documentId, orderId, restaurantId, "manual", 1);
    } else await this.autoLink(documentId, restaurantId, parsed);

    try {
      await this.matchDocumentLines(documentId, restaurantId);
    } catch (err: any) {
      this.logger.warn(
        `line matching failed for document ${documentId}: ${err?.message}`,
      );
    }
  }

  /**
   * THE EXTRACTION DOOR — apply an extraction produced OUTSIDE this gateway to
   * a document that was stored unread.
   *
   * WHY IT EXISTS. `DocumentExtractorService` calls Anthropic with
   * `ANTHROPIC_API_KEY`, and that key has no credit: three synthetic PDFs
   * pushed at the local gateway on 2026-09-04 all came back
   * `422 Anthropic 400: Your credit balance is too low`. ADR 0104 D6 (PR #300)
   * made that survivable — the document is stored unread rather than discarded
   * — which leaves a real invoice sitting in `needs_review` with no lines and
   * no way to fill it. A Claude Code session can read the PDF and post the JSON
   * `SYSTEM_PROMPT` describes; this applies it.
   *
   * THE GATEWAY'S OWN EXTRACTOR REMAINS THE PRODUCT PATH. This is a supply
   * door, not a second extractor: it does no reading of its own, and the only
   * parser it may use is `extractor.normalize`, so a body that reaches the
   * database has passed exactly the validation, tie-out and warning rules a
   * model's answer passes.
   *
   * IT FILLS AN UNREAD DOCUMENT AND NEVER OVERWRITES A READ ONE. A document
   * with lines, or with an extraction that was not the D6 degradation, is
   * refused. Overwriting one would silently discard a manager's `editLine`
   * corrections and the tie-out those corrections justify — the correction path
   * is slice 3's, with its own append-only shape.
   *
   * ORDER OF WRITES IS LOAD-BEARING: lines first, header second. The other way
   * round, a line insert that failed would leave a document claiming to be a
   * read invoice with nothing on it — "the vendor billed nothing", which is a
   * claim nobody made — AND closed to this door forever. This way a failure
   * leaves the document exactly as degraded as it was, and the door open.
   *
   * NO STOCK, COST OR ORDER WRITES. Same as intake: this produces a document
   * and its lines. Applying it to a delivery is still a separate, human step.
   */
  async applyExternalExtraction(
    restaurantId: string,
    documentId: string,
    rawText: string,
    model: string,
    userId: string | null,
  ): Promise<ExternalExtractionResult> {
    const client = this.db.getClient();

    // ---- 1. the document, scoped by tenant --------------------------------
    // The gateway holds the service role, so this `eq` is the whole of tenant
    // isolation on this route.
    const { data: doc, error: docErr } = await client
      .from("procurement_documents")
      .select("id, status, doc_type, extraction_confidence")
      .eq("id", documentId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    // `data: null` means BOTH "no such document" and "the read failed".
    // Checking `error` first is what keeps a broken query from reporting as a
    // document that does not exist (ADR 0067).
    if (docErr) throw new Error(docErr.message);
    if (!doc) throw new Error("NOT_FOUND");

    if (doc.status !== "needs_review" && doc.status !== "received")
      throw new Error(
        `ALREADY_READ:this document is ${doc.status}, and only a document still awaiting review can be filled from outside`,
      );

    // ---- 2. is it actually unread? ----------------------------------------
    // The D6 degradation is exactly `doc_type unknown`, confidence 0, no lines.
    // Anything else has been read — by the model, by EDI, or by a person — and
    // is refused rather than overwritten.
    const confidence =
      doc.extraction_confidence == null
        ? null
        : Number(doc.extraction_confidence);
    if (doc.doc_type !== "unknown")
      throw new Error(
        `ALREADY_READ:this document was already read as a ${doc.doc_type}; this door only fills a document stored unread`,
      );
    if (confidence !== null && confidence > 0)
      throw new Error(
        `ALREADY_READ:this document already carries an extraction (confidence ${confidence}); this door only fills a document stored unread`,
      );

    const { data: existingLines, error: linesErr } = await client
      .from("procurement_document_lines")
      .select("id")
      .eq("document_id", documentId)
      .eq("restaurant_id", restaurantId)
      .limit(1);
    // A line read that FAILED must never be read as "this document has no
    // lines" — that is the absence-reported-as-health fault, and here it would
    // authorise overwriting a document that already has lines on it.
    if (linesErr) throw new Error(linesErr.message);
    if ((existingLines ?? []).length)
      throw new Error(
        "ALREADY_READ:this document already has lines; correcting a read document is not what this door does",
      );

    // ---- 3. parse, through the ONE parser ---------------------------------
    // `normalize` is forgiving by design: prose comes back as an `unknown`
    // document with a warning rather than as an error. That is right for a
    // model's answer arriving mid-ingest and wrong here, where the caller is a
    // person who can fix the body and retry — so the two shapes `normalize`
    // would swallow are named and refused first.
    let candidate: unknown;
    try {
      candidate = JSON.parse(stripJsonFence(rawText));
    } catch (err: any) {
      throw new Error(
        `UNPARSABLE:rawText is not the JSON the extraction contract describes — ${err?.message ?? "unknown parse error"}`,
      );
    }
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate))
      throw new Error(
        "UNPARSABLE:rawText parsed to a JSON value that is not an object, so it carries no document",
      );

    const parsed = this.extractor.normalize(rawText, model);

    // A zero-line extraction is refused rather than applied. Applying it would
    // raise the document's confidence above zero and close this door, leaving a
    // document that is still degraded on screen and no longer fillable — a
    // permanent lock-out bought for nothing. A 422 is recoverable; that is not.
    if (!parsed.lines.length)
      throw new Error(
        "UNPARSABLE:the extraction carries no lines. Applying it would close this door on a document that is still unread, so it is refused rather than written",
      );

    return this.fillUnreadPaper(restaurantId, documentId, parsed, model, userId);
  }

  /** Put a reading on a paper stored unread: the door's steps 4 to 8, shared with a second try at the same file. */
  private async fillUnreadPaper(
    restaurantId: string,
    documentId: string,
    parsed: ParsedDocument,
    /** Null when no model read it: an e-invoice file or a spreadsheet. */
    model: string | null,
    userId: string | null,
    /** The order and the vendor a person named when sending the paper again. */
    named: { orderId?: string | null; providerId?: string | null } = {},
  ): Promise<ExternalExtractionResult> {
    const client = this.db.getClient();

    // ---- 4. lines FIRST ---------------------------------------------------
    // `schemaLagNote: null` — migration 20260904120000 is on main, and this
    // route did not exist before it. A database missing those columns fails
    // loudly here, before the header moves, rather than dropping BT-149/BT-150
    // quietly.
    const lineErr = await this.insertDocumentLines(
      documentId,
      restaurantId,
      parsed.lines,
      null,
    );
    if (lineErr)
      throw new Error(
        `the extracted lines could not be written, so the document was left unread: ${lineErr.message}`,
      );

    // ---- 5. then the header ----------------------------------------------
    const extractedSnapshot = parsed as unknown as Record<string, unknown>;
    // Inline, never spread, and never assembled by a helper shared with the
    // intake INSERT: `check_order_capture_contract.py` can only read a write
    // whose column names are literal, and a payload it cannot read is one it
    // cannot check for a column the table does not have.
    //
    // NOT WRITTEN, deliberately: `event_id`. No model call happened inside this
    // gateway, so there is no neural-footprint row to point at, and NULL is the
    // true statement. `source_channel`, `sha256`, `storage_path` and
    // `file_bytes` belong to how the paper ARRIVED and are untouched — this
    // door changes what we read off it, never where it came from.
    const { error: headerErr } = await client
      .from("procurement_documents")
      .update({
        printed: parsed.printed ?? null,
        doc_type: parsed.docType,
        doc_number: fit(parsed.docNumber, 120),
        doc_date: parsed.docDate,
        references_doc_number: fit(parsed.referencesDocNumber, 120),
        extracted: extractedSnapshot,
        extraction_confidence: parsed.confidence,
        // VERBATIM, and deliberately not the configured model's name: an
        // extraction this gateway did not perform must never be attributable to
        // the model it would have used.
        extraction_model: model,
        currency: parsed.currency || null,
        subtotal: parsed.subtotal,
        freight: parsed.freight,
        fuel_surcharge: parsed.fuelSurcharge,
        split_case_fee: parsed.splitCaseFee,
        delivery_fee: parsed.deliveryFee,
        deposit_total: parsed.depositTotal,
        tax: parsed.tax,
        other_charges: parsed.otherCharges,
        discount_total: parsed.discountTotal,
        total: parsed.total,
        computed_lines_total: parsed.computedLinesTotal,
        tie_out_delta: parsed.tieOutDelta,
        ties_out: parsed.tiesOut,
        status: this.needsReview(parsed) ? "needs_review" : "received",
        notes: parsed.warnings.length ? parsed.warnings.join("\n") : null,
        // The D6 degradation ends with this write, so the fields that carry it
        // are cleared in the same statement. Written explicitly rather than
        // left alone: a stale "the intake gate rejected this" beside a freshly
        // read document is worse than either state on its own.
        intake_verdict: null,
        intake_reason: null,
      })
      .eq("id", documentId)
      .eq("restaurant_id", restaurantId);
    if (headerErr)
      throw new Error(
        `${parsed.lines.length} line(s) were written and the header was not, so this document now has lines under an unread header and this door will refuse it: ${headerErr.message}`,
      );

    // ---- 6. the vendor, now that the paper has been read ------------------
    // ADR 0104 D15. This door is where a photographed invoice first carries a
    // seller party at all, so it is the door that most often resolves one. It
    // runs BEFORE the revision is appended (step 7), so the canonical object
    // that revision records already names the vendor it resolved.
    const namedStamp = named.providerId
      ? await this.vendorResolution.applyToDocument(restaurantId, documentId, {
          state: "matched",
          providerId: named.providerId,
          source: null,
          identity: null,
          reason: "The vendor named when the paper was sent.",
        })
      : null;
    const { vendor, stamp: readStamp } = await this.resolveVendorFor(
      documentId,
      { restaurantId, providerId: named.providerId },
      parsed,
      userId,
    );
    const stamp = namedStamp && namedStamp.kind !== "stamped" ? namedStamp : readStamp;

    // ---- 7. the same tail intake runs -------------------------------------
    await this.linkAndMatch(documentId, restaurantId, named.orderId ?? null, parsed);

    // ---- 8. one appended revision (ADR 0104 D1/D5) ------------------------
    // Built from the COLUMNS rather than from `parsed`, so the revision records
    // what the database actually holds — including the pairings step 6 just
    // wrote — rather than what we hoped to write. `extracted` is the honest
    // source value: a model produced these numbers by reading the page, and
    // which model is in `extraction_model`.
    const built = await this.canonical.buildFromDocumentId(
      restaurantId,
      documentId,
    );
    const revision: ReadResult<{ revision: number; id: string }> = built.ok
      ? await this.canonical.persistRevision(
          documentId,
          built.value,
          "extracted",
          userId,
        )
      : { ok: false, error: built.error };
    if (!revision.ok)
      this.logger.warn(
        `document ${documentId} was filled but no revision was appended: ${revision.error}`,
      );

    return {
      warnings: parsed.warnings,
      ...(vendor ? { vendor } : {}),
      ...stampAnswer(stamp),
      tieOut: {
        computedLinesTotal: parsed.computedLinesTotal,
        tieOutDelta: parsed.tieOutDelta,
        tiesOut: parsed.tiesOut,
      },
      revision,
    };
  }

  /**
   * Pair a document's lines with the lines that were ordered.
   *
   * Writes `order_line_id` ONLY above the auto threshold — an exact vendor SKU
   * with no substitution. Everything else comes back as a suggestion for one-tap
   * confirmation and is deliberately not persisted: a wrong link writes one
   * wine's invoice price onto another wine's cost lot, nothing looks broken, and
   * it surfaces months later as unexplained margin drift on two products at once.
   *
   * Re-runnable, and a line a human already paired is left alone — so someone who
   * fixes a mis-paired line and re-runs does not get their correction reverted.
   */
  async matchDocumentLines(
    documentId: string,
    restaurantId: string,
  ): Promise<MatchLinesResult> {
    const empty: MatchLinesResult = {
      applied: [],
      suggested: [],
      unmatchedDocumentLineIds: [],
      unmatchedOrderLineIds: [],
    };

    const [
      { data: docLines, error: docLinesErr },
      { data: links, error: linksErr },
      parts,
    ] = await Promise.all([
      this.db
        .getClient()
        .from("procurement_document_lines")
        .select(
          "id, line_no, vendor_sku, description, vintage, format_ml, qty_bottles, unit_price, order_line_id",
        )
        .eq("document_id", documentId)
        .eq("restaurant_id", restaurantId),
      this.db
        .getClient()
        .from("procurement_document_links")
        .select("order_id")
        .eq("document_id", documentId)
        .eq("restaurant_id", restaurantId),
      // r111 invoices-r111-g5: a mixed-case line split into its goods meets
      // its order lines through its parts, never one-to-one as a whole line.
      this.db
        .getClient()
        .from("procurement_line_parts")
        .select("line_no, order_line_id")
        .eq("document_id", documentId)
        .eq("restaurant_id", restaurantId),
    ]);
    // A failed read is not "no split" (ADR 0067): read as none, the matcher
    // would pair the whole mixed line with one good, the defect the split fixes.
    if (parts.error)
      throw new Error(
        `the split lines of document ${documentId} could not be read (${parts.error.message}), so nothing was paired`,
      );
    const splitLineNos = new Set(
      ((parts.data ?? []) as { line_no: number }[]).map((p) => p.line_no),
    );
    const partOrderLines = ((parts.data ?? []) as { order_line_id: string | null }[])
      .map((p) => p.order_line_id)
      .filter((x): x is string => !!x);

    // ADR 0020: a read that failed is not a paper with nothing to pair. The
    // check used to answer "0 written, 0 waiting" for a database that was down.
    if (docLinesErr)
      throw new Error(
        `The lines on this paper could not be read: ${docLinesErr.message}`,
      );
    if (linksErr)
      throw new Error(
        `The order this paper is linked to could not be read: ${linksErr.message}`,
      );

    const orderIds = (links ?? []).map((l) => l.order_id);
    if (!docLines?.length || !orderIds.length) return empty;

    const { data: orderLines, error: orderLinesErr } = await this.db
      .getClient()
      .from("procurement_order_items")
      .select(
        "id, vendor_sku, wine_name, vintage, total_bottles, final_unit_price",
      )
      .eq("restaurant_id", restaurantId)
      .in("order_id", orderIds);
    if (orderLinesErr)
      throw new Error(
        `The lines on the order could not be read: ${orderLinesErr.message}`,
      );
    if (!orderLines?.length) return empty;

    const openDocLines = docLines.filter(
      (l) => !l.order_line_id && !splitLineNos.has(l.line_no),
    );
    const takenOrderLines = new Set([
      ...(docLines.map((l) => l.order_line_id).filter(Boolean) as string[]),
      ...partOrderLines,
    ]);

    const result = matchLines(
      openDocLines.map((l) => ({
        id: l.id,
        vendorSku: l.vendor_sku,
        description: l.description,
        vintage: l.vintage,
        formatMl: l.format_ml,
        qtyBottles: Number(l.qty_bottles ?? 0),
        unitPrice: l.unit_price == null ? null : Number(l.unit_price),
      })),
      orderLines
        .filter((o) => !takenOrderLines.has(o.id))
        .map((o) => ({
          id: o.id,
          vendorSku: o.vendor_sku,
          description: o.wine_name,
          vintage: o.vintage,
          formatMl: null,
          qtyBottles: Number(o.total_bottles ?? 0),
          unitPrice:
            o.final_unit_price == null ? null : Number(o.final_unit_price),
        })),
    );

    // A pairing whose save failed was NOT written. Reporting it as written told
    // the person the record held a link it did not; it goes back to them as a
    // pairing still waiting for their confirmation.
    //
    // The writes go out in bounded groups, not one after another: the scan's
    // answer waited for every link in turn. Each group settles before the next
    // starts, and the outcomes are read back in the matcher's order, so the
    // saved list and the failure sentences come out as they did one at a time.
    const saved: LineMatch[] = [];
    for (let at = 0; at < result.applied.length; at += LINK_WRITE_GROUP) {
      const group = result.applied.slice(at, at + LINK_WRITE_GROUP);
      const outcomes = await Promise.all(
        group.map(async (m) => {
          const { error } = await this.db
            .getClient()
            .from("procurement_document_lines")
            .update({
              order_line_id: m.orderLineId,
              match_confidence: m.confidence,
              match_method: m.method,
              // ADR 0059. The same two numbers, written a second time into columns
              // nothing else may touch. match_confidence/match_method are LIVE
              // STATE and a human confirmation legitimately overwrites them; these
              // are the proposal, and the proposal is what used to be destroyed at
              // the exact instant the pair became a label.
              proposed_confidence: m.confidence,
              proposed_method: m.method,
            })
            .eq("id", m.documentLineId)
            .eq("restaurant_id", restaurantId);
          return error;
        }),
      );
      group.forEach((m, i) => {
        const error = outcomes[i];
        if (error) {
          this.logger.warn(
            `failed to link document line ${m.documentLineId}: ${error.message}`,
          );
          result.suggested.push({
            ...m,
            reason: `${m.reason} It could not be saved just now; confirm it to try again.`,
          });
        } else saved.push(m);
      });
    }
    result.applied = saved;

    // ADR 0059. Everything the matcher considered and did not write, recorded
    // before anyone answers. These are the near-misses: the negative class of
    // the line-matching dataset, which is the half that teaches a matcher where
    // its boundary is. Until now they came back on the HTTP response and were
    // gone the moment the tab closed.
    //
    // Fire-and-forget, deliberately: a suggestion that cannot be recorded must
    // not fail the matching run a human is waiting on. The instrument never
    // breaks the thing it measures.
    void this.recordMatchSuggestions(
      documentId,
      restaurantId,
      result.suggested,
    );

    if (result.applied.length || result.suggested.length)
      this.logger.log(
        `document ${documentId}: ${result.applied.length} lines paired, ${result.suggested.length} awaiting confirmation`,
      );

    return result;
  }

  /**
   * Persist the pairings the matcher proposed but did not write (ADR 0059).
   *
   * One row per candidate, keyed on the pair. Re-running the matcher RESTATES a
   * suggestion rather than making a new one — the intake sweep runs every five
   * minutes, and without that a single unresolved suggestion would become a
   * pile. A duplicate key is therefore the design working, not an error.
   *
   * Never throws. Every failure is a warn.
   */
  private async recordMatchSuggestions(
    documentId: string,
    restaurantId: string,
    suggested: LineMatch[],
  ): Promise<void> {
    if (!suggested.length) return;
    try {
      const { error } = await this.db
        .getClient()
        .from("procurement_line_match_suggestions")
        .upsert(
          suggested.map((m) => ({
            restaurant_id: restaurantId,
            document_id: documentId,
            document_line_id: m.documentLineId,
            order_line_id: m.orderLineId,
            confidence: m.confidence,
            method: m.method,
            substitution: m.substitution,
            reason: m.reason,
          })),
          {
            onConflict: "document_line_id,order_line_id",
            ignoreDuplicates: true,
          },
        );
      if (error)
        this.logger.warn(
          `match suggestions not recorded for document ${documentId}: ${error.message}`,
        );
    } catch (err: any) {
      this.logger.warn(
        `match suggestions not recorded for document ${documentId}: ${err?.message ?? err}`,
      );
    }
  }

  /**
   * The human half of line matching (ADR 0059).
   *
   * THE RULE: a machine proposal shown to a human is written before the human
   * answers, and the answer is APPENDED, never substituted.
   *
   * This endpoint used to write `match_confidence: 1, match_method: "manual"`
   * unconditionally. As live state that is not wrong — a person really did
   * confirm it — but it wrote over the model's estimate, in the same two
   * columns, at the exact instant the pair became a label. The proposal half was
   * deleted by the act of labelling it, which is the only moment it could never
   * be recovered afterwards.
   *
   * So:
   *
   *  - A pairing the MATCHER APPLIED already carries proposed_confidence /
   *    proposed_method. Confirming it adds confirmed_by / confirmed_at and
   *    touches neither match column: the machine's number stands, and a human
   *    standing behind it is a separate, additional fact.
   *
   *  - A pairing the matcher SUGGESTED was never written to the line, so the
   *    proposal lives in `procurement_line_match_suggestions`. Accepting it
   *    copies that proposal onto the line first, then records the confirmation.
   *    The match columns are set from the SUGGESTION's own numbers — not from
   *    `1`/`"manual"` — because the machine is what proposed this pairing and
   *    the confidence it had is the thing worth keeping.
   *
   *  - A pairing NO machine proposed is genuinely manual. `match_confidence: 1,
   *    match_method: "manual"` is then the honest live state and nothing is
   *    being destroyed by writing it.
   *
   * Unlinking clears the live pairing and the confirmation, and NEVER clears
   * proposed_*: "the model proposed this and a human rejected it" is the single
   * most valuable row in an entity-resolution corpus, and erasing the proposal
   * on rejection would keep only the examples the model already got right.
   */
  async confirmLineMatch(
    documentId: string,
    lineId: string,
    restaurantId: string,
    userId: string | null,
    orderLineId: string | null,
  ): Promise<Record<string, unknown>> {
    const client = this.db.getClient();

    const { data: before, error: readErr } = await client
      .from("procurement_document_lines")
      .select("id, order_line_id, proposed_confidence, proposed_method")
      .eq("id", lineId)
      .eq("document_id", documentId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (readErr) throw new Error(readErr.message);
    if (!before) throw new Error("NOT_FOUND");

    const now = new Date().toISOString();

    if (!orderLineId) {
      const { data, error } = await client
        .from("procurement_document_lines")
        .update({
          order_line_id: null,
          match_confidence: null,
          match_method: null,
          confirmed_by: null,
          confirmed_at: null,
        })
        .eq("id", lineId)
        .eq("document_id", documentId)
        .eq("restaurant_id", restaurantId)
        .select(
          "id, order_line_id, match_method, match_confidence, proposed_method, proposed_confidence, confirmed_at",
        )
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("NOT_FOUND");

      // The pairing that WAS on the line has just been rejected by a person.
      // Record that against the suggestion it came from, if there was one.
      if (before.order_line_id)
        void this.resolveSuggestion(
          lineId,
          before.order_line_id as string,
          "rejected",
          userId,
          now,
        );
      return data;
    }

    // The order line must be THIS house's. The read above proves only that the
    // DOCUMENT line is; `order_line_id` carries nothing but a foreign key to
    // procurement_order_items, so without this read a caller could name another
    // house's order line and the line would carry it. Ownership is read through
    // the ORDER: procurement_orders.restaurant_id is NOT NULL, while the item's
    // own restaurant_id column is nullable. Another house's line and an id that
    // does not exist get the same answer, so the refusal says nothing about
    // other houses.
    const { data: orderLine, error: orderLineErr } = await client
      .from("procurement_order_items")
      .select("id, procurement_orders!inner(restaurant_id)")
      .eq("id", orderLineId)
      .eq("procurement_orders.restaurant_id", restaurantId)
      .maybeSingle();
    if (orderLineErr) throw new Error(orderLineErr.message);
    const embedded = (orderLine as Record<string, unknown> | null)
      ?.procurement_orders as
      | { restaurant_id?: unknown }
      | Array<{ restaurant_id?: unknown }>
      | null
      | undefined;
    const owner = Array.isArray(embedded) ? embedded[0] : embedded;
    if (!orderLine || owner?.restaurant_id !== restaurantId)
      throw new Error("ORDER_LINE_NOT_FOUND");

    // Was this pairing proposed? Either it is already on the line (the matcher
    // applied it) or it is sitting in the suggestions table.
    const alreadyProposed = before.proposed_method != null;
    let suggestion: {
      confidence: number | null;
      method: string | null;
    } | null = null;
    if (!alreadyProposed) {
      const { data } = await client
        .from("procurement_line_match_suggestions")
        .select("confidence, method")
        .eq("document_line_id", lineId)
        .eq("order_line_id", orderLineId)
        .maybeSingle();
      suggestion = data ?? null;
    }

    const update: Record<string, unknown> = {
      order_line_id: orderLineId,
      confirmed_by: userId,
      confirmed_at: now,
    };

    if (alreadyProposed) {
      // Nothing else. match_confidence / match_method already hold the
      // matcher's own answer and this endpoint must not overwrite them.
    } else if (suggestion) {
      // Promote the suggestion onto the line, into BOTH halves at once, so the
      // proposal is recorded in the same write that makes it live.
      update.match_confidence = suggestion.confidence;
      update.match_method = suggestion.method;
      update.proposed_confidence = suggestion.confidence;
      update.proposed_method = suggestion.method;
    } else {
      // A pairing no machine ever proposed. There is no proposal half here, so
      // proposed_* stay NULL — which is the true statement "the machine never
      // offered an opinion on this pair", not a missing value.
      update.match_confidence = 1;
      update.match_method = "manual";
    }

    const { data, error } = await client
      .from("procurement_document_lines")
      .update(update)
      .eq("id", lineId)
      .eq("document_id", documentId)
      .eq("restaurant_id", restaurantId)
      .select(
        "id, order_line_id, match_method, match_confidence, proposed_method, proposed_confidence, confirmed_at",
      )
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("NOT_FOUND");

    void this.resolveSuggestion(lineId, orderLineId, "accepted", userId, now);
    // A different pairing being confirmed for this line invalidates every other
    // suggestion on it — but that is not a human rejection and must never be
    // scored as one, so it lands as `superseded`.
    void this.supersedeOtherSuggestions(lineId, orderLineId, now);

    return data;
  }

  /**
   * Record what a human did with one suggestion (ADR 0059).
   *
   * Fire-and-forget. A pairing a person just confirmed must not fail because
   * the instrument that grades it could not write.
   */
  private async resolveSuggestion(
    documentLineId: string,
    orderLineId: string,
    resolvedAs: "accepted" | "rejected",
    userId: string | null,
    at: string,
  ): Promise<void> {
    try {
      const { error } = await this.db
        .getClient()
        .from("procurement_line_match_suggestions")
        .update({
          resolved_as: resolvedAs,
          resolved_at: at,
          resolved_by: userId,
        })
        .eq("document_line_id", documentLineId)
        .eq("order_line_id", orderLineId)
        .is("resolved_at", null);
      if (error)
        this.logger.warn(
          `suggestion not resolved for line ${documentLineId}: ${error.message}`,
        );
    } catch (err: any) {
      this.logger.warn(
        `suggestion not resolved for line ${documentLineId}: ${err?.message ?? err}`,
      );
    }
  }

  /** Mark the losing candidates on a line `superseded`, never `rejected`. */
  private async supersedeOtherSuggestions(
    documentLineId: string,
    keptOrderLineId: string,
    at: string,
  ): Promise<void> {
    try {
      const { error } = await this.db
        .getClient()
        .from("procurement_line_match_suggestions")
        .update({ resolved_as: "superseded", resolved_at: at })
        .eq("document_line_id", documentLineId)
        .neq("order_line_id", keptOrderLineId)
        .is("resolved_at", null);
      if (error)
        this.logger.warn(
          `suggestions not superseded for line ${documentLineId}: ${error.message}`,
        );
    } catch (err: any) {
      this.logger.warn(
        `suggestions not superseded for line ${documentLineId}: ${err?.message ?? err}`,
      );
    }
  }

  /**
   * Attach a document to the order it belongs to.
   *
   * Deliberately many-to-many: one distributor invoice routinely covers several
   * POs, and one PO can be filled across two trucks with two packing slips.
   */
  private async link(
    documentId: string,
    orderId: string,
    restaurantId: string,
    method: string,
    confidence: number,
  ): Promise<void> {
    const { error } = await this.db
      .getClient()
      .from("procurement_document_links")
      .insert({
        document_id: documentId,
        order_id: orderId,
        restaurant_id: restaurantId,
        link_method: method,
        confidence,
      });
    // Duplicate link = already attached. Not an error.
    if (error && error.code !== "23505")
      this.logger.warn(`link failed for ${documentId}: ${error.message}`);
  }

  /**
   * Link by the PO number the document itself cites.
   *
   * Only an exact order_number match links automatically. A fuzzy guess here
   * attaches an invoice to the wrong delivery, which then produces a confident,
   * wrong discrepancy — and a restaurant that takes a wrong claim to its
   * distributor loses credibility it does not get back.
   */
  private async autoLink(
    documentId: string,
    restaurantId: string,
    parsed: ParsedDocument,
  ): Promise<void> {
    const poNumber =
      parsed.poNumber ?? parsed.lines.find((l) => l.poNumber)?.poNumber ?? null;
    if (!poNumber) return;

    const { data } = await this.db
      .getClient()
      .from("procurement_orders")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("order_number", poNumber)
      .maybeSingle();

    if (data?.id)
      await this.link(documentId, data.id, restaurantId, "po_number", 0.95);
  }

  /**
   * Turn vendor email attachments into documents.
   *
   * This is the email channel, and it is a sweep rather than a call from the
   * inbound webhook on purpose. ProcurementModule already imports
   * OrchestratorModule, so hooking the bridge directly would need a circular
   * forwardRef — which in Nest fails by injecting `undefined` at runtime rather
   * than at build time, and the symptom would be invoices silently not being
   * ingested.
   *
   * EACH ATTACHMENT IS READ ONCE, AND EACH ONE GETS AN OUTCOME
   * (proposal-receipt row 1.2, migration
   * `20270729100800_an_emailed_attachment_is_read_once.sql`).
   *
   * Now the sweep reads `pending` rows only and writes `ingest_state` on every
   * row it touches: ingested, duplicate, not_a_document, or failed with the
   * reason in words. EVERY download counts against `limit`, whatever it
   * became, so one run reads the model at most `limit` times.
   *
   * THE SESSION'S CALLS (2026-11-11, under the founder's 2026-11-07 /goal;
   * the proposal's Decision 7 items):
   * - Retry cap: a download or reading failure stays `pending` and is tried
   *   again on a later run, up to `INGEST_ATTEMPTS` attempts, then `failed`.
   *   Rejected: never retry (a storage blip would lose a real invoice for
   *   good); retry forever (a file the model always refuses would spend on
   *   every run).
   * - An outcome that cannot be WRITTEN stops the run: carrying on would read
   *   the same files again next run, which is the spend this closes.
   * - Fairness between houses and releasing `backlog` are not built here.
   */
  @Cron("*/5 * * * *", { name: "procurement-document-intake-sweep" })
  async sweepUningestedAttachments(limit = 25): Promise<number> {
    const client = this.db.getClient();
    const { data: attachments, error } = await client
      .from("conversation_attachments")
      .select(
        "id, restaurant_id, provider_id, order_id, filename, mime_type, storage_path, sha256, bytes_deleted_at, ingest_attempts",
      )
      .eq("ingest_state", "pending")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) {
      this.logger.warn(`document intake sweep could not read: ${error.message}`);
      return 0;
    }

    let ingested = 0;
    let downloads = 0;
    for (const a of (attachments ?? []) as SweepAttachment[]) {
      if (downloads >= limit) break;
      const decided = await this.sweepOne(a, () => downloads++);
      if (!decided) break;
      if (decided.state === "ingested") ingested++;
      const wrote = await this.recordAttachmentOutcome(a, decided);
      if (!wrote) break;
    }

    // Never lets the sweep's own answer fail: it is a second, optional pass.
    try {
      await this.requeueUnderTheWiderRule();
    } catch (e: any) {
      this.logger.warn(
        `document intake sweep could not look again at files the old rule turned away: ${e?.message ?? e}`,
      );
    }

    if (ingested)
      this.logger.log(`document intake sweep filed ${ingested} attachment(s)`);
    return ingested;
  }

  /**
   * Put back to `pending` the emailed XML and zip files the narrower rule
   * called "not a paper" (batch review on PR 1043).
   *
   * PR 1040's sweep marked every XML and zip `not_a_document` for good, and
   * reads `pending` rows only, so widening `isDocumentLike` alone would never
   * read the e-invoices it had already turned away.
   *
   * The session's call (2026-11-11, under the 2026-11-07 /goal): done HERE,
   * by the code that holds the wider rule, and keyed on the old rule's own
   * words. Rejected: a migration UPDATE — migrations apply on merge, before
   * the gateway is rebuilt, so the old sweep (every five minutes) would turn
   * the same files away again in that window, and nothing would put them
   * back. Here, a row the old code rejects after this deploy carries the old
   * words and is picked up on the next run.
   *
   * Every row it selects is rewritten (to `pending`, or to the new words
   * when the wider rule still turns it away), so no row is looked at twice.
   * A failed read or write is logged and left for the next run; it does not
   * stop the sweep.
   */
  private async requeueUnderTheWiderRule(): Promise<number> {
    const client = this.db.getClient();
    const { data, error } = await client
      .from("conversation_attachments")
      .select("id, filename, mime_type")
      .eq("ingest_state", "not_a_document")
      .eq("last_ingest_reason", NOT_A_DOCUMENT_BEFORE_EINVOICE)
      .or(
        "filename.ilike.%.xml,filename.ilike.%.zip,mime_type.ilike.%xml%,mime_type.ilike.%zip%",
      )
      .limit(200);
    if (error) {
      this.logger.warn(
        `document intake sweep could not look again at files the old rule turned away: ${error.message}`,
      );
      return 0;
    }
    let requeued = 0;
    for (const r of (data ?? []) as Array<{
      id: string;
      filename: string | null;
      mime_type: string | null;
    }>) {
      const take = isDocumentLike(r.mime_type, r.filename);
      const { error: writeError } = await client
        .from("conversation_attachments")
        .update(
          take
            ? {
                ingest_state: "pending",
                ingest_attempts: 0,
                last_ingest_reason: null,
                ingested_document_id: null,
                ingest_decided_at: null,
              }
            : { last_ingest_reason: NOT_A_DOCUMENT_REASON },
        )
        .eq("id", r.id)
        .eq("ingest_state", "not_a_document")
        .eq("last_ingest_reason", NOT_A_DOCUMENT_BEFORE_EINVOICE)
        .select("id");
      if (writeError) {
        this.logger.warn(
          `document intake sweep could not put attachment ${r.id} back to be read: ${writeError.message}`,
        );
        return requeued;
      }
      if (take) requeued++;
    }
    if (requeued)
      this.logger.log(
        `document intake sweep put ${requeued} e-invoice file(s) the old rule turned away back to be read`,
      );
    return requeued;
  }

  /**
   * What one pending attachment becomes. `null` means "stop the run": the
   * database could not be read, so nothing can be decided about any row.
   */
  private async sweepOne(
    a: SweepAttachment,
    countDownload: () => void,
  ): Promise<AttachmentOutcome | null> {
    const attempts = (a.ingest_attempts ?? 0) + 1;
    const retryOrFail = (reason: string): AttachmentOutcome =>
      attempts >= INGEST_ATTEMPTS
        ? {
            state: "failed",
            reason: `${reason} (tried ${attempts} times; not tried again)`,
            attempts,
          }
        : { state: "pending", reason, attempts };

    if (!a.restaurant_id)
      return {
        state: "failed",
        reason: "This attachment names no house, so it cannot be filed.",
        attempts: a.ingest_attempts ?? 0,
      };
    if (!isDocumentLike(a.mime_type, a.filename))
      return {
        state: "not_a_document",
        reason: NOT_A_DOCUMENT_REASON,
        attempts: a.ingest_attempts ?? 0,
      };
    if (a.bytes_deleted_at)
      return {
        state: "failed",
        reason: `The file was removed under the mail retention rule on ${String(a.bytes_deleted_at).slice(0, 10)} before it was read.`,
        attempts: a.ingest_attempts ?? 0,
      };

    // Cheap pre-check on the hash we already have, so the common case costs
    // one indexed lookup rather than a storage download.
    if (a.sha256) {
      const seen = await this.db
        .getClient()
        .from("procurement_documents")
        .select("id, source_ref")
        .eq("restaurant_id", a.restaurant_id)
        .eq("sha256", a.sha256)
        .maybeSingle();
      if (seen.error) {
        this.logger.warn(
          `document intake sweep stopped: the sha check failed (${seen.error.message})`,
        );
        return null;
      }
      if (seen.data?.id)
        return seen.data.source_ref === `conversation_attachment:${a.id}`
          ? { state: "ingested", documentId: seen.data.id, attempts: a.ingest_attempts ?? 0 }
          : {
              state: "duplicate",
              documentId: seen.data.id,
              reason: `The same file is already on file as document ${seen.data.id}.`,
              attempts: a.ingest_attempts ?? 0,
            };
    }

    countDownload();
    const file = await this.db
      .getClient()
      .storage.from("vendor-attachments")
      .download(a.storage_path);
    if (file.error || !file.data)
      return retryOrFail(
        `The file could not be downloaded: ${file.error?.message ?? "no bytes came back"}`,
      );

    const buffer = Buffer.from(await file.data.arrayBuffer());
    // An XML or zip that plainly holds no e-invoice (a zip of photos, an XML
    // that is not UBL) is not a paper: say so with what it held, rather than
    // file an unread paper on the review list for every such attachment. The
    // read is the same pure reader `ingest` uses, so the two cannot disagree.
    if (
      isEinvoiceFileName(
        (a.mime_type ?? "").toLowerCase(),
        (a.filename ?? "").toLowerCase(),
      )
    ) {
      let pre: ReturnType<typeof readEinvoiceFile> | null = null;
      try {
        pre = readEinvoiceFile(buffer, a.filename, a.mime_type);
      } catch {
        pre = null; // `ingest` meets the same failure and answers it in words
      }
      if (pre?.kind === "refused" && pre.notADocument)
        return { state: "not_a_document", reason: pre.reason, attempts };
    }
    // One correlation scope PER ATTACHMENT. `ingest` reaches
    // DocumentExtractorService -> ModelClientService, and a cron has no
    // request to inherit an id from, so without this the NF row for every
    // email-sourced extraction lands with correlation_id NULL.
    const result = await runWithNewCorrelationId(() =>
      this.ingest({
        restaurantId: a.restaurant_id as string,
        providerId: a.provider_id,
        orderId: a.order_id,
        source: "email",
        buffer,
        filename: a.filename,
        mimeType: a.mime_type,
        sourceRef: `conversation_attachment:${a.id}`,
        storagePath: a.storage_path,
      }),
    );
    if (result.error || !result.documentId)
      return retryOrFail(
        `The file could not be filed: ${result.error ?? "no document and no reason came back"}`,
      );
    if (result.duplicate)
      return {
        state: "duplicate",
        documentId: result.documentId,
        reason:
          result.duplicateOf?.reason ??
          `The same file is already on file as document ${result.documentId}.`,
        attempts,
      };
    return { state: "ingested", documentId: result.documentId, attempts };
  }

  /**
   * Write one attachment's outcome. False when the write failed.
   *
   * THE WRITE ONLY LANDS ON THE ROW AS IT WAS READ: still `pending`, with the
   * attempt count this run saw. The cron holds no lock, and two gateway
   * replicas can sweep the same minute; without the guard the run that lost
   * the race (its `ingest` answers "duplicate" of the paper the other run just
   * filed FROM THIS SAME FILE) would write "already on file" over "filed", and
   * a retry write could put a decided row back to `pending`.
   *
   * Zero rows matched means another run decided this row first. That is not a
   * failure of this run, so it carries on; the other run's outcome stands.
   *
   * The session's call (2026-11-11, under the 2026-11-07 /goal): an
   * optimistic guard on the write, not a claim taken before the read.
   * Rejected: a lease column claimed by `UPDATE … WHERE pending RETURNING`
   * before downloading (it also stops the second model read, but needs a
   * lease expiry so a run that dies mid-file does not strand the row, and
   * that is a migration and a clock for a race one replica never runs).
   */
  private async recordAttachmentOutcome(
    a: SweepAttachment,
    o: AttachmentOutcome,
  ): Promise<boolean> {
    const { data, error } = await this.db
      .getClient()
      .from("conversation_attachments")
      .update({
        ingest_state: o.state,
        ingested_document_id: o.documentId ?? null,
        ingest_attempts: o.attempts,
        last_ingest_reason: o.reason ?? null,
        ingest_decided_at: o.state === "pending" ? null : new Date().toISOString(),
      })
      .eq("id", a.id)
      .eq("ingest_state", "pending")
      .eq("ingest_attempts", a.ingest_attempts ?? 0)
      .select("id");
    if (error) {
      this.logger.error(
        `document intake sweep stopped: attachment ${a.id} became ${o.state} but that could not be recorded (${error.message}); stopping so the next run does not read the same files again`,
      );
      return false;
    }
    if (!data || (Array.isArray(data) && data.length === 0))
      this.logger.warn(
        `document intake sweep: attachment ${a.id} was decided by another run while this one read it; this run's outcome (${o.state}) was not written over it`,
      );
    return true;
  }

  /**
   * WHAT a currency restatement would put back, and from WHERE — read only,
   * nothing written.
   *
   * Exists because `documents.controller.ts` writes the append-only audit row
   * BEFORE the change lands, and that row has to record what the re-filing was
   * about to move and which reading it came from. Computing it here rather than
   * on the controller keeps one implementation of the question; the controller
   * would otherwise have to read the line table itself and decide the same
   * thing a second way.
   *
   * A FAILED READ IS NEVER AN EMPTY ONE (ADR 0067). `supabase-js` resolves
   * `{ data, error }` and never throws, so without the explicit `error` checks
   * an outage would arrive here as "this document has no lines" — which is
   * precisely the state that selects the withheld snapshot, and would therefore
   * turn a database blip into a silent revert of a manager's corrections.
   */
  async planRefileForCurrency(
    documentId: string,
    restaurantId: string,
    fx?: { rate: number } | null,
  ): Promise<{
    plan: RefilePlan | null;
    previousTotal: number | null;
    previousCurrency: string | null;
  }> {
    const client = this.db.getClient();

    const { data: doc, error: readError } = await client
      .from("procurement_documents")
      .select(
        "id, currency, extracted, subtotal, freight, fuel_surcharge, split_case_fee, delivery_fee, deposit_total, tax, other_charges, discount_total, total",
      )
      .eq("id", documentId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (readError) throw new Error(`REFILE_READ_FAILED:${readError.message}`);
    if (!doc) throw new Error("NOT_FOUND");

    /*
     * THE LINES AS THEY STAND, which is the whole of BLOCKER 2.
     *
     * The previous version re-derived every figure from
     * `procurement_documents.extracted` — the parse as it was at INTAKE, which
     * `editLine` never updates. A manager who corrected a line's price and then
     * restated the currency had their correction silently overwritten with the
     * original AI reading. These rows are what `editLine` writes, so they are
     * what a re-filing carries across.
     *
     * `line_kind` and `price_base_qty` have no columns on this table, so the
     * tie-out recompute sees exactly what `editLine`'s own recompute sees. The
     * two paths agree by construction.
     */
    const { data: lines, error: linesError } = await client
      .from("procurement_document_lines")
      .select("line_no, qty, uom, pack_size, unit_price, line_total, allowance, deposit")
      .eq("document_id", documentId)
      .eq("restaurant_id", restaurantId)
      .order("line_no", { ascending: true });
    if (linesError) throw new Error(`REFILE_READ_FAILED:${linesError.message}`);

    const row = doc as Record<string, unknown>;
    return {
      plan: planRefile({
        row: {
          subtotal: row.subtotal,
          freight: row.freight,
          fuel_surcharge: row.fuel_surcharge,
          split_case_fee: row.split_case_fee,
          delivery_fee: row.delivery_fee,
          deposit_total: row.deposit_total,
          tax: row.tax,
          other_charges: row.other_charges,
          discount_total: row.discount_total,
          total: row.total,
        },
        lines: lines ?? [],
        extracted: row.extracted,
        fx: fx ?? null,
      }),
      previousTotal: typeof row.total === "number" ? row.total : null,
      previousCurrency:
        typeof row.currency === "string" && row.currency.trim() !== ""
          ? row.currency
          : null,
    };
  }

  /**
   * Re-file a document's MONEY after a person has restated its currency.
   *
   * ---------------------------------------------------------------------------
   * WHY THIS LIVES HERE AND NOT ON THE CONTROLLER
   * ---------------------------------------------------------------------------
   * `computed_lines_total`, `tie_out_delta` and `ties_out` are the MACHINE'S OWN
   * PROPOSAL about a document, and ADR 0059's rule is that a proposal is written
   * by the thing that proposed it — a human's answer is APPENDED, never
   * substituted. `scripts/check_proposal_preservation.py` names this file as
   * their declared writer and it FAILED the first version of the currency
   * restatement, which wrote all three from `documents.controller.ts:820-822`.
   *
   * That failure was not a technicality. A controller computing a tie-out is a
   * second implementation of the arithmetic every other path runs through
   * `applyTieOut`, and the moment the two disagree the screen shows one verdict
   * while the review queue sorts on another. The restatement is a HUMAN act
   * (who, when, previous value — `procurement_document_currency_changes`); the
   * arithmetic that follows it is the machine's, and it is re-derived here,
   * through the same `applyTieOut` intake and `editLine` already use.
   *
   * ---------------------------------------------------------------------------
   * WHERE THE FIGURES COME FROM — CORRECTED 2026-09-06
   * ---------------------------------------------------------------------------
   * From the document AS IT STANDS: its money columns and its current lines.
   * Every amount is carried across exactly as it is, corrections included.
   * **NOTHING IS CONVERTED.** There is no exchange rate anywhere in this system
   * and inventing one would be inventing the answer
   * (`20260905120000_a_house_names_its_money.sql`, rule 3). Only what the
   * figures are denominated in has moved.
   *
   * The withheld snapshot (`extracted.moneyWithheld`) is used for each PART
   * of the document whose money is not on the row: the header when the row's
   * header columns are all null, and each line whose own money columns are
   * (per part since 2026-09-11, per line since 2026-09-06). It was this
   * method's only source until 2026-09-06, and it was wrong: `extracted` is
   * written at intake and `editLine` never touches it, so restating the
   * currency of a hand-corrected document put the original AI reading back and
   * announced it as a re-filing. `planRefile`'s header carries the proof.
   *
   * It does NOT write `currency`, and it does not write the audit row. Those are
   * the caller's: the currency is the person's answer and the log is the record
   * of them giving it, and both must already have landed before this runs.
   *
   * `snapshotReadable: false` is returned rather than thrown, and NOTHING is
   * written in that case. A document with no figures on its rows and no
   * recoverable reading is left labelled and unpriced, which is honest; writing
   * nulls instead would ERASE figures a document already carried, on an act
   * that was only meant to re-label them.
   */
  async refileMoneyForCurrency(
    documentId: string,
    restaurantId: string,
    currency: string,
    fx?: { rate: number; from: string; rateDate: string } | null,
  ): Promise<{
    snapshotReadable: boolean;
    /** Which reading the figures came from, or `null` when nothing was written. */
    source: RefileSource | null;
    sentence: string;
    document: DocumentMoney | null;
    lineCount: number;
    pricedLines: number;
    linesRefiled: number;
    lineFailures: string[];
  }> {
    const { plan, previousTotal } = await this.planRefileForCurrency(
      documentId,
      restaurantId,
      fx,
    );

    if (!plan)
      return {
        snapshotReadable: false,
        source: null,
        sentence:
          `The money could NOT be re-filed: this document carries no figures ` +
          `on its own rows and no withheld reading to recover, so there is ` +
          `nothing to put back. The currency now says ${currency} and the ` +
          `figures are unchanged — nothing was erased, and nothing was ` +
          `invented. Upload the document again to price it.`,
        document: null,
        lineCount: 0,
        pricedLines: 0,
        linesRefiled: 0,
        lineFailures: [],
      };

    const pricedLines = plan.lines.filter(
      (l) => l.unit_price != null || l.line_total != null,
    ).length;

    const sentence = fx
      ? `Costed in ${currency}: the paper's figures were CONVERTED from ${fx.from}, ${filedAtSentence(fx.from, currency, fx.rate, fx.rateDate)}. ` +
        (plan.document.total == null
          ? "The document states no total"
          : `Its total is now ${plan.document.total.toFixed(2)} ${currency}`) +
        `, with ${pricedLines} of ${plan.lines.length} line${plan.lines.length === 1 ? "" : "s"} priced. The figures came from ${plan.sourceSaid}.`
      : refilingSentence({
        previous: null,
        next: currency,
        // WHAT was put back and WHAT was kept, part by part (2026-09-11, audit
        // of b6d2e4b4). This passed `wasHeld: plan.source !== "current_rows"`,
        // one bit, so a mixed document was told "the vendor's own figures were
        // put back" while a corrected line had been kept and the header had
        // been lost: a write the act did not make. The plan now names the
        // header's source and every line's, and the sentence repeats exactly
        // that.
        provenance: plan.provenance,
        documentTotal: plan.document.total,
        lineCount: plan.lines.length,
        pricedLines,
      }) +
      ` The figures came from ${plan.sourceSaid}.`;

    // Inline literal, never a spread: `check_order_capture_contract.py` can
    // only read a write whose column names are literal, and a payload it
    // cannot read is a payload it cannot check for a column the table does
    // not have.
    const { error: moneyError } = await this.db
      .getClient()
      .from("procurement_documents")
      .update({
        subtotal: plan.document.subtotal,
        freight: plan.document.freight,
        fuel_surcharge: plan.document.fuel_surcharge,
        split_case_fee: plan.document.split_case_fee,
        delivery_fee: plan.document.delivery_fee,
        deposit_total: plan.document.deposit_total,
        tax: plan.document.tax,
        other_charges: plan.document.other_charges,
        discount_total: plan.document.discount_total,
        total: plan.document.total,
        computed_lines_total: plan.document.computed_lines_total,
        tie_out_delta: plan.document.tie_out_delta,
        ties_out: plan.document.ties_out,
      })
      .eq("id", documentId)
      .eq("restaurant_id", restaurantId);
    if (moneyError) throw new Error(`REFILE_WRITE_FAILED:${moneyError.message}`);

    // The lines carry their own money and it was withheld with the header's.
    // Written one at a time and each failure NAMED: a partial re-filing
    // reported as a success would leave a document priced in the header and
    // blank in the body, which reads as a vendor who billed a total for
    // nothing.
    const lineFailures: string[] = [];
    for (const l of plan.lines) {
      const { error } = await this.db
        .getClient()
        .from("procurement_document_lines")
        .update({
          unit_price: l.unit_price,
          line_total: l.line_total,
          allowance: l.allowance,
          deposit: l.deposit,
        })
        .eq("document_id", documentId)
        .eq("restaurant_id", restaurantId)
        .eq("line_no", l.line_no);
      if (error) lineFailures.push(`line ${l.line_no}: ${error.message}`);
    }

    // `previousTotal` is read but deliberately not compared: a restatement that
    // changes no figure is still a restatement, and "the total is the same"
    // says nothing about the twelve lines under it.
    void previousTotal;

    return {
      snapshotReadable: true,
      source: plan.source,
      sentence,
      document: plan.document,
      lineCount: plan.lines.length,
      pricedLines,
      linesRefiled: plan.lines.length - lineFailures.length,
      lineFailures,
    };
  }

  /**
   * Correct one extracted line by hand (ADR 0045 §5, the receipts brief:
   * "we can edit, and we can just confirm it right away").
   *
   * Guards, in order of importance:
   * - Only a PRE-verification document may be edited (`received` /
   *   `needs_review`). A verified document is the record a vendor dispute
   *   leans on; there is deliberately no un-verify here.
   * - Edits are anonymous drafts: provenance is carried by the verify step,
   *   which stamps who confirmed the FINAL transcription (verified_by).
   * - The document's tie-out is recomputed through the same applyTieOut rule
   *   extraction uses — an edited line must never leave a stale
   *   ties-out/delta claim standing.
   */
  async editLine(
    documentId: string,
    lineId: string,
    restaurantId: string,
    patch: {
      qty?: number;
      unitPrice?: number | null;
      lineTotal?: number | null;
      description?: string | null;
      vintage?: number | null;
      packSize?: number;
      qtyBottles?: number;
      freeGoodsQty?: number;
      allowance?: number | null;
      uom?: string;
      vendorSku?: string | null;
    },
  ): Promise<{
    line: Record<string, unknown>;
    tieOut: {
      computedLinesTotal: number;
      tieOutDelta: number | null;
      tiesOut: boolean | null;
    };
  }> {
    const client = this.db.getClient();

    // Capture the line as it stands, so a verify that lands mid-edit can be
    // answered by restoring it (the TOCTOU window below). The document read
    // and this one do not depend on each other, so they go out together; the
    // errors are still raised in the old order below (document, then the
    // patch, then a missing line).
    const LINE_COLS =
      "id, line_no, qty, uom, pack_size, qty_bottles, free_goods_qty, unit_price, line_total, allowance, description, vintage, vendor_sku, order_line_id";
    const [
      { data: doc, error: docErr },
      { data: before, error: beforeErr },
    ] = await Promise.all([
      client
        .from("procurement_documents")
        .select(
          "id, status, total, freight, fuel_surcharge, split_case_fee, delivery_fee, deposit_total, tax, other_charges, discount_total, extracted",
        )
        .eq("id", documentId)
        .eq("restaurant_id", restaurantId)
        .maybeSingle(),
      client
        .from("procurement_document_lines")
        .select(LINE_COLS)
        .eq("id", lineId)
        .eq("document_id", documentId)
        .eq("restaurant_id", restaurantId)
        .maybeSingle(),
    ]);
    if (docErr) throw new Error(docErr.message);
    if (!doc) throw new Error("NOT_FOUND");
    if (doc.status !== "needs_review" && doc.status !== "received")
      throw new Error(`NOT_EDITABLE:${doc.status}`);

    // Whitelisted columns only, with finite-number guards. A NaN is REJECTED,
    // never coerced to NULL — "clear this value" is null in the patch, and
    // junk must not masquerade as a deliberate clearing (receipts-audit.md).
    const finite = (v: unknown): v is number =>
      typeof v === "number" && Number.isFinite(v);
    const nullable = (v: number | null, field: string): number | null => {
      if (v === null) return null;
      if (!finite(v)) throw new Error(`BAD_FIELD:${field}`);
      return v;
    };
    const update: Record<string, unknown> = {};
    if (patch.qty !== undefined) {
      if (!finite(patch.qty) || patch.qty < 0) throw new Error("BAD_FIELD:qty");
      update.qty = patch.qty;
    }
    if (patch.unitPrice !== undefined)
      update.unit_price = nullable(patch.unitPrice, "unitPrice");
    if (patch.lineTotal !== undefined)
      update.line_total = nullable(patch.lineTotal, "lineTotal");
    if (patch.description !== undefined) update.description = patch.description;
    if (patch.vintage !== undefined)
      update.vintage = nullable(patch.vintage, "vintage");
    if (patch.packSize !== undefined) {
      if (!finite(patch.packSize) || patch.packSize <= 0)
        throw new Error("BAD_FIELD:packSize");
      update.pack_size = patch.packSize;
    }
    if (patch.qtyBottles !== undefined) {
      if (!finite(patch.qtyBottles) || patch.qtyBottles < 0)
        throw new Error("BAD_FIELD:qtyBottles");
      update.qty_bottles = patch.qtyBottles;
    }
    if (patch.freeGoodsQty !== undefined) {
      if (!finite(patch.freeGoodsQty) || patch.freeGoodsQty < 0)
        throw new Error("BAD_FIELD:freeGoodsQty");
      update.free_goods_qty = patch.freeGoodsQty;
    }
    if (patch.allowance !== undefined)
      update.allowance = nullable(patch.allowance, "allowance");
    if (patch.uom !== undefined) {
      const uom = normalizeUom(patch.uom);
      if (!uom) throw new Error("BAD_FIELD:uom");
      update.uom = uom;
    }
    if (patch.vendorSku !== undefined) update.vendor_sku = patch.vendorSku;
    if (Object.keys(update).length === 0) throw new Error("EMPTY_PATCH");

    if (beforeErr) throw new Error(beforeErr.message);
    if (!before) throw new Error("NOT_FOUND");

    // qty_bottles is derived and the matcher quotes it, so a correction of the
    // quantity, the pack size or the unit carries it along unless the caller
    // set it (Opus correctness review, DEFECT 4).
    if (
      patch.qtyBottles === undefined &&
      (update.qty !== undefined || update.pack_size !== undefined || update.uom !== undefined)
    ) {
      const bottles = bottlesAfterEdit(before as Record<string, unknown>, update);
      if (bottles !== null) update.qty_bottles = bottles;
    }

    const { data: line, error: lineErr } = await client
      .from("procurement_document_lines")
      .update(update)
      .eq("id", lineId)
      .eq("document_id", documentId)
      .eq("restaurant_id", restaurantId)
      .select(LINE_COLS)
      .maybeSingle();
    if (lineErr) throw new Error(lineErr.message);
    if (!line) throw new Error("NOT_FOUND");

    // The status read above and the update here are two statements: a verify
    // can land between them. Re-check, and if the document got verified while
    // we wrote, restore the captured line (verify never touches lines, so the
    // restore leaves pre-edit lines under a verified document — consistent)
    // and refuse the edit.
    // The status re-read and the all-lines read are independent of each
    // other, so they go out together. The tie-out recompute below is dropped
    // unread when the re-read says the document was verified.
    const [
      { data: statusNow, error: statusErr },
      { data: allLines, error: allErr },
    ] = await Promise.all([
        client
          .from("procurement_documents")
          .select("status, extracted")
          .eq("id", documentId)
          .eq("restaurant_id", restaurantId)
          .maybeSingle(),
        client
          .from("procurement_document_lines")
          .select(
            "qty, unit_price, line_total, allowance, line_no, uom, pack_size, qty_bottles, deposit, price_base_qty, price_base_uom",
          )
          .eq("document_id", documentId)
          .eq("restaurant_id", restaurantId),
      ]);
    // Restore ONLY the columns this edit touched — a whole-row snapshot
    // write-back would silently revert a concurrent edit's already-200'd
    // correction, and rewriting order_line_id without its match_confidence/
    // match_method companions strands a pairing (Opus correctness review,
    // DEFECT 3). Answers whether the line was put back.
    const restoreLine = async (): Promise<boolean> => {
      const beforeRow = before as Record<string, unknown>;
      const restore: Record<string, unknown> = {};
      for (const col of Object.keys(update)) restore[col] = beforeRow[col];
      const { error: restoreErr } = await client
        .from("procurement_document_lines")
        .update(restore)
        .eq("id", lineId)
        .eq("document_id", documentId)
        .eq("restaurant_id", restaurantId);
      if (restoreErr) {
        this.logger.error(
          `editLine: could not restore line ${lineId} of document ` +
            `${documentId}: ${restoreErr.message}`,
        );
        return false;
      }
      return true;
    };
    // A failed re-read is not "still awaiting review": a verify may have
    // landed between the two statements, and carrying on would write the
    // tie-out onto a sealed paper. The edit is taken back and refused, and the
    // sentence says whether taking it back worked (merge train B6: the re-read
    // went into a Promise.all and its error was dropped).
    if (statusErr) {
      this.logger.error(
        `editLine: could not re-read the status of document ${documentId}: ` +
          statusErr.message,
      );
      const restored = await restoreLine();
      throw new Error(
        restored
          ? "The paper could not be re-checked after the edit, so the edit was taken back. Try again."
          : "The paper could not be re-checked after the edit, and the line could not be put back. Reopen the paper before editing again.",
      );
    }
    if (
      statusNow &&
      statusNow.status !== "needs_review" &&
      statusNow.status !== "received"
    ) {
      await restoreLine();
      throw new Error(`NOT_EDITABLE:${statusNow.status}`);
    }

    // Recompute the tie-out over ALL lines with the one rule extraction uses.
    if (allErr) throw new Error(allErr.message);

    // Through the same mapping the sheet and the list read with: a price per
    // case of twelve, a deposit line and a tax stated only in the VAT rows all
    // count here as they do there.
    const recomputed = parsedFromDocumentRows(
      doc as Record<string, unknown>,
      (allLines ?? []) as Record<string, unknown>[],
    );

    // A typed quantity answers an unread one, 0 included. The row alone cannot
    // say so (an unread quantity is stored as 0), so the mark comes off the
    // reading, taken fresh above so another line's answer is kept.
    const answered =
      update.qty === undefined
        ? null
        : withQtyAnswered(statusNow?.extracted ?? doc.extracted, Number(before.line_no));

    const { error: tieErr } = await client
      .from("procurement_documents")
      .update({
        // Undefined is left out of the request, so the stored reading stays.
        extracted: answered ?? undefined,
        computed_lines_total: recomputed.computedLinesTotal,
        tie_out_delta: recomputed.tieOutDelta,
        ties_out: recomputed.tiesOut,
      })
      .eq("id", documentId)
      .eq("restaurant_id", restaurantId);
    if (tieErr) throw new Error(tieErr.message);

    return {
      line,
      tieOut: {
        computedLinesTotal: recomputed.computedLinesTotal ?? 0,
        tieOutDelta: recomputed.tieOutDelta,
        tiesOut: recomputed.tiesOut,
      },
    };
  }
}

interface UnreadPaperRow {
  id: string;
  provider_id?: string | null;
  doc_type?: string | null;
  status?: string | null;
  extraction_confidence?: number | string | null;
  storage_path?: string | null;
}

/** Text cut to its column. The whole of it stays in `extracted`; an overlong one refused the whole paper. */
function fit(text: string | null | undefined, max: number): string | null | undefined {
  return text == null ? text : text.slice(0, max);
}

/**
 * The bottle count of a line after an edit, or null when it cannot be told.
 *
 * Only a packed unit multiplies: 12 bottles priced per case of 12 are 12, not
 * 144. An `each` line may be a unit the reader did not know ("kutu"), so a pack
 * size a person sets on one counts, and a new quantity keeps the line's own
 * bottles-per-unit.
 */
export function bottlesAfterEdit(
  before: Record<string, unknown>,
  update: Record<string, unknown>,
): number | null {
  const pick = (k: string) => {
    const v = update[k] ?? before[k];
    return v == null || v === "" ? NaN : Number(v);
  };
  const qty = pick("qty");
  const pack = pick("pack_size");
  const uom = normalizeUom((update.uom ?? before.uom) as string | null);
  if (!Number.isFinite(qty)) return null;
  if (uom && uom !== "each") return Number.isFinite(pack) ? toBottles(qty, uom, pack) : null;
  if (update.pack_size !== undefined) return Number.isFinite(pack) ? qty * pack : null;
  if (update.uom !== undefined) return qty;
  const [was, bottles] = [Number(before.qty), Number(before.qty_bottles)];
  return was > 0 && bottles > 0 ? qty * (bottles / was) : Number.isFinite(pack) ? qty * pack : null;
}

/**
 * Is this attachment plausibly a vendor document?
 *
 * Vendor email carries logos, signature images and marketing PDFs. Running every
 * one through a vision model costs money per message and fills the review queue
 * with noise that trains people to ignore it. Cheap filters first.
 */
/** Attempts a failing attachment gets across sweep runs before `failed`. */
export const INGEST_ATTEMPTS = 3;

interface SweepAttachment {
  id: string;
  restaurant_id: string | null;
  provider_id: string | null;
  order_id: string | null;
  filename: string | null;
  mime_type: string | null;
  storage_path: string;
  sha256: string | null;
  bytes_deleted_at: string | null;
  ingest_attempts: number | null;
}

export type AttachmentIngestState =
  | "pending"
  | "ingested"
  | "duplicate"
  | "failed"
  | "not_a_document";

interface AttachmentOutcome {
  state: AttachmentIngestState;
  documentId?: string;
  reason?: string;
  attempts: number;
}

/** Named or typed as the e-invoice file: an XML, or a zip that may hold one. */
function isEinvoiceFileName(mimeLower: string, nameLower: string): boolean {
  return (
    nameLower.endsWith(".xml") ||
    mimeLower === "application/xml" ||
    mimeLower === "text/xml" ||
    nameLower.endsWith(".zip") ||
    mimeLower.includes("zip")
  );
}

/** What a person reads when the model turned the house's key away. One sentence, the same everywhere. */
export const READER_OFF =
  "The reader is switched off right now. The paper is kept; it can be read again later.";
export const READER_BUSY =
  "The reader did not answer just now, so the document was stored unread. The paper is kept; it can be read again later.";
export const READER_LIMIT =
  "The limit for reading papers was reached or could not be checked, so the document was stored unread. The paper is kept; it can be read again later.";

/**
 * A failed read in words a person can act on. The provider's own message is
 * for the log: it names keys, accounts and models, and tells nobody at the
 * door what to do.
 */
export function readerFailureWords(err: unknown): string {
  // The house's own limit, or its count, stopped the read before it was sent.
  if (err instanceof ModelSpendCeilingError || err instanceof ModelSpendLedgerUnreadableError)
    return READER_LIMIT;
  if (!(err instanceof ModelClientError)) return READER_BUSY;
  const said = err.apiMessage ?? "";
  // 401/403 is the key and 402 the account; an empty account can also answer 400.
  if (err.status === 401 || err.status === 402 || err.status === 403 || /credit balance/i.test(said)) return READER_OFF;
  if (/not configured/.test(err.message)) return READER_OFF;
  if (err.status === 413 || (err.status === 400 && /image|document|pdf|media|too large|too long/i.test(said)))
    return "The reader could not open this file, so the document was stored unread. If it is a PDF with a password, save it without one. Otherwise take a new photo of the paper and send that.";
  return READER_BUSY;
}

export interface ReadAgainRefusal {
  ok: false;
  status: 404 | 409 | 422 | 502 | 503;
  refused: string;
  /** `refused` carries the reader's notes, which may quote the paper's amounts. */
  quotesPaper?: true;
}
export type ReadAgainResult = { ok: true; result: IntakeResult } | ReadAgainRefusal;

const unreadNote = (warnings: string[] | undefined): { unread?: string } => {
  const said = warnings?.find((w) => [READER_OFF, READER_BUSY, READER_LIMIT].includes(w));
  return said ? { unread: said } : {};
};

/** The paper was asked about again and is still not read; the reader's own reasons. */
interface StillUnread {
  stillUnread: string[];
}

function isUnread(row: UnreadPaperRow): boolean {
  return (
    row.doc_type === "unknown" &&
    (row.status === "needs_review" || row.status === "received") &&
    row.extraction_confidence != null &&
    Number(row.extraction_confidence) === 0
  );
}

/**
 * The words `not_a_document` carried before the sweep took the e-invoice file
 * (PR 1040's rule). A row still holding them was judged under the narrower
 * rule; `requeueUnderTheWiderRule` looks at those rows again.
 */
export const NOT_A_DOCUMENT_BEFORE_EINVOICE =
  "Not a PDF, image, e-invoice XML or EDI file.";
/** The words `not_a_document` carries under the rule that takes XML and zips. */
export const NOT_A_DOCUMENT_REASON =
  "Not a PDF, image, e-invoice file (an XML, or a zip holding one) or EDI file.";

export function isDocumentLike(
  mimeType?: string | null,
  filename?: string | null,
): boolean {
  const m = (mimeType || "").toLowerCase();
  const n = (filename || "").toLowerCase();
  if (/logo|signature|banner|icon|footer|header/.test(n)) return false;
  if (m === "application/pdf" || n.endsWith(".pdf")) return true;
  if (/\.(edi|x12|810|856|812)$/.test(n)) return true;
  // The e-invoice file (proposal-receipt row 3.3): any XML and any zip. A zip
  // is NOT judged by its name: GİB and the integrators name it after the bare
  // ETTN or a date as often as "fatura". What is inside decides — the sweep
  // reads it and records a zip with no e-invoice as `not_a_document` with
  // what it held (`sweepOne`), and the desk stores it unread with the same
  // sentence. Rejected (batch review on PR 1043): a name pattern, which
  // dropped an e-invoice zip named a1b2c3d4-….zip for good.
  if (isEinvoiceFileName(m, n)) return true;
  if (m.startsWith("image/")) return true;
  if (m.startsWith("text/") && /invoice|packing|credit|statement/.test(n))
    return true;
  return false;
}
