import { WORKED_EXAMPLES } from "./instructions";
import {
  GLOSSARY,
  learnHouseVoice,
  readManagerNote,
  voiceLines,
} from "./manager-wording";
import { decidePlan, type PlanFacts } from "./plan";
import {
  numbersIn,
  priceIsWritten,
  readLetter,
  sureOf,
  type Reading,
} from "./reading";
import { shopPrices, termsNameSerper } from "./web-price";

const facts = (o: Partial<PlanFacts> = {}): PlanFacts => ({
  orderedQty: 12,
  targetPrice: 18,
  vendorPrice: null,
  vendorPriceSeen: true,
  vendorQty: null,
  orderCurrency: "USD",
  vendorCurrency: null,
  pastPrice: null,
  ...o,
});
const read = (text: string, act: string, about: string): Reading =>
  readLetter([{ quote: text, act, about }], text, false)!;

describe("reading: small words decide how sure they are", () => {
  it.each([
    ["18.50 a bottle", "offers", "firm"],
    ["We could do 18.50", "offers", "soft"],
    ["around 18.50", "offers", "soft"],
    ["18.50 if you take 5 cases", "offers", "conditional"],
    ["18.50 unless the rate moves", "offers", "conditional"],
    ["yaklaşık 900 TL", "offers", "soft"],
    ["EN AZ 10 kasa", "offers", "conditional"],
    // Politeness and set phrases are not doubt.
    ["Could you send the order form?", "asks", "firm"],
    ["No problem, call me if you have any questions", "agrees", "firm"],
    ["Delivery on 5 May", "promises", "firm"],
    ["it may arrive Friday", "promises", "soft"],
    // A word inside another word does not count.
    ["the Notifier 2019, 18.50", "offers", "firm"],
  ])("%s (%s) is %s", (q, act, sure) => {
    expect(sureOf(q, act as any).sure).toBe(sure);
  });

  it("never takes a yes with a not in it as a yes", () => {
    expect(sureOf("yes but not at that price", "agrees").mixed).toBe(true);
    expect(sureOf("no problem", "agrees").mixed).toBe(false);
  });

  it("drops a phrase that is not in the email, and says so", () => {
    const r = readLetter(
      [{ quote: "we accept", act: "agrees", about: "price" }],
      "We will think about it.",
      false,
    )!;
    expect(r).toEqual({ items: [], notFound: 1 });
    expect(decidePlan(r, facts()).notSure[0]).toMatch(/could not be found/);
  });

  it("keeps it, marked, when it may be in an attachment", () => {
    const r = readLetter(
      [{ quote: "Total 222.00", act: "informs", about: "price" }],
      "See attached.",
      true,
    )!;
    expect(r.items[0].seen).toBe("attachment");
  });

  it("ignores words outside the two lists, and a missing reading is null", () => {
    expect(
      readLetter([{ quote: "hi", act: "orders", about: "price" }], "hi", false)!
        .items,
    ).toEqual([]);
    expect(readLetter(undefined, "hi", false)).toBeNull();
  });

  it("finds a price written either way, alone or per case", () => {
    expect(numbersIn("1.200,50").has(1200.5)).toBe(true);
    expect(priceIsWritten(1200.5, "1.200,50 TL")).toBe(true);
    expect(priceIsWritten(18.5, "222.00 a case of 12")).toBe(true);
    expect(priceIsWritten(18.5, "19.50 a bottle")).toBe(false);
  });
});

describe("plan: same reading, same plan", () => {
  const offer = (text: string, o: Partial<PlanFacts>) =>
    decidePlan(read(text, "offers", "price"), facts(o));

  // The "change the reason" test: one fact moves, the plan moves with it.
  it.each([
    ["17.50 a bottle", { vendorPrice: 17.5 }, "at_target", "accept"],
    ["18.50 a bottle", { vendorPrice: 18.5 }, "above_target", "counter"],
    [
      "17.50 if you take 10 cases",
      { vendorPrice: 17.5 },
      "not_firm",
      "clarify",
    ],
    [
      "17.50 a bottle",
      { vendorPrice: 17.5, vendorQty: 24 },
      "other_quantity",
      "clarify",
    ],
    [
      "17.50 a bottle",
      { vendorPrice: 17.5, vendorCurrency: "EUR" },
      "other_currency",
      "clarify",
    ],
    [
      "17.50 a bottle",
      { vendorPrice: 17.5, vendorPriceSeen: false },
      "price_not_written",
      "clarify",
    ],
    [
      "17.50 a bottle",
      { vendorPrice: 17.5, targetPrice: null },
      "no_yardstick",
      "escalate",
    ],
    [
      "17.50 a bottle",
      {
        vendorPrice: 17.5,
        targetPrice: null,
        pastPrice: { median: 15, count: 4 },
      },
      "above_usual",
      "counter",
    ],
    [
      "17.50 a bottle",
      {
        vendorPrice: 17.5,
        targetPrice: null,
        pastPrice: { median: 17, count: 4 },
      },
      "usual_price",
      "accept",
    ],
    [
      "17.50 a bottle",
      {
        vendorPrice: 17.5,
        targetPrice: null,
        pastPrice: { median: 15, count: 2 },
      },
      "no_yardstick",
      "escalate",
    ],
  ])("%s %j is %s", (text, o, rule, move) => {
    expect(offer(text, o as any)).toMatchObject({ rule, move });
  });

  // The "change something unimportant" test: chatter must not move the plan.
  it("does not change when only chatter is added or the order of phrases moves", () => {
    const email = "17.50 a bottle. Lovely weather here. Ships Friday.";
    const a = { quote: "17.50 a bottle", act: "offers", about: "price" };
    const b = { quote: "Ships Friday", act: "promises", about: "delivery" };
    const c = {
      quote: "Lovely weather here",
      act: "informs",
      about: "relationship",
    };
    const run = (raw: unknown[]) =>
      decidePlan(readLetter(raw, email, false)!, facts({ vendorPrice: 17.5 }));
    expect(run([a, b, c])).toEqual(run([a]));
    expect(run([c, b, a])).toEqual(run([a]));
  });

  it("puts a change of bank details above everything, even the manager's note", () => {
    const p = decidePlan(
      read("our bank details have changed", "changes", "payment"),
      facts({ vendorPrice: 10 }),
      readManagerNote("go ahead"),
    );
    expect(p).toMatchObject({ rule: "payment_changed", move: "escalate" });
  });

  it("stays inside its fixed counts", () => {
    const raw = Array.from({ length: 12 }, (_, i) => ({
      quote: `maybe ${i}`,
      act: "offers",
      about: "price",
    }));
    const r = readLetter(raw, raw.map((x) => x.quote).join(" "), false)!;
    expect(r.items).toHaveLength(6);
    const p = decidePlan(r, facts());
    expect(p.notSure.length).toBeLessThanOrEqual(4);
    expect(p.say.length).toBeLessThanOrEqual(3);
  });
});

