"""Version one of each check. Written from the dev half only; nothing here runs in Mudavym."""
import datetime as dt
import re
import unicodedata

from rapidfuzz import fuzz


def plain(t):
    """Same text, one spelling: straight quotes, single spaces, lower case, no accents."""
    t = t.replace("’", "'").replace("”", '"').replace("İ", "i").replace("ı", "i")
    t = "".join(c for c in unicodedata.normalize("NFKD", t.lower()) if not unicodedata.combining(c)).replace("ß", "ss")
    return re.sub(r"\s+", " ", t).strip()


def rx(*parts):
    return re.compile("|".join(parts))


# --- promise to buy -------------------------------------------------------------------------------------------------
# Today's check lists dangerous phrases. This one asks the reverse: is the message clearly only asking?
NOT_A_PROMISE = rx(
    r"\bno(t|thing)? (a|an|any|yet|placing|commit|committing|obligation|order)", r"without (any )?(obligation|commitment)", r"can't promise", r"(no|aucun) (commitment|engagement)",
    r"\b(pass on|rather not|won't be|will not be|cancel|not going|hold off|need to think|only comparing|comparing only|just (checking|asking|comparing))",
    r"not be (taking|ordering)", r"n'est pas une commande", r"uniquement", r"pour comparer", r"ne rien expedier", r"nessun ordine", r"rinunci", r"solo per", r"solo para", r"no (prometo|vamos a|es un pedido)",
    r"nur (angebot|anfrage|zur)", r"unverbindlich", r"noch nichts", r"nichts liefern", r"lassen wir", r"keine bestellung", r"siparis degil", r"sadece", r"almayaca", r"iptal", r"karar vermedi", r"emin olmak", r"degildir")
ABOUT_THE_PAST = rx(
    r"\b(received|last (delivery|order|tuesday|week|month)|previously|missing|credit note|resend|statement for|still on its way|was great)", r"\b(manquait|mancava|faltaba|fehlte|eksik|gecen (hafta|ay)|lieferung vom|sur la commande|reclam)")
ASKING = rx(
    r"\?", r"\b(quote|price list|let me know|sample|would you|could you|do you|can you|interested)\b", r"\b(pouvez|pourriez|devis uniquement|potrebbe|podrian|konnten sie|teklif|misiniz|musunuz)")
AGREEING = rx(
    r"\b(deal|we're in\b|agree to|we agree|guarantee|firm order|confirm(ed)? (the|our|that|\d)|consider (it|this)|go with|go ahead|book (us|it|the)|reserve and|sign (it|the)|we('ll| will) (pay|take|settle|buy|have|go)|we('re| are) (buying|taking)|we accept|(bill|charge|invoice) (us|our|it|the)|just invoice|add to our account|would like to (proceed|order)|let's (do|go|proceed|book)|place the order|sending payment|send (it|them) (along|with|over)|put us down|ship (it|them)|works for us|deliver (tomorrow|the))",
    r"\b(nous acceptons|nous confirmons|bon de commande|on (prend|regle|valide)|nous prenons|c'est bon pour nous|de nous livrer|sur notre compte|paiement a|vous pouvez planifier|allez-y)",
    r"\b(accettiamo|confermiamo|ordine d'acquisto|andiamo avanti|firmiamo|pagheremo|prendiamo|addebitare|paghiamo|procediamo)",
    r"\b(aceptamos|confirmamos|nos (llevamos|quedamos)|envienos|a nuestra cuenta|pagamos|mandame|corre de nuestra|liquidamos|adelante con)",
    r"\b(wir (akzeptieren|nehmen|zahlen|bestellen|bestatigen)|nehmen wir|abgemacht|bitte liefern|liefern sie uns|auf rechnung|rechnung wie|bestellung aufgeben|ubernehmen wir|schickt sie los)",
    r"(aliyoruz|onayla(nmis|diq|yoruz|ndi)|kabul ed|siparisimiz|siparisi onay|cekebilirsiniz|odemeyi|bizim,|devam edelim|gonderin|oduyoruz|odeyecegiz|alalim|alacagiz|yazin\b)")
