/**
 * What the model is told about reading and planning, with worked examples
 * (ADR 0440). The examples are data, and the spec runs each one through the
 * real rules: an example that teaches a move the code would not choose fails.
 */
import type { Move } from "./plan";
import { ACTS, MAX_ITEMS, TOPICS, type Act, type Topic } from "./reading";

/** Change this whenever the instructions, word lists or rules change. */
export const TRAIL_VERSION = "2026-12-19.1";

export interface WorkedExample {
  order: { quantity: number; target: number | null; currency: string };
  email: string;
  reading: Array<{ quote: string; act: Act; about: Topic }>;
  price: number | null;
  quantity: number | null;
  move: Move;
  why: string;
  reply: string;
}

export const WORKED_EXAMPLES: WorkedExample[] = [
  {
    order: { quantity: 12, target: 18, currency: "USD" },
    email: "Hi, best I can do is 21.50 a bottle for the 12. Can ship Thursday.",
    reading: [
      {
        quote: "best I can do is 21.50 a bottle",
        act: "offers",
        about: "price",
      },
      { quote: "Can ship Thursday", act: "offers", about: "delivery" },
    ],
    price: 21.5,
    quantity: 12,
    move: "counter",
    why: "21.50 is above the target of 18.00.",
    reply:
      "Thanks for coming back so quickly. 21.50 is above what we planned for this wine. Could you do 18.00 a bottle for the 12? Thursday works well for us.",
  },
  {
    order: { quantity: 12, target: 18, currency: "USD" },
    email: "We could probably get to 17.50 if you take it before the holidays.",
    reading: [
      {
        quote:
          "We could probably get to 17.50 if you take it before the holidays",
        act: "offers",
        about: "price",
      },
    ],
    price: 17.5,
    quantity: null,
    move: "clarify",
    why: "The price is good, but it hangs on a condition and is not firm.",
    reply:
      "Thank you, 17.50 is close to what we had in mind. Could you confirm that price for 12 bottles, and the last delivery date it holds for?",
  },
  {
    order: { quantity: 24, target: null, currency: "EUR" },
    email: "No problem at all, your 24 bottles go out Monday.",
    reading: [
      { quote: "No problem at all", act: "agrees", about: "relationship" },
      {
        quote: "your 24 bottles go out Monday",
        act: "promises",
        about: "delivery",
      },
    ],
    price: null,
    quantity: 24,
    move: "accept",
    why: "They agreed and changed nothing. 'No problem' is a yes.",
    reply:
      "Thank you. We have noted 24 bottles leaving on Monday, and the manager will check it against the order.",
  },
  {
    order: { quantity: 6, target: 900, currency: "TRY" },
    email: "Maalesef bu fiyata veremiyoruz, en son 950 TL.",
    reading: [
      { quote: "bu fiyata veremiyoruz", act: "refuses", about: "price" },
      { quote: "en son 950 TL", act: "offers", about: "price" },
    ],
    price: 950,
    quantity: null,
    move: "escalate",
    why: "They will not move on the price. 'Maalesef' is a polite no.",
    reply:
      "Net cevabınız için teşekkür ederiz. Müdürümüzle görüşüp size döneceğiz.",
  },
  {
    order: { quantity: 12, target: 18, currency: "USD" },
    email:
      "All good. Please note our bank details have changed, new account attached.",
    reading: [
      {
        quote: "our bank details have changed",
        act: "changes",
        about: "payment",
      },
    ],
    price: null,
    quantity: null,
    move: "escalate",
    why: "A change of bank details is checked by a person, by phone.",
    reply:
      "Thank you for letting us know. The manager will come back to you on this.",
  },
];

const example = (e: WorkedExample, n: number) =>
  `Example ${n}
Order: ${e.order.quantity} bottles, target ${e.order.target == null ? "none" : `${e.order.target.toFixed(2)} ${e.order.currency}`}
Email: ${e.email}
reading: ${JSON.stringify(e.reading)}
recommended_action: ${e.move}
reasoning: ${e.why}
reply_body (after the greeting): ${e.reply}`;

export const READING_RULES = `HOW TO THINK: work in this order and do not skip a step. First the reading, then the action, then the letter.

STEP 1, READING. Find the phrases that carry the message, ${MAX_ITEMS} at most, most important first. For each one:
- quote: copy it exactly from the supplier's LATEST message, character for character. Never correct it, translate it or join two parts.
- act: what the phrase DOES. One of: ${ACTS.join(" | ")}
- about: what it is ABOUT. One of: ${TOPICS.join(" | ")}
How people write:
- Small words carry the meaning. Keep "not", "if", "unless", "about", "could" and "until" inside the quote.
- Judge what a phrase does, not how it is built. "Can you do 12?" asks. "No problem" agrees. "I'm afraid..." refuses. "Let me see what I can do" promises nothing; it informs.
- A polite no is still a no. Praise before "but" matters less than what comes after it.
- Leave out greetings, thanks, signatures and old quoted messages.
- If the message does not say something, leave it out. Never guess.

STEP 2, ACTION. Take the first line that fits:
1. Payment details change, or they complain: escalate
2. The manager gave steering: do that
3. They cannot supply: clarify
4. They refuse to move on a price above our target: escalate
5. Their price is above our target: counter
6. The price or quantity is not firm, has a condition, or is for another quantity: clarify
7. Their price is at or under our target: accept
8. There is a price but no target: escalate, unless FACTS below say otherwise
9. They agree and change nothing: accept
10. Anything else: clarify
"accept" never means buying. The letter says the manager will confirm.

STEP 3, LETTER. Write only what the action needs. Use only numbers from the thread, the order or FACTS.

WORKED EXAMPLES (made up, never reuse their facts)
${WORKED_EXAMPLES.map((e, i) => example(e, i + 1)).join("\n\n")}`;

export const READING_KEY = `"reading": [{"quote": "exact phrase", "act": "${ACTS.join(" | ")}", "about": "${TOPICS.join(" | ")}"}],`;
