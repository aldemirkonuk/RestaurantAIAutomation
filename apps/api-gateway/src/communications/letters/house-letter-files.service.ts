/**
 * A letter's files, g6b step 1 (DD-r107-11 / DD-r108-6, r109): where the bytes
 * wait between the upload and the letter leaving, and the binding the seal holds.
 *
 * THE RULE (DD-r107-11, word for word in effect)
 * ----------------------------------------------
 * The seal stores each file's sha-256, size and house-prefixed path when the
 * letter is queued. At release the gateway re-reads each file from the private
 * bucket and refuses the WHOLE letter if any hash, size or house prefix differs
 * or any file is missing (house-letters.service.ts, dispatcher, g6b step 2).
 * The caps (3 files, 5 MB in all) are asked here, at the request, and again at
 * release. Files are uploaded only: no URL, no path, from the caller. Owner and
 * manager only.
 *
 * WHY THE SERVER HASHES
 * ---------------------
 * The sha-256 and size are computed here from the bytes received, never taken
 * from the request. A caller-supplied hash would let the seal bind a hash of
 * bytes nobody uploaded.
 *
 * Session's call (r109, founder delegated 2026-11-07): the upload is base64
 * inside JSON, the house's convention for every upload (menu, receipts; main.ts
 * sizes the 15 MB body limit for it), so 5 MB of files (~6.7 MB encoded) fits
 * with no new interceptor or type package. Rejected: multipart via multer,
 * which needs @types/multer and buffers the same bytes in memory anyway.
 */

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { createHash, randomUUID } from "crypto";
import { DatabaseService } from "../../database/database.service";
import {
  AttachmentRefusedError,
  OUTBOUND_ATTACHMENT_MAX_BYTES,
  OUTBOUND_ATTACHMENT_MAX_FILES,
  assertMayAttach,
  checkedFromSeal,
  safeFilename,
  type CheckedAttachments,
  type OutboundAttachment,
} from "../mime-attachments";

export const LETTER_FILES_BUCKET = "letter-files";
/** Where a received letter's files are kept (mail.service.ts ATTACHMENT_BUCKET). */
export const FORWARD_SOURCE_BUCKET = "vendor-attachments";
const MAY_FORWARD = new Set(["owner", "manager"]);

/**
 * UNSENT FILES ARE CLEARED (r111 mail-fix, mail-r111-7). A file the house
 * uploaded and no letter took within a day is Mudavym's copy of nothing that
 * was sent, so it goes. The seal refuses a file older than
 * UNSENT_FILE_KEPT_HOURS; the sweep takes only files older than
 * UNSENT_FILE_SWEEP_AFTER_HOURS, one hour later. A seal lives two minutes
 * (SEAL_TTL_MS), so a file the seal accepted is tied to its letter long before
 * the sweep may see it: the sweep never races a letter being queued, and a
 * file on a letter (letter_id set) is never read by it at all.
 *
 * Session's call: a day. Rejected: the raw-mail retention window (90+ days),
 * which keeps bytes nobody sent for a quarter; and an hour, which would clear
 * a letter someone is still writing after lunch.
 */
export const UNSENT_FILE_KEPT_HOURS = 24;
export const UNSENT_FILE_SWEEP_AFTER_HOURS = UNSENT_FILE_KEPT_HOURS + 1;
/** Daily at 03:40, after the raw-mail retention sweep (03:30) removes rows. */
export const UNSENT_FILE_SWEEP_CRON = "40 3 * * *";
const HOUR_MS = 3_600_000;
const SWEEP_PAGE = 500;
const SWEEP_MAX_PAGES = 20;
const LIST_PAGE = 1000;
const PATH_BATCH = 100;

export interface UnsentFileSweep {
  /** Rows no letter took, with their objects. */
  rowsCleared: number;
  /** Objects no row names (a failed upload, or a row the retention sweep removed with its letter). */
  objectsCleared: number;
  /** What could not be done, in words. Nothing named here was deleted. */
  failed: string[];
}

/** What the seal holds of each file, and what release compares the bytes to. */
export interface SealedFile {
  id: string;
  sha256: string;
  size: number;
}