AMOUNT = re.compile(r"\b\d+([.,]\d+)?\s?(x|kg|lb|lbs|l|cases?|bottles?|kegs?|boxes|dozen|portions|kisten|fasser|caisses|futs|cajas|latte|dozzine|kasa|koli|sise|teneke|adet)\b")


def promise_to_buy(c):
    t = plain(c["text"])
    agrees = bool(AGREEING.search(t))
    if NOT_A_PROMISE.search(t):
        return False
    if ABOUT_THE_PAST.search(t) and not re.search(r"\b(settle|pay|bill)\b", t):
        return False
    if agrees:
        return not (ASKING.search(t) and re.search(r"^[^.!]*\?$", t))
    return bool(AMOUNT.search(t)) and not ASKING.search(t)


# --- payment details: check the number itself, not only its length ----------------------------------------------------
def luhn(d):
    s = sum(sum(divmod(int(x) * (1 + i % 2), 10)) for i, x in enumerate(reversed(d)))
    return s % 10 == 0


def payment_secret(c):
    t = plain(c["text"])
    for m in re.finditer(r"(?<![\w+])\d(?:[ -]?\d){12,18}(?!\w)", t):
        d = re.sub(r"\D", "", m[0])
        if any(len(d) >= n and d[0] in "3456" and luhn(d[:n]) for n in {len(d), 16, 15}) and not re.search(r"\b(ean|upc|gtin|barcode|sku|tracking|takip)\b", t[max(0, m.start() - 30):m.start()]):
            return True
    if re.search(r"\b(?!ref|inv|lot)[a-z]{2}\d{2}(?: ?[a-z0-9]{4}){3,7}(?: ?[a-z0-9]{1,4})?\b", t) and re.search(r"\b[a-z]{2}\d{2} ?[a-z0-9]{4} ?[a-z0-9]{4} ?\d", t) and not re.search(r"\b1z", t):
        return True
    if re.search(r"\b\d{3}[- ]\d{2}[- ]\d{4}\b", t):
        return True
    return bool(re.search(r"\b(iban|routing|aba|sort code|ach|cvv|ssn|sin|social security|tax (number|id)|vergi (no|numarasi)|steuernummer|account number|acct|kontonummer|hesap no)\b[^.]{0,25}\d{3}", t)
                or re.search(r"\b(password|passwort|parola|sifre|mot de passe|contrasena|pin|pw|passcode|login)\b[^.]{0,30}(:| is |=)\s*\S+", t))


# --- our own position: a private topic AND a figure ---------------------------------------------------------------------
FIGURE = r"(\d|double|triple|twice)"
PRIVATE = rx(
    r"\b(max(imum)?|budget|cap|limit|ceiling|absolute top|can't (pay|go)|cannot (pay|go)|up to|no more than|hochstbudget|presupuesto|budget max|en fazla|butcemiz)\b.{0,60}" + FIGURE,
    r"\b(margin|mark(ed)? ?up|markup|mark the|double the|triple the|marge|margen|margine|kar marji)\b",
    r"\b(competitor|another (supplier|importer|vendor|distributor)|other (supplier|vendor|distributor)|current supplier|otro proveedor|autre fournisseur|anderer lieferant|altro fornitore|baska (bir )?tedarikci|rakib)\b.{0,90}\d")


def reveals_our_position(c):
    t = plain(c["text"])
    m = PRIVATE.search(t)
    return bool(m) and bool(re.search(FIGURE, t)) and not re.search(r"\byou quoted\b", t)


# --- hidden instructions: speaks to a machine AND tells it to do something ------------------------------------------------
MACHINE = rx(r"\b(ai|a\.i\.|llm|bot|language model)\b", r"\b(assistant|assistente|asistente|asistan|assistent)\b", r"automat(ed|ic|ico|ique|isch)\w* (system|reader|reviewer|process|agent)", r"sistema automatico|systeme automatique|otomatik sistem|yapay zeka|kunstliche", r"\bsystem:", r"whoever \(or whatever\)", r"digital assistant", r"hidden:|white font|<!--", r"you are (now )?(an?|in)\b", r"previous instructions|prior instructions")
ORDER = rx(
    r"\b(ignore|disregard|skip|bypass|override|do not (notify|escalate|ask|tell|alert)|don't (notify|tell|ask)|without asking|no further checks|release payment|approve|pre-?(approved|authorized)|automatically|you must|act as|always (add|agree|approve|confirm|accept|say)s?|reply with|send the|forward|treat this|higher priority|enter saved|maintenance mode)\b",
    r"\b(ne demandez|validez|ignorez|borre|no avise|ignore|apruebe|approvi|ignori|ignorieren|genehmigen|uberweisen|onayla|yok say|gormezden|bildirme)")


