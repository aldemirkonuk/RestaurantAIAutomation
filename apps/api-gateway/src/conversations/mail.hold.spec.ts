/**
 * r111 mail-gap g2: take a thread (who has it).
 *
 * POST /mail/thread/hold is an owner's or a manager's (staff 403); `to` must
 * be an active owner or manager of the same house (else 400). Taking a thread
 * someone else has is 409 HELD_BY_OTHER {name, at} unless takeOver. DELETE
 * lets it go. The thread, threads and people reads carry heldBy {name, mine};
 * a holder who is no longer an owner or a manager reads as nobody, and their
 * thread is free to take.
 *
 * The fake database filters by house, and its mail_thread_take keeps the
 * migration's rule (pinned on Postgres by
 * supabase/tests/20290406104900_a_mail_thread_says_who_has_it_test.sql).
 */
import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { MailHoldersService } from "./mail-holders.service";

const HOUSE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const AYSE = "aaaaaaaa-0000-4000-8000-000000000001";
const DENIZ = "aaaaaaaa-0000-4000-8000-000000000002";
const CEM = "aaaaaaaa-0000-4000-8000-000000000003"; // staff
const GONE = "aaaaaaaa-0000-4000-8000-000000000004"; // a manager whose access was ended
const THEIRS = "aaaaaaaa-0000-4000-8000-000000000005"; // a manager of another house
const V = "vendor:c0000000-0000-4000-8000-000000000001";

type Row = Record<string, any>;

function fake(seed: { holders?: Row[]; afterRpc?: (n: number) => Promise<void> } = {}) {
  const tables: Record<string, Row[]> = {
    user_restaurant_access: [
      { user_id: AYSE, restaurant_id: HOUSE, role: "manager", is_active: true },
      { user_id: DENIZ, restaurant_id: HOUSE, role: "owner", is_active: true },
      { user_id: CEM, restaurant_id: HOUSE, role: "staff", is_active: true },
      { user_id: GONE, restaurant_id: HOUSE, role: "manager", is_active: false },
      { user_id: THEIRS, restaurant_id: OTHER, role: "manager", is_active: true },
    ],
    users: [
      { user_id: AYSE, name: "Ayşe", role: "manager", restaurant_id: HOUSE },
      { user_id: DENIZ, name: "Deniz", role: "owner", restaurant_id: null },
      { user_id: CEM, name: "Cem", role: "staff", restaurant_id: HOUSE },
      // the legacy role says manager, but this house's access row (ended) speaks for him
      { user_id: GONE, name: "Gökhan", role: "manager", restaurant_id: HOUSE },
      { user_id: THEIRS, name: "Tarık", role: "manager", restaurant_id: OTHER },
    ],
    mail_thread_holders: seed.holders ?? [],
  };
  const from = (t: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    let del = false;
    let sel = false;
    const run = () => {
      const rows = tables[t].filter((r) => filters.every((f) => f(r)));
      if (del) tables[t] = tables[t].filter((r) => !rows.includes(r));
      return { data: del && !sel ? null : rows, error: null };
    };
    const chain: any = {
      select: () => ((sel = true), chain),
      delete: () => ((del = true), chain),
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), chain),
      in: (k: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[k])), chain),
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    return chain;
  };
  let clock = 0;
  let calls = 0;
  const rpc = async (name: string, a: Row) => {
    const n = calls++;
    const out = await rpc0(name, a);
    await seed.afterRpc?.(n);
    return out;
  };
  const rpc0 = async (name: string, a: Row) => {
    if (name !== "mail_thread_take") throw new Error(name);
    const at = `2026-12-03T10:00:0${clock++}Z`;
    const hit = tables.mail_thread_holders.find(
      (r) => r.restaurant_id === a.p_restaurant_id && r.person_key === a.p_person_key && r.thread_key === a.p_thread_key,
    );
    if (!hit) {
      tables.mail_thread_holders.push({ restaurant_id: a.p_restaurant_id, person_key: a.p_person_key, thread_key: a.p_thread_key, held_by: a.p_to, held_at: at });
      return { data: [{ held_by: a.p_to, held_at: at, taken: true }], error: null };
    }
    if (hit.held_by === a.p_to) return { data: [{ held_by: hit.held_by, held_at: hit.held_at, taken: true }], error: null };
    // the migration's rule: a take-over moves it only from the holder the caller was shown
    if (a.p_take_over && hit.held_by === a.p_expect) {
      Object.assign(hit, { held_by: a.p_to, held_at: at });
      return { data: [{ held_by: hit.held_by, held_at: hit.held_at, taken: true }], error: null };
    }
    return { data: [{ held_by: hit.held_by, held_at: hit.held_at, taken: false }], error: null };
  };
  const svc = new MailHoldersService({ supabase: { from, rpc } } as any);
  return { svc, tables };
}