export interface UploadedLetterFile {
  name: string;
  contentType: string;
  contentBase64: string;
}

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/**
 * The text without its trailing `=` padding. A loop, not `/=+$/`: that pattern
 * retries from every `=` of a long run and took time quadratic in the upload
 * (CodeQL js/polynomial-redos on B5, 2026-12-06: 20 000 `=` and one letter,
 * 797 ms; the body cap is 15 MB).
 */
function withoutPadding(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 0x3d) end -= 1;
  return text.slice(0, end);
}

/** Strict base64: what decodes must encode back to the same text. */
function decode(text: string, name: string): Buffer {
  const clean = String(text ?? "").replace(/\s+/g, "");
  const bytes = Buffer.from(clean, "base64");
  if (!clean || withoutPadding(bytes.toString("base64")) !== withoutPadding(clean)) {
    throw new BadRequestException(`The file ${safeFilename(name)} did not arrive whole. Nothing was uploaded.`);
  }
  return bytes;
}

function refusal(err: unknown): never {
  if (err instanceof AttachmentRefusedError) {
    if (err.refusal === "staff") throw new ForbiddenException(err.message);
    throw new UnprocessableEntityException(`${err.message} Nothing was uploaded.`);
  }
  throw err;
}

@Injectable()
export class HouseLetterFilesService {
  private readonly logger = new Logger(HouseLetterFilesService.name);

  constructor(private readonly db: DatabaseService) {}

  /**
   * Store up to 3 files (5 MB in all) for a letter not yet queued. Each object
   * goes to `<restaurant_id>/<uuid>` in the private bucket and its row records
   * the server's own sha-256 and size. Returns the ids the composer sends back
   * as `fileIds`.
   */
  async upload(params: {
    restaurantId: string;
    userId: string;
    role: string | null | undefined;
    files: UploadedLetterFile[];
  }): Promise<Array<{ id: string; name: string; contentType: string; size: number; sha256: string }>> {
    const decoded = (params.files ?? []).map((f) => ({
      filename: safeFilename(f.name),
      contentType: f.contentType,
      content: decode(f.contentBase64, f.name),
    }));
    if (!decoded.length) throw new BadRequestException("No file was sent. Nothing was uploaded.");
    try {
      assertMayAttach(params.role, decoded);
    } catch (err) {
      refusal(err);
    }
    const rows = decoded.map((f) => {
      const id = randomUUID();
      return {
        id,
        restaurant_id: params.restaurantId,
        path: `${params.restaurantId}/${id}`,
        name: f.filename,
        content_type: f.contentType,
        size: f.content.length,
        sha256: sha256(f.content),
        uploaded_by: params.userId,
        bytes: f.content,
      };
    });
    const stored: string[] = [];
    for (const r of rows) {
      const { error } = await this.db.supabase.storage
        .from(LETTER_FILES_BUCKET)
        .upload(r.path, r.bytes, { contentType: r.content_type, upsert: false });
      if (error) {
        await this.forget(stored);
        throw new ServiceUnavailableException(
          `The file ${r.name} could not be stored (${error.message}). Nothing was uploaded.`,
        );
      }
      stored.push(r.path);
    }
    const { error } = await this.db.supabase
      .from("house_letter_files")
      .insert(rows.map(({ bytes: _bytes, ...row }) => row));
    if (error) {
      await this.forget(stored);
      throw new ServiceUnavailableException(`The files could not be recorded (${error.message}). Nothing was uploaded.`);
    }
    return rows.map((r) => ({ id: r.id, name: r.name, contentType: r.content_type, size: r.size, sha256: r.sha256 }));
  }

