#!/usr/bin/env python3
"""One file, one lane: keeps parallel work from colliding.

    check.py                          the map itself: no prefix claimed twice
    check.py --owner <path> ...       who owns each path
    check.py --lane <name> --base <ref> [--head <ref>]
                                      every file changed since base is this lane's

Exit 1 on a violation, 2 when it could not check. Longest matching prefix wins;
a file no lane lists belongs to `integrator`.
"""
import argparse
import json
import pathlib
import subprocess
import sys

LANES = json.loads((pathlib.Path(__file__).parent / "lanes.json").read_text())["lanes"]
OWNERS = [(prefix, lane) for lane, prefixes in LANES.items() for prefix in prefixes]


def owner(path: str) -> str:
    hits = [(len(p), lane) for p, lane in OWNERS if path.startswith(p)]
    return max(hits)[1] if hits else "integrator"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--owner", nargs="+")
    ap.add_argument("--lane")
    ap.add_argument("--base")
    ap.add_argument("--head", default="HEAD")
    a = ap.parse_args()

    prefixes = [p for p, _ in OWNERS]
    twice = sorted({p for p in prefixes if prefixes.count(p) > 1})
    if twice:
        print("claimed by two lanes:", *twice, sep="\n  ")
        return 1
    if a.owner:
        for p in a.owner:
            print(f"{owner(p)}\t{p}")
        return 0
    if not a.lane:
        print(f"{len(LANES)} lanes, {len(prefixes)} prefixes, none claimed twice")
        return 0
    if a.lane not in LANES or not a.base:
        print(f"cannot check: lane {a.lane!r} with base {a.base!r}")
        return 2
    diff = subprocess.run(
        ["git", "diff", "--name-only", "-z", "--no-renames", f"{a.base}...{a.head}"],
        capture_output=True, text=True,
    )
    if diff.returncode:
        print("cannot check:", diff.stderr.strip())
        return 2
    files = [f for f in diff.stdout.split("\0") if f]
    if not files:
        print("cannot check: nothing changed")
        return 2
    strays = [(owner(f), f) for f in files if owner(f) != a.lane]
    for who, f in strays:
        print(f"{a.lane} changed a file of {who}: {f}")
    print(f"{len(files)} files, {len(strays)} outside {a.lane}")
    return 1 if strays else 0


if __name__ == "__main__":
    sys.exit(main())