describe("worked examples teach what the rules do", () => {
  it.each(WORKED_EXAMPLES.map((e) => [e.email, e] as const))("%s", (_t, e) => {
    const r = readLetter(e.reading, e.email, false)!;
    expect(r.notFound).toBe(0);
    expect(r.items).toHaveLength(e.reading.length);
    const p = decidePlan(
      r,
      facts({
        orderedQty: e.order.quantity,
        targetPrice: e.order.target,
        orderCurrency: e.order.currency,
        vendorPrice: e.price,
        vendorQty: e.quantity,
        vendorPriceSeen: e.price == null || priceIsWritten(e.price, e.email),
      }),
    );
    expect(p.move).toBe(e.move);
  });
});

describe("the manager's own words", () => {
  it.each([
    ["push back a bit", "counter"],
    ["too expensive!", "counter"],
    ["hold off for now", "escalate"],
    ["go ahead", "accept"],
    ["Pahalı, indirim iste", "counter"],
    ["make it warmer", null],
    ["don't push back", null],
    ["mention the tasting on Friday", null],
    // Two opposite orders: nobody guesses.
    ["go ahead but push back", null],
  ])("%s means %s", (note, move) => {
    expect(readManagerNote(note)!.move).toBe(move);
  });

  it("has no phrase with two meanings", () => {
    const all = GLOSSARY.flatMap((g) => g.phrases);
    expect(new Set(all).size).toBe(all.length);
  });

  const ai =
    "Dear Ali, I hope this email finds you well. We can take six. Best regards";
  const sent = (
    content: string,
    message_text: string | null = ai,
    ai_generated = true,
  ) => ({ content, message_text, ai_generated });

  it("learns only from letters a person wrote or changed", () => {
    expect(learnHouseVoice([sent(ai), sent(ai), sent(ai)])).toBeNull();
    const v = learnHouseVoice([
      sent("Hi Ali,\nWe're after six.\nCheers"),
      sent("Hi Ayşe,\nWe're fine with six.\nCheers,"),
      sent("Hi Can,\nThat's too much for us.\nThanks", null, false),
    ])!;
    expect(v).toMatchObject({
      letters: 3,
      edited: 2,
      greeting: "hi",
      signOff: "cheers",
      contractions: true,
    });
    expect(v.avoid).toContain("i hope this email");
    expect(voiceLines(v).join(" ")).toContain('Starts with "Hi"');
  });
});

describe("shop prices", () => {
  const row = (price: string, title = "Domaine Test Syrah 2019") => ({
    title,
    price,
    source: "Shop",
  });
  it("needs three results for the same wine, one bottle, in our currency", () => {
    const ok = [row("$20.00"), row("$22.00"), row("$1,030.00")];
    expect(
      shopPrices({ shopping: ok }, "Domaine Test Syrah 2019", "USD"),
    ).toMatchObject({ median: 22, count: 3 });
    expect(
      shopPrices(
        { shopping: [...ok.slice(1), row("$9", "Other Syrah 2019")] },
        "Domaine Test Syrah 2019",
        "USD",
      ),
    ).toBeNull();
    expect(
      shopPrices({ shopping: ok }, "Domaine Test Syrah 2019", "EUR"),
    ).toBeNull();
  });
  it("runs only on terms that name the provider", () => {
    expect(
      termsNameSerper({
        subprocessors: [{ host: "x.com, google.serper.dev" }],
      }),
    ).toBe(true);
    expect(
      termsNameSerper({ subprocessors: [{ host: "notserper.dev" }] }),
    ).toBe(false);
    expect(termsNameSerper(null)).toBe(false);
  });
});
