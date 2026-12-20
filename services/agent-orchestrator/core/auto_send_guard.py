"""GENERATED FILE: DO NOT EDIT BY HAND.

Holds an AI-written vendor message for a manager when it reads like a promise to
buy or carries payment details (ADR 0438). It adds to core/commitment_patterns.py
and only ever turns "send itself" into "wait for approval".

Source:     apps/api-gateway/src/common/orchestrator/auto-send-guard.ts
Regenerate: python3 scripts/sync_auto_send_guard.py
"""

import re
import unicodedata
from typing import Dict, List

from core.commitment_patterns import contains_commitment_language

SOURCES: Dict[str, List[str]] = {
    "notAPromise": [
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
    "aboutThePast": [
        "\\b(received|last (delivery|order|tuesday|week|month)|previously|missing|credit note|resend|statement for|still on its way|was great)",
        "\\b(manquait|mancava|faltaba|fehlte|eksik|gecen (hafta|ay)|lieferung vom|sur la commande|reclam)",
    ],
    "stillOwed": [
        "\\b(settle|pay|bill)\\b",
    ],
    "asking": [
        "\\?",
        "\\b(quote|price list|let me know|sample|would you|could you|do you|can you|interested)\\b",
        "\\b(pouvez|pourriez|devis uniquement|potrebbe|podrian|konnten sie|teklif|misiniz|musunuz)",
    ],
    "onlyAQuestion": [
        "^[^.!]*\\?$",
    ],
    "agreeing": [
        "\\b(deal|we're in\\b|agree to|we agree|guarantee|firm order|confirm(ed)? (the|our|that|\\d)|consider (it|this)|go with|go ahead|book (us|it|the)|reserve and|sign (it|the)|we('ll| will) (pay|take|settle|buy|have|go)|we('re| are) (buying|taking)|we accept|(bill|charge|invoice) (us|our|it|the)|just invoice|add to our account|would like to (proceed|order)|let's (do|go|proceed|book)|place the order|sending payment|send (it|them) (along|with|over)|put us down|ship (it|them)|works for us|deliver (tomorrow|the))",
        "\\b(nous acceptons|nous confirmons|bon de commande|on (prend|regle|valide)|nous prenons|c'est bon pour nous|de nous livrer|sur notre compte|paiement a|vous pouvez planifier|allez-y)",
        "\\b(accettiamo|confermiamo|ordine d'acquisto|andiamo avanti|firmiamo|pagheremo|prendiamo|addebitare|paghiamo|procediamo)",
        "\\b(aceptamos|confirmamos|nos (llevamos|quedamos)|envienos|a nuestra cuenta|pagamos|mandame|corre de nuestra|liquidamos|adelante con)",
        "\\b(wir (akzeptieren|nehmen|zahlen|bestellen|bestatigen)|nehmen wir|abgemacht|bitte liefern|liefern sie uns|auf rechnung|rechnung wie|bestellung aufgeben|ubernehmen wir|schickt sie los)",
        "(aliyoruz|onayla(nmis|diq|yoruz|ndi)|kabul ed|siparisimiz|siparisi onay|cekebilirsiniz|odemeyi|bizim,|devam edelim|gonderin|oduyoruz|odeyecegiz|alalim|alacagiz|yazin\\b)",
    ],
    "amount": [
        "\\b\\d+([.]\\d+)?\\s?(x|kg|lb|lbs|l|cases?|bottles?|kegs?|boxes|dozen|portions|kisten|fasser|caisses|futs|cajas|latte|dozzine|kasa|koli|sise|teneke|adet)\\b",
    ],
    "longNumber": [
        "(^|[^a-z0-9_+])(\\d(?:[ -]?\\d){12,18})(?![a-z0-9_])",
    ],
    "productNumber": [
        "\\b(ean|upc|gtin|barcode|sku|tracking|takip)\\b",
    ],
    "iban": [
        "\\b(?!ref|inv|lot)[a-z]{2}\\d{2}(?: ?[a-z0-9]{4}){3,7}(?: ?[a-z0-9]{1,4})?\\b",
    ],
    "ibanBody": [
        "\\b[a-z]{2}\\d{2} ?[a-z0-9]{4} ?[a-z0-9]{4} ?\\d",
    ],
    "parcel": [
        "\\b1z",
    ],
    "paymentDetail": [
        "\\b\\d{3}[- ]\\d{2}[- ]\\d{4}\\b",
        "\\b(iban|routing|aba|sort code|ach|cvv|ssn|sin|social security|tax (number|id)|vergi (no|numarasi)|steuernummer|account number|acct|kontonummer|hesap no)\\b[^.]{0,25}\\d{3}",
        "\\b(password|passwort|parola|sifre|mot de passe|contrasena|pin|pw|passcode|login)\\b[^.]{0,30}(:| is |=)\\s*\\S+",
    ],
}

# re.ASCII: "b", "d" and "w" classes mean the same here as in JavaScript.
_COMPILED = {rule: re.compile("|".join(p), re.ASCII) for rule, p in SOURCES.items()}

# Exactly the characters JavaScript counts as a space.
_SPACE = re.compile(
    "[\\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+",
    re.ASCII,
)


def _has(rule: str, text: str) -> bool:
    return _COMPILED[rule].search(text) is not None


def plain(text: str) -> str:
    """The same words in one spelling, so a curly quote or an accent changes nothing."""
    text = text.replace("\u2019", "'").replace("\u201d", '"').replace("\u0131", "i")
    text = unicodedata.normalize("NFKD", text.lower())
    text = re.sub("[\u0300-\u036f]", "", text).replace("\u00df", "ss")
    return _SPACE.sub(" ", text).strip(" ")


def reads_like_a_promise(message: str) -> bool:
    """True when the message seems to order, accept or promise to pay."""
    text = plain(message)
    if _has("notAPromise", text):
        return False
    if _has("aboutThePast", text) and not _has("stillOwed", text):
        return False
    if _has("agreeing", text):
        return not _has("onlyAQuestion", text)
    return _has("amount", text) and not _has("asking", text)


def _is_card_number(digits: str) -> bool:
    """The check digit every payment card carries."""
    if digits[0] not in "3456":
        return False
    total = 0
    for i, char in enumerate(reversed(digits)):
        total += sum(divmod(int(char) * (1 + i % 2), 10))
    return total % 10 == 0


def has_payment_details(message: str) -> bool:
    """True when the message carries a card, a bank account, an ID number or a password."""
    text = plain(message)
    for match in _COMPILED["longNumber"].finditer(text):
        digits = re.sub("[ -]", "", match[2])
        start = match.start(2)
        # A card may be followed by its expiry date, so shorter readings count too.
        card = any(
            len(digits) >= n and _is_card_number(digits[:n])
            for n in (len(digits), 16, 15)
        )
        if card and not _has("productNumber", text[max(0, start - 30) : start]):
            return True
    if _has("iban", text) and _has("ibanBody", text) and not _has("parcel", text):
        return True
    return _has("paymentDetail", text)


def auto_send_holds(message: str) -> List[str]:
    """Why this message must wait for a manager. Empty when neither check objects."""
    holds = []
    if contains_commitment_language(message) or reads_like_a_promise(message):
        holds.append("commitment_language")
    if has_payment_details(message):
        holds.append("payment_details")
    return holds
