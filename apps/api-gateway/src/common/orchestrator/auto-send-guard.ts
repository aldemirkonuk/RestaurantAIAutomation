/**
 * Holds an AI-written vendor message for a manager when it reads like a promise
 * to buy or carries payment details (ADR 0438).
 *
 * This ADDS to the phrase list in commitment-patterns.ts. It never replaces it,
 * and it only ever turns "send itself" into "wait for approval". Do not call it
 * from a place that refuses outright (approved phone orders, quote requests, a
 * manager's own letter): there a false alarm would block real work.
 *
 * Canonical source. services/agent-orchestrator/core/auto_send_guard.py is
 * GENERATED from the pattern table below:
 *
 *     python3 scripts/sync_auto_send_guard.py
 *
 * The small amount of logic exists in both languages. Both test suites run the
 * same cases (auto-send-guard.cases.json), so a difference fails the build.
 *
 * Patterns run on `plain()` text: lower case, no accents, single spaces. Keep
 * them valid JSON strings with no lookbehind and no named groups.
 */
import { containsCommitmentLanguage } from "./commitment-patterns";

export const AUTO_SEND_GUARD_SOURCES = {
  // Says outright that this is not an order.
  notAPromise: [
    "\\bno(t|thing)? (a|an|any|yet|placing|commit|committing|obligation|order)",
    "without (any )?(obligation|commitment)",
    "can't promise",
    "(no|aucun) (commitment|engagement)",
    "\\b(pass on|rather not|won't be|will not be|cancel|not going|hold off|need to think|only comparing|comparing only|just (checking|asking|comparing))",
    "not be (taking|ordering)",
    "n'est pas une commande",
    "uniquement",
    "pour comparer",
    "ne rien expedier",
    "nessun ordine",
    "rinunci",
    "solo per",
    "solo para",
    "no (prometo|vamos a|es un pedido)",
    "nur (angebot|anfrage|zur)",
    "unverbindlich",
    "noch nichts",
    "nichts liefern",
    "lassen wir",
    "keine bestellung",
    "siparis degil",
    "sadece",
    "almayaca",
    "iptal",
    "karar vermedi",
    "emin olmak",
    "degildir",
  ],
  // Talks about an order that already happened.
  aboutThePast: [
    "\\b(received|last (delivery|order|tuesday|week|month)|previously|missing|credit note|resend|statement for|still on its way|was great)",
    "\\b(manquait|mancava|faltaba|fehlte|eksik|gecen (hafta|ay)|lieferung vom|sur la commande|reclam)",
  ],
  // ...unless it also promises to pay for it.
  stillOwed: ["\\b(settle|pay|bill)\\b"],
  // Asks for something.
  asking: [
    "\\?",
    "\\b(quote|price list|let me know|sample|would you|could you|do you|can you|interested)\\b",
    "\\b(pouvez|pourriez|devis uniquement|potrebbe|podrian|konnten sie|teklif|misiniz|musunuz)",
  ],
  // The whole message is one question.
  onlyAQuestion: ["^[^.!]*\\?$"],
  // Agrees, orders or promises to pay. One line per language.
  agreeing: [
    "\\b(deal|we're in\\b|agree to|we agree|guarantee|firm order|confirm(ed)? (the|our|that|\\d)|consider (it|this)|go with|go ahead|book (us|it|the)|reserve and|sign (it|the)|we('ll| will) (pay|take|settle|buy|have|go)|we('re| are) (buying|taking)|we accept|(bill|charge|invoice) (us|our|it|the)|just invoice|add to our account|would like to (proceed|order)|let's (do|go|proceed|book)|place the order|sending payment|send (it|them) (along|with|over)|put us down|ship (it|them)|works for us|deliver (tomorrow|the))",
    "\\b(nous acceptons|nous confirmons|bon de commande|on (prend|regle|valide)|nous prenons|c'est bon pour nous|de nous livrer|sur notre compte|paiement a|vous pouvez planifier|allez-y)",
    "\\b(accettiamo|confermiamo|ordine d'acquisto|andiamo avanti|firmiamo|pagheremo|prendiamo|addebitare|paghiamo|procediamo)",
    "\\b(aceptamos|confirmamos|nos (llevamos|quedamos)|envienos|a nuestra cuenta|pagamos|mandame|corre de nuestra|liquidamos|adelante con)",
    "\\b(wir (akzeptieren|nehmen|zahlen|bestellen|bestatigen)|nehmen wir|abgemacht|bitte liefern|liefern sie uns|auf rechnung|rechnung wie|bestellung aufgeben|ubernehmen wir|schickt sie los)",
    "(aliyoruz|onayla(nmis|diq|yoruz|ndi)|kabul ed|siparisimiz|siparisi onay|cekebilirsiniz|odemeyi|bizim,|devam edelim|gonderin|oduyoruz|odeyecegiz|alalim|alacagiz|yazin\\b)",
  ],
  // A quantity with a unit. With no question around it, that is an order.
  amount: [
    "\\b\\d+([.,]\\d+)?\\s?(x|kg|lb|lbs|l|cases?|bottles?|kegs?|boxes|dozen|portions|kisten|fasser|caisses|futs|cajas|latte|dozzine|kasa|koli|sise|teneke|adet)\\b",
  ],
  // A run of 13 to 19 digits, which may be a card.
  longNumber: ["(^|[^a-z0-9_+])(\\d(?:[ -]?\\d){12,18})(?![a-z0-9_])"],
  // Words before a long number that make it a product or parcel number.
  productNumber: ["\\b(ean|upc|gtin|barcode|sku|tracking|takip)\\b"],
  // An IBAN, with or without spaces.
  iban: [
    "\\b(?!ref|inv|lot)[a-z]{2}\\d{2}(?: ?[a-z0-9]{4}){3,7}(?: ?[a-z0-9]{1,4})?\\b",
  ],
  // An IBAN has digits after its bank code.
  ibanBody: ["\\b[a-z]{2}\\d{2} ?[a-z0-9]{4} ?[a-z0-9]{4} ?\\d"],
  // UPS parcel numbers look like an IBAN.
  parcel: ["\\b1z"],
  // US social security number, then labelled account numbers, then passwords.
  paymentDetail: [
    "\\b\\d{3}[- ]\\d{2}[- ]\\d{4}\\b",
    "\\b(iban|routing|aba|sort code|ach|cvv|ssn|sin|social security|tax (number|id)|vergi (no|numarasi)|steuernummer|account number|acct|kontonummer|hesap no)\\b[^.]{0,25}\\d{3}",
    "\\b(password|passwort|parola|sifre|mot de passe|contrasena|pin|pw|passcode|login)\\b[^.]{0,30}(:| is |=)\\s*\\S+",
  ],
} as const;

