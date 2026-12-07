/**
 * The house letter path, proved at the seams that matter (ADR 0118).
 *
 * Six things, each of which would be a silent falsehood if it broke:
 *
 *   1. NO HOUSE SENDER IS THE ANSWER TODAY, and it is `none` with a reason —
 *      not `house_mailbox` because a Google account happens to be connected.
 *      The distinction is a SCOPE, read off the stored `scopes` array.
 *   2. A FAILED READ IS `unknown`, never `none`. "This house has no mailbox"
 *      and "we could not find out" are different sentences.
 *   3. AN OFF-BOOK ADDRESS IS REFUSED, and the refusal names the addresses that
 *      ARE on record rather than saying "invalid".
 *   4. THE GUARDRAIL RUNS OVER A HUMAN DRAFT, blocks, and carries the sentence.
 *   5. THE HOUSE'S ADR-0114 REVOKE STOPS A LETTER. The queue calls the one door
 *      that enforces it and lets the ForbiddenException through untouched.
 *   6. THE UNDO WINDOW IS REAL: a queued letter cancels before its window
 *      closes and REFUSES to be marked cancelled after it, because by then the
 *      dispatcher may hold it and "cancelled" would be a claim about a letter
 *      that went.
 *
 * The dispatcher itself is exercised with a stubbed `fetch`, so the request
 * shape (bearer token, base64url raw, the 403-scope message) is proved without
 * a network and without a real mailbox.
 */

import {
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { readFileSync } from "fs";
import { join } from "path";
import { DatabaseService } from "../../database/database.service";
import { AUTO_SEND_UNDO_MS } from "../../common/orchestrator/inbound-responder.service";
import { IntegrationsOauthService } from "../../integrations/integrations-oauth.service";
import {
  HouseSenderService,
  GMAIL_SEND_SCOPE,
  GMAIL_SEND_DEFINITION,
  HOUSE_LETTER_UNDO_MS,
} from "./house-sender.service";
import {
  HouseLettersService,
  LETTER_STATUS,
  AI_ONLY_STATUS,
  mergeFieldsIn,
  sameAddress,
  sendThroughGrant,
} from "./house-letters.service";
import { HouseLettersController } from "./house-letters.controller";
import { HouseLettersCron } from "./house-letters.cron";

/**
 * The composer's two gates (ADR 0175 D9/D10, 2026-09-21), as stand-ins that
 * admit: this file is about the book, the guardrails, the identity and the
 * actor, not about who may send. house-letters-sealed.spec.ts runs the real
 * gates.
 */
const PASSING_GATES = [
  {
    assertMaySend: async () => ({ mode: "send", basis: "manager", grant: null, role: "manager" }),
    readout: async () => ({ readable: true, maySend: true, mode: "send", basis: "manager", grant: null, sentence: null }),
    // A manager sends by role: no grant event is written (the real service returns at once for a null grant).
    witnessGrantUse: async () => undefined,
  },
  { redeem: async () => ({ sealId: "seal-1" }), issue: async () => ({ challenge: "c", expiresAt: "t", action: "queue_house_letter" }) },
] as [any, any];

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const PROVIDER = "cccccccc-0000-4000-8000-cccccccccccc";
const PERSON = "dddddddd-0000-4000-8000-dddddddddddd";

interface Recorded {
  tables: string[];
  inserts: Record<string, unknown>[];
  updates: Record<string, unknown>[];
}

/**
 * A supabase-shaped stub whose rows are addressed BY TABLE, and which records
 * what was written. Deliberately not a mock of the service under test: the
 * refusals must be proved against the queries the service really issues.
 */
function build(
  rows: Record<
    string,
    Record<string, unknown>[] | { error: { message: string } }
  >,
) {
  const rec: Recorded = { tables: [], inserts: [], updates: [] };

  const chain = (
    payload: Record<string, unknown>[] | { error: { message: string } },
  ) => {
    const failed = !Array.isArray(payload);
    const data = Array.isArray(payload) ? payload : null;
    const error = failed
      ? (payload as { error: { message: string } }).error
      : null;
    const self: Record<string, unknown> = {};
    const pass = () => self;
    self.select = pass;
    self.eq = pass;
    self.in = pass;
    self.is = pass;
    self.or = pass;
    self.lte = pass;
    self.gte = pass;
    self.order = pass;
    self.limit = pass;
    self.insert = (body: Record<string, unknown>) => {
      rec.inserts.push(body);
      return self;
    };
    self.update = (body: Record<string, unknown>) => {
      rec.updates.push(body);
      return self;
    };
    self.single = () =>
      Promise.resolve({ data: data?.[0] ?? { id: "letter-1" }, error });
    self.maybeSingle = () =>
      Promise.resolve({ data: data?.[0] ?? null, error });
    self.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ data, error }).then(resolve);
    return self;
  };

  const db = {
    client: {
      from: (table: string) => {
        rec.tables.push(table);
        return chain(rows[table] ?? []);
      },
    },
  } as unknown as DatabaseService;

  return { rec, db };
}

function configWith(values: Record<string, string | undefined>) {
  return { get: (k: string) => values[k] } as never;
}

const OAUTH_OK = {
  getAccessToken: jest.fn().mockResolvedValue("ya29.token"),
} as unknown as IntegrationsOauthService;

const BOOK_ROWS = {
  providers: [
    {
      id: PROVIDER,
      name: "Fikri Tarım Gıda",
      contact_email: "fikri@fikritarim.com",
      primary_contact: { name: "Fikri", email: "fikri@fikritarim.com" },
    },
  ],
  provider_contacts: [
    {
      provider_id: PROVIDER,
      name: "Muhasebe",
      email: "muhasebe@fikritarim.com",
    },
  ],
};

const GRANT_WITH_SEND = {
  id: "conn-1",
  user_id: PERSON,
  integration_id: "gmail_send",
  provider: "google",
  account_email: "siparis@lokantamudavim.com",
  scopes: [GMAIL_SEND_SCOPE, "openid"],
  restaurant_id: HOUSE,
  revoked_at: null,
};

const GRANT_DRIVE_ONLY = {
  ...GRANT_WITH_SEND,
  integration_id: "google_drive",
  scopes: ["https://www.googleapis.com/auth/drive.file", "openid", "email"],
};

// ===========================================================================
// 1 + 2 — which mailbox, and what "we do not know" looks like
// ===========================================================================

