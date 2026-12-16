/**
 * A drink's photo against a fake object store (r111 drinks-r111-6, DD-r110-45): after every PUT, replace and
 * DELETE, the bucket holds exactly the files a row names. There is no orphan file and no row naming a missing
 * file, and that includes two writers racing on one drink. Role (staff 403) and the EXIF strip are pinned in
 * drink-photo.spec.ts; here every stored object is checked for GPS as well.
 */
import { posix } from "path";
import { DrinkPhotoService, PHOTO_BUCKET, PHOTO_NOT_STORED, SWAP_TRIES, isOwnPhotoPath, photoUrlsOf } from "./drink-photo.service";
import { hasGps, jpegWithGps, pngWithGps, webpWithGps } from "./drink-photo.testing";

const HOUSE = "8f2b6a52-7c1e-4d0b-9a8e-2b9d7c1e4a10";
const OTHER = "9a3c7b63-8d2f-4e1c-8b9f-3c0e8d2f5b21";
const DRINK = "1c0ffee0-0000-4000-8000-000000000001";
const B_DRINK = "1c0ffee0-0000-4000-8000-000000000002";
const B_PATH = `${OTHER}/${B_DRINK}/b.webp`;

type Row = { id: string; restaurant_id: string; photo_path: string | null; deleted_at: string | null };
/** resolvesDots: a backend that resolves `..` in a key (a file store), so `A/x/../../B/y` IS B's object. */
type Hooks = { beforeUpload?: () => Promise<void>; failUpdates?: number; failRemove?: boolean; alwaysMoved?: boolean; resolvesDots?: boolean };

/** A service-key client over rows and a bucket of objects. */
function store(hooks: Hooks = {}) {
  const rows: Row[] = [
    { id: DRINK, restaurant_id: HOUSE, photo_path: null, deleted_at: null },
    { id: B_DRINK, restaurant_id: OTHER, photo_path: B_PATH, deleted_at: null },
  ];
  const objects = new Map<string, Buffer>([[B_PATH, Buffer.from("b")]]);
  const query = () => {
    const f: Array<(r: Row) => boolean> = [];
    let patch: Partial<Row> | null = null;
    const q: any = {
      select: () => q,
      update: (p: Partial<Row>) => ((patch = p), q),
      eq: (k: keyof Row, v: unknown) => (f.push((r) => r[k] === v), q),
      is: (k: keyof Row, v: unknown) => (f.push((r) => r[k] === v), q),
      in: (k: keyof Row, v: unknown[]) => (f.push((r) => v.includes(r[k])), q),
      not: (k: keyof Row) => (f.push((r) => r[k] !== null), q),
      maybeSingle: async () => {
        const r = rows.find((x) => f.every((g) => g(x)));
        return { data: r ? { ...r } : null, error: null };
      },
      then: (res: any) => {
        if (patch && hooks.failUpdates && hooks.failUpdates > 0) {
          hooks.failUpdates -= 1;
          return Promise.resolve({ data: null, error: { message: "db down" } }).then(res);
        }
        // Someone else always moves the row first: the swap never lands.
        if (patch && hooks.alwaysMoved) return Promise.resolve({ data: [], error: null }).then(res);
        const hit = rows.filter((r) => f.every((g) => g(r)));
        if (patch) for (const r of hit) Object.assign(r, patch);
        return Promise.resolve({ data: hit.map((r) => ({ ...r })), error: null }).then(res);
      },
    };
    return q;
  };
  const key = (p: string) => (hooks.resolvesDots ? posix.normalize(p) : p);
  const client: any = {
    from: () => query(),
    storage: {
      from: (bucket: string) => {
        expect(bucket).toBe(PHOTO_BUCKET);
        return {
          upload: async (path: string, bytes: Buffer) => {
            if (hooks.beforeUpload) await hooks.beforeUpload();
            if (objects.has(path)) return { data: null, error: { message: "exists" } };
            objects.set(path, bytes);
            return { data: { path }, error: null };
          },
          remove: async (paths: string[]) => {
            if (hooks.failRemove) return { data: null, error: { message: "storage down" } };
            for (const p of paths) objects.delete(key(p));
            return { data: [], error: null };
          },
          createSignedUrls: async (paths: string[]) => ({
            data: paths.filter((p) => objects.has(key(p))).map((p) => ({ path: p, signedUrl: `https://signed/${key(p)}` })),
            error: null,
          }),
        };
      },
    },
  };
  const svc = new DrinkPhotoService({ getClient: () => client } as any);
  const named = () => new Set(rows.map((r) => r.photo_path).filter((p): p is string => p !== null));
  return {
    rows,
    objects,
    client,
    svc,
    drink: () => rows[0].photo_path,
    /** Files no row names. */
    orphans: () => [...objects.keys()].filter((p) => !named().has(p)),
    /** Rows naming a file that is not there. */
    dangling: () => [...named()].filter((p) => !objects.has(p)),
  };
}

