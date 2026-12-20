/**
 * Choosing the next move (ADR 0440). No model runs here.
 *
 * The rules are tried from the top and the first that fits decides, so the
 * same reading and the same facts always give the same plan.
 */
import type { ManagerNote } from "./manager-wording";
import type { Reading, ReadItem, Topic } from "./reading";

export type Move = "accept" | "counter" | "clarify" | "escalate";

export interface PlanFacts {
  orderedQty: number;
  targetPrice: number | null;
  /** The vendor's bottle price for our quantity, else their first price. */
  vendorPrice: number | null;
  /** The number really is in the email (or may be in an attachment). */
  vendorPriceSeen: boolean;
  vendorQty: number | null;
  orderCurrency: string | null;
  vendorCurrency: string | null;
  /** What this house paid or was quoted before, per bottle. */
  pastPrice: { median: number; count: number } | null;
}

export interface Plan {
  rule: string;
  move: Move;
  goal: string;
  because: string;
  /** Up to 3 things the letter must do. */
  say: string[];
  /** What only the manager can settle. Up to 2. */
  needsYou: string[];
  /** Up to 4 things that are not certain. */
  notSure: string[];
}

/** The letter never does these, whatever the plan is. */
export const NEVER_SAY = [
  "promise to buy",
  "give payment or bank details",
  "state a number that is not in the thread or the order",
] as const;

const PAST_MIN = 3;
/** A price this far over the usual one is worth pushing back on. */
const PAST_MARGIN = 1.05;
const EPS = 0.001;

const has = (items: ReadItem[], act: ReadItem["act"], about?: Topic[]) =>
  items.some((i) => i.act === act && (!about || about.includes(i.about)));

function notSureOf(reading: Reading, f: PlanFacts): string[] {
  const out: string[] = [];
  const short = (q: string) => (q.length > 60 ? `${q.slice(0, 57)}...` : q);
  for (const i of reading.items) {
    const about = `"${short(i.quote)}"`;
    if (i.mixed) out.push(`${about} reads as a yes with a "not" in it.`);
    else if (i.seen === "attachment")
      out.push(
        `${about} is not in the email text. It may be in the attachment.`,
      );
    else if (i.act === "asks") continue;
    else if (i.sure === "soft")
      out.push(`${about} is not firm: "${i.words[0]}".`);
    else if (i.sure === "conditional")
      out.push(`${about} depends on something: "${i.words[0]}".`);
    else if (i.vagueWhen) out.push(`${about} gives no date.`);
  }
  if (f.vendorPrice != null && !f.vendorPriceSeen)
    out.unshift("The price we read is not written in the email.");
  if (reading.notFound > 0)
    out.push(
      `${reading.notFound} phrase${reading.notFound > 1 ? "s" : ""} could not be found in the email, so ${reading.notFound > 1 ? "they were" : "it was"} not used.`,
    );
  return out.slice(0, 4);
}