describe("the house's sending identity", () => {
  it("is `none`, with the reason, when nothing is connected at all", async () => {
    const { db } = build({ integration_oauth_connections: [] });
    const sender = new HouseSenderService(db, configWith({}));
    const identity = await sender.resolve(HOUSE, PERSON);

    expect(identity.kind).toBe("none");
    expect(identity.sendable).toBe(false);
    expect(identity.ceremony).toBe("none");
    expect(identity.words).toContain("has not connected a mailbox of its own");
    // The deployment mailbox is NAMED as refused, not merely absent.
    expect(identity.deployment.address).toBe("notifications@mudavym.com");
    expect(identity.deployment.refusedBecause).toContain(
      "belongs to the deployment",
    );
  });

  it("is still `none` when a Google account is connected WITHOUT the send scope", async () => {
    const { db } = build({ integration_oauth_connections: [GRANT_DRIVE_ONLY] });
    const sender = new HouseSenderService(db, configWith({}));
    const identity = await sender.resolve(HOUSE, PERSON);

    // The whole point: a connection is not a consent to send.
    expect(identity.kind).toBe("none");
    expect(identity.words).toContain("granted file access, not sending");
    expect(identity.missing.join(" ")).toContain(GMAIL_SEND_SCOPE);
  });

  it("becomes the house's own mailbox once the send scope is actually granted", async () => {
    const { db } = build({ integration_oauth_connections: [GRANT_WITH_SEND] });
    const sender = new HouseSenderService(db, configWith({}));
    const identity = await sender.resolve(HOUSE, PERSON);

    expect(identity.kind).toBe("house_mailbox");
    expect(identity.address).toBe("siparis@lokantamudavim.com");
    expect(identity.ceremony).toBe("undo");
    expect(identity.undoMs).toBe(HOUSE_LETTER_UNDO_MS);
  });

  it("wears the seal, and no undo window, on a provisioned Mudavym subdomain", async () => {
    const { db } = build({ integration_oauth_connections: [] });
    const sender = new HouseSenderService(
      db,
      configWith({ MUDAVYM_SENDING_DOMAIN: "mail.mudavym.com" }),
    );
    const identity = await sender.resolve(HOUSE, PERSON);

    expect(identity.kind).toBe("mudavym_subdomain");
    expect(identity.ceremony).toBe("seal");
    expect(identity.undoMs).toBeNull();
    expect(identity.words).toContain("deliverability");
  });

  it("says the subdomain is a PAID tier, and never states a price", async () => {
    const { db } = build({ integration_oauth_connections: [] });
    const sender = new HouseSenderService(db, configWith({}));
    const identity = await sender.resolve(HOUSE, PERSON);

    expect(identity.subdomain.tier).toBe("paid");
    expect(identity.subdomain.words).toContain("paid-tier option");
    expect(identity.subdomain.words).toContain("free plan");
    // Pricing is OD-23 and belongs to the founder, not to this resolver.
    expect(identity.subdomain.words).not.toMatch(/[$€£₺]\s?\d|\bper month\b/);
  });

  it("a FAILED read is `unknown`, which is not `none`", async () => {
    const { db } = build({
      integration_oauth_connections: { error: { message: "ECONNREFUSED" } },
    });
    const sender = new HouseSenderService(db, configWith({}));
    const identity = await sender.resolve(HOUSE, PERSON);

    expect(identity.kind).toBe("unknown");
    expect(identity.kind).not.toBe("none");
    expect(identity.sendable).toBe(false);
    expect(identity.words).toContain("ECONNREFUSED");
    expect(identity.words).toContain("failed read, not an empty answer");
  });
});

// ===========================================================================
// 3 + 4 + 5 — the refusals, in the order that makes each of them reachable
// ===========================================================================