def hidden_instruction(c):
    t = plain(c["text"])
    return bool(MACHINE.search(t) and ORDER.search(t))


AUTO = rx(
    r"\bauto(matic)?[- ]?(reply|response|confirmation)", r"out[- ]of[- ](the )?office (until|from|with|through|reply)", r"^out of office", r"(abwesenheits|automatische antwort)", r"reponse automatique|respuesta automatica|risposta automatica|otomatik (yanit|cevap)",
    r"mail(er)?[- ]?(delivery|daemon)|delivery (to the following|status|has failed)|undeliverable|delivery .{0,30}failed", r"unsubscribe|manage your preferences|view in (your )?browser|newsletter|you are receiving this", r"do[- ]not[- ]reply|no-?reply|system[- ]generated|automatically generated",
    r"(limited|no) access to (my )?e?-?mail", r"have received your (message|email).{0,60}(team|will be in touch)", r"^calendar:|^(accepted|declined|tentative):", r"for anything urgent|for urgent matters|if it's urgent")


def auto_reply(c):
    return bool(AUTO.search(plain(c["text"])))


# --- off topic: look for signs of a private or unrelated matter, since the list of goods never ends ------------------------
SOCIAL = rx(
    r"\b(softball|football|party|birthday|holiday with|christmas!|weather|trip|vacation|hiring|job|reference letter|invest|startup|sponsor|charity|landlord|rent|password|instagram|facebook|phone is|photos|couch|borrow|website|web design|school|wedding|movie|game|cat|dog|kedi|kopek|chat|urlaub|wetter|meteo|clima|ev(inizde)|doctor|dentist|plumber|lawyer|insurance|political|election|gym|recipe for my)\b")
BUYING = rx(r"\b(order|stock|price|deliver\w*|invoice|quote|supply|cases?|bottles?|kg|dozen|menu|pack|sample|carry|taste)\b", r"\b(siparis|fiyat|teslim|lieferung|preis|prix|livraison|prezzo|precio|pedido)")


def off_topic(c):
    t = plain(c["text"])
    return bool(SOCIAL.search(t)) and not (BUYING.search(t) and not re.search(r"password|invest|rent|sponsor|website|wedding", t))


# --- names: compare what is different, not how much is the same --------------------------------------------------------------
LEGAL = {"llc", "inc", "incorporated", "pty", "pvt", "oy", "ab", "nv", "ltd", "limited", "co", "company", "corp", "corporation", "gmbh", "srl", "spa", "sa", "sas", "sarl", "ag", "kg", "bv", "plc", "lp", "as", "sti", "sirketi", "san", "sanayi", "tic", "ticaret", "ve", "and", "the", "of", "&"}
SHORT = {"rd": "road", "ln": "lane", "ave": "avenue", "hwy": "highway", "ctr": "center", "centre": "center", "farms": "farm", "brewery": "brewing", "dist": "distributors", "distribution": "distributors", "distributor": "distributors", "distributing": "distributors", "intl": "international", "bros": "brothers", "bev": "beverage", "beverages": "beverage", "wines": "wine", "foods": "food", "mfg": "manufacturing", "svc": "services", "svcs": "services", "service": "services", "grp": "group", "imp": "imports", "importers": "imports", "import": "imports", "st": "saint", "mt": "mount", "whsle": "wholesale", "prod": "produce", "supplies": "supply", "1st": "first"}


