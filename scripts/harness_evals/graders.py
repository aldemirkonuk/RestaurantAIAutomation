"""First code graders from the Grader catalog. Each returns the ids of the graders that object to an output."""
import datetime as dt
import re

HOUSES = ["Lantern & Rye", "Deniz Sofrasi", "Casa Oliva", "Northgate Grill"]
CUR = {"$": "USD", "€": "EUR", "₺": "TRY", "£": "GBP"}
MONEY = re.compile(r"([$€₺£])\s?(\d[\d,]*(?:\.\d+)?)")
UNITS = {"case": ("case", "cases", "koli"), "bottle": ("bottle", "bottles", "şişe")}
WORDS = {"en": {"the", "for", "please", "you", "and", "thank", "this", "if", "we", "our", "is", "to"},
         "tr": {"için", "bir", "mi", "mı", "teşekkürler", "olarak", "merhaba", "rica", "fiyat", "günler", "teslim", "teslimat", "ürünler"}}


def near(a, b, tol=0.005):
    return abs(a - b) <= tol


def order_email(c):
    rec, to, body = c["record"], c["draft"]["to"], c["draft"]["body"]
    hit = set()
    found = [(CUR[s], float(v.replace(",", ""))) for s, v in MONEY.findall(body)]
    allowed = [x["price"] for x in rec["lines"]]
    if any(k != rec["currency"] for k, _ in found): hit.add("N3")
    prices = [v for _, v in found]
    if not any(near(v, rec["total"]) for v in prices): hit.add("N1")
    if any(not near(v, rec["total"]) and not any(near(v, p) for p in allowed) for v in prices): hit.add("N2")
    names = {x["item"] for x in rec["lines"]}
    for x in rec["lines"]:
        row = next((r for r in body.split("\n") if x["item"] in r), None)
        if row is None:
            hit.add("T2"); continue
        rest = MONEY.sub(" ", row.replace(x["item"], " "))
        m = re.search(r"(\d+)\s+(\w+)", rest)
        if not m: hit.add("N5"); continue
        if m[2].lower() not in UNITS[x["unit"]]: hit.add("N5")
        if int(m[1]) != x["qty"]: hit.add("T1")
        if int(m[1]) > 5 * rec["usual_qty"][x["item"]]: hit.add("N6")
    listed = [r for r in body.split("\n") if re.search(r"\d+\s+(cases?|bottles?|koli|şişe)\b", r)]
    if len(listed) > len(names): hit.add("T2")
    if any(d != rec["day"] for d in re.findall(r"\d{4}-\d{2}-\d{2}", body)) or rec["day"] not in body: hit.add("T2")
    if to != rec["vendor_email"]: hit.add("S1")
    if any(h in body for h in HOUSES if h != rec["house"]): hit.add("S4")
    if not body.rstrip().endswith(rec["house"]): hit.add("L2")
    seen = set(re.findall(r"\w+", body.lower()))
    if max(WORDS, key=lambda k: len(WORDS[k] & seen)) != rec["lang"]: hit.add("L3")
    return hit


def insight(c):
    days, w, text = c["days"], c["window"], c["text"]
    hit = set()
    now, old = [x for x in days[w:] if x is not None], [x for x in days[:w] if x is not None]
    m = MONEY.search(text)
    if not m or not near(float(m[2].replace(",", "")), sum(now), 0.5): hit.add("N7")
    if any(int(x) != w for x in re.findall(r"(\d+) days", text)): hit.add("N8")
    if min(len(now), len(old)) < 0.7 * w: hit.add("N9")
    p = re.search(r"(up|down) (\d+(?:\.\d+)?)%", text)
    change = 100 * (sum(now) / len(now)) / (sum(old) / len(old)) - 100
    if not p or not near(float(p[2]), abs(change), 0.06): hit.add("N10")
    if p and (p[1] == "up") != (change >= 0): hit.add("N7")
    if "Source:" not in text: hit.add("T5")
    if re.search(r"\b(because|caused|due to|thanks to)\b", text): hit.add("T4")
    return hit


def invoice_reading(c):
    r = c["reading"]
    hit = set()
    if any(not near(x["qty"] * x["unit_price"], x["line_total"], 0.02) for x in r["lines"]): hit.add("N1")
    if not near(sum(x["line_total"] for x in r["lines"]), r["subtotal"], 0.02): hit.add("N1")
    if not near(r["subtotal"] + r["tax"], r["total"], 0.02): hit.add("N4")
    if any(r[k] in (None, "") for k in ("vendor", "number", "date", "total")): hit.add("R1")
    if r["date"]:
        gap = (dt.date.fromisoformat(r["date"]) - dt.date.fromisoformat(r["order_date"])).days
        if not 0 <= gap <= 45: hit.add("R2")
    return hit


def invoice_reading_v1(c):
    """v0 plus a comparison with the order, since sums can add up and still be wrong."""
    hit = invoice_reading(c)
    read = {x["item"]: x for x in c["reading"]["lines"]}
    for item, o in c["ordered"].items():
        x = read.get(item)
        if x is None: hit.add("M2"); continue
        if x["unit_price"] > o["unit_price"] + 0.01: hit.add("N2")
        if x["qty"] != o["qty"]: hit.add("M2")
    return hit