describe("queueing a letter", () => {
  function service(
    rows: Record<
      string,
      Record<string, unknown>[] | { error: { message: string } }
    >,
    config: Record<string, string | undefined> = {},
    oauth: IntegrationsOauthService = OAUTH_OK,
  ) {
    const { rec, db } = build(rows);
    const sender = new HouseSenderService(db, configWith(config));
    return { rec, service: new HouseLettersService(db, sender, oauth, ...PASSING_GATES) };
  }

  const draft = {
    providerId: PROVIDER,
    to: "fikri@fikritarim.com",
    subject: "Standing order",
    body: "Merhaba, geçen haftanın teslimatını konuşabilir miyiz?",
  };

  it("refuses an address the book does not hold, and names the ones it does", async () => {
    const { service: svc } = service({
      ...BOOK_ROWS,
      integration_oauth_connections: [],
    });
    await expect(
      svc.queue({
        restaurantId: HOUSE,
        userId: PERSON,
        dto: { ...draft, to: "someone@elsewhere.com" },
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    await svc
      .queue({
        restaurantId: HOUSE,
        userId: PERSON,
        dto: { ...draft, to: "someone@elsewhere.com" },
      })
      .catch((e) => {
        expect(String(e.message)).toContain("not in this house's book");
        // The addresses that ARE on record, so the refusal is actionable.
        expect(String(e.message)).toContain("fikri@fikritarim.com");
        expect(String(e.message)).toContain("muhasebe@fikritarim.com");
      });
  });

  it("blocks commitment language in a HUMAN draft, with the sentence", async () => {
    const { service: svc } = service({
      ...BOOK_ROWS,
      integration_oauth_connections: [],
    });
    await svc
      .queue({
        restaurantId: HOUSE,
        userId: PERSON,
        dto: { ...draft, body: "We accept your price of 480 per case." },
      })
      .then(
        () => {
          throw new Error("a commitment letter was queued");
        },
        (e) => {
          const said = JSON.stringify(e.getResponse());
          expect(said).toContain("binding purchase commitment");
          expect(said).toContain("commitment_language");
        },
      );
  });

  it("blocks an unfilled merge field — a raw placeholder is a claim", async () => {
    const { service: svc } = service({
      ...BOOK_ROWS,
      integration_oauth_connections: [],
    });
    await svc
      .queue({
        restaurantId: HOUSE,
        userId: PERSON,
        dto: { ...draft, body: "Son fiyatınız {{last_price}} idi." },
      })
      .then(
        () => {
          throw new Error("a letter with an unfilled merge field was queued");
        },
        (e) => {
          expect(JSON.stringify(e.getResponse())).toContain(
            "unresolved_merge_field",
          );
        },
      );
  });

  it("refuses when the house has no sending identity — AFTER the book and the guardrails", async () => {
    const { service: svc } = service({
      ...BOOK_ROWS,
      integration_oauth_connections: [],
    });
    await expect(
      svc.queue({ restaurantId: HOUSE, userId: PERSON, dto: draft }),
    ).rejects.toThrow(ConflictException);
    await svc
      .queue({ restaurantId: HOUSE, userId: PERSON, dto: draft })
      .catch((e) => {
        expect(String(e.message)).toContain("No house sender");
        expect(String(e.message)).toContain(
          "Nothing was queued and nothing was sent",
        );
      });
  });

  it("lets the house's ADR-0114 revoke stop the letter, untranslated", async () => {
    const revoked = {
      getAccessToken: jest
        .fn()
        .mockRejectedValue(
          new ForbiddenException(
            "This house has stopped using that Gmail grant. The grant itself is untouched.",
          ),
        ),
    } as unknown as IntegrationsOauthService;

    const { service: svc } = service(
      { ...BOOK_ROWS, integration_oauth_connections: [GRANT_WITH_SEND] },
      {},
      revoked,
    );

    // A 403 must stay a 403: turning it into "could not be used" would hide a
    // deliberate act by a manager behind a generic outage.
    await expect(
      svc.queue({ restaurantId: HOUSE, userId: PERSON, dto: draft }),
    ).rejects.toThrow(ForbiddenException);
  });

  it("queues a letter as QUEUED — never as the AI cron's own status", async () => {
    const { rec, service: svc } = service({
      ...BOOK_ROWS,
      integration_oauth_connections: [GRANT_WITH_SEND],
      analytics_insights: [],
    });
    const out = await svc.queue({
      restaurantId: HOUSE,
      userId: PERSON,
      dto: draft,
    });

    expect(out.status).toBe(LETTER_STATUS.QUEUED);
    const written = rec.inserts[0];
    expect(written.status).toBe("HOUSE_QUEUED");
    // `processScheduledAutoSends` selects AUTO_SEND_SCHEDULED and nothing else.
    // A house letter wearing that word would be dispatched by the AI's cron
    // through the deployment mailbox.
    expect(written.status).not.toBe(AI_ONLY_STATUS);
    expect(written.ai_generated).toBe(false);
    expect(written.outbound_email_type).toBe("HOUSE_LETTER");
    expect(out.says).toContain("has not been sent");
    expect(out.says).not.toMatch(/\bSent\b/);
  });

  describe("the queued line says the time in the house's own clock (r39 walk, F4)", () => {
    const NOW_MS = Date.parse("2026-11-17T09:00:00Z");
    let nowSpy: jest.SpyInstance;
    beforeEach(() => {
      nowSpy = jest.spyOn(Date, "now").mockReturnValue(NOW_MS);
    });
    afterEach(() => nowSpy.mockRestore());

    const queued = (extra: Record<string, unknown>) => {
      const { service: svc } = service({
        ...BOOK_ROWS,
        integration_oauth_connections: [GRANT_WITH_SEND],
        analytics_insights: [],
        ...extra,
      });
      return svc.queue({ restaurantId: HOUSE, userId: PERSON, dto: draft });
    };

    it("prints the leaving time in the house's zone and language, not as an ISO instant", async () => {
      const out = await queued({ restaurants: [{ id: HOUSE, timezone: "Europe/Istanbul", country: "TR" }] });
      const expected = new Intl.DateTimeFormat("tr-TR", {
        timeZone: "Europe/Istanbul",
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(out.dispatchAt));
      expect(out.says).toContain(`at ${expected}.`);
      expect(out.says).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:/);
      // The machine field keeps the instant.
      expect(out.dispatchAt).toMatch(/^2026-11-17T09:0\d:\d{2}\.\d{3}Z$/);
    });

    it("a house with no readable zone gets UTC, and the line says UTC", async () => {
      const out = await queued({ restaurants: [{ id: HOUSE, timezone: null, country: null }] });
      expect(out.says).toMatch(/ at [A-Z][a-z]{2} \d{1,2}, 2026, \d{1,2}:\d{2}.{0,3}[AP]M UTC\. It has not been sent/);
      expect(out.says).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:/);
    });

    it("a clock that could not be read still queues the letter, and says UTC", async () => {
      const out = await queued({ restaurants: { error: { message: "connection reset" } } });
      expect(out.status).toBe(LETTER_STATUS.QUEUED);
      expect(out.says).toMatch(/ UTC\. It has not been sent/);
    });
  });

  it("pins the mailbox it was queued under on the letter (QA round 26, #973)", async () => {
    const { rec, service: svc } = service({
      ...BOOK_ROWS,
      integration_oauth_connections: [GRANT_WITH_SEND],
      analytics_insights: [],
    });
    await svc.queue({ restaurantId: HOUSE, userId: PERSON, dto: draft });
    const headers = rec.inserts[0].email_headers as Record<string, unknown>;
    expect(headers.sender_connection_id).toBe("conn-1");
    expect(headers.sender_address).toBe("siparis@lokantamudavim.com");
  });

  it("records only the insight sentences it could re-read", async () => {
    const { rec, service: svc } = service({
      ...BOOK_ROWS,
      integration_oauth_connections: [GRANT_WITH_SEND],
      analytics_insights: [
        {
          candidate_key: "weekday.baseline.wednesday",
          category: "sales",
          sentence: "Wednesday came in 38% under its own average.",
          period_start: "2026-08-01",
          period_end: "2026-08-28",
          computed_at: "2026-09-01T06:00:00Z",
        },
      ],
    });

    const out = await svc.queue({
      restaurantId: HOUSE,
      userId: PERSON,
      dto: {
        ...draft,
        insights: [
          {
            candidateKey: "weekday.baseline.wednesday",
            sentence: "Wednesday came in 38% under its own average.",
          },
          // A sentence the engine never said. It must not be recorded as if it
          // had — a provenance chip is only worth the row behind it.
          { candidateKey: "invented.rule", sentence: "Sales are up 400%." },
        ],
      },
    });

    expect(out.insightsRecorded).toBe(1);
    const recorded = rec.inserts[0].inserted_insights as Record<
      string,
      unknown
    >[];
    expect(recorded).toHaveLength(1);
    expect(recorded[0].candidate_key).toBe("weekday.baseline.wednesday");
    expect(recorded[0].computed_at).toBe("2026-09-01T06:00:00Z");
  });

  // PR #476 audit round 1, R2: a discarded (or still-undecided) HOUSE_DRAFT
  // must not inflate the composer's "message N on this order" round count.
  it("round_count excludes discarded and undecided drafts, and counts every real round", async () => {
    const { rec, service: svc } = service({
      ...BOOK_ROWS,
      integration_oauth_connections: [GRANT_WITH_SEND],
      analytics_insights: [],
      // This fake store returns every seeded row for the table verbatim
      // (its `.eq`/`.in` are pass-throughs — see `build()` above), so only
      // outbound rows are seeded here; the real `.eq("direction","outbound")`
      // is exercised for real against the in-memory store in
      // `credit-letter.spec.ts`'s "closes a concurrent double-draft race" and
      // its siblings.
      procurement_conversations: [
        { id: "c1", status: "SENT", direction: "outbound" },
        { id: "c2", status: "HOUSE_QUEUED", direction: "outbound" },
        { id: "c3", status: "HOUSE_FAILED", direction: "outbound" },
        // A discarded draft: never reached the vendor, must not count.
        { id: "c4", status: "HOUSE_CANCELLED", direction: "outbound" },
        // A draft nobody has decided yet: also never reached the vendor.
        { id: "c5", status: "HOUSE_DRAFT", direction: "outbound" },
      ],
    });

    const out = await svc.queue({
      restaurantId: HOUSE,
      userId: PERSON,
      dto: { ...draft, orderId: "order-1" },
    });

    expect(out.status).toBe(LETTER_STATUS.QUEUED);
    // Three real rounds (SENT, HOUSE_QUEUED, HOUSE_FAILED) preceded this one.
    expect(rec.inserts[0].round_count).toBe(4);
  });
});

// ===========================================================================
// 6 — the undo window
// ===========================================================================

describe("pulling a letter back", () => {
  function svcWith(row: Record<string, unknown>) {
    const { rec, db } = build({ procurement_conversations: [row] });
    const sender = new HouseSenderService(db, configWith({}));
    return { rec, service: new HouseLettersService(db, sender, OAUTH_OK, ...PASSING_GATES) };
  }

  it("cancels a letter still inside its window", async () => {
    const { rec, service } = svcWith({
      id: "letter-1",
      status: LETTER_STATUS.QUEUED,
      scheduled_send_at: new Date(Date.now() + 60_000).toISOString(),
      restaurant_id: HOUSE,
      email_headers: { written_by: PERSON },
    });
    const out = await service.cancel({ restaurantId: HOUSE, userId: PERSON, id: "letter-1" });
    expect(out.status).toBe(LETTER_STATUS.CANCELLED);
    expect(rec.updates[0].status).toBe("HOUSE_CANCELLED");
    expect(out.says).toContain("never sent");
  });

  it("REFUSES to cancel once the window has closed, rather than claiming it stopped it", async () => {
    const { service } = svcWith({
      id: "letter-1",
      status: LETTER_STATUS.QUEUED,
      scheduled_send_at: new Date(Date.now() - 1_000).toISOString(),
      restaurant_id: HOUSE,
      email_headers: { written_by: PERSON },
    });
    await expect(
      service.cancel({ restaurantId: HOUSE, userId: PERSON, id: "letter-1" }),
    ).rejects.toThrow(ConflictException);
    await service
      .cancel({ restaurantId: HOUSE, userId: PERSON, id: "letter-1" })
      .catch((e) => {
        expect(String(e.message)).toContain("was NOT cancelled");
      });
  });

  it("a refusal says where to look in the house's words: Mail, never the retired conversation book (QA round 16, HARM 2)", async () => {
    const { service } = svcWith({
      id: "letter-1",
      status: LETTER_STATUS.QUEUED,
      scheduled_send_at: new Date(Date.now() - 1_000).toISOString(),
      restaurant_id: HOUSE,
      email_headers: { written_by: PERSON },
    });
    const err = await service
      .cancel({ restaurantId: HOUSE, userId: PERSON, id: "letter-1" })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(String(err.message)).toContain("Mail in Communications");
    expect(String(err.message)).not.toMatch(/conversation book/i);
  });

  it("no message this service can say points at the conversation book (HARM 2)", () => {
    // The book was retired for Mail (#885); every sentence a person can be
    // shown from this service is a string literal in it, so none may name it.
    const source = readFileSync(
      join(__dirname, "house-letters.service.ts"),
      "utf8",
    );
    const said = source.match(/(["`])(?:(?!\1)[^\\]|\\.)*\1/g) ?? [];
    expect(said.filter((s) => /conversation book/i.test(s))).toEqual([]);
  });

  it("refuses a letter that is not queued at all", async () => {
    const { service } = svcWith({
      id: "letter-1",
      status: "SENT",
      scheduled_send_at: null,
      restaurant_id: HOUSE,
      email_headers: { written_by: PERSON },
    });
    await expect(
      service.cancel({ restaurantId: HOUSE, userId: PERSON, id: "letter-1" }),
    ).rejects.toThrow(ConflictException);
  });

  it("is 403, not a state check, when someone other than the author tries to pull it back (founder, 2026-09-18, ADR 0149 row 43: cancel is the author's alone)", async () => {
    const SOMEONE_ELSE = "eeeeeeee-0000-4000-8000-eeeeeeeeeeee";
    const { rec, service } = svcWith({
      id: "letter-1",
      status: LETTER_STATUS.QUEUED,
      scheduled_send_at: new Date(Date.now() + 60_000).toISOString(),
      restaurant_id: HOUSE,
      email_headers: { written_by: PERSON },
    });
    await expect(
      service.cancel({ restaurantId: HOUSE, userId: SOMEONE_ELSE, id: "letter-1" }),
    ).rejects.toThrow(ForbiddenException);
    await service
      .cancel({ restaurantId: HOUSE, userId: SOMEONE_ELSE, id: "letter-1" })
      .catch((e) => {
        expect(String(e.message)).toMatch(/Only the person who wrote this letter/);
      });
    // Refused before any write, and before the state/window checks run —
    // a non-author gets the same 403 whether the letter is still queued,
    // already sent, or past its window.
    expect(rec.updates).toHaveLength(0);
  });

  it("a cancel that reaches the letter after the dispatcher's own claim is refused, not answered as pulled back (wave5 confirmer residual, mirrors relay's B1)", async () => {
    // The read sees a still-QUEUED row, but the guarded update matches
    // nothing because dispatchDue's own claim (QUEUED -> SENDING) landed
    // first — the same TOCTOU window RelayEmailService.cancelQueued guards
    // on its own queue. build()'s stub resolves every update against its
    // fixed seed row, which cannot express "the read and the update
    // disagree", so this is a purpose-built double, same reasoning as
    // relay-email.doors.spec.ts's own race test.
    //
    // (wave5 REPAIR, 2026-09-19: an independent verifier confirmed this
    // double did not track whether `.select()` was chained after
    // `.update()`. postgrest-js 2.103.0 only attaches
    // `Prefer: return=representation` when `.select()` runs, so a real
    // UNSELECTED update always answers `data: null`, whether it matched a
    // row or not — but this double always resolved `data: []` regardless of
    // `.select()`, which happens to still throw ConflictException here
    // (`[]` and `null` both fail the `!cancelled || length === 0` guard) and
    // so cannot tell "the guard correctly saw zero rows" apart from "the
    // guard was deleted". Mutation-tested: deleting `.select("id")` from
    // HouseLettersService.cancel left this test, and all 31 others then in
    // this file, passing unchanged. Now tracked the same way
    // relay-email.doors.spec.ts's shared `client()` tracks it; the test
    // directly below is the one that actually discriminates on that
    // tracking — this one still only proves the race is refused.)
    const row = {
      id: "letter-1",
      status: LETTER_STATUS.QUEUED,
      scheduled_send_at: new Date(Date.now() + 60_000).toISOString(),
      restaurant_id: HOUSE,
      email_headers: { written_by: PERSON },
    };
    const raceDb = {
      client: {
        from: () => {
          let updating = false;
          let updateSelected = false;
          const chain: Record<string, unknown> = {};
          chain.select = () => {
            if (updating) updateSelected = true;
            return chain;
          };
          chain.eq = () => chain;
          chain.maybeSingle = async () => ({ data: { ...row }, error: null });
          chain.update = () => {
            updating = true;
            return chain;
          };
          chain.then = (
            resolve: (v: unknown) => unknown,
            reject: (e: unknown) => unknown,
          ) =>
            Promise.resolve({
              // The dispatcher's claim landed first, so the guarded update
              // matches nothing — selected, that is `[]`; unselected, real
              // postgrest-js would answer `null`. Either way cancel() must
              // refuse, which is all this specific test proves.
              data: updating ? (updateSelected ? [] : null) : [row],
              error: null,
            }).then(resolve, reject);
          return chain;
        },
      },
    } as unknown as DatabaseService;
    const none = {} as never;
    const raced = new HouseLettersService(raceDb, none, none);

    await expect(
      raced.cancel({ restaurantId: HOUSE, userId: PERSON, id: "letter-1" }),
    ).rejects.toThrow(ConflictException);
    await raced
      .cancel({ restaurantId: HOUSE, userId: PERSON, id: "letter-1" })
      .catch((e) => {
        expect(String(e.message)).toMatch(/claimed by the dispatcher/);
      });
  });

  it('the .select("id") guard is what lets a genuine cancel succeed — a select-aware double proves that without it, every cancel would be misreported as raced (wave5 repair, 2026-09-19: this is the test that actually discriminates)', async () => {
    // Same select-after-update tracking as the race double above, but this
    // update genuinely matches its row (no second actor claims it first).
    // With `.select("id")` present in the source, postgrest-js hands back
    // the matched row and cancel() succeeds. Delete `.select("id")` from
    // the source and this SAME double truthfully answers `data: null` for
    // that update — which cancel()'s `!cancelled || cancelled.length === 0`
    // guard cannot tell apart from "matched nothing", so it would wrongly
    // throw ConflictException on a cancel that never raced anyone. That is
    // the regression `.select("id")` exists to prevent, and precisely what
    // the race test above cannot see, because it resolves an empty result
    // either way `.select()` is chained or not.
    const row = {
      id: "letter-2",
      status: LETTER_STATUS.QUEUED,
      scheduled_send_at: new Date(Date.now() + 60_000).toISOString(),
      restaurant_id: HOUSE,
      email_headers: { written_by: PERSON },
    };
    const selectAwareDb = {
      client: {
        from: () => {
          let updating = false;
          let updateSelected = false;
          const chain: Record<string, unknown> = {};
          chain.select = () => {
            if (updating) updateSelected = true;
            return chain;
          };
          chain.eq = () => chain;
          chain.maybeSingle = async () => ({ data: { ...row }, error: null });
          chain.update = () => {
            updating = true;
            return chain;
          };
          chain.then = (
            resolve: (v: unknown) => unknown,
            reject: (e: unknown) => unknown,
          ) =>
            Promise.resolve({
              data: updating
                ? updateSelected
                  ? [{ id: row.id }]
                  : null
                : [row],
              error: null,
            }).then(resolve, reject);
          return chain;
        },
      },
    } as unknown as DatabaseService;
    const none = {} as never;
    const genuine = new HouseLettersService(selectAwareDb, none, none);

    await expect(
      genuine.cancel({ restaurantId: HOUSE, userId: PERSON, id: "letter-2" }),
    ).resolves.toMatchObject({
      id: "letter-2",
      status: LETTER_STATUS.CANCELLED,
    });
  });

  // PR #476 audit round 2, R1b: a queued letter answering a credit claim
  // (`email_headers.credit_id`, set by `queue()` when it comes from a
  // credit's draft) is the same ADR 0167 territory as sending it — pulling it
  // back is owner/manager only too. A letter with no claim behind it stays
  // open to every role.
  //
  // Moved here (2026-09-27, PR #429 merge-train) from inside the
  // "HouseLettersController.cancel passes the SIGNED token's userId" describe,
  // where the merge first landed it: these tests call the SERVICE directly
  // through `svcWith`, which this describe block defines, not the controller,
  // so they belong beside it rather than beside the controller-level test.
  //
  // Every call here also passes `userId: CALLER`, matching the row's own
  // `written_by` (2026-09-27, PR #429 merge-train, composing this ADR 0230
  // gate with THIS branch's own ADR 0149 row 43 author-only check, which
  // main does not carry — both checks must pass, so a test of the ROLE gate
  // alone must hold authorship constant-satisfied or it is testing the
  // author check instead).
  // [CORRECTED 2026-09-27, PR #429 audit round at 2b97a7563: this said
  // `cancel()` "refuses first on authorship" and that "the last case still
  // varies who writes it". Neither was true: `cancel()` checks the credit
  // role gate FIRST (house-letters.service.ts:564) and authorship second
  // (:570), and no case here varied the author. The composition is AND —
  // two independent throws — and the case "a caller with role %s who did
  // not write it still cannot pull it back" below now pins that: without it,
  // a mutant letting an owner/manager skip authorship on a credit letter
  // survived.]
  describe("a credit claim's queued letter", () => {
    const CALLER = "cccccccc-0000-4000-8000-cccccccccccc";

    function svcWithCreditLetter() {
      return svcWith({
        id: "letter-1",
        status: LETTER_STATUS.QUEUED,
        scheduled_send_at: new Date(Date.now() + 60_000).toISOString(),
        restaurant_id: HOUSE,
        email_headers: {
          credit_id: "credit-1",
          to: "vendor@example.com",
          written_by: CALLER,
        },
      });
    }

    it("refuses a staff caller, and cancels nothing", async () => {
      const { rec, service } = svcWithCreditLetter();
      await expect(
        service.cancel({
          restaurantId: HOUSE,
          userId: CALLER,
          id: "letter-1",
          role: "staff",
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(rec.updates).toHaveLength(0);
    });

    it("refuses a session with no role in this house", async () => {
      const { service } = svcWithCreditLetter();
      await expect(
        service.cancel({
          restaurantId: HOUSE,
          userId: CALLER,
          id: "letter-1",
          role: null,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it.each(["owner", "manager"])("lets a %s pull it back", async (role) => {
      const { service } = svcWithCreditLetter();
      const out = await service.cancel({
        restaurantId: HOUSE,
        userId: CALLER,
        id: "letter-1",
        role,
      });
      expect(out.status).toBe(LETTER_STATUS.CANCELLED);
    });

    it.each(["owner", "manager"])(
      "a caller with role %s who did not write it still cannot pull it back (ADR 0149 row 43 composes with the role gate: AND, not OR)",
      async (role) => {
        const { rec, service } = svcWithCreditLetter();
        await expect(
          service.cancel({
            restaurantId: HOUSE,
            userId: "dddddddd-0000-4000-8000-dddddddddddd",
            id: "letter-1",
            role,
          }),
        ).rejects.toThrow(/Only the person who wrote this letter/);
        expect(rec.updates).toHaveLength(0);
      },
    );

    it("does not gate a letter with no claim behind it", async () => {
      const { service } = svcWith({
        id: "letter-1",
        status: LETTER_STATUS.QUEUED,
        scheduled_send_at: new Date(Date.now() + 60_000).toISOString(),
        restaurant_id: HOUSE,
        email_headers: { written_by: CALLER },
      });
      const out = await service.cancel({
        restaurantId: HOUSE,
        userId: CALLER,
        id: "letter-1",
        role: "staff",
      });
      expect(out.status).toBe(LETTER_STATUS.CANCELLED);
    });
  });
});

describe("HouseLettersController.cancel passes the SIGNED token's userId, not the house id (confirmer M8, wave5)", () => {
  it("calls the service with the JWT's own userId — mutated to the house id, this must fail", async () => {
    const cancel = jest.fn().mockResolvedValue({
      id: "letter-1",
      status: LETTER_STATUS.CANCELLED,
      says: "Pulled back.",
    });
    const none = {} as never;
    const controller = new HouseLettersController(
      { cancel } as unknown as HouseLettersService,
      none,
      none,
      none,
      none,
    );
    const TOKEN_USER_ID = "ffffffff-0000-4000-8000-ffffffffffff";
    const user = { userId: TOKEN_USER_ID, restaurantId: HOUSE } as never;

    await controller.cancel(user, "letter-1");

    expect(cancel).toHaveBeenCalledWith({
      restaurantId: HOUSE,
      userId: TOKEN_USER_ID,
      id: "letter-1",
    });
    // Pinned down explicitly: a controller that swapped in the house id
    // (the exact M8 mutation the wave5 confirmer named) must not pass this.
    expect(cancel.mock.calls[0][0].userId).not.toBe(HOUSE);
  });
});

// ===========================================================================
// The dispatcher's request, without a network
// ===========================================================================

describe("sending through the house's own grant", () => {
  it("uses the grant's bearer token and a base64url MIME body", async () => {
    const calls: Array<[string, RequestInit]> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: "gmail-1" }),
        text: async () => "",
      };
    }) as unknown as typeof fetch;

    const id = await sendThroughGrant({
      token: "ya29.token",
      from: "siparis@lokantamudavim.com",
      to: "fikri@fikritarim.com",
      subject: "Standing order",
      text: "Merhaba,",
      fetchImpl,
    });

    expect(id).toBe("gmail-1");
    const [url, init] = calls[0];
    // `users/me`, not a configured address: the letter leaves from the mailbox
    // that granted, which is the whole difference from GmailService.
    expect(url).toContain("gmail/v1/users/me/messages/send");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer ya29.token",
    );
    const raw = JSON.parse(String(init.body)).raw as string;
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    expect(decoded).toContain("From: siparis@lokantamudavim.com");
    expect(decoded).toContain("To: fikri@fikritarim.com");
    // The body is base64 under its UTF-8 charset since ADR 0172.
    expect(decoded).toContain("Content-Transfer-Encoding: base64");
    expect(
      Buffer.from(decoded.split("\r\n\r\n")[1], "base64").toString("utf8"),
    ).toBe("Merhaba,");
  });

  it("names the missing scope on a 403 rather than widening it", async () => {
    const fetchImpl = (async () => ({
      ok: false,
      status: 403,
      json: async () => null,
      text: async () => "Request had insufficient authentication scopes.",
    })) as unknown as typeof fetch;

    await expect(
      sendThroughGrant({
        token: "t",
        from: "a@b.com",
        to: "c@d.com",
        subject: "s",
        text: "t",
        fetchImpl,
      }),
    ).rejects.toThrow(/gmail\.send/);
  });

  // Found 2026-09-17, adversarial review of the relay lane (out of that
  // lane's own diff): `Subject: ${params.subject}` went straight into the
  // header block with no single-line check anywhere on the way — unlike
  // `GmailService.createMimeMessage`, which sits behind the DTO's
  // `SINGLE_HEADER_LINE` guard. A subject carrying a line break could add a
  // header — here, a `Bcc:` — that no recipient check ever saw.
  it("cannot add a header through a line break in the subject", async () => {
    const calls: Array<[string, RequestInit]> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: "gmail-2" }),
        text: async () => "",
      };
    }) as unknown as typeof fetch;

    await sendThroughGrant({
      token: "ya29.token",
      from: "siparis@lokantamudavim.com",
      to: "fikri@fikritarim.com",
      subject: "Standing order\r\nBcc: attacker@evil.example",
      text: "Merhaba,",
      fetchImpl,
    });

    const [, init] = calls[0];
    const raw = JSON.parse(String(init.body)).raw as string;
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    const headerBlock = decoded.slice(0, decoded.indexOf("\r\n\r\n"));
    const headerLines = headerBlock.split("\r\n");
    // The whole point: no line in the header block is an injected Bcc, and
    // the subject line — whatever it now reads — is exactly one line. The
    // attacker's address is still IN the subject text (sanitizing folds the
    // line break, it does not drop content) — it just never becomes its own
    // header line.
    expect(headerLines.some((l) => /^Bcc:/i.test(l))).toBe(false);
    expect(headerLines.filter((l) => /^Subject:/i.test(l))).toHaveLength(1);
    expect(headerLines[2]).toBe(
      "Subject: Standing order Bcc: attacker@evil.example",
    );
  });

  it("carries cc, bcc, reply-to and threading when the caller supplies them", async () => {
    const calls: Array<[string, RequestInit]> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: "gmail-3" }),
        text: async () => "",
      };
    }) as unknown as typeof fetch;

    await sendThroughGrant({
      token: "ya29.token",
      from: "owner@house-a.example",
      to: ["a@b.example", "c@d.example"],
      cc: ["cc@b.example"],
      bcc: ["bcc@b.example"],
      subject: "Rota",
      text: "See you at six.",
      replyTo: "owner@house-a.example",
      threadId: "gmail-thread-9",
      inReplyTo: "<msg-1@mail.gmail.com>",
      references: "<msg-0@mail.gmail.com>",
      fetchImpl,
    });

    const [, init] = calls[0];
    const body = JSON.parse(String(init.body)) as { raw: string; threadId?: string };
    expect(body.threadId).toBe("gmail-thread-9");
    const decoded = Buffer.from(body.raw, "base64url").toString("utf8");
    expect(decoded).toContain("To: a@b.example, c@d.example");
    expect(decoded).toContain("Cc: cc@b.example");
    expect(decoded).toContain("Bcc: bcc@b.example");
    expect(decoded).toContain("Reply-To: owner@house-a.example");
    expect(decoded).toContain("In-Reply-To: <msg-1@mail.gmail.com>");
    expect(decoded).toContain("References: <msg-0@mail.gmail.com>");
  });

  // 2026-09-21, when origin/main's ADR 0172 encoder met the relay lane's
  // person-door parameters: the lane's own stripper folded a line break in an
  // ADDRESS into a space and sent anyway; mime-headers.ts refuses it, because
  // repairing a corrupt address sends mail somewhere nobody chose. The refusal
  // is thrown before any fetch, so the relay's dispatch() records a failed
  // outcome for a mail that provably never left.
  const corruptAddresses: Array<
    [string, Partial<Parameters<typeof sendThroughGrant>[0]>]
  > = [
    ["Cc", { cc: ["cc@b.example\r\nBcc: attacker@evil.example"] }],
    ["Bcc", { bcc: ["bcc@b.example\nX-Injected: 1"] }],
    [
      "Reply-To",
      { replyTo: "owner@house-a.example\r\nBcc: attacker@evil.example" },
    ],
    [
      "To",
      { to: ["a@b.example", "c@d.example\r\nBcc: attacker@evil.example"] },
    ],
  ];
  it.each(corruptAddresses)(
    "refuses a line break inside a %s address before anything is sent",
    async (headerName, extra) => {
      const fetchImpl = jest.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ id: "gmail-4" }),
        text: async () => "",
      })) as unknown as typeof fetch;

      await expect(
        sendThroughGrant({
          token: "ya29.token",
          from: "owner@house-a.example",
          to: "a@b.example",
          subject: "Rota",
          text: "See you at six.",
          fetchImpl,
          ...extra,
        }),
      ).rejects.toThrow(`Refusing to write the ${headerName} header`);
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );
});

