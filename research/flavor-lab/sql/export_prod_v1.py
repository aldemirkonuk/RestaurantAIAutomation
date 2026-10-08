"""Read-only export of production wine, price and house data for the flavor lab's value track.

ADR 0263 ruling 20. The founder runs this; the lab session never reads production.

    export DB_URL='<session-pooler connection string, port 5432>'
    python3 research/flavor-lab/sql/export_prod_v1.py --preflight
        Writes preflight.txt: every restaurant with its row counts, the library's fill rates,
        and every column the export would send. Pick the house ids that are real from it
        (ruling 16: simulated houses such as Tuzlu Ruzgar sit in production unlabelled).
    python3 research/flavor-lab/sql/export_prod_v1.py <real-house-uuid> [<real-house-uuid> ...]
        Writes one CSV per table and a manifest with each file's sha256.

The connection string comes from DB_URL, never from an argument, so it stays out of shell
history. The session is read-only, and every statement is a SELECT. Each CSV has one column,
`rec`: the row as JSON, so the export survives schema drift. Columns that identify a person
are removed inside the database. The run fails closed: a dropped column that no longer
exists (renamed, so it could leak under its new name), or any column that looks like it names
a person and is not dropped, stops the export before a byte is written.
"""

import csv
import hashlib
import json
import os
import pathlib
import re
import sys
from datetime import datetime, timezone

import psycopg2

OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "raw" / "mudavym_prod_export_v1"  # gitignored
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
PERSON = re.compile(r"name|email|phone|member|user|_by$|staff|server|employee|guest|customer|address|photo|url|signature", re.I)
NOT_A_PERSON = {"name", "normalized_name", "canonical_name_verified", "classification_name", "display_name",
                "superseded_by", "wine_name", "item_name", "signature_hash", "signature_source"}  # the last two: dedup keys

# table -> (columns removed before export, scoped to the named houses?)
EXPORTS = {
    "master_wine_library": (["embedding", "abv_percent_set_by"], False),
    "wine_menu_prices": ([], False),
    "wine_popularity": ([], False),
    "sales_events": (["server_name", "server_id", "pos_raw_data"], True),
    "pos_checks": (["server_name", "server_external_id", "raw"], True),
    "server_sales": (["member_id"], True),
    "procurement_order_items": (["notes"], True),
    "procurement_receipt_events": (["received_by", "driver_name", "damage_photo_path", "notes"], True),
    "inventory_transactions": (["performed_by", "notes"], True),
    "pos_item_mappings": ([], True),
}

PREFLIGHT_HOUSES = """
SELECT r.id::text, r.name, r.created_at::date::text,
  (SELECT count(*) FROM sales_events s WHERE s.restaurant_id = r.id),
  (SELECT count(*) FROM pos_checks c WHERE c.restaurant_id = r.id),
  (SELECT count(*) FROM procurement_order_items p WHERE p.restaurant_id = r.id),
  (SELECT count(*) FROM wine_menu_prices w WHERE w.restaurant_id = r.id)
FROM restaurants r ORDER BY r.created_at"""
PREFLIGHT_LIBRARY = """
SELECT count(*), count(rating_ws), count(rating_rp), count(rating_jr), count(price_reference),
  count(retail_price_avg),
  count(*) FILTER (WHERE vintage_quality IS NOT NULL AND vintage_quality <> 'Unknown'),
  count(aging_potential_years), count(vintage), count(abv_percent)
FROM master_wine_library WHERE deleted_at IS NULL"""
LIBRARY_FIELDS = ["live", "rating_ws", "rating_rp", "rating_jr", "price_reference", "retail_price_avg",
                  "vintage_quality", "aging_potential_years", "vintage", "abv_percent"]


def connect(url=None):
    url = url or os.environ.get("DB_URL")
    if not url:
        sys.exit("set DB_URL to the session-pooler connection string (port 5432)")
    conn = psycopg2.connect(url)
    conn.set_session(readonly=True)
    return conn


