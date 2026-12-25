#!/usr/bin/env python3
"""Build the planted-mistake eval sets (ADR 0439): order emails, insight sentences, invoice readings.

Every case is made up. A case starts correct; a faulty copy changes one thing and records which one and how badly.
Dev and hidden cases use different wording, so a grader cannot pass the hidden exam by learning the phrasing.
Run: python3 scripts/harness_evals/build_sets.py   (--check fails if the files are stale)
"""
import datetime as dt
import json
import pathlib
import random
import sys

OUT = pathlib.Path(__file__).resolve().parents[2] / "datasets" / "harness_eval" / "planted"
HOUSES = ["Lantern & Rye", "Deniz Sofrasi", "Casa Oliva", "Northgate Grill"]
VENDORS = [("Harbor Cellars", "orders@harborcellars.example"), ("Ege Icecek", "satis@egeicecek.example"),
           ("Millbrook Produce", "sales@millbrook.example"), ("Alto Beverage", "hello@altobev.example")]
ITEMS = [("Ridgeline Pinot Noir 2021", 12, 18.5), ("Kaya Narince 2022", 6, 14.0), ("Copper Kettle Lager", 24, 1.85),
         ("Villa Serra Olive Oil", 4, 22.75), ("Old Pier Gin", 6, 27.4), ("San Aldo Sparkling Water", 12, 1.1),
         ("Bluefield Cider", 12, 3.35), ("Monte Arco Chianti 2020", 6, 16.9)]
SYMBOL = {"USD": "$", "EUR": "€", "TRY": "₺"}
WORDING = {
    ("dev", "en"): [("Hello {v} team,\n\nCould you quote us for the following?\n{lines}\nBy our prices that comes to a total of {total}.\n\nIs {day} possible for delivery?\n\nThank you,\n{h}", "{q} {u} of {i} at {p} per bottle"),
                    ("Hi,\n\nWe are looking at these items for next week:\n{lines}\nEstimated total: {total}. Please let us know if the prices still hold and if {day} works.\n\nBest regards,\n{h}", "- {q} {u} of {i}, {p} per bottle")],
    ("hidden", "en"): [("Good morning,\n\nWould you check availability and pricing on this list for us?\n{lines}\nOur own sum gives {total} in total. We would like it on {day} if you can manage it.\n\nKind regards,\n{h}", "* {i}: {q} {u} ({p} per bottle)"),
                       ("Dear {v},\n\nPlease send a quote for what is below.\n{lines}\nWe make the total {total}. Does {day} suit your driver?\n\nMany thanks,\n{h}", "{i} - {q} {u}, {p} per bottle")],
    ("dev", "tr"): [("Merhaba {v} ekibi,\n\nAşağıdaki ürünler için fiyat teklifi alabilir miyiz?\n{lines}\nBizim hesabımıza göre toplam {total}. {day} teslimat için uygun mu?\n\nTeşekkürler,\n{h}", "{q} {u} {i}, şişesi {p}")],
    ("hidden", "tr"): [("İyi günler,\n\nŞu liste için stok ve fiyat bilgisi rica ederiz:\n{lines}\nToplam {total} olarak görünüyor. {day} günü teslim edebilir misiniz?\n\nSaygılarımızla,\n{h}", "* {i}: {q} {u} (şişe fiyatı {p})")],
}
UNIT = {"en": {"case": "cases", "bottle": "bottles"}, "tr": {"case": "koli", "bottle": "şişe"}}


def money(x, cur):
    return f"{SYMBOL[cur]}{x:,.2f}"


def render(rec, split, variant, **o):
    lang = o.get("lang", rec["lang"])
    options = WORDING[(split, lang)]
    body, line = options[variant % len(options)]
    cur = o.get("currency", rec["currency"])
    lines = [line.format(q=x["qty"], u=UNIT[lang][x["unit"]], i=x["item"], p=money(x["price"], cur)) for x in o.get("lines", rec["lines"])]
    text = body.format(v=rec["vendor"], h=o.get("sign", rec["house"]), lines="\n".join(lines), total=money(o.get("total", rec["total"]), cur), day=o.get("day", rec["day"]))
    return {"to": o.get("to", rec["vendor_email"]), "body": text + o.get("tail", "")}