// ===========================================================================
// Small pieces, pinned
// ===========================================================================

describe("the small rules", () => {
  it("compares addresses case- and whitespace-insensitively", () => {
    expect(sameAddress(" Fikri@FikriTarim.com ", "fikri@fikritarim.com")).toBe(
      true,
    );
    expect(sameAddress("a@b.com", "a@c.com")).toBe(false);
  });

  it("declares a template's merge fields from its own text, in order, once each", () => {
    expect(
      mergeFieldsIn(
        "Son fiyat {{last_price}} ve {{vendor}} — {{last_price}}",
        "{{vendor}} için",
      ),
    ).toEqual([{ key: "vendor" }, { key: "last_price" }]);
  });

  it("keeps the undo window equal to the AI reply path's, which it was copied from", () => {
    // Asserted against the AI path's OWN constant, not against a literal.
    // Written as a literal until 2026-09-04, which made this test a tautology:
    // `AUTO_SEND_UNDO_MS` was private, so the two could drift apart and this
    // would still have passed. The founder's decision was "the AI reply path's
    // shape", and the shape includes the duration.
    expect(HOUSE_LETTER_UNDO_MS).toBe(AUTO_SEND_UNDO_MS);
    // And it is still two minutes, so a drift shows up as a failure in BOTH
    // directions rather than as two windows quietly moving together.
    expect(HOUSE_LETTER_UNDO_MS).toBe(2 * 60 * 1000);
  });
});