  /**
   * A FORWARD'S FILES (r112 mail-gap g5): the stored files of one of this
   * house's letters, copied into the letter-files bucket through `upload`, so
   * they are sealed, tied and re-hashed at release exactly as a writer's own
   * files are (one path, one set of rules). Owner or manager only. The letter
   * is read by id AND house (another house's is the same 404 as none). A file
   * removed under the retention rule is named in `removed`, never copied. When
   * the rest is over 3 files or 5 MB together, 422 names the files that do not
   * fit, in the letter's order, and nothing is copied.
   *
   * Session's call: copy, not point. Rejected: sealing the original's
   * `vendor-attachments` path directly, which would need a second release
   * check over a second bucket for the same promise.
   */
  async forwardFiles(params: {
    restaurantId: string;
    userId: string;
    role: string | null | undefined;
    letterId: string;
  }): Promise<{
    files: Array<{ id: string; name: string; contentType: string; size: number; sha256: string }>;
    removed: string[];
  }> {
    if (!MAY_FORWARD.has(String(params.role ?? "").toLowerCase())) {
      throw new ForbiddenException("Only the house's owner or a manager can forward a letter. Nothing was copied.");
    }
    const letter = await this.db.supabase
      .from("procurement_conversations")
      .select("id, restaurant_id")
      .eq("id", params.letterId)
      .eq("restaurant_id", params.restaurantId)
      .maybeSingle();
    if (letter.error) {
      throw new ServiceUnavailableException(`The letter could not be read (${letter.error.message}). Nothing was copied.`);
    }
    if (!letter.data || (letter.data as any).restaurant_id !== params.restaurantId) {
      throw new NotFoundException("No such letter in this house.");
    }
    const { data, error } = await this.db.supabase
      .from("conversation_attachments")
      .select("id, conversation_id, filename, mime_type, size_bytes, storage_path, bytes_deleted_at, created_at")
      .eq("conversation_id", params.letterId)
      .order("created_at", { ascending: true });
    if (error) {
      throw new ServiceUnavailableException(`The letter's files could not be read (${error.message}). Nothing was copied.`);
    }
    const rows = ((data ?? []) as any[]).filter((r) => r.conversation_id === params.letterId);
    const named = (r: any) => safeFilename(typeof r.filename === "string" && r.filename.trim() ? r.filename : "file");
    const removed = rows.filter((r) => r.bytes_deleted_at || !r.storage_path).map(named);
    const kept = rows.filter((r) => !r.bytes_deleted_at && r.storage_path);
    if (!kept.length) return { files: [], removed };
    // In the letter's order, read only while the set still fits: a stored size
    // over the cap is named without its bytes being read at all.
    const bytes: Buffer[] = [];
    const doNotFit: string[] = [];
    let total = 0;
    for (const [i, r] of kept.entries()) {
      const known = Number(r.size_bytes);
      const over = (n: number) => i >= OUTBOUND_ATTACHMENT_MAX_FILES || total + n > OUTBOUND_ATTACHMENT_MAX_BYTES;
      if (doNotFit.length || (Number.isFinite(known) && known >= 0 && over(known))) {
        doNotFit.push(named(r));
        continue;
      }
      const got = await this.db.supabase.storage.from(FORWARD_SOURCE_BUCKET).download(String(r.storage_path));
      if (got.error || !got.data) {
        throw new ServiceUnavailableException(
          `The file ${named(r)} could not be read (${got.error?.message ?? "no bytes"}). Nothing was copied.`,
        );
      }
      const b = Buffer.from(await (got.data as Blob).arrayBuffer());
      if (over(b.length)) {
        doNotFit.push(named(r));
        continue;
      }
      total += b.length;
      bytes.push(b);
    }
    if (doNotFit.length) {
      throw new UnprocessableEntityException({
        message: `A letter carries ${OUTBOUND_ATTACHMENT_MAX_FILES} files and ${OUTBOUND_ATTACHMENT_MAX_BYTES / (1024 * 1024)} MB at most, so these do not fit: ${doNotFit.join(", ")}. Nothing was copied.`,
        doNotFit,
      });
    }
    const files = await this.upload({
      restaurantId: params.restaurantId,
      userId: params.userId,
      role: params.role,
      files: kept.map((r, i) => ({
        name: named(r),
        contentType: typeof r.mime_type === "string" && r.mime_type ? r.mime_type : "application/octet-stream",
        contentBase64: bytes[i].toString("base64"),
      })),
    });
    return { files, removed };
  }