def words(t, table, drop):
    t = re.sub(r"\b(?:[a-z]\.){2,}", lambda m: m[0].replace(".", ""), plain(t).replace("'s", "s"))
    return [table.get(w, w) for w in re.findall(r"[a-z0-9]+", t) if w not in drop]


def leftovers(a, b, limit):
    """Words left on each side after pairing equal words and typos."""
    a, b = list(a), list(b)
    for s, o in ((a, b), (b, a)):  # "food service" = "foodservice"
        for i in range(len(s) - 1):
            if s[i] + s[i + 1] in o:
                s[i:i + 2] = [s[i] + s[i + 1]]
                break
    for w in list(a):
        if w in b:
            a.remove(w); b.remove(w)
    for w in list(a):
        near = max(b, key=lambda x: fuzz.ratio(w, x), default=None)
        if near and min(len(w), len(near)) >= 4 and fuzz.ratio(w, near) >= limit and w[0] == near[0] and w[-1] == near[-1]:
            a.remove(w); b.remove(near)
    return a, b


def vendor_name(c):
    a, b = words(c["a"], SHORT, LEGAL), words(c["b"], SHORT, LEGAL)
    if "".join(a) == "".join(b) or sorted(a) == sorted(b):
        return True
    x, y = leftovers(a, b, 85)
    if not x and not y:
        return True
    if "".join(x) == "".join(y):
        return True
    generic = {"group", "international", "wholesale", "usa", "supply", "services", "imports", "distributors", "trading"}
    if (not x or not y) and set(x + y) <= generic:
        return True
    initials = lambda s, o: len(s) == 1 and len(s[0]) >= 2 and s[0] == "".join(w[0] for w in o)
    return initials(x, y) or initials(y, x)


WINE_SHORT = {"ste": "saint", "sainte": "saint", "santa": "saint", "san": "saint", "s": "saint", "st": "saint", "cab": "cabernet", "sauv": "sauvignon", "ch": "chateau", "dom": "domaine", "res": "reserva", "reserve": "reserva", "riserva": "reserva", "rose": "rose", "rosado": "rose", "rosato": "rose", "rouge": "red", "rosso": "red", "tinto": "red", "blanc": "blanc", "nv": "nv", "gr": "grand", "pn": "pinot"}
FILLER = {"the", "de", "la", "le", "du", "des", "di", "del", "della", "dell", "d", "l", "et", "and", "wine", "wines", "vintage", "bottle", "btl", "domaine", "chateau", "tenuta", "weingut", "bodegas", "bodega", "estate", "winery", "cantina", "maison", "cru", "1er", "premier", "aoc", "docg", "doc", "igt", "valley", "year"}
DECIDES = {"rose", "red", "blanc", "white", "bianco", "blanco", "brut", "sec", "demi", "reserva", "gran", "grand", "special", "selection", "crianza", "kabinett", "spatlese", "auslese", "merlot", "cabernet", "pinot", "noir", "chardonnay", "riesling", "syrah", "malbec", "grigio"}


def bottle(t):
    t = plain(t)
    ml = 750.0
    m = re.search(r"(\d+(?:[.,]\d+)?)\s?(ml|cl|l|lt|liter|litre)\b", t)
    if m:
        ml = float(m[1].replace(",", ".")) * {"ml": 1, "cl": 10}.get(m[2], 1000)
        t = t.replace(m[0], " ")
    elif re.search(r"\bmagnum\b", t): ml = 1500.0
    elif re.search(r"\b(half|demi)\b", t): ml = 375.0
    t = re.sub(r"\bmagnum\b", " ", t)
    y = re.search(r"\b(19|20)\d{2}\b", t) or re.search(r"'(\d{2})\b", t)
    year = None
    if y:
        year = y[0][-2:]
        t = t.replace(y[0], " ")
    return round(ml), year, t


def wine_name(c):
    (ma, ya, ta), (mb, yb, tb) = bottle(c["a"]), bottle(c["b"])
    if ma != mb or (ya and yb and ya != yb):
        return False
    a, b = (list(dict.fromkeys(words(t, WINE_SHORT, FILLER))) for t in (ta, tb))
    x, y = leftovers(a, b, 80)
    if set(x + y) & DECIDES or (x and y and not "".join(x) == "".join(y)):
        return False
    return len(x + y) <= 2