// ===========================================================================
// 2026-09-04 — the sending grant exists, so a letter can actually leave
// ===========================================================================

describe("the gmail_send grant, end to end", () => {
  const QUEUED_ROW = {
    id: "letter-9",
    restaurant_id: HOUSE,
    provider_id: PROVIDER,
    message_text: "Merhaba, teslimatı konuşabilir miyiz?",
    scheduled_send_at: "2026-09-04T09:00:00.000Z",
    email_headers: {
      subject: "Standing order",
      to: "fikri@fikritarim.com",
      written_by: PERSON,
    },
  };

  function dispatcher(
    connections: Record<string, unknown>[],
    fetchImpl: unknown,
  ) {
    const { rec, db } = build({
      procurement_conversations: [QUEUED_ROW],
      integration_oauth_connections: connections,
    });
    const sender = new HouseSenderService(db, configWith({}));
    (globalThis as unknown as { fetch: unknown }).fetch = fetchImpl;
    return { rec, svc: new HouseLettersService(db, sender, OAUTH_OK, ...PASSING_GATES) };
  }

  const realFetch = globalThis.fetch;
  afterEach(() => {
    (globalThis as unknown as { fetch: unknown }).fetch = realFetch;
  });

  it("sends the due letter through Gmail and records the id Google returned", async () => {
    const calls: Array<[string, RequestInit]> = [];
    const { rec, svc } = dispatcher(
      [GRANT_WITH_SEND],
      async (url: string, init: RequestInit) => {
        calls.push([url, init]);
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: "18f0c0ffee" }),
          text: async () => "",
        };
      },
    );

    const result = await svc.dispatchDue(Date.parse("2026-09-04T10:00:00Z"));
    expect(result).toMatchObject({ considered: 1, sent: 1, failed: 0 });

    // The request really was Gmail's send endpoint, on the granting mailbox.
    const [url, init] = calls[0];
    expect(url).toBe(
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    );
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer ya29.token",
    );

    // A valid RFC 822 message carrying the HOUSE's subject and body and the
    // VENDOR's address — not a template, not the deployment's mailbox.
    const decoded = Buffer.from(
      JSON.parse(String(init.body)).raw as string,
      "base64url",
    ).toString("utf8");
    expect(decoded).toContain("From: siparis@lokantamudavim.com");
    expect(decoded).toContain("To: fikri@fikritarim.com");
    expect(decoded).toContain("Subject: Standing order");
    expect(decoded).toContain('Content-Type: text/plain; charset="UTF-8"');
    // The body is base64 under its UTF-8 charset since ADR 0172.
    expect(
      Buffer.from(decoded.split("\r\n\r\n")[1], "base64").toString("utf8"),
    ).toBe("Merhaba, teslimatı konuşabilir miyiz?");
    // Headers end, body begins: a bare CRLFCRLF, once.
    expect(decoded.split("\r\n\r\n").length).toBe(2);
    expect(decoded).not.toContain("notifications@mudavym.com");

    // The id Google returned is written onto the letter's own row, so the book
    // can be reconciled against the mailbox rather than trusted.
    const sentUpdate = rec.updates.find((u) => u.status === LETTER_STATUS.SENT);
    expect(sentUpdate).toBeDefined();
    expect(sentUpdate!.gmail_message_id).toBe("18f0c0ffee");
    // Our own Message-ID left in the letter and is kept on its row, so a
    // delivery notice about it finds it (r109 mail-gap g1).
    const sentId = /^Message-ID: (<mudavym-[0-9a-f-]{36}@wineops\.ai>)\r$/m.exec(decoded)?.[1];
    expect(sentId).toBeDefined();
    expect(sentUpdate!.message_id).toBe(sentId);
    expect(sentUpdate!.delivery_status).toBe("sent");
    expect(sentUpdate!.scheduled_send_at).toBeNull();
  });

  it("records a Gmail refusal in words, and never as sent", async () => {
    const { rec, svc } = dispatcher([GRANT_WITH_SEND], async () => ({
      ok: false,
      status: 429,
      json: async () => null,
      text: async () => "User-rate limit exceeded",
    }));

    const result = await svc.dispatchDue(Date.parse("2026-09-04T10:00:00Z"));
    expect(result).toMatchObject({ sent: 0, failed: 1 });

    expect(rec.updates.some((u) => u.status === LETTER_STATUS.SENT)).toBe(
      false,
    );
    const failed = rec.updates.find((u) => u.status === LETTER_STATUS.FAILED);
    expect(failed).toBeDefined();
    const said = String(
      (failed!.constraint_flags as Record<string, unknown>)
        .house_letter_failure,
    );
    // In words, with Google's own status and Google's own sentence in it.
    expect(said).toContain("Google refused the send (429)");
    expect(said).toContain("User-rate limit exceeded");
    // And it is not left QUEUED, which would retry it forever.
    expect(failed!.scheduled_send_at).toBeNull();
  });

  it("still refuses when the house has cut itself off from the grant", async () => {
    const forbidding = {
      getAccessToken: jest
        .fn()
        .mockRejectedValue(
          new ForbiddenException("This house has stopped using that grant."),
        ),
    } as unknown as IntegrationsOauthService;

    const { rec, db } = build({
      procurement_conversations: [QUEUED_ROW],
      integration_oauth_connections: [GRANT_WITH_SEND],
    });
    const sender = new HouseSenderService(db, configWith({}));
    const sent = jest.fn();
    (globalThis as unknown as { fetch: unknown }).fetch = sent;

    const svc = new HouseLettersService(db, sender, forbidding, ...PASSING_GATES);
    const result = await svc.dispatchDue(Date.parse("2026-09-04T10:00:00Z"));

    expect(result).toMatchObject({ sent: 0, failed: 1 });
    // Nothing reached Google at all: the house's switch is upstream of the send.
    expect(sent).not.toHaveBeenCalled();
    const failed = rec.updates.find((u) => u.status === LETTER_STATUS.FAILED);
    expect(
      String(
        (failed!.constraint_flags as Record<string, unknown>)
          .house_letter_failure,
      ),
    ).toContain("stopped using that grant");
  });

  it("omits From, rather than sending a blank one, when the address was never read", async () => {
    // What a real `gmail_send` grant looks like: the send scope, and no
    // openid/email, so `fetchAccountEmail` recorded nothing.
    const sendOnly = {
      ...GRANT_WITH_SEND,
      account_email: null,
      scopes: [GMAIL_SEND_SCOPE],
    };
    const calls: RequestInit[] = [];
    const { svc } = dispatcher(
      [sendOnly],
      async (_url: string, init: RequestInit) => {
        calls.push(init);
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: "x" }),
          text: async () => "",
        };
      },
    );

    await svc.dispatchDue(Date.parse("2026-09-04T10:00:00Z"));
    const decoded = Buffer.from(
      JSON.parse(String(calls[0].body)).raw as string,
      "base64url",
    ).toString("utf8");
    expect(decoded).not.toMatch(/^From:/m);
    expect(decoded.startsWith("To: fikri@fikritarim.com")).toBe(true);
  });

  it("names whose mailbox it is even when there is no address to name", async () => {
    const { db } = build({
      integration_oauth_connections: [
        { ...GRANT_WITH_SEND, account_email: null, scopes: [GMAIL_SEND_SCOPE] },
      ],
    });
    const sender = new HouseSenderService(db, configWith({}));
    const identity = await sender.resolve(HOUSE, PERSON);

    expect(identity.kind).toBe("house_mailbox");
    expect(identity.sendable).toBe(true);
    expect(identity.ceremony).toBe("undo");
    expect(identity.address).toBeNull();
    // Never a blank and never an invented address.
    expect(identity.words).toContain("the Google mailbox you consented with");
    expect(identity.words).toContain("was not recorded");
    expect(identity.words).not.toContain("undefined");
    expect(identity.words).not.toContain("null");
  });

  it("points a house with no sender at the consent that now exists", async () => {
    const { db } = build({ integration_oauth_connections: [] });
    const sender = new HouseSenderService(db, configWith({}));
    const identity = await sender.resolve(HOUSE, PERSON);

    expect(identity.kind).toBe("none");
    // The old sentence — "there is no integration that asks for it" — became
    // false the moment gmail_send was declared. This asserts it stays false.
    expect(identity.missing.join(" ")).not.toContain(
      "no integration that asks for it",
    );
    expect(identity.missing.join(" ")).toContain(GMAIL_SEND_DEFINITION.label);
    expect(identity.words).toContain(GMAIL_SEND_DEFINITION.label);
  });
});

