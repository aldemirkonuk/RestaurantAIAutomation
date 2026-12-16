/**
 * GET /mail/person/files (r113 mail-gap g2): every file one person's letters
 * carried in this house, newest first, 50 a page.
 *
 * The files are chosen in SQL (mail_person_files, proved on real Postgres by
 * supabase/tests/20290406112100_*): the same letters, and the same withholding,
 * as the thread page, so a staff member never sees a file of the house's
 * unsent draft; a second copy of one letter is not listed twice; and a file
 * row that names another house is never listed. Pages are keyset on
 * (at desc, id desc), so a file arriving between two pages neither repeats
 * nor hides a row, and no page comes near the 1000-row read cap.
 *
 * Who may ask about whom is the person page's rule: a caller who is not an
 * owner or a manager reads vendors only. A team or guest key from such a
 * caller, a malformed key, a key of another house and a person this house has
 * no mail with all get the same 404, in the words the person page already
 * says, so the answer never tells one from another.
 *
 * Opening a file is not this route's job: each row's id goes to the existing
 * GET /mail/attachments/:id/link, which checks the letter again and says the
 * retention rule's 410 words for a removed file.
 */
import {
  BadRequestException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { readHouseZone } from "../common/house-day";
import {
  BAD_CURSOR,
  PERSON_KEY_RE,
  READ_FAILED,
  UUID_RE,
  WITHHOLD_HOUSE_CANCELLED,
  WITHHOLD_HOUSE_DRAFT,
  decodeMailCursor,
  encodeMailCursor,
  otherPersonOf,
  withholdsHouseLetters,
} from "./mail.read-rules";
import type { MailPersonFile, MailPersonFiles } from "./mail.types";

/** The same words as GET /mail/person's 404 (mail.person.ts, r113 g1). */
export const PERSON_FILES_NOT_FOUND = "This house has no mail with that person.";
export const PERSON_FILES_PAGE = 50;

const logger = new Logger("MailPersonFiles");

function failed(what: string, error: { message?: string } | null | undefined): never {
  logger.error(`mail person files ${what} read failed: ${error?.message ?? "unknown"}`);
  throw new ServiceUnavailableException(READ_FAILED);
}

const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

function fileOf(r: any): MailPersonFile {
  return {
    id: String(r.id),
    filename:
      typeof r.filename === "string" && r.filename.trim() ? r.filename : "A file with no name",
    mimeType: text(r.mime_type),
    sizeBytes: r.size_bytes == null ? null : Number(r.size_bytes),
    removedAt: text(r.bytes_deleted_at),
    at: text(r.at),
    letter: {
      id: String(r.letter_id),
      at: text(r.letter_at),
      direction: r.letter_direction === "outbound" ? "outbound" : "inbound",
      threadKey: text(r.thread_key),
    },
  };
}

export async function readPersonFiles(
  db: any,
  houseId: string,
  callerRole: string | null | undefined,
  withRaw: unknown,
  beforeRaw: unknown,
): Promise<MailPersonFiles> {
  const raw = typeof withRaw === "string" ? withRaw.trim() : "";
  const providerId = PERSON_KEY_RE.exec(raw)?.[1]?.toLowerCase() ?? null;
  const other = providerId ? null : otherPersonOf(raw);
  const withhold = withholdsHouseLetters(callerRole);
  if ((!providerId && !other) || (other && withhold)) {
    throw new NotFoundException(PERSON_FILES_NOT_FOUND);
  }
  const key = providerId ? `vendor:${providerId}` : `${other!.kind}:${other!.address}`;

  let before: { at: string; id: string } | null = null;
  if (typeof beforeRaw === "string" && beforeRaw) {
    const c = decodeMailCursor(beforeRaw);
    if (!UUID_RE.test(c.key)) throw new BadRequestException(BAD_CURSOR);
    before = { at: c.at, id: c.key.toLowerCase() };
  }

  // Is there mail with this person in this house that this caller may read?
  // The same question GET /mail/person and GET /mail/threads ask.
  let exists = db
    .from("procurement_conversations")
    .select("id")
    .eq("restaurant_id", houseId);
  exists = providerId
    ? exists.eq("provider_id", providerId)
    : exists.eq("kind", other!.kind).eq("from_address", other!.address);
  if (withhold) exists = exists.or(WITHHOLD_HOUSE_DRAFT).or(WITHHOLD_HOUSE_CANCELLED);

  const [existsRes, filesRes] = await Promise.all([
    exists.limit(1),
    db.rpc("mail_person_files", {
      p_restaurant_id: houseId,
      p_person_key: key,
      p_withhold_house_letters: withhold,
      p_before: before?.at ?? null,
      p_before_id: before?.id ?? null,
      // One more than a page: its presence is the "more" answer.
      p_limit: PERSON_FILES_PAGE + 1,
    }),
  ]);
  if (existsRes.error) failed("person", existsRes.error);
  if (!((existsRes.data ?? []) as unknown[]).length) {
    throw new NotFoundException(PERSON_FILES_NOT_FOUND);
  }
  if (filesRes.error) failed("files", filesRes.error);

  let zone: string | null;
  try {
    zone = (await readHouseZone(db, houseId)).zone;
  } catch (e) {
    failed("zone", { message: (e as Error)?.message });
  }

  const rows = (filesRes.data ?? []) as any[];
  const page = rows.slice(0, PERSON_FILES_PAGE).map(fileOf);
  const last = page[page.length - 1];
  return {
    key,
    zone,
    files: page,
    next: rows.length > PERSON_FILES_PAGE && last?.at ? encodeMailCursor(last.at, last.id) : null,
  };
}
