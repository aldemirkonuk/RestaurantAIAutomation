#!/usr/bin/env python3
"""Fail when a table with a person_key column is not named by the latest
mail_refile_guest_as_vendor definition (r112 mail review): a table keyed by
person that the re-file does not move is a thread that reads as nobody's."""
import pathlib
import re
import sys

MIG = pathlib.Path("supabase/migrations")
tables = set()
for f in sorted(MIG.glob("*.sql")):
    s = f.read_text()
    for m in re.finditer(r"CREATE TABLE(?: IF NOT EXISTS)? (?:public\.)?(\w+)\s*\((.*?)\n\);", s, re.S | re.I):
        if re.search(r"\bperson_key\b", m.group(2)):
            tables.add(m.group(1))
defs = [f for f in sorted(MIG.glob("*.sql")) if "FUNCTION public.mail_refile_guest_as_vendor" in f.read_text()]
if not defs:
    sys.exit("no mail_refile_guest_as_vendor definition found")
body = defs[-1].read_text()
missing = sorted(t for t in tables if f"public.{t}" not in body)
if missing:
    sys.exit(f"{defs[-1].name} does not move: {', '.join(missing)}")
print(f"ok: {defs[-1].name} names {', '.join(sorted(tables))}")