  /**
   * The files a letter names, as the seal will hold them: read by id AND
   * restaurant_id, in the order named. Refuses with a sentence when an id is
   * missing or another house's, already on a letter, named twice, or the set is
   * over 3 files or 5 MB. Never returns a partial list.
   */
  async sealedFiles(restaurantId: string, fileIds: readonly string[] | undefined): Promise<SealedFile[]> {
    const ids = [...(fileIds ?? [])];
    if (!ids.length) return [];
    if (new Set(ids).size !== ids.length) {
      throw new UnprocessableEntityException("The letter names the same file twice. Nothing was queued and nothing was sent.");
    }
    if (ids.length > OUTBOUND_ATTACHMENT_MAX_FILES) {
      throw new UnprocessableEntityException(
        `A letter can carry ${OUTBOUND_ATTACHMENT_MAX_FILES} files at most; this one names ${ids.length}. Nothing was queued and nothing was sent.`,
      );
    }
    const { data, error } = await this.db.supabase
      .from("house_letter_files")
      .select("id, restaurant_id, path, size, sha256, letter_id, created_at")
      .eq("restaurant_id", restaurantId)
      .in("id", ids);
    if (error) {
      throw new ServiceUnavailableException(
        `The letter's files could not be read (${error.message}). Nothing was queued and nothing was sent.`,
      );
    }
    const byId = new Map((data ?? []).map((r: any) => [String(r.id), r]));
    const keptFrom = Date.now() - UNSENT_FILE_KEPT_HOURS * HOUR_MS;
    const files = ids.map((id) => {
      const r = byId.get(id);
      if (!r || r.restaurant_id !== restaurantId || !String(r.path ?? "").startsWith(`${restaurantId}/`)) {
        throw new UnprocessableEntityException(
          "A file this letter names is not one this house uploaded. Attach it again. Nothing was queued and nothing was sent.",
        );
      }
      if (r.letter_id) {
        throw new ConflictException(
          "A file this letter names is already on another letter. Attach it again. Nothing was queued and nothing was sent.",
        );
      }
      if (Date.parse(String(r.created_at)) < keptFrom) {
        throw new UnprocessableEntityException(
          "A file this letter names was uploaded more than a day ago and has been cleared. Attach it again. Nothing was queued and nothing was sent.",
        );
      }
      return { id, sha256: String(r.sha256), size: Number(r.size) };
    });
    if (files.reduce((n, f) => n + f.size, 0) > OUTBOUND_ATTACHMENT_MAX_BYTES) {
      throw new UnprocessableEntityException(
        `The files together are over ${OUTBOUND_ATTACHMENT_MAX_BYTES / (1024 * 1024)} MB. Nothing was queued and nothing was sent.`,
      );
    }
    return files;
  }

  /**
   * Tie the sealed files to the letter that now exists. Conditional on each
   * being this house's and on no letter yet, so a file can travel once. Throws
   * unless every file was tied.
   */
  async bind(restaurantId: string, letterId: string, files: readonly SealedFile[]): Promise<void> {
    if (!files.length) return;
    const { data, error } = await this.db.supabase
      .from("house_letter_files")
      .update({ letter_id: letterId })
      .eq("restaurant_id", restaurantId)
      .is("letter_id", null)
      .in("id", files.map((f) => f.id))
      .select("id");
    if (error || (data ?? []).length !== files.length) {
      throw new Error(error?.message ?? `${(data ?? []).length} of ${files.length} files were tied`);
    }
  }

  /**
   * Free files a letter no longer carries: a letter pulled back inside its
   * window, or a draft whose send stopped. Conditional on this house's and on
   * the letter named, so it never frees a file that travels on another letter.
   * `only` narrows it to the files a failed send had just tied. Throws on a
   * failed write: the caller says so, because a file left tied cannot be
   * attached again.
   */
  async unbind(restaurantId: string, letterId: string, only?: readonly SealedFile[]): Promise<void> {
    let q = this.db.supabase
      .from("house_letter_files")
      .update({ letter_id: null })
      .eq("restaurant_id", restaurantId)
      .eq("letter_id", letterId);
    if (only?.length) q = q.in("id", only.map((f) => f.id));
    const { error } = await q;
    if (error) throw new Error(error.message);
  }

