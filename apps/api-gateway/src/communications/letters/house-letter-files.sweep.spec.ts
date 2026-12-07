import "reflect-metadata";
import {
  HouseLetterFilesService,
  LETTER_FILES_BUCKET,
  UNSENT_FILE_SWEEP_AFTER_HOURS,
  UNSENT_FILE_SWEEP_CRON,
} from "./house-letter-files.service";
import { FakeDb } from "../../notifications/producers/testing/fake-db";

/**
 * mail-r111-7 (r111 mail-fix): files the house uploaded and no letter took are
 * cleared after a day, house by house; a file on a letter never is. Objects no
 * row names (a failed upload, a letter the retention sweep deleted whole) go too.
 *
 * Real: HouseLetterFilesService over a FakeDb and an in-memory bucket that
 * lists like Supabase Storage (a folder has id null; an object has an id and
 * created_at).
 */

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-11-28T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

function build(opts: { removeFails?: boolean } = {}) {
  const db = new FakeDb() as FakeDb & { storage: unknown };
  const bucket = new Map<string, { created_at: string }>();
  const removed: string[][] = [];
  db.storage = {
    from: (name: string) => {
      if (name !== LETTER_FILES_BUCKET) throw new Error(`wrong bucket ${name}`);
      return {
        remove: async (paths: string[]) => {
          if (opts.removeFails) return { data: null, error: { message: "storage down" } };
          removed.push([...paths]);
          paths.forEach((p) => bucket.delete(p));
          return { data: [], error: null };
        },
        list: async (prefix: string, o: { limit?: number; offset?: number } = {}) => {
          const out: Array<{ name: string; id: string | null; created_at?: string }> = [];
          if (prefix === "") {
            const folders = new Set([...bucket.keys()].map((k) => k.split("/")[0]));
            folders.forEach((f) => out.push({ name: f, id: null }));
          } else {
            for (const [k, v] of bucket) {
              if (k.startsWith(`${prefix}/`)) out.push({ name: k.slice(prefix.length + 1), id: `obj-${k}`, created_at: v.created_at });
            }
            out.sort((x, y) => x.name.localeCompare(y.name));
          }
          const from = o.offset ?? 0;
          return { data: out.slice(from, from + (o.limit ?? 100)), error: null };
        },
      };
    },
  };
  db.tables.house_letter_files = [];
  const files = new HouseLetterFilesService({ supabase: db, client: db } as any);
  const put = (house: string, id: string, ageHours: number, letterId: string | null = null, path = `${house}/${id}`) => {
    db.tables.house_letter_files.push({
      id, restaurant_id: house, path, letter_id: letterId, size: 1, sha256: "a".repeat(64), created_at: hoursAgo(ageHours),
    });
    bucket.set(path, { created_at: hoursAgo(ageHours) });
  };
  const ids = () => db.tables.house_letter_files.map((r: any) => r.id).sort();
  return { db, bucket, files, put, ids, removed };
}

describe("the unsent letter files sweep", () => {
  it("runs nightly after the retention sweep, and waits one hour past the day the seal accepts", () => {
    expect(UNSENT_FILE_SWEEP_CRON).toBe("40 3 * * *");
    expect(UNSENT_FILE_SWEEP_AFTER_HOURS).toBe(25);
  });

  it("clears a file no letter took once it is past the window, row and object; a younger one stays", async () => {
    const t = build();
    t.put(A, "old", 26);
    t.put(A, "young", 24.5);
    const run = await t.files.sweepUnsentFiles(NOW);
    expect(run).toEqual({ rowsCleared: 1, objectsCleared: 0, failed: [] });
    expect(t.ids()).toEqual(["young"]);
    expect([...t.bucket.keys()]).toEqual([`${A}/young`]);
  });

  it("never touches a file on a letter, however old, nor its object", async () => {
    const t = build();
    t.put(A, "sent", 24 * 400, "letter-1");
    const run = await t.files.sweepUnsentFiles(NOW);
    expect(run.rowsCleared + run.objectsCleared).toBe(0);
    expect(t.ids()).toEqual(["sent"]);
    expect(t.bucket.has(`${A}/sent`)).toBe(true);
    expect(t.removed).toEqual([]);
  });

  it("works house by house: each house's objects are removed in its own call, under its own folder", async () => {
    const t = build();
    t.put(A, "a1", 30);
    t.put(B, "b1", 30);
    t.put(B, "b2", 2);
    const run = await t.files.sweepUnsentFiles(NOW);
    expect(run.rowsCleared).toBe(2);
    expect(t.removed.map((paths) => paths.map((p) => p.split("/")[0])).every((h) => new Set(h).size === 1)).toBe(true);
    expect(t.ids()).toEqual(["b2"]);
  });

  it("leaves alone a row whose path is outside its own house, and says so", async () => {
    const t = build();
    t.put(A, "stray", 30, null, `${B}/stray`);
    const run = await t.files.sweepUnsentFiles(NOW);
    expect(run.rowsCleared).toBe(0);
    expect(run.failed.join(" ")).toMatch(/outside its house/);
    expect(t.ids()).toEqual(["stray"]);
  });

  it("clears an old object no row of its house names, and keeps a young one and one a row names", async () => {
    const t = build();
    t.bucket.set(`${A}/leftover`, { created_at: hoursAgo(48) });
    t.bucket.set(`${A}/uploading`, { created_at: hoursAgo(1) });
    t.put(A, "sent", 48, "letter-1");
    const run = await t.files.sweepUnsentFiles(NOW);
    expect(run).toEqual({ rowsCleared: 0, objectsCleared: 1, failed: [] });
    expect([...t.bucket.keys()].sort()).toEqual([`${A}/sent`, `${A}/uploading`]);
  });

  it("a row is not deleted when its object could not be removed, so the next night tries again", async () => {
    const t = build({ removeFails: true });
    t.put(A, "old", 30);
    const run = await t.files.sweepUnsentFiles(NOW);
    expect(run.rowsCleared).toBe(0);
    expect(run.failed.join(" ")).toMatch(/could not be removed \(storage down\)/);
    expect(t.ids()).toEqual(["old"]);
  });

  it("a read that fails deletes nothing and says so", async () => {
    const t = build();
    t.put(A, "old", 30);
    const from = t.db.from.bind(t.db);
    (t.db as any).from = (table: string) => {
      const q = from(table);
      if (table === "house_letter_files") {
        (q as any).then = (ok: any) => Promise.resolve({ data: null, error: { message: "db down" } }).then(ok);
      }
      return q;
    };
    const run = await t.files.sweepUnsentFiles(NOW);
    expect(run.rowsCleared + run.objectsCleared).toBe(0);
    expect(run.failed.filter((f) => /unsent files could not be read \(db down\)/.test(f))).toHaveLength(1);
    expect(t.bucket.has(`${A}/old`)).toBe(true);
  });
});

describe("the seal and a file older than a day", () => {
  it("refuses it in words, and accepts one uploaded within the day", async () => {
    const t = build();
    const realNow = Date.now;
    Date.now = () => NOW.getTime();
    try {
      t.put(A, "stale", 24.1);
      t.put(A, "fresh", 23.9);
      await expect(t.files.sealedFiles(A, ["stale"])).rejects.toThrow(
        /uploaded more than a day ago and has been cleared\. Attach it again/,
      );
      await expect(t.files.sealedFiles(A, ["fresh"])).resolves.toEqual([{ id: "fresh", sha256: "a".repeat(64), size: 1 }]);
    } finally {
      Date.now = realNow;
    }
  });
});