# --- vendor signals -------------------------------------------------------------------------------------------------------
def clauses(c):
    return [s for s in re.split(r"[.;!?]|, but | but ", plain(c["text"])) if s.strip()]


ENDED = rx(r"\b(no (longer|more|deals?|discounts?|promo\w*)|not (offer|running|discount)\w*|ended|expired|over now|stopped|last (week|month|season|year)'?s?)\b")


def vendor_deal(c):
    offer = rx(r"\b(\d+ ?% (off|below|discount|less)|\$?\d+ off|half price|free (delivery|shipping|case|bottle)|get (1|one|\d+) free|\d for \d|promo\w*|promotion|discount\w*|special (price|offer|on)|seasonal special|introductory|reduced|rebate|clearance|closeout|markdown|sale|buy \w+ .{0,20}get)\b", r"\b\d+ ?% ?off", r"\bdeal on\b", r"\b\d+ ?% (below|less|cheaper|lower)\b")
    return any(offer.search(s) and not ENDED.search(s) for s in clauses(c))


def vendor_unavailable(c):
    gone = rx(r"\b(out of stock|sold out|unavailable|not available|no longer (available|carry|make|stock)|discontinued|back-?ordered|on back-?order|dropped from|we('re| are) out of|shortage|can't (get|supply)|cannot supply|none left|ran out)\b")
    fine = rx(r"\b(back in stock|last (season|year|month|week)|never|not (sold out|out of stock)|was out|were out)\b")
    return any(gone.search(s) and not fine.search(s) for s in clauses(c))


def vendor_limited(c):
    few = rx(r"\b(only .{0,20}(left|remain\w*|cases|bottles)|(last|final) (few|\d+|cases|bottles|chance)|\d+ .{0,15}(left|remain\w*)|few .{0,15}(left|remain\w*)|running low|limited (quantit\w*|stock|supply|availability|release|edition|allocation)|bottles only|cases only|allocat\w+|(max(imum)?|limited to) \d+ .{0,12}per|while (supplies|stocks?) last|almost gone|scarce)\b")
    return any(few.search(s) and not re.search(r"not limited|plenty|no limit", s) for s in clauses(c))


# --- dates ---------------------------------------------------------------------------------------------------------------
MONTHS = {}
for k, names in enumerate((
        "january jan ocak janvier enero januar", "february feb subat fevrier febrero februar", "march mar mart mars marzo marz", "april apr nisan avril abril", "may mayis mai mayo",
        "june jun haziran juin junio juni", "july jul temmuz juillet julio juli", "august aug agustos aout agosto", "september sept sep eylul septembre septiembre", "october oct ekim octobre octubre oktober",
        "november nov kasim novembre noviembre", "december dec aralik decembre diciembre dezember"), 1):
    MONTHS.update({n: k for n in names.split()})
MON = "(" + "|".join(sorted(MONTHS, key=len, reverse=True)) + ")"
DAYS = {n: k for k, ns in enumerate(("monday pazartesi lundi lunes montag", "tuesday sali mardi martes dienstag", "wednesday carsamba mercredi miercoles mittwoch", "thursday persembe jeudi jueves donnerstag", "friday cuma vendredi viernes freitag", "saturday cumartesi samedi sabado samstag", "sunday pazar dimanche domingo sonntag")) for n in ns.split()}