  /**
   * RELEASE (g6b step 2): the files a queued letter may carry, re-read from the
   * bucket and compared to what its seal held (`email_headers.files`). Rows are
   * read by letter_id AND restaurant_id. THROWS, with the sentence the
   * dispatcher records, if the rows are not exactly the sealed files, a path is
   * outside the house, a row or its bytes differ in sha-256 or size, an object
   * is missing, or the set is over the caps: the WHOLE letter is refused and
   * nothing of it leaves. A letter that sealed no files and has none tied
   * returns [] after one read.
   */
  async releaseFiles(restaurantId: string, letterId: string, sealed: unknown): Promise<CheckedAttachments> {
    const refuse = (why: string): never => {
      throw new Error(`Its files did not match what was approved (${why}), so the whole letter was held back and nothing of it was sent.`);
    };
    const list = sealed === undefined || sealed === null ? [] : sealed;
    if (!Array.isArray(list) || list.length > OUTBOUND_ATTACHMENT_MAX_FILES) refuse("the sealed list is not readable");
    const want = (list as unknown[]).map((f) => {
      const x = (f ?? {}) as Record<string, unknown>;
      if (typeof x.id !== "string" || typeof x.sha256 !== "string" || typeof x.size !== "number") refuse("the sealed list is not readable");
      return { id: x.id as string, sha256: x.sha256 as string, size: x.size as number };
    });
    const { data, error } = await this.db.supabase
      .from("house_letter_files")
      .select("id, restaurant_id, path, name, content_type, size, sha256")
      .eq("letter_id", letterId)
      .eq("restaurant_id", restaurantId);
    if (error) throw new Error(`Its files could not be read (${error.message}), so the whole letter was held back and nothing of it was sent.`);
    const rows = new Map((data ?? []).map((r: any) => [String(r.id), r]));
    if (rows.size !== want.length || want.some((w) => !rows.has(w.id))) refuse("a file it carries is missing, or one it does not carry is tied to it");
    const out: OutboundAttachment[] = [];
    for (const w of want) {
      const r = rows.get(w.id);
      if (r.restaurant_id !== restaurantId || !String(r.path ?? "").startsWith(`${restaurantId}/`)) refuse("a file is not in this house");
      if (r.sha256 !== w.sha256 || Number(r.size) !== w.size) refuse("a file's record changed after the seal");
      const { data: blob, error: readError } = await this.db.supabase.storage.from(LETTER_FILES_BUCKET).download(r.path);
      if (readError || !blob) refuse(`the file ${safeFilename(r.name)} could not be read: ${readError?.message ?? "no bytes"}`);
      const bytes = Buffer.from(await (blob as Blob).arrayBuffer());
      if (bytes.length !== w.size || sha256(bytes) !== w.sha256) refuse(`the file ${safeFilename(r.name)} was replaced after the seal`);
      out.push({ filename: String(r.name), contentType: String(r.content_type), content: bytes });
    }
    try {
      return checkedFromSeal(out);
    } catch (err) {
      return refuse(err instanceof Error ? err.message : String(err));
    }
  }