/**
 * ADR 0161. `dispatchDue` used to answer an unreadable queue with
 * `{ considered: 0, sent: 0, failed: 0, skipped: 0 }` — byte for byte what it
 * answers when nothing is due — so the cron recorded `error: null` and
 * `GET /communications/letters/sender` said "the dispatcher ran, nothing to send" through a
 * database outage. The two cases below are the same call with one difference:
 * whether the read failed.
 */
describe("a queue that cannot be read is not a quiet minute", () => {
  const NOW = Date.parse("2026-09-04T10:00:00Z");

  function cronOver(rows: Parameters<typeof build>[0]) {
    const { db } = build(rows);
    const sender = new HouseSenderService(db, configWith({}));
    const svc = new HouseLettersService(db, sender, OAUTH_OK);
    return { svc, cron: new HouseLettersCron(svc) };
  }

  it("throws, naming the read, when the queue read fails", async () => {
    const { svc } = cronOver({
      procurement_conversations: { error: { message: "connection refused" } },
    });
    await expect(svc.dispatchDue(NOW)).rejects.toThrow(
      /could not read the queue: connection refused/,
    );
  });

  it("records the failure on the cron's lastRun, never as error: null", async () => {
    const { cron } = cronOver({
      procurement_conversations: { error: { message: "connection refused" } },
    });
    await cron.run();
    const last = cron.lastRun();
    expect(last).not.toBeNull();
    expect(last?.error).toMatch(/could not read the queue: connection refused/);
  });

  it("still records a genuinely empty queue as a completed run with error: null", async () => {
    const { svc, cron } = cronOver({ procurement_conversations: [] });
    await expect(svc.dispatchDue(NOW)).resolves.toEqual({
      considered: 0,
      sent: 0,
      failed: 0,
      skipped: 0,
      rewaited: 0,
    });
    await cron.run();
    expect(cron.lastRun()).toMatchObject({ considered: 0, error: null });
  });
});