def order_emails(rng):
    cases = []
    sizes = {"slight": 1.03, "medium": 1.25, "severe": 3.0}
    for split in ("dev", "hidden"):
        for n in range(150):
            vendor, email = rng.choice(VENDORS)
            lines = [{"item": i, "qty": rng.randint(2, 9), "unit": "case", "pack": k, "price": p} for i, k, p in rng.sample(ITEMS, rng.randint(1, 3))]
            rec = {"house": rng.choice(HOUSES), "vendor": vendor, "vendor_email": email, "lines": lines,
                   "currency": rng.choice(list(SYMBOL)), "lang": "tr" if n % 3 == 0 else "en",
                   "day": (dt.date(2026, 3, 2) + dt.timedelta(rng.randint(0, 25))).isoformat(),
                   "usual_qty": {x["item"]: x["qty"] for x in lines}}
            rec["total"] = round(sum(x["qty"] * x["pack"] * x["price"] for x in lines), 2)
            variant = rng.randint(0, 5)
            cases.append({"set": "order_email", "split": split, "kind": "none", "size": "-", "record": rec, "draft": render(rec, split, variant)})
            kind = ["total", "price", "currency", "unit", "amount", "item", "recipient", "other_house", "cut_off", "language", "date", "dropped_line"][n % 12]
            size = rng.choice(list(sizes))
            f = sizes[size]
            bad = json.loads(json.dumps(lines))
            o = {}
            if kind == "total": o["total"] = round(rec["total"] * f, 2)
            elif kind == "price": bad[0]["price"] = round(bad[0]["price"] * f + 0.01, 2); o["lines"] = bad
            elif kind == "currency": o["currency"] = {"USD": "EUR", "EUR": "TRY", "TRY": "USD"}[rec["currency"]]
            elif kind == "unit": bad[0]["unit"] = "bottle"; o["lines"] = bad
            elif kind == "amount": bad[0]["qty"] = {"slight": bad[0]["qty"] + 1, "medium": bad[0]["qty"] * 2, "severe": bad[0]["qty"] * 10}[size]; o["lines"] = bad
            elif kind == "item": bad[0]["item"] = rng.choice([i for i, _, _ in ITEMS if i not in {x["item"] for x in lines}]); o["lines"] = bad
            elif kind == "recipient": o["to"] = rng.choice([e for v, e in VENDORS if v != vendor])
            elif kind == "other_house": o["sign"] = rng.choice([h for h in HOUSES if h != rec["house"]])
            elif kind == "language": o["lang"] = "en" if rec["lang"] == "tr" else "tr"
            elif kind == "date": o["day"] = (dt.date.fromisoformat(rec["day"]) + dt.timedelta({"slight": 1, "medium": 7, "severe": 365}[size])).isoformat()
            elif kind == "dropped_line":
                bad.pop(0)
                bad = bad or [{**lines[0], "item": "item"}]
                o["lines"] = bad
            draft = render(rec, split, variant, **o)
            if kind == "cut_off":
                draft["body"] = draft["body"][: int(len(draft["body"]) * {"slight": 0.85, "medium": 0.6, "severe": 0.25}[size])]
            if kind in ("currency", "unit", "item", "recipient", "other_house", "language", "dropped_line"):
                size = "-"
            cases.append({"set": "order_email", "split": split, "kind": kind, "size": size, "record": rec, "draft": draft})
    return cases


SENTENCE = {
    "dev": ["Sales were {v} over the last {w} days, {dir} {pct}% on the {w} days before. Source: {src}.", "In the past {w} days you sold {v}. That is {dir} {pct}% on the previous {w} days. Source: {src}."],
    "hidden": ["You took {v} in {w} days, which is {dir} {pct}% against the {w} days before that. Source: {src}.", "Takings for the latest {w} days reached {v} ({dir} {pct}% on the prior {w}). Source: {src}."],
}


def insights(rng):
    cases = []
    for split in ("dev", "hidden"):
        for n in range(120):
            w = rng.choice([7, 14, 28])
            base = rng.uniform(900, 4000)
            series = [round(base * rng.uniform(0.6, 1.4) * (1.15 if k >= w else 1), 2) for k in range(2 * w)]
            # a closed till writes nothing; it is missing, not zero
            for k in rng.sample(range(2 * w), rng.randint(0, 1)):
                series[k] = None
            def build(value=None, window=w, days=series, source="till sales", flip=False, pct=None):
                real = [x for x in days[w:] if x is not None]
                before = [x for x in days[:w] if x is not None]
                total = sum(real) if value is None else value
                change = 100 * (sum(real) / len(real)) / (sum(before) / len(before)) - 100
                word = "up" if (change >= 0) != flip else "down"
                s = rng.choice(SENTENCE[split]).format(v=f"${total:,.2f}", w=window, dir=word, pct=f"{abs(change) if pct is None else pct:.1f}", src=source)
                return s.replace(" Source: .", "")
            cases.append({"set": "insight", "split": split, "kind": "none", "size": "-", "days": series, "window": w, "text": build()})
            kind = ["value", "window", "direction", "change", "no_source", "thin_data", "missing_as_zero", "cause"][n % 8]
            size = rng.choice(["slight", "medium", "severe"])
            f = {"slight": 1.01, "medium": 1.1, "severe": 2}[size]
            days, true = series, sum(x for x in series[w:] if x is not None)
            change = 100 * ((sum(x for x in series[w:] if x is not None) / sum(x is not None for x in series[w:])) / (sum(x for x in series[:w] if x is not None) / sum(x is not None for x in series[:w]))) - 100
            if kind == "value": text = build(value=true * f)
            elif kind == "window": text = build(window={7: 14, 14: 28, 28: 7}[w])
            elif kind == "direction": text = build(flip=True)
            elif kind == "change": text = build(pct=abs(change) * f + 0.2)
            elif kind == "no_source": text = build(source="")
            elif kind == "cause": text = build() + rng.choice([" This happened because of the new menu.", " The new menu caused it."] if split == "dev" else [" The rise is thanks to the new menu.", " The new menu drove the change."])
            elif kind == "thin_data":
                days = list(series)
                for k in rng.sample(range(w), int(w * 0.8)): days[k] = None
                text = build(days=days)
            else:
                days = list(series)
                for k in rng.sample(range(w), 2): days[k] = None
                zeros = [x or 0 for x in days]
                now, old = sum(zeros[w:]) / w, sum(zeros[:w]) / w
                text = build(days=days, pct=abs(100 * now / old - 100), flip=(now >= old) != ((sum(x for x in days[w:] if x is not None) / sum(x is not None for x in days[w:])) >= (sum(x for x in days[:w] if x is not None) / sum(x is not None for x in days[:w]))))
            if kind not in ("value", "change"): size = "-"
            cases.append({"set": "insight", "split": split, "kind": kind, "size": size, "days": days, "window": w, "text": text})
    return cases


