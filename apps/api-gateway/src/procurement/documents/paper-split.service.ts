import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../../database/database.service";
import { DocumentIntakeService } from "./document-intake.service";
import { SOURCE_CHANNELS, SourceChannel } from "./document-types";
import { SplitPaperError, looksLikePdf, pageCountOf, readRanges, splitPdf } from "./split-paper";

/** What a split made: one paper per range, in the order the ranges were sent. */
export interface SplitPart {
  from: number;
  to: number;
  documentId: string | null;
  /** The pages were already on file as this paper (the same bytes), so no new row was made. */
  alreadyOnFile: boolean;
  error: string | null;
}

export type SplitResult =
  | { ok: true; parentId: string; parts: SplitPart[]; parentSuperseded: true }
  | { ok: false; status: 404 | 409 | 422 | 502; refused: string; parts?: SplitPart[] };

/** A paper in one of these is the record, or is gone from it: it is not split. */
const SETTLED = new Set(["verified", "superseded", "rejected"]);

/**
 * Split a bundled PDF into its papers (r113 invoices-r113-8, DD-r112-47).
 *
 * Order, and why:
 *  1. The paper is read INSIDE the house, before anything else: another
 *     house's paper is "not found", the same as one that does not exist.
 *  2. A checked, paid, superseded or rejected paper is 409: what it posted, or
 *     what was paid against it, stays where it is.
 *  3. A paper matched to a delivery or an order is 409 until it is detached.
 *     An image, or a file that is not a PDF, is 422.
 *  4. Each range becomes a PDF and goes through the normal intake (sha256
 *     dedup, extraction, vendor stamp). The children carry
 *     `split_from_document_id`; a child whose bytes were already on file is
 *     reported and left as it was.
 *  5. Only when every range was filed is the bundle marked superseded, and
 *     only if it is still unsettled. A range that prints the bundle's own
 *     number comes back from the intake as the bundle itself: it is filed
 *     after the bundle is superseded (which frees the number), and if that
 *     fails the bundle is put back. Its bytes are never deleted (TTK 82). A
 *     range that failed leaves the bundle as it was, and the same split sent
 *     again finds the papers already made by their bytes.
 */
@Injectable()
export class PaperSplitService {
  constructor(
    private readonly db: DatabaseService,
    private readonly intake: DocumentIntakeService,
  ) {}

