/**
 * Who of the house has a Mail thread (r111 mail-gap g2).
 *
 * Owners and managers may all answer every thread (ADR 0357); this puts one
 * name on a thread before anyone writes, the way Front's assignment and Help
 * Scout's "Assigned to" do. A take writes through mail_thread_take, so two
 * people taking at once cannot both win. Taking a thread someone else has is
 * 409 HELD_BY_OTHER {name, at} unless the caller says takeOver. Staff may read
 * who has a thread but never take, give or release one.
 *
 * A holder who is no longer an active owner or manager of this house reads as
 * nobody, and their thread can be taken without a take-over: a person who left
 * never strands a thread.
 *
 * The reads are decorated here, after MailService has answered, so the Mail
 * read model's own queries are unchanged.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { isLiveMembership, type MembershipWindow } from "../common/tenant/live-membership";
import { DatabaseService } from "../database/database.service";
import type {
  MailHeldBy,
  MailPeoplePage,
  MailThreadPage,
  MailThreadsPage,
} from "./mail.types";

const DECIDERS = new Set(["owner", "manager"]);
const PERSON_KEY =
  /^(vendor:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(team|guest):[^\s:@]+@[^\s:@]+)$/;
const READ_FAILED = "Who has this thread could not be read. Nothing was changed.";

interface HolderRow {
  person_key: string;
  thread_key: string;
  held_by: string;
  held_at: string;
}

export function isDecider(role: string | null | undefined): boolean {
  return typeof role === "string" && DECIDERS.has(role.trim().toLowerCase());
}

@Injectable()
export class MailHoldersService {
  private readonly logger = new Logger(MailHoldersService.name);

  constructor(private readonly databaseService: DatabaseService) {}

  private get db() {
    return this.databaseService.supabase;
  }

  private failed(what: string, error: { message?: string } | null | undefined): never {
    this.logger.error(`mail holders ${what} failed: ${error?.message ?? "unknown"}`);
    throw new ServiceUnavailableException(READ_FAILED);
  }

  /**
   * The owners and managers of this house now (an access row that is live:
   * active, started and not ended), by user id, with their names, or the legacy roster
   * (users.restaurant_id) for a person with no access row here.
   */
  async deciders(houseId: string): Promise<Map<string, string | null>> {
    const access = await this.db
      .from("user_restaurant_access")
      .select("user_id, role, is_active, valid_from, valid_until")
      .eq("restaurant_id", houseId);
    if (access.error) this.failed("roster", access.error);
    const rows = (access.data ?? []) as Array<{ user_id: string; role: string | null } & MembershipWindow>;
    const named = new Set(rows.map((r) => String(r.user_id)));
    // Live means the one predicate the seen-by and forward readers use: active, started, not ended.
    const ids = new Set(rows.filter((r) => isLiveMembership(r) && isDecider(r.role)).map((r) => String(r.user_id)));
    const legacy = await this.db.from("users").select("user_id, name, role").eq("restaurant_id", houseId);
    if (legacy.error) this.failed("roster", legacy.error);
    const out = new Map<string, string | null>();
    for (const u of (legacy.data ?? []) as Array<{ user_id: string; name: string | null; role: string | null }>) {
      // An access row of this house speaks for the person; the legacy role only when there is none.
      if (!named.has(String(u.user_id)) && isDecider(u.role)) ids.add(String(u.user_id));
    }
    if (ids.size === 0) return out;
    const people = await this.db.from("users").select("user_id, name").in("user_id", [...ids]);
    if (people.error) this.failed("roster", people.error);
    for (const id of ids) out.set(id, null);
    for (const p of (people.data ?? []) as Array<{ user_id: string; name: string | null }>) {
      const name = typeof p.name === "string" && p.name.trim() ? p.name.trim() : null;
      out.set(String(p.user_id), name);
    }
    return out;
  }

  /**
   * GET /mail/thread/hold/people (r112 mail-fix): the people a thread can be
   * given to, owner or manager only, as `deciders` reads them, named first.
   * Staff never give a thread, so they are refused rather than shown a list.
   */
  async people(
    houseId: string,
    userId: string | undefined,
    role: string | null | undefined,
  ): Promise<Array<{ userId: string; name: string | null }>> {
    if (!userId) throw new ForbiddenException("This session names no person.");
    if (!isDecider(role)) {
      throw new ForbiddenException("Only an owner or a manager can take a thread or give it to someone.");
    }
    const deciders = await this.deciders(houseId);
    return [...deciders.entries()]
      .map(([id, name]) => ({ userId: id, name }))
      .sort((a, b) =>
        a.name === null ? (b.name === null ? a.userId.localeCompare(b.userId) : 1) : b.name === null ? -1 : a.name.localeCompare(b.name),
      );
  }

  private parse(params: { key?: string; with?: string }): { personKey: string; threadKey: string } {
    const threadKey = typeof params.key === "string" ? params.key.trim() : "";
    const personKey = typeof params.with === "string" ? params.with.trim() : "";
    if (!threadKey || threadKey.length > 500) throw new BadRequestException("Name the thread.");
    if (!PERSON_KEY.test(personKey)) throw new BadRequestException("Name the thread's person.");
    return { personKey, threadKey };
  }

  /**
   * POST /mail/thread/hold {key, with, to?, takeOver?}: the caller (or `to`,
   * an owner or a manager of this house) has the thread now.
   */
  async hold(
    houseId: string,
    userId: string | undefined,
    role: string | null | undefined,
    params: { key?: string; with?: string; to?: string; takeOver?: boolean; expect?: string },
  ): Promise<{ key: string; with: string; heldBy: MailHeldBy }> {
    if (!userId) throw new ForbiddenException("This session names no person.");
    if (!isDecider(role)) {
      throw new ForbiddenException("Only an owner or a manager can take a thread or give it to someone.");
    }
    const { personKey, threadKey } = this.parse(params);
    const deciders = await this.deciders(houseId);
    const to = typeof params.to === "string" && params.to.trim() ? params.to.trim() : userId;
    if (!deciders.has(to)) {
      throw new BadRequestException("A thread can be given only to an owner or a manager of this house.");
    }
    // A take-over moves a thread only from the person the caller was shown as
    // having it. Without that person it cannot be a compare-and-swap.
    const expect = typeof params.expect === "string" && params.expect.trim() ? params.expect.trim() : null;
    if (params.takeOver === true && !expect) {
      throw new BadRequestException("Name the person you saw having this thread to take it over.");
    }
    const take = async (takeOver: boolean, from: string | null) => {
      const { data, error } = await this.db.rpc("mail_thread_take", {
        p_restaurant_id: houseId,
        p_person_key: personKey,
        p_thread_key: threadKey,
        p_to: to,
        p_take_over: takeOver,
        p_expect: from,
      });
      if (error) this.failed("take", error);
      const row = ((data ?? []) as Array<{ held_by: string; held_at: string; taken: boolean }>)[0];
      if (!row) this.failed("take", { message: "no row came back" });
      return row;
    };
    let row = await take(params.takeOver === true, expect);
    // Someone who is no longer an owner or a manager here has it: they read as
    // nobody, so the thread is free to take. The swap is still against THAT
    // holder: if two people reach here at once, the second finds the first.
    if (!row.taken && !deciders.has(String(row.held_by))) row = await take(true, String(row.held_by));
    if (!row.taken) {
      throw new ConflictException({
        code: "HELD_BY_OTHER",
        by: String(row.held_by),
        name: deciders.get(String(row.held_by)) ?? null,
        at: row.held_at,
        message: `${deciders.get(String(row.held_by)) ?? "Someone else"} has this thread. Take it over to answer it yourself.`,
      });
    }
    return {
      key: threadKey,
      with: personKey,
      heldBy: { name: deciders.get(to) ?? null, mine: to === userId, at: row.held_at, by: to },
    };
  }

  /**
   * DELETE /mail/thread/hold?key=&with=&expect=: nobody has the thread now.
   * Deletes only the hold of `expect` (the person the caller was shown; the
   * caller when absent), so a stale "Let it go" cannot delete a hold that
   * someone took after the page was drawn: 409 HELD_BY_OTHER names who has it.
   */
  async release(
    houseId: string,
    userId: string | undefined,
    role: string | null | undefined,
    params: { key?: string; with?: string; expect?: string },
  ): Promise<{ key: string; with: string; heldBy: null }> {
    if (!isDecider(role)) {
      throw new ForbiddenException("Only an owner or a manager can let a thread go.");
    }
    const { personKey, threadKey } = this.parse(params);
    const expected = typeof params.expect === "string" && params.expect.trim() ? params.expect.trim() : userId;
    if (!expected) throw new ForbiddenException("This session names no person.");
    const del = await this.db
      .from("mail_thread_holders")
      .delete()
      .eq("restaurant_id", houseId)
      .eq("person_key", personKey)
      .eq("thread_key", threadKey)
      .eq("held_by", expected)
      .select("held_by");
    if (del.error) this.failed("release", del.error);
    if (((del.data ?? []) as unknown[]).length === 0) {
      // Nothing of `expected`'s to delete. If a row stands, someone else has it.
      const left = await this.db
        .from("mail_thread_holders")
        .select("held_by, held_at")
        .eq("restaurant_id", houseId)
        .eq("person_key", personKey)
        .eq("thread_key", threadKey);
      if (left.error) this.failed("release", left.error);
      const stands = ((left.data ?? []) as Array<{ held_by: string; held_at: string }>)[0];
      if (stands) {
        const deciders = await this.deciders(houseId);
        const name = deciders.get(String(stands.held_by)) ?? null;
        throw new ConflictException({
          code: "HELD_BY_OTHER",
          by: String(stands.held_by),
          name,
          at: stands.held_at,
          message: `${name ?? "Someone else"} has this thread. Nothing was changed.`,
        });
      }
    }
    return { key: threadKey, with: personKey, heldBy: null };
  }

  /**
   * The holders of this house's threads with these people, read once. A
   * failed read leaves the page without names rather than failing the page:
   * heldBy is then absent, never "nobody".
   */
  private async holdersOf(houseId: string, personKeys: string[]): Promise<HolderRow[] | null> {
    const keys = [...new Set(personKeys.filter((k) => PERSON_KEY.test(k)))];
    if (keys.length === 0) return [];
    const { data, error } = await this.db
      .from("mail_thread_holders")
      .select("person_key, thread_key, held_by, held_at")
      .eq("restaurant_id", houseId)
      .in("person_key", keys);
    if (error) {
      this.logger.error(`mail holders read failed: ${error.message ?? "unknown"}`);
      return null;
    }
    return (data ?? []) as HolderRow[];
  }

  /**
   * `prefer`: the caller's own hold wins a person's row when they have one
   * (Mine lists the people whose threads the caller has, so the row must not
   * name someone else's newer hold on another of that person's threads).
   */
  private async named(
    houseId: string,
    userId: string | undefined,
    personKeys: string[],
    prefer?: string,
  ): Promise<((personKey: string, threadKey?: string) => MailHeldBy | null) | null> {
    const rows = await this.holdersOf(houseId, personKeys);
    if (rows === null) return null;
    if (rows.length === 0) return () => null;
    let deciders: Map<string, string | null>;
    try {
      deciders = await this.deciders(houseId);
    } catch {
      return null;
    }
    const live = rows.filter((r) => deciders.has(String(r.held_by)));
    const as = (r: HolderRow): MailHeldBy => ({
      name: deciders.get(String(r.held_by)) ?? null,
      mine: !!userId && String(r.held_by) === userId,
      at: r.held_at,
      by: String(r.held_by),
    });
    return (personKey, threadKey) => {
      const hits = live.filter((r) => r.person_key === personKey && (threadKey === undefined || r.thread_key === threadKey));
      if (hits.length === 0) return null;
      // A person's row names the newest hold among their threads; under Mine the caller's own first.
      if (prefer) {
        const own = hits.filter((r) => String(r.held_by) === prefer);
        if (own.length > 0) hits.splice(0, hits.length, ...own);
      }
      hits.sort((a, b) => (a.held_at < b.held_at ? 1 : a.held_at > b.held_at ? -1 : 0));
      return as(hits[0]);
    };
  }

  /**
   * `mine`: the list is the caller's own ("Mine"). Each row then names the
   * caller's own hold, and carries `heldThreads`, how many of that person's
   * threads the caller has, because `openThreads` counts every open thread.
   */
  async onPeople(
    houseId: string,
    userId: string | undefined,
    page: MailPeoplePage,
    mine = false,
  ): Promise<MailPeoplePage> {
    const prefer = mine && userId ? userId : undefined;
    const of = await this.named(houseId, userId, page.people.map((p) => p.key), prefer);
    if (!of) return page;
    let counts: Map<string, number> | null = null;
    if (prefer) {
      const rows = await this.holdersOf(houseId, page.people.map((p) => p.key));
      if (rows) {
        counts = new Map();
        for (const r of rows) {
          if (String(r.held_by) === prefer) counts.set(r.person_key, (counts.get(r.person_key) ?? 0) + 1);
        }
      }
    }
    return {
      ...page,
      people: page.people.map((p) => ({
        ...p,
        heldBy: of(p.key),
        ...(counts ? { heldThreads: counts.get(p.key) ?? 0 } : {}),
      })),
    };
  }

  async onThreads(houseId: string, userId: string | undefined, page: MailThreadsPage): Promise<MailThreadsPage> {
    const person = page.person?.key;
    if (!person) return page;
    const of = await this.named(houseId, userId, [person]);
    if (!of) return page;
    return { ...page, threads: page.threads.map((t) => ({ ...t, heldBy: of(person, t.key) })) };
  }

  async onThread(houseId: string, userId: string | undefined, page: MailThreadPage): Promise<MailThreadPage> {
    const person = page.person?.key;
    if (!person) return page;
    const of = await this.named(houseId, userId, [person]);
    if (!of) return page;
    return { ...page, heldBy: of(person, page.key) };
  }
}