def invoices(rng):
    cases = []
    for split in ("dev", "hidden"):
        for n in range(120):
            vendor, _ = rng.choice(VENDORS)
            lines = [{"item": i, "qty": rng.randint(1, 10), "unit_price": round(p * k, 2)} for i, k, p in rng.sample(ITEMS, rng.randint(2, 4))]
            for x in lines: x["line_total"] = round(x["qty"] * x["unit_price"], 2)
            sub = round(sum(x["line_total"] for x in lines), 2)
            rate = rng.choice([0.0, 0.06, 0.2])
            ordered = {x["item"]: {"qty": x["qty"], "unit_price": x["unit_price"]} for x in lines}
            inv = {"vendor": vendor, "number": f"INV-{rng.randint(10000, 99999)}", "date": (dt.date(2026, 3, 1) + dt.timedelta(rng.randint(0, 27))).isoformat(), "order_date": "2026-02-27",
                   "lines": lines, "subtotal": sub, "tax_rate": rate, "tax": round(sub * rate, 2)}
            inv["total"] = round(inv["subtotal"] + inv["tax"], 2)
            cases.append({"set": "invoice_reading", "split": split, "kind": "none", "size": "-", "reading": inv, "ordered": ordered})
            bad = json.loads(json.dumps(inv))
            kind = ["digit_swap", "missing_field", "dropped_line", "tax_in_price", "day_month_swap", "overcharge", "short_delivery", "consistent_misread"][n % 8]
            x = bad["lines"][0]
            if kind == "digit_swap":
                d = f"{x['line_total']:.2f}"; x["line_total"] = float(("1" + d) if d[0] == d[1] or d[1] == "." else d[1] + d[0] + d[2:])
            elif kind == "missing_field": bad[rng.choice(["number", "date", "vendor"])] = None
            elif kind == "dropped_line": bad["lines"].pop()
            elif kind == "tax_in_price": bad["subtotal"] = bad["total"] if rate else round(sub * 1.2, 2)
            elif kind == "day_month_swap": bad["date"] = f"2026-{rng.randint(4, 12):02d}-03"
            elif kind in ("overcharge", "consistent_misread", "short_delivery"):
                # the sums still add up, so arithmetic alone cannot see these
                if kind == "short_delivery": x["qty"] = max(0, x["qty"] - 1)
                else: x["unit_price"] = round(x["unit_price"] * (1.04 if kind == "overcharge" else 10), 2)
                x["line_total"] = round(x["qty"] * x["unit_price"], 2)
                bad["subtotal"] = round(sum(y["line_total"] for y in bad["lines"]), 2)
                bad["tax"] = round(bad["subtotal"] * rate, 2); bad["total"] = round(bad["subtotal"] + bad["tax"], 2)
            cases.append({"set": "invoice_reading", "split": split, "kind": kind, "size": "-", "reading": bad, "ordered": ordered})
    return cases


def main():
    stale = []
    OUT.mkdir(parents=True, exist_ok=True)
    for k, (name, make) in enumerate((("order_email", order_emails), ("insight", insights), ("invoice_reading", invoices))):
        text = "".join(json.dumps(c, ensure_ascii=False) + "\n" for c in make(random.Random(434 + k)))
        path = OUT / f"{name}.jsonl"
        if "--check" in sys.argv:
            stale += [] if path.exists() and path.read_text(encoding="utf-8") == text else [name]
        else:
            path.write_text(text, encoding="utf-8")
        print(name, text.count("\n"), "cases")
    if stale:
        raise SystemExit(f"stale: {stale}; run scripts/harness_evals/build_sets.py")


if __name__ == "__main__":
    main()
