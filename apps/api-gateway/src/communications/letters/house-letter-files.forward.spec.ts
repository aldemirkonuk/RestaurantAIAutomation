/**
 * r112 mail-gap g5: a forward's files. The original's stored files are copied
 * into the letter-files bucket through `upload` (the g6b path: 3 files, 5 MB,
 * server-hashed), or refused by name. Owner/manager only; another house's
 * letter is 404. (The forward itself: house-letters.forward.spec.ts.)
 *
 * Real: HouseLetterFilesService over a FakeDb and two in-memory buckets.
 */
import { ForbiddenException, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { createHash } from "crypto";
import { FakeDb } from "../../notifications/producers/testing/fake-db";
import { FORWARD_SOURCE_BUCKET, HouseLetterFilesService, LETTER_FILES_BUCKET } from "./house-letter-files.service";

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-0000-4000-8000-bbbbbbbbbbbb";
const ME = "cccccccc-0000-4000-8000-cccccccccccc";
const LETTER = "11111111-0000-4000-8000-111111111111";
const THEIRS = "22222222-0000-4000-8000-222222222222";
const MB = 1024 * 1024;

function build() {
  const db = new FakeDb() as FakeDb & { storage: unknown; supabase: unknown };
  const source = new Map<string, Buffer>();
  const stored = new Map<string, Buffer>();
  db.storage = {
    from: (name: string) => ({
      download: async (path: string) =>
        name === FORWARD_SOURCE_BUCKET && source.has(path)
          ? { data: new Blob([source.get(path) as Buffer]), error: null }
          : { data: null, error: { message: `no object ${name}/${path}` } },
      upload: async (path: string, bytes: Buffer) => {
        if (name !== LETTER_FILES_BUCKET) return { data: null, error: { message: `wrong bucket ${name}` } };
        stored.set(path, Buffer.from(bytes));
        return { data: { path }, error: null };
      },
      remove: async () => ({ data: null, error: null }),
    }),
  };
  db.supabase = db;
  Object.assign(db.tables, {
    procurement_conversations: [
      { id: LETTER, restaurant_id: HOUSE, direction: "inbound" },
      { id: THEIRS, restaurant_id: OTHER, direction: "inbound" },
    ],
    house_letter_files: [],
    conversation_attachments: [],
  });
  const files = new HouseLetterFilesService(db as any);
  return { db, source, stored, files };
}

describe("a forward's files (r112 g5)", () => {
  const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const attach = (t: ReturnType<typeof build>, name: string, bytes: Buffer, o: Record<string, unknown> = {}) => {
    const path = `${HOUSE}/in/${name}`;
    t.source.set(path, bytes);
    (t.db.tables.conversation_attachments as any[]).push({
      id: `att-${name}`, conversation_id: LETTER, restaurant_id: HOUSE, filename: name, mime_type: "application/pdf",
      size_bytes: bytes.length, storage_path: path, bytes_deleted_at: null, created_at: `2026-12-03T10:00:0${(t.db.tables.conversation_attachments as any[]).length}Z`, ...o,
    });
  };
  const copy = (t: ReturnType<typeof build>, role = "manager", letterId = LETTER) =>
    t.files.forwardFiles({ restaurantId: HOUSE, userId: ME, role, letterId });

  it("copies the stored files into the letter-files bucket, hashed by the server, ready to seal", async () => {
    const t = build();
    attach(t, "menu.pdf", Buffer.from("%PDF menu"));
    const out = await copy(t);
    expect(out.removed).toEqual([]);
    expect(out.files).toEqual([expect.objectContaining({ name: "menu.pdf", size: 9, sha256: sha(Buffer.from("%PDF menu")) })]);
    expect(t.stored.get(`${HOUSE}/${out.files[0].id}`)?.toString()).toBe("%PDF menu");
    const sealed = await t.files.sealedFiles(HOUSE, [out.files[0].id]);
    expect(sealed[0]).toMatchObject({ id: out.files[0].id, size: 9 });
  });

  it("over 3 files or 5 MB: 422 names the files that do not fit, and nothing is copied", async () => {
    const t = build();
    attach(t, "a.pdf", Buffer.alloc(3 * MB, 1));
    attach(t, "b.pdf", Buffer.alloc(3 * MB, 2));
    attach(t, "c.pdf", Buffer.from("c"));
    const err = await copy(t).catch((e) => e);
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect(err.getResponse()).toMatchObject({ doNotFit: ["b.pdf", "c.pdf"] });
    expect(err.message).toMatch(/do not fit: b\.pdf, c\.pdf/);
    expect(t.stored.size).toBe(0);
    const four = build();
    for (const n of ["a", "b", "c", "d"]) attach(four, `${n}.pdf`, Buffer.from(n));
    await expect(copy(four)).rejects.toMatchObject({ response: expect.objectContaining({ doNotFit: ["d.pdf"] }) });
  });

  it("a file removed under the retention rule is named, never copied", async () => {
    const t = build();
    attach(t, "old.pdf", Buffer.from("old"), { bytes_deleted_at: "2026-11-01T00:00:00Z" });
    attach(t, "new.pdf", Buffer.from("new"));
    const out = await copy(t);
    expect(out.removed).toEqual(["old.pdf"]);
    expect(out.files.map((f) => f.name)).toEqual(["new.pdf"]);
  });

  it("staff 403; another house's letter 404", async () => {
    const t = build();
    attach(t, "a.pdf", Buffer.from("a"));
    await expect(copy(t, "staff")).rejects.toThrow(ForbiddenException);
    // Refused before any read: a letter with no files is not a way for staff to probe.
    await expect(copy(build(), "staff")).rejects.toThrow(ForbiddenException);
    await expect(copy(t, "manager", THEIRS)).rejects.toThrow(NotFoundException);
    expect(t.stored.size).toBe(0);
  });
});