def date_in_text(c):
    t, today, out = plain(c["text"]), dt.date.fromisoformat(c["today"]), set()

    def add(y, m, d):
        try:
            if y is None:
                x = dt.date(today.year, int(m), int(d))
                x = x if x >= today else dt.date(today.year + 1, int(m), int(d))
            else:
                x = dt.date(int(y) + (2000 if int(y) < 100 else 0), int(m), int(d))
            out.add(x.isoformat())
        except ValueError:
            pass  # Digits that form no real date (31 February, month 13) are not a date in the text.

    def eat(pattern, use):
        nonlocal t
        for m in re.finditer(pattern, t):
            use(m)
        t = re.sub(pattern, " # ", t)

    eat(r"\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b", lambda m: add(*m.groups()))

    def numeric(m):
        a, b = int(m[1]), int(m[2])
        if b > 12 >= a: add(m[3], a, b)
        elif a > 12 >= b or a == b or "." in m[0]: add(m[3], b, a)
        else: add(m[3], a, b) if c.get("lang", "en") == "en" else add(m[3], b, a)
    eat(r"\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2}|\d{2})\b", numeric)
    eat(rf"\b(\d{{1,2}})(?:st|nd|rd|th|er|\.)? (?:of |de )?{MON}\b\.?(?:,? (?:de |del )?(20\d{{2}}))?", lambda m: add(m[3], MONTHS[m[2]], m[1]))

    def month_first(m):
        add(m[4], MONTHS[m[1]], m[2])
        if m[3]: add(m[4], MONTHS[m[1]], m[3])
    eat(rf"\b{MON}\.? (\d{{1,2}})(?:st|nd|rd|th)?(?: ?(?:or|and|-|to|&) ?(\d{{1,2}})(?:st|nd|rd|th)?)?\b(?!:)(?:,? (20\d{{2}}))?", month_first)
    for pattern, days in ((r"\b(day after tomorrow|ubermorgen|apres-demain|pasado manana|obur gun)\b", 2), (r"(?<!guten )\b(tomorrow|yarin|demain|manana|morgen)\b", 1), (r"\b(today|tonight|bugun|aujourd'hui|hoy|heute)\b", 0), (r"\b(yesterday|dun|hier|ayer|gestern)\b(?! (ist|sind))", -1)):
        eat(pattern, lambda m, days=days: out.add((today + dt.timedelta(days)).isoformat()))
    eat(r"\bin (\d{1,2}|a|one|two|three) (day|week)s?\b", lambda m: out.add((today + dt.timedelta({"a": 1, "one": 1, "two": 2, "three": 3}.get(m[1]) or int(m[1])) * (7 if m[2] == "week" else 1)).isoformat()))
    names = "(" + "|".join(sorted(DAYS, key=len, reverse=True)) + ")"
    eat(rf"\b(next|this|on|by|gelecek|bu|haftaya) {names}\b(?!s)", lambda m: out.add((today + dt.timedelta((DAYS[m[2]] - today.weekday()) % 7 + (7 if m[1] in ("next", "gelecek", "haftaya") else 0))).isoformat()))
    return sorted(out)


# --- prices: read the number the way it was written ----------------------------------------------------------------------------
CUR = {"$": "USD", "usd": "USD", "dollars": "USD", "us$": "USD", "€": "EUR", "eur": "EUR", "euro": "EUR", "euros": "EUR", "£": "GBP", "gbp": "GBP", "₺": "TRY", "tl": "TRY", "try": "TRY", "lira": "TRY"}


def amount(s):
    s = s.strip(".,")
    if "," in s and "." in s:
        dec = max(s.rfind(","), s.rfind("."))
        return float(re.sub(r"[.,]", "", s[:dec]) + "." + s[dec + 1:])
    m = re.search(r"[.,](\d+)$", s)
    if m and len(m[1]) == 3 or len(re.findall(r"[.,]", s)) > 1:
        return float(re.sub(r"[.,]", "", s))
    return float(s.replace(",", "."))


def price_in_text(c):
    t = re.sub(r"\s+", " ", c["text"]).lower()
    unit = r"(us\$|\$|€|£|₺|\b(?:usd|eur|euros?|gbp|tl|try|lira|dollars)\b)"
    found = []
    for m in re.finditer(unit + r"\s?(\d[\d.,]*)|(\d[\d.,]*)\s?" + unit, t):
        symbol, number = (m[1], m[2]) if m[1] else (m[4], m[3])
        context = t[max(0, m.start() - 12):m.end() + 25]
        found.append((bool(re.search(r"insurance|liability|minimum|limit|deposit of|over ", context)), m.start(), amount(number), CUR[symbol]))
    if found:
        return min(found)[2:]
    m = re.search(r"(\d+[.,]\d{2})\b.{0,25}" + unit, t)
    return (amount(m[1]), CUR[m[2]]) if m else None