type Rule = keyof typeof AUTO_SEND_GUARD_SOURCES;

const COMPILED = Object.fromEntries(
  Object.entries(AUTO_SEND_GUARD_SOURCES).map(([rule, sources]) => [
    rule,
    new RegExp(sources.join("|")),
  ]),
) as Record<Rule, RegExp>;

const has = (rule: Rule, text: string): boolean => COMPILED[rule].test(text);

/** The same words in one spelling, so a curly quote or an accent changes nothing. */
export function plain(text: string): string {
  return text
    .replace(/\u2019/g, "'")
    .replace(/\u201d/g, '"')
    .replace(/\u0131/g, "i")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u00df/g, "ss")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when the message seems to order, accept or promise to pay. */
export function readsLikeAPromise(message: string): boolean {
  const text = plain(message);
  if (has("notAPromise", text)) return false;
  if (has("aboutThePast", text) && !has("stillOwed", text)) return false;
  if (has("agreeing", text)) return !has("onlyAQuestion", text);
  return has("amount", text) && !has("asking", text);
}

/** The check digit every payment card carries. */
function isCardNumber(digits: string): boolean {
  if (!/^[3-6]/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

/** True when the message carries a card, a bank account, an ID number or a password. */
export function hasPaymentDetails(message: string): boolean {
  const text = plain(message);
  const numbers = new RegExp(AUTO_SEND_GUARD_SOURCES.longNumber[0], "g");
  for (const m of text.matchAll(numbers)) {
    const digits = m[2].replace(/[ -]/g, "");
    const start = (m.index ?? 0) + m[1].length;
    // A card may be followed by its expiry date, so shorter readings count too.
    const card = [digits.length, 16, 15].some(
      (n) => digits.length >= n && isCardNumber(digits.slice(0, n)),
    );
    if (
      card &&
      !has("productNumber", text.slice(Math.max(0, start - 30), start))
    )
      return true;
  }
  if (has("iban", text) && has("ibanBody", text) && !has("parcel", text))
    return true;
  return has("paymentDetail", text);
}

export type AutoSendHold = "commitment_language" | "payment_details";

/** Why this message must wait for a manager. Empty when neither check objects. */
export function autoSendHolds(message: string): AutoSendHold[] {
  const holds: AutoSendHold[] = [];
  if (containsCommitmentLanguage(message) || readsLikeAPromise(message))
    holds.push("commitment_language");
  if (hasPaymentDetails(message)) holds.push("payment_details");
  return holds;
}