const b64 = (b: Buffer) => b.toString("base64");

describe("drink photo against a real-shaped bucket: no orphan, no lost photo", () => {
  it("PUT, replace, replace again and DELETE each leave exactly the files a row names", async () => {
    const s = store();
    for (const img of [jpegWithGps(), pngWithGps(), webpWithGps()]) {
      const before = s.drink();
      const r = await s.svc.put(HOUSE, DRINK, b64(img));
      expect(s.drink()).not.toBe(before);
      expect(s.drink()!.startsWith(`${HOUSE}/${DRINK}/`)).toBe(true);
      expect(r.photoUrl).toBe(`https://signed/${s.drink()}`);
      expect(s.orphans()).toEqual([]);
      expect(s.dangling()).toEqual([]);
      for (const bytes of s.objects.values()) expect(hasGps(bytes)).toBe(false);
    }
    await s.svc.remove(HOUSE, DRINK);
    expect(s.drink()).toBeNull();
    expect(s.orphans()).toEqual([]);
    expect([...s.objects.keys()]).toEqual([B_PATH]);
  });

  it("a row write that fails after the upload stores nothing: 503, the new file removed, the old photo kept", async () => {
    const kept = `${HOUSE}/${DRINK}/kept.webp`;
    const failing = store({ failUpdates: 1 });
    failing.rows[0].photo_path = kept;
    failing.objects.set(kept, Buffer.from("old"));
    await expect(failing.svc.put(HOUSE, DRINK, b64(jpegWithGps()))).rejects.toMatchObject({ status: 503, message: PHOTO_NOT_STORED });
    expect(failing.drink()).toBe(kept);
    expect(failing.orphans()).toEqual([]);
    expect(failing.dangling()).toEqual([]);
  });

  it("two owners setting a photo at once leave one file, the one the drink names", async () => {
    // Both requests read the drink before either swaps: the uploads wait until both have read.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let waiting = 0;
    const racing = store({
      beforeUpload: async () => {
        waiting += 1;
        if (waiting === 2) release();
        await gate;
      },
    });
    racing.rows[0].photo_path = `${HOUSE}/${DRINK}/first.webp`;
    racing.objects.set(`${HOUSE}/${DRINK}/first.webp`, Buffer.from("first"));
    await Promise.all([racing.svc.put(HOUSE, DRINK, b64(jpegWithGps())), racing.svc.put(HOUSE, DRINK, b64(pngWithGps()))]);
    expect(racing.orphans()).toEqual([]);
    expect(racing.dangling()).toEqual([]);
    expect([...racing.objects.keys()].filter((p) => p.startsWith(`${HOUSE}/`))).toEqual([racing.drink()]);
  });

  it("a DELETE racing a PUT leaves no file behind once both have answered", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const s = store({ beforeUpload: () => gate });
    s.rows[0].photo_path = `${HOUSE}/${DRINK}/first.webp`;
    s.objects.set(`${HOUSE}/${DRINK}/first.webp`, Buffer.from("first"));
    // The PUT reads first.webp and waits at its upload; the DELETE then reads first.webp, clears the row and removes it.
    const put = s.svc.put(HOUSE, DRINK, b64(webpWithGps()));
    await new Promise((r) => setImmediate(r));
    await s.svc.remove(HOUSE, DRINK);
    expect(s.drink()).toBeNull();
    release();
    await put;
    // The PUT lands after the DELETE, so the drink has the PUT's photo, and nothing else of this house is stored.
    expect(s.orphans()).toEqual([]);
    expect(s.dangling()).toEqual([]);
    expect([...s.objects.keys()].filter((p) => p.startsWith(`${HOUSE}/`))).toEqual([s.drink()]);
  });

  it("a swap that never lands gives up after its tries and removes its own upload", async () => {
    const s = store({ alwaysMoved: true });
    await expect(s.svc.put(HOUSE, DRINK, b64(webpWithGps()))).rejects.toMatchObject({ status: 503 });
    expect(SWAP_TRIES).toBe(3);
    expect(s.drink()).toBeNull();
    expect([...s.objects.keys()]).toEqual([B_PATH]);
  });

  it("when the old file cannot be removed the photo is never lost: the drink names a stored file, one old file is left and logged", async () => {
    const s = store({ failRemove: true });
    s.rows[0].photo_path = `${HOUSE}/${DRINK}/old.webp`;
    s.objects.set(`${HOUSE}/${DRINK}/old.webp`, Buffer.from("old"));
    await s.svc.put(HOUSE, DRINK, b64(webpWithGps()));
    expect(s.dangling()).toEqual([]);
    expect(s.orphans()).toEqual([`${HOUSE}/${DRINK}/old.webp`]);
  });

  it("another house's drink and file are never touched, signed or removed", async () => {
    const s = store();
    await expect(s.svc.put(HOUSE, B_DRINK, b64(webpWithGps()))).rejects.toMatchObject({ status: 404 });
    await expect(s.svc.remove(HOUSE, B_DRINK)).rejects.toMatchObject({ status: 404 });
    await s.svc.put(HOUSE, DRINK, b64(webpWithGps()));
    await s.svc.remove(HOUSE, DRINK);
    expect(s.rows[1].photo_path).toBe(B_PATH);
    expect(s.objects.has(B_PATH)).toBe(true);
    expect([...(await photoUrlsOf(s.client, HOUSE, [DRINK, B_DRINK])).keys()]).toEqual([]);
  });
  // r113 drinks-r113-6, step 6: a row naming another house's file through `..` (the CHECK's `like house/drink/%` admits it)
  // is never signed onto this house's read, and a replace or DELETE never removes that file, even on a store that resolves `..`.
  it("a row path that climbs out of its drink is never signed, and the file it names is never removed", async () => {
    const climb = `${HOUSE}/${DRINK}/../../${B_PATH}`;
    const s = store({ resolvesDots: true });
    s.rows[0].photo_path = climb;
    // the fake really does resolve it to B's object, so only the shape test stands between A's read and B's file
    expect(posix.normalize(climb)).toBe(B_PATH);
    expect([...(await photoUrlsOf(s.client, HOUSE, [DRINK])).keys()]).toEqual([]);
    await s.svc.put(HOUSE, DRINK, b64(webpWithGps()));
    expect(s.objects.has(B_PATH)).toBe(true);
    expect(s.drink()).toMatch(new RegExp(`^${HOUSE}/${DRINK}/[0-9a-f-]{36}\\.webp$`));
    s.rows[0].photo_path = climb;
    await s.svc.remove(HOUSE, DRINK);
    expect(s.objects.has(B_PATH)).toBe(true);
    expect(s.drink()).toBeNull();
  });

  it("only <house>/<this drink>/<one plain name>.<jpg|png|webp> is the drink's own path", () => {
    const own = (p: unknown) => isOwnPhotoPath(p, HOUSE, DRINK);
    expect(own(`${HOUSE}/${DRINK}/0b1e2c3d-0000-4000-8000-000000000009.jpg`)).toBe(true);
    expect(own(`${HOUSE}/${DRINK}/a.png`)).toBe(true);
    for (const bad of [null, 7, `${HOUSE}/${DRINK}/../../${B_PATH}`, `${HOUSE}/${DRINK}/x/../a.webp`, `${HOUSE}/${B_DRINK}/a.webp`, `${OTHER}/${DRINK}/a.webp`, `${HOUSE}/${DRINK}/a.gif`, `${HOUSE}/${DRINK}/.webp`, `${HOUSE}/${DRINK}/a.webp/`, `${HOUSE}/${DRINK}/`])
      expect(own(bad)).toBe(false);
  });
});
