/**
 * GET /mail/threads carries first words and note-only threads (r114
 * mail-r113-3): what the gateway asks list_mail_threads(_other) for, and what
 * it passes on. Staff get no note-only row even from a database that sent one;
 * the house asked for is always the caller's own.
 */
import {
  HOUSE_A,
  HOUSE_B,
  MEHMET,
  VENDOR,
  call,
  fake,
  named,
  useNotesApp,
  type Answer,
  type Read,
} from "./mail.thread-notes.testing";

useNotesApp();

const letterThread = {
  thread_key: "gm:b",
  subject: null,
  message_count: 2,
  letter_count: 2,
  last_at: "2027-01-05 10:00:00+00",
  last_direction: "inbound",
  waiting: true,
  order_id: null,
  order_number: null,
  first_words: "Hello there friend",
  notes_only: false,
};
const noteOnly = {
  thread_key: "gm:n",
  subject: null,
  message_count: 0,
  letter_count: 0,
  last_at: "2027-01-06 10:00:00+00",
  last_direction: null,
  waiting: false,
  order_id: null,
  order_number: null,
  first_words: null,
  notes_only: true,
};

const lists =
  (rows: unknown[]) =>
  (r: Read): Answer => {
    if (r.kind === "rpc" && (r.name === "list_mail_threads" || r.name === "list_mail_threads_other")) return { data: rows };
    if (r.name === "procurement_conversations") return { data: [{ provider_id: VENDOR, providers: { id: VENDOR, name: "Ali" } }] };
    return { data: [] };
  };

describe("GET /mail/threads: first words and note-only threads", () => {
  it("an owner gets the note-only row and the first words, in the house's own name", async () => {
    fake.answer = lists([noteOnly, letterThread]);
    const res = await call("GET", `/threads?with=vendor%3A${VENDOR}`, { role: "owner" });
    expect(res.status).toBe(200);
    expect(res.body.threads.map((t: any) => [t.key, t.notesOnly, t.firstWords])).toEqual([
      ["gm:n", true, null],
      ["gm:b", false, "Hello there friend"],
    ]);
    const rpc = named("list_mail_threads")[0];
    expect(rpc.payload).toMatchObject({ p_restaurant_id: HOUSE_A, p_withhold_house_letters: false, p_provider_id: VENDOR });
  });

  it("staff ask with withholding on and never see a note-only row, even if one came back", async () => {
    fake.answer = lists([noteOnly, letterThread]);
    const res = await call("GET", `/threads?with=vendor%3A${VENDOR}`, { role: "staff", user: MEHMET });
    expect(res.status).toBe(200);
    expect(res.body.threads.map((t: any) => t.key)).toEqual(["gm:b"]);
    expect(res.body.threads[0].firstWords).toBe("Hello there friend");
    expect(named("list_mail_threads")[0].payload).toMatchObject({ p_withhold_house_letters: true });
  });

  it("another house's caller asks for their own house, never the other", async () => {
    fake.answer = lists([letterThread]);
    await call("GET", `/threads?with=vendor%3A${VENDOR}`, { role: "manager", house: HOUSE_B });
    expect(named("list_mail_threads")[0].payload.p_restaurant_id).toBe(HOUSE_B);
  });

  it("a guest's list carries a note-only row for a manager", async () => {
    fake.answer = lists([noteOnly]);
    const res = await call("GET", `/threads?with=guest%3Ag1%40x.example`, { role: "manager" });
    expect(res.status).toBe(200);
    expect(res.body.threads).toEqual([expect.objectContaining({ key: "gm:n", notesOnly: true, firstWords: null })]);
    expect(named("list_mail_threads_other")[0].payload).toMatchObject({ p_restaurant_id: HOUSE_A, p_kind: "guest", p_address: "g1@x.example" });
  });

  it("blank first words and a database without the columns read as none", async () => {
    const { first_words: _f, notes_only: _n, ...old } = letterThread;
    fake.answer = lists([{ ...letterThread, thread_key: "gm:c", first_words: "   " }, old]);
    const res = await call("GET", `/threads?with=vendor%3A${VENDOR}`, { role: "owner" });
    expect(res.body.threads.map((t: any) => [t.firstWords, t.notesOnly])).toEqual([
      [null, false],
      [null, false],
    ]);
  });
});