export function decidePlan(
  reading: Reading,
  f: PlanFacts,
  note?: ManagerNote | null,
): Plan {
  const items = reading.items;
  const notSure = notSureOf(reading, f);
  const plan = (
    rule: string,
    move: Move,
    goal: string,
    because: string,
    say: string[],
    needsYou: string[] = [],
  ): Plan => ({
    rule,
    move,
    goal,
    because,
    say: say.slice(0, 3),
    needsYou: needsYou.slice(0, 2),
    notSure,
  });
  const money = (n: number) =>
    `${n.toFixed(2)}${f.orderCurrency ? ` ${f.orderCurrency}` : ""}`;

  // 1-2. Things a person must see first. A manager's note does not lift these.
  if (has(items, "changes", ["payment"]))
    return plan(
      "payment_changed",
      "escalate",
      "Keep the money safe",
      "They are changing how we pay. That is a common way to steal money.",
      ["Say we will come back to them", "Do not repeat any payment details"],
      ["Call them on a number you already have and check"],
    );
  if (has(items, "complains"))
    return plan(
      "complaint",
      "escalate",
      "Look after the relationship",
      "They are unhappy about something.",
      ["Thank them for saying so", "Say the manager will reply in person"],
      ["Decide how to answer the complaint"],
    );

  // 3. The manager already said what to do.
  if (note?.move)
    return plan(
      "manager_note",
      note.move,
      "Do what you asked",
      `You wrote "${note.matched[0]}".`,
      note.say,
    );

  // 4. Nothing could be read.
  if (!items.length && f.vendorPrice == null)
    return plan(
      "nothing_read",
      "clarify",
      "Understand them",
      "No clear offer, question or answer was found in the email.",
      ["Ask them to say their price, quantity and date"],
    );

  // 5-6. They said no.
  if (has(items, "refuses", ["stock", "wine", "quantity", "delivery"]))
    return plan(
      "cannot_supply",
      "clarify",
      "Find another way",
      "They cannot supply what we asked for.",
      ["Ask when it will be possible", "Ask what they have instead"],
      ["Decide whether to wait or change the wine"],
    );
  const overTarget =
    f.vendorPrice != null &&
    f.targetPrice != null &&
    f.vendorPrice > f.targetPrice + EPS;
  if (has(items, "refuses", ["price"]) && (overTarget || f.vendorPrice == null))
    return plan(
      "price_refused",
      "escalate",
      "Let you choose",
      "They will not move on the price.",
      ["Thank them for being clear", "Say we will come back to them"],
      ["Pay their price, wait, or try another vendor"],
    );

  if (f.vendorPrice != null) {
    // 7-8. A price we cannot compare is not compared.
    if (!f.vendorPriceSeen)
      return plan(
        "price_not_written",
        "clarify",
        "Get the price in writing",
        "The price we read is not written in their email.",
        ["Ask them to state the price per bottle"],
      );
    if (
      f.vendorCurrency &&
      f.orderCurrency &&
      f.vendorCurrency.toUpperCase() !== f.orderCurrency.toUpperCase()
    )
      return plan(
        "other_currency",
        "clarify",
        "Compare like with like",
        `Their price is in ${f.vendorCurrency.toUpperCase()} and our order is in ${f.orderCurrency.toUpperCase()}.`,
        [`Ask for the price in ${f.orderCurrency.toUpperCase()}`],
      );
    // 9. Too expensive.
    if (overTarget)
      return plan(
        "above_target",
        "counter",
        "Bring the price down",
        `${money(f.vendorPrice)} is above our target of ${money(f.targetPrice!)}.`,
        [
          `Ask for ${money(f.targetPrice!)} per bottle`,
          "Give one short reason",
        ],
      );
    // 10. A price that is not firm yet.
    const loose = items.find(
      (i) =>
        (i.about === "price" || i.about === "quantity") &&
        i.act !== "asks" &&
        (i.sure !== "firm" || i.mixed),
    );
    if (loose)
      return plan(
        "not_firm",
        "clarify",
        "Get a firm answer",
        loose.mixed
          ? 'Their yes has a "not" in it.'
          : loose.sure === "conditional"
            ? `Their offer depends on something: "${loose.words[0]}".`
            : `Their offer is not firm: "${loose.words[0]}".`,
        ["Ask them to confirm the price, quantity and any condition"],
      );
    // 11. Another quantity.
    if (f.vendorQty != null && f.orderedQty > 0 && f.vendorQty !== f.orderedQty)
      return plan(
        "other_quantity",
        "clarify",
        "Keep our quantity",
        `They offer ${f.vendorQty} bottles and we asked for ${f.orderedQty}.`,
        [
          `Ask for the price for ${f.orderedQty} bottles`,
          "Say we will check the larger size",
        ],
        [`Change the order to ${f.vendorQty} bottles, or keep ${f.orderedQty}`],
      );
    // 12. Good price.
    if (f.targetPrice != null)
      return plan(
        "at_target",
        "accept",
        "Move towards closing",
        `${money(f.vendorPrice)} is within our target of ${money(f.targetPrice)}.`,
        ["Say the price works for us", "Say the manager will confirm"],
        ["Approve the order"],
      );
    // 13-14. No target: use what this house paid before.
    if (f.pastPrice && f.pastPrice.count >= PAST_MIN) {
      const p = f.pastPrice;
      return f.vendorPrice > p.median * PAST_MARGIN
        ? plan(
            "above_usual",
            "counter",
            "Bring the price down",
            `${money(f.vendorPrice)} is above the ${money(p.median)} this house usually sees (${p.count} past prices).`,
            [`Ask for ${money(p.median)} per bottle`, "Give one short reason"],
          )
        : plan(
            "usual_price",
            "accept",
            "Move towards closing",
            `${money(f.vendorPrice)} is in line with the ${money(p.median)} this house usually sees (${p.count} past prices).`,
            ["Say the price works for us", "Say the manager will confirm"],
            ["Approve the order"],
          );
    }
    return plan(
      "no_yardstick",
      "escalate",
      "Let you choose",
      "There is no target price and too few past prices to judge this one.",
      ["Thank them for the price", "Say we will come back to them"],
      ["Say what price you want to pay"],
    );
  }

  // 15. A clear yes with no price in it: they are confirming our order.
  if (
    items.some(
      (i) =>
        (i.act === "agrees" || i.act === "promises") &&
        i.sure === "firm" &&
        !i.mixed,
    )
  )
    return plan(
      "confirmed",
      "accept",
      "Keep the order moving",
      "They agreed and changed nothing.",
      ["Thank them", "Repeat what they confirmed"],
      ["Check it matches the order"],
    );
  // 16-17.
  if (has(items, "asks"))
    return plan(
      "question",
      "clarify",
      "Answer them",
      "They asked us something.",
      ["Answer what the order already answers", "Say we will check the rest"],
      ["Answer anything the order does not say"],
    );
  return plan(
    "more_needed",
    "clarify",
    "Get a firm answer",
    "They wrote, but gave no price and no clear yes or no.",
    ["Ask for the price, quantity and delivery date"],
  );
}