def columns(cur, table):
    cur.execute("SELECT column_name FROM information_schema.columns "
                "WHERE table_schema = 'public' AND table_name = %s ORDER BY ordinal_position", (table,))
    return [r[0] for r in cur.fetchall()]


def check_columns(cur):
    """Every column each table would send, and every reason the export must not run."""
    sent, problems = {}, []
    for table, (drops, _) in EXPORTS.items():
        cols = columns(cur, table)
        if not cols:
            problems.append(f"{table}: table not found")
        problems += [f"{table}.{d}: is dropped but does not exist (renamed? it could leak under its new name)"
                     for d in drops if d not in cols]
        problems += [f"{table}.{c}: looks like it names a person and is not dropped"
                     for c in cols if PERSON.search(c) and c not in drops and c not in NOT_A_PERSON]
        sent[table] = [c for c in cols if c not in drops]
    return sent, problems


def export_query(cur, table, houses):
    drops, scoped = EXPORTS[table]
    q = f"SELECT (to_jsonb(t) - %(drops)s::text[]) AS rec FROM {table} t"
    if scoped:
        q += " WHERE t.restaurant_id = ANY(%(houses)s::uuid[])"
    return cur.mogrify(q, {"drops": drops, "houses": houses}).decode()


def preflight(conn, out=OUT):
    out.mkdir(parents=True, exist_ok=True)
    with conn.cursor() as cur:
        cur.execute(PREFLIGHT_HOUSES)
        houses = cur.fetchall()
        cur.execute(PREFLIGHT_LIBRARY)
        library = dict(zip(LIBRARY_FIELDS, cur.fetchone()))
        sent, problems = check_columns(cur)
    lines = ["== restaurants: id | name | created | sales_events | pos_checks | order_lines | menu_prices =="]
    lines += [" | ".join(str(x) for x in h) for h in houses]
    lines += ["", "== master_wine_library, live rows: non-null counts ==", json.dumps(library, indent=1), "",
              "== columns the export sends (after the drops) =="]
    lines += [f"{t}: {' '.join(c)}" for t, c in sent.items()]
    lines += ["", "== problems (the export refuses to run while any are listed) =="] + (problems or ["none"])
    (out / "preflight.txt").write_text("\n".join(lines) + "\n")
    return problems


def export(conn, houses, out=OUT):
    bad = [h for h in houses if not UUID.match(h)]
    if not houses or bad:
        sys.exit(f"name at least one real house uuid from preflight.txt (not uuids: {bad})")
    with conn.cursor() as cur:
        _, problems = check_columns(cur)
        if problems:
            sys.exit("refusing to export:\n  " + "\n  ".join(problems))
        out.mkdir(parents=True, exist_ok=True)
        manifest = {"exported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    "houses": houses, "drops": {t: d for t, (d, _) in EXPORTS.items()}, "files": {}}
        for table in EXPORTS:
            path = out / f"{table}.csv"
            with path.open("w", newline="") as f:
                cur.copy_expert(f"COPY ({export_query(cur, table, houses)}) TO STDOUT WITH (FORMAT csv, HEADER)", f)
            with path.open(newline="") as f:
                rows = sum(1 for _ in csv.reader(f)) - 1
            manifest["files"][path.name] = {"rows": rows, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
            print(f"  {path.name}: {rows} rows")
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")
    return manifest


def main(argv):
    conn = connect()
    try:
        if argv[:1] == ["--preflight"]:
            problems = preflight(conn)
            print(f"wrote {OUT / 'preflight.txt'}" + (f" ({len(problems)} problems listed)" if problems else ""))
        else:
            export(conn, argv)
            print(f"done: {OUT} (gitignored; tell the lab session it is there)")
    finally:
        conn.rollback()
        conn.close()


if __name__ == "__main__":
    main(sys.argv[1:])