  async split(restaurantId: string, documentId: string, rawRanges: unknown): Promise<SplitResult> {
    const refuse = (status: 404 | 409 | 422 | 502, refused: string, parts?: SplitPart[]): SplitResult => ({
      ok: false,
      status,
      refused,
      ...(parts ? { parts } : {}),
    });
    const client = this.db.getClient();
    const paper = await client
      .from("procurement_documents")
      .select("id, status, verified_at, paid_at, storage_path, content_type, source_channel, provider_id")
      .eq("id", documentId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (paper.error) return refuse(502, `The paper could not be read, so nothing was split: ${paper.error.message}`);
    if (!paper.data) return refuse(404, "This paper is not one of this house's, so nothing was split.");
    const p = paper.data as {
      status: string | null;
      verified_at: string | null;
      paid_at: string | null;
      storage_path: string | null;
      content_type: string | null;
      source_channel: string | null;
      provider_id: string | null;
    };
    if (SETTLED.has(String(p.status)) || p.verified_at || p.paid_at)
      return refuse(
        409,
        p.paid_at
          ? "This paper is marked paid, so it stays one paper. Nothing was split."
          : `This paper is ${p.verified_at ? "verified" : String(p.status)}, so it stays one paper. Nothing was split.`,
      );
    // The children are made unlinked. A bundle that is matched to a delivery
    // (or to an order) keeps pricing that delivery as one combined paper once it
    // is superseded, and checking a child would seal nothing. Until the links
    // can be moved, it is not split.
    for (const [table, what] of [
      ["document_deliveries", "delivery"],
      ["procurement_document_links", "order"],
    ] as const) {
      const links = await client.from(table).select("document_id").eq("document_id", documentId).limit(1);
      if (links.error) return refuse(502, `The paper's ${what} link could not be read, so nothing was split: ${links.error.message}`);
      if ((links.data ?? []).length > 0)
        return refuse(409, `This paper is matched to ${what === "delivery" ? "a delivery" : "an order"}. Detach it from the ${what} before splitting, so the papers are not priced twice. Nothing was split.`);
    }
    if ((p.content_type ?? "").toLowerCase().startsWith("image/"))
      return refuse(422, "This paper is a photograph, one page, so there is nothing to split. Only a PDF of several papers splits.");
    if (!p.storage_path) return refuse(422, "No original file was stored for this paper, so it cannot be split.");

    const file = await client.storage.from("vendor-attachments").download(p.storage_path);
    if (file.error || !file.data)
      return refuse(502, `The paper's file could not be read, so nothing was split: ${file.error?.message ?? "no bytes came back"}`);
    const bytes = Buffer.from(await file.data.arrayBuffer());
    if (!looksLikePdf(bytes)) return refuse(422, "This paper's file is not a PDF, so it cannot be split.");

    let children: Buffer[];
    let read: ReturnType<typeof readRanges>;
    try {
      read = readRanges(rawRanges, await pageCountOf(bytes));
      if ("refused" in read) return refuse(422, read.refused);
      children = await splitPdf(bytes, read.ranges);
    } catch (e) {
      if (e instanceof SplitPaperError) return refuse(422, e.message);
      throw e;
    }

    const ranges = read.ranges;
    const fileRange = async (i: number): Promise<SplitPart> => {
      const { from, to } = ranges[i];
      const r = await this.intake.ingest({
        restaurantId,
        providerId: p.provider_id,
        // The children arrived the way the bundle did.
        source: (SOURCE_CHANNELS as readonly string[]).includes(String(p.source_channel)) ? (p.source_channel as SourceChannel) : "upload",
        buffer: children[i],
        filename: `pages-${from}-${to}.pdf`,
        mimeType: "application/pdf",
        sourceRef: `split:${documentId}:${from}-${to}`,
      });
      return {
        from,
        to,
        documentId: r.documentId,
        alreadyOnFile: !!r.duplicate,
        error: r.error ?? (r.documentId ? null : "the intake filed no paper"),
      };
    };
    const parts: SplitPart[] = [];
    // A range that prints the bundle's OWN (house, vendor, type, number) hits
    // the number index, and the intake answers with the bundle itself as the
    // earlier paper. Nothing was filed for it. It is filed again once the
    // bundle is superseded, which frees the number.
    const aboutBundle: number[] = [];
    for (let i = 0; i < ranges.length; i++) {
      const part = await fileRange(i);
      if (part.documentId === documentId) {
        aboutBundle.push(i);
        parts.push({ from: part.from, to: part.to, documentId: null, alreadyOnFile: false, error: null });
      } else parts.push(part);
    }

    // The new children name the bundle they came from. A paper that was
    // already on file keeps whatever it said before.
    const made = parts.filter((x) => x.documentId && !x.alreadyOnFile && !x.error).map((x) => x.documentId as string);
    if (made.length) {
      const stamp = await client
        .from("procurement_documents")
        .update({ split_from_document_id: documentId })
        .eq("restaurant_id", restaurantId)
        .in("id", made)
        .is("split_from_document_id", null);
      if (stamp.error)
        return refuse(
          502,
          `The papers were filed but could not be marked as split from this one, so it was left as it was: ${stamp.error.message}`,
          parts,
        );
    }
    const failed = parts.filter((x) => x.error);
    if (failed.length)
      return refuse(
        502,
        `${failed.map((x) => `Pages ${x.from} to ${x.to}: ${x.error}`).join("; ")}. The paper was left as it was; send the same split again and the papers already made are found, not filed twice.`,
        parts,
      );

    // Only an unsettled bundle is superseded: one checked while it was being
    // split stays checked, and says so.
    const sup = await client
      .from("procurement_documents")
      .update({ status: "superseded" })
      .eq("id", documentId)
      .eq("restaurant_id", restaurantId)
      .not("status", "in", "(verified,superseded,rejected)")
      .is("verified_at", null)
      .is("paid_at", null)
      .select("id");
    if (sup.error)
      return refuse(502, `The papers were filed, and this one could not be marked as replaced by them: ${sup.error.message}`, parts);
    if (!sup.data || sup.data.length === 0)
      return refuse(409, "The papers were filed, and this one was checked or paid while it was being split, so it was left as it was.", parts);
    if (aboutBundle.length) {
      const putBack = async (why: string): Promise<SplitResult> => {
        const back = await client
          .from("procurement_documents")
          .update({ status: p.status })
          .eq("id", documentId)
          .eq("restaurant_id", restaurantId)
          .eq("status", "superseded");
        return refuse(
          502,
          `${why} ${back.error ? `This paper could not be put back either (${back.error.message}), so it needs a look.` : "The paper was left as it was."} Send the same split again.`,
          parts,
        );
      };
      for (const i of aboutBundle) {
        const { from, to } = ranges[i];
        let again: SplitPart;
        try {
          again = await fileRange(i);
        } catch (e) {
          return putBack(`Pages ${from} to ${to}: ${e instanceof Error ? e.message : String(e)}.`);
        }
        parts[i] = again;
        if (again.error || again.documentId === documentId)
          return putBack(`Pages ${from} to ${to}: ${again.error ?? "they could not be filed apart from this paper"}.`);
        if (again.documentId && !again.alreadyOnFile) {
          const stamp = await client
            .from("procurement_documents")
            .update({ split_from_document_id: documentId })
            .eq("restaurant_id", restaurantId)
            .eq("id", again.documentId)
            .is("split_from_document_id", null);
          if (stamp.error) return putBack(`Pages ${from} to ${to} were filed but could not be marked as split from this paper: ${stamp.error.message}.`);
        }
      }
    }
    return { ok: true, parentId: documentId, parts, parentSuperseded: true };
  }
}