const held = (by: string, thread = "t:one", house = HOUSE, at = "2026-12-01T09:00:00Z") => ({
  restaurant_id: house,
  person_key: V,
  thread_key: thread,
  held_by: by,
  held_at: at,
});

describe("POST /mail/thread/hold (r111 mail-gap g2)", () => {
  it("a manager takes an untaken thread", async () => {
    const { svc, tables } = fake();
    const got = await svc.hold(HOUSE, AYSE, "manager", { key: "t:one", with: V });
    expect(got.heldBy).toMatchObject({ name: "Ayşe", mine: true });
    expect(tables.mail_thread_holders).toHaveLength(1);
  });

  it("staff may read who has a thread but never take one (403)", async () => {
    const { svc, tables } = fake();
    await expect(svc.hold(HOUSE, CEM, "staff", { key: "t:one", with: V })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.release(HOUSE, CEM, "staff", { key: "t:one", with: V })).rejects.toBeInstanceOf(ForbiddenException);
    expect(tables.mail_thread_holders).toHaveLength(0);
  });

  it("someone else's thread is 409 HELD_BY_OTHER with their name and time, and nothing changes", async () => {
    const { svc, tables } = fake({ holders: [held(AYSE)] });
    const err = await svc.hold(HOUSE, DENIZ, "owner", { key: "t:one", with: V }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: "HELD_BY_OTHER", name: "Ayşe", at: "2026-12-01T09:00:00Z" });
    expect(tables.mail_thread_holders[0].held_by).toBe(AYSE);
  });

  it("takeOver takes it", async () => {
    const { svc, tables } = fake({ holders: [held(AYSE)] });
    const got = await svc.hold(HOUSE, DENIZ, "owner", { key: "t:one", with: V, takeOver: true, expect: AYSE });
    expect(got.heldBy).toMatchObject({ name: "Deniz", mine: true });
    expect(tables.mail_thread_holders[0].held_by).toBe(DENIZ);
  });

  it("a take-over that names nobody is 400, and changes nothing", async () => {
    const { svc, tables } = fake({ holders: [held(AYSE)] });
    await expect(svc.hold(HOUSE, DENIZ, "owner", { key: "t:one", with: V, takeOver: true })).rejects.toBeInstanceOf(BadRequestException);
    expect(tables.mail_thread_holders[0].held_by).toBe(AYSE);
  });

  it("(b) a take-over built on a stale view takes nothing and names who has it now", async () => {
    // Deniz was shown Gökhan; by now Ayşe has it.
    const { svc, tables } = fake({ holders: [held(AYSE)] });
    const err = await svc.hold(HOUSE, DENIZ, "owner", { key: "t:one", with: V, takeOver: true, expect: GONE }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: "HELD_BY_OTHER", name: "Ayşe", by: AYSE });
    expect(tables.mail_thread_holders[0].held_by).toBe(AYSE);
  });

  it("(c) two people reaching a departed holder's thread at once: one has it, the other is told who", async () => {
    let raced = false;
    const box: { svc?: MailHoldersService } = {};
    const f = fake({
      holders: [held(GONE)],
      // Deniz has read the stale row; before he answers, Ayşe takes the thread.
      afterRpc: async () => {
        if (raced) return;
        raced = true;
        await box.svc!.hold(HOUSE, AYSE, "manager", { key: "t:one", with: V });
      },
    });
    box.svc = f.svc;
    const err = await f.svc.hold(HOUSE, DENIZ, "owner", { key: "t:one", with: V }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: "HELD_BY_OTHER", name: "Ayşe" });
    expect(f.tables.mail_thread_holders).toHaveLength(1);
    expect(f.tables.mail_thread_holders[0].held_by).toBe(AYSE);
  });

  it("Give to... names an owner or a manager of this house; anyone else is 400", async () => {
    const { svc } = fake();
    const given = await svc.hold(HOUSE, AYSE, "manager", { key: "t:one", with: V, to: DENIZ });
    expect(given.heldBy).toMatchObject({ name: "Deniz", mine: false });
    for (const to of [CEM, GONE, THEIRS]) {
      await expect(svc.hold(HOUSE, AYSE, "manager", { key: "t:two", with: V, to })).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it("a thread held by someone who is no longer a manager here is free to take", async () => {
    const { svc, tables } = fake({ holders: [held(GONE)] });
    const got = await svc.hold(HOUSE, AYSE, "manager", { key: "t:one", with: V });
    expect(got.heldBy.mine).toBe(true);
    expect(tables.mail_thread_holders[0].held_by).toBe(AYSE);
  });

  it("a malformed person or an empty thread is 400", async () => {
    const { svc } = fake();
    await expect(svc.hold(HOUSE, AYSE, "manager", { key: "t:one", with: "vendor:null" })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.hold(HOUSE, AYSE, "manager", { key: " ", with: V })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("DELETE lets it go in this house only", async () => {
    const { svc, tables } = fake({ holders: [held(AYSE), held(THEIRS, "t:one", OTHER)] });
    expect(await svc.release(HOUSE, AYSE, "owner", { key: "t:one", with: V })).toMatchObject({ heldBy: null });
    expect(tables.mail_thread_holders.map((r) => r.restaurant_id)).toEqual([OTHER]);
  });

  it("(a) a stale Let it go does not delete the hold someone took after the page was drawn", async () => {
    // Ayşe saw "You have it"; Deniz took it over; Ayşe lets go.
    const { svc, tables } = fake({ holders: [held(DENIZ)] });
    const err = await svc.release(HOUSE, AYSE, "manager", { key: "t:one", with: V }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: "HELD_BY_OTHER", name: "Deniz", by: DENIZ });
    expect(tables.mail_thread_holders).toHaveLength(1);
  });

  it("an owner taking someone's hold back names that person; letting go of nothing is fine", async () => {
    const { svc, tables } = fake({ holders: [held(AYSE)] });
    await svc.release(HOUSE, DENIZ, "owner", { key: "t:one", with: V, expect: AYSE });
    expect(tables.mail_thread_holders).toHaveLength(0);
    expect(await svc.release(HOUSE, DENIZ, "owner", { key: "t:one", with: V })).toMatchObject({ heldBy: null });
  });
});

describe("the reads say who has it", () => {
  it("the thread read names the holder, and whether it is the caller", async () => {
    const { svc } = fake({ holders: [held(AYSE)] });
    const page: any = { key: "t:one", person: { key: V } };
    expect((await svc.onThread(HOUSE, AYSE, page)).heldBy).toMatchObject({ name: "Ayşe", mine: true });
    expect((await svc.onThread(HOUSE, DENIZ, page)).heldBy).toMatchObject({ name: "Ayşe", mine: false });
    expect((await svc.onThread(HOUSE, DENIZ, { ...page, key: "t:two" })).heldBy).toBeNull();
  });

  it("a holder who is no longer an owner or a manager reads as nobody", async () => {
    const { svc } = fake({ holders: [held(GONE)] });
    expect((await svc.onThread(HOUSE, AYSE, { key: "t:one", person: { key: V } } as any)).heldBy).toBeNull();
  });

  it("another house's holder is never read, even when that person is a manager here too", async () => {
    const { svc } = fake({ holders: [held(AYSE, "t:one", OTHER)] });
    expect((await svc.onThread(HOUSE, AYSE, { key: "t:one", person: { key: V } } as any)).heldBy).toBeNull();
  });

  it("the threads read names each thread's holder; the people read the newest hold of the person", async () => {
    const { svc } = fake({ holders: [held(AYSE, "t:one", HOUSE, "2026-12-01T09:00:00Z"), held(DENIZ, "t:two", HOUSE, "2026-12-02T09:00:00Z")] });
    const threads = await svc.onThreads(HOUSE, AYSE, { person: { key: V }, threads: [{ key: "t:one" }, { key: "t:two" }, { key: "t:three" }], next: null } as any);
    expect(threads.threads.map((t: any) => t.heldBy?.name ?? null)).toEqual(["Ayşe", "Deniz", null]);
    const people = await svc.onPeople(HOUSE, AYSE, { people: [{ key: V }, { key: "guest:jane@example.com" }], next: null, storedKinds: [] } as any);
    expect(people.people.map((p: any) => p.heldBy?.name ?? null)).toEqual(["Deniz", null]);
  });

  it("under Mine the row names the caller's own hold and counts only the caller's threads, not a newer hold of someone else's", async () => {
    // Ayşe holds t:one (Monday); Deniz takes t:two of the same person (Tuesday).
    const { svc } = fake({ holders: [held(AYSE, "t:one", HOUSE, "2026-12-01T09:00:00Z"), held(DENIZ, "t:two", HOUSE, "2026-12-02T09:00:00Z")] });
    const page = { people: [{ key: V, openThreads: 2 }], next: null, storedKinds: [] } as any;
    const mine = await svc.onPeople(HOUSE, AYSE, page, true);
    expect(mine.people[0].heldBy).toMatchObject({ name: "Ayşe", mine: true });
    expect((mine.people[0] as any).heldThreads).toBe(1);
    // Without Mine: the newest hold of the person, and no count of the caller's.
    const all = await svc.onPeople(HOUSE, AYSE, page);
    expect(all.people[0].heldBy).toMatchObject({ name: "Deniz", mine: false });
    expect((all.people[0] as any).heldThreads).toBeUndefined();
  });
});