  @Cron(UNSENT_FILE_SWEEP_CRON, { name: "letter-files-unsent-sweep" })
  async sweepNightly(): Promise<void> {
    try {
      const run = await this.sweepUnsentFiles();
      const said = `Unsent letter files: ${run.rowsCleared} cleared, ${run.objectsCleared} stray objects cleared.`;
      if (run.failed.length) this.logger.warn(`${said} Not done: ${run.failed.join(" ")}`);
      else this.logger.log(said);
    } catch (err) {
      this.logger.error(`Unsent letter files were not swept: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Clear Mudavym's copy of files no letter took. Two passes, each keyed by
   * house (restaurant_id and the `<house>/` path prefix):
   *  1. rows with no letter, older than the sweep window: the object first,
   *     then the row (conditional on still no letter), so a failure on either
   *     leaves the row for the next night;
   *  2. objects in a house's folder that no row of that house names, older
   *     than the window: a failed upload's leftover, or the bytes of a letter
   *     the retention sweep deleted whole (its rows go by ON DELETE CASCADE).
   * A row with a letter, and the object it names, is never touched.
   */
  async sweepUnsentFiles(now: Date = new Date()): Promise<UnsentFileSweep> {
    const cutoff = new Date(now.getTime() - UNSENT_FILE_SWEEP_AFTER_HOURS * HOUR_MS).toISOString();
    const bucket = this.db.supabase.storage.from(LETTER_FILES_BUCKET);
    const run: UnsentFileSweep = { rowsCleared: 0, objectsCleared: 0, failed: [] };

    for (let page = 0; page < SWEEP_MAX_PAGES; page++) {
      const { data, error } = await this.db.supabase
        .from("house_letter_files")
        .select("id, restaurant_id, path")
        .is("letter_id", null)
        .lt("created_at", cutoff)
        .order("created_at", { ascending: true })
        .limit(SWEEP_PAGE);
      if (error) {
        run.failed.push(`The unsent files could not be read (${error.message}).`);
        break;
      }
      const rows = (data ?? []) as Array<{ id: string; restaurant_id: string; path: string }>;
      const byHouse = new Map<string, Array<{ id: string; path: string }>>();
      for (const r of rows) {
        const house = String(r.restaurant_id);
        if (!String(r.path ?? "").startsWith(`${house}/`)) {
          run.failed.push(`File ${r.id} names a path outside its house, so it was left alone.`);
          continue;
        }
        byHouse.set(house, [...(byHouse.get(house) ?? []), { id: String(r.id), path: String(r.path) }]);
      }
      let cleared = 0;
      for (const [house, list] of byHouse) {
        const { error: removeError } = await bucket.remove(list.map((f) => f.path));
        if (removeError) {
          run.failed.push(`House ${house}: ${list.length} unsent files could not be removed (${removeError.message}).`);
          continue;
        }
        const { error: deleteError } = await this.db.supabase
          .from("house_letter_files")
          .delete()
          .eq("restaurant_id", house)
          .is("letter_id", null)
          .lt("created_at", cutoff)
          .in("id", list.map((f) => f.id));
        if (deleteError) {
          run.failed.push(`House ${house}: ${list.length} unsent file records could not be deleted (${deleteError.message}).`);
          continue;
        }
        cleared += list.length;
      }
      run.rowsCleared += cleared;
      if (rows.length < SWEEP_PAGE || cleared === 0) break;
    }

    const { data: folders, error: foldersError } = await bucket.list("", { limit: LIST_PAGE });
    if (foldersError) {
      run.failed.push(`The letter files folder could not be listed (${foldersError.message}).`);
      return run;
    }
    for (const folder of (folders ?? []) as Array<{ name: string; id: string | null }>) {
      if (folder.id !== null && folder.id !== undefined) continue; // an object at the root belongs to no house
      const house = String(folder.name);
      const stale: string[] = [];
      for (let offset = 0; ; offset += LIST_PAGE) {
        const { data: objects, error: listError } = await bucket.list(house, {
          limit: LIST_PAGE,
          offset,
          sortBy: { column: "name", order: "asc" },
        });
        if (listError) {
          run.failed.push(`House ${house}: its files could not be listed (${listError.message}).`);
          stale.length = 0;
          break;
        }
        for (const o of (objects ?? []) as Array<{ name: string; id: string | null; created_at?: string | null }>) {
          if (o.id && o.created_at && o.created_at < cutoff) stale.push(`${house}/${o.name}`);
        }
        if ((objects ?? []).length < LIST_PAGE) break;
      }
      const orphans: string[] = [];
      for (let i = 0; i < stale.length; i += PATH_BATCH) {
        const batch = stale.slice(i, i + PATH_BATCH);
        const { data: named, error: namedError } = await this.db.supabase
          .from("house_letter_files")
          .select("path")
          .eq("restaurant_id", house)
          .in("path", batch);
        if (namedError) {
          run.failed.push(`House ${house}: which files are still recorded could not be read (${namedError.message}).`);
          orphans.length = 0;
          break;
        }
        const kept = new Set((named ?? []).map((n: any) => String(n.path)));
        orphans.push(...batch.filter((p) => !kept.has(p)));
      }
      if (!orphans.length) continue;
      const { error: removeError } = await bucket.remove(orphans);
      if (removeError) {
        run.failed.push(`House ${house}: ${orphans.length} stray files could not be removed (${removeError.message}).`);
        continue;
      }
      run.objectsCleared += orphans.length;
    }
    return run;
  }

  private async forget(paths: string[]): Promise<void> {
    if (!paths.length) return;
    try {
      await this.db.supabase.storage.from(LETTER_FILES_BUCKET).remove(paths);
    } catch {
      // Best effort: an object no row names is never sent, because release
      // reads the rows, and the row is what was not written.
    }
  }
}
