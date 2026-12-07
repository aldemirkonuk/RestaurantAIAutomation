#!/usr/bin/env python3
"""Every ACTIVE feature flag's readBy anchor must resolve to real gating code.

The registry (apps/api-gateway/src/settings/feature-flag-registry.ts) requires
each ACTIVE flag to cite file:line of the code that branches on it. Those
anchors are hand-maintained and every MUDAVYM_PAGES edit moves the line they
point at — the P3 wave re-pointed them four times by hand (Opus correctness
review, NIT: "no CI guard for the nine hand-maintained readBy anchors").

It also holds the three copies of the live-in-code set to one another:
`LIVE_PAGES` (web), `LIVE_IN_CODE_FLAGS` (registry) and the flip script's
`LIVE_IN_CODE` (added 2026-09-25, after that third copy was found missing
`settings`).

Solve-it-once rule: sweep + blocking guard. This guard exits 2 when it cannot
check (missing registry, unreadable file), 1 on a stale anchor, 0 when every
anchor's cited line actually contains a recognisable gate.

ADR 0149 row 54 (2026-09-26) added two more checks, both solve-it-once:

  * check_every_page_reachable() — every MUDAVYM_PAGES key must be either in
    LIVE_PAGES or an ACTIVE `mudavym_design_<page>` key, and never both. A
    page in neither is a page no house can ever see: dropping an ACTIVE entry
    without adding the page to LIVE_PAGES leaves the gate at `false` forever,
    and every check above stays green because none of them ever look at
    MUDAVYM_PAGES itself — the exact failure mode this PR risked.
  * check_features_section_anchor() — every `useMudavymDesign.ts:N` the
    Settings page hard-codes (FeaturesSection.tsx) must be a line that still
    reads `checkFeatureFlag`. This anchor was unguarded before this row (it
    had already drifted once, unnoticed, to a stale line).
    [2026-09-27, merging main: main dropped the line number from
    FeaturesSection.tsx for a symbolic `useMudavymDesign.ts · checkFeatureFlag`
    (#474's train). The check now accepts either shape: the symbolic name must
    still exist in the hook as a `.checkFeatureFlag(` call, and a numeric
    anchor, if one is ever reintroduced, must still read `checkFeatureFlag`.
    Neither shape present is CANNOT CHECK (exit 2), never a silent pass.]
"""
from __future__ import annotations

import ast
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REGISTRY = ROOT / "apps/api-gateway/src/settings/feature-flag-registry.ts"
USE_MUDAVYM_DESIGN = ROOT / "apps/web/src/lib/mudavym/useMudavymDesign.ts"
FLIP_SCRIPT = ROOT / "scripts/flip_mudavym_design_flags.py"
FEATURES_SECTION = ROOT / "apps/web/src/pages/settings/next/FeaturesSection.tsx"
# The line-number-free anchor main's FeaturesSection.tsx carries since #474's
# train (2026-09-27): the file and the call, never a line.
SYMBOLIC_FEATURES_ANCHOR = "useMudavymDesign.ts · checkFeatureFlag"

# What counts as "code that branches on a flag" at the cited line. Keyed by
# anchor file so new families state their expectation explicitly.
GATE_PATTERNS = [
    (re.compile(r"useMudavymDesign\.ts$"), re.compile(r"checkFeatureFlag")),
    (re.compile(r"inbound-responder\.service\.ts$"), re.compile(r"enable_ai_")),
    # The house-inbox reader's own gate. `isEnabled` delegates to
    # `inbox/house-inbox-flag.ts`, which is where the fails-closed read lives;
    # the BRANCH is here, and a branch is what this guard is about.
    (
        re.compile(r"house-inbox\.service\.ts$"),
        re.compile(r"isEnabled|enable_house_inbox_read"),
    ),
    # The floor's switch (ADR 0345 E7). The guard is the branch: a house with
    # `floor_checker` off gets 404 on every floor route. The fails-closed read
    # lives in `floor/floor-flag.ts`.
    (
        re.compile(r"floor-enabled\.guard\.ts$"),
        re.compile(r"isFloorCheckerEnabled|floor_checker"),
    ),
]


def fail_cannot_check(msg: str) -> None:
    print(f"CANNOT CHECK -- {msg}")
    sys.exit(2)


def extract_string_array(src: str, const_name: str) -> list[str]:
    """Pull the quoted strings out of `export const <const_name>: ... = [ ... ];`.

    Anchored on `export const <const_name>` — not a bare mention of the name —
    because both files discuss `LIVE_PAGES` in prose before they declare it,
    and an earlier match would run `[^\\[]*` straight through to the FIRST
    unrelated `[` it finds (e.g. `MUDAVYM_PAGES = [...]`, which sits between
    the prose and the real `LIVE_PAGES` declaration and itself holds a
    double-quoted phrase inside a comment) rather than the real array.

    Used for `LIVE_PAGES` (a single-quoted `Set` literal) and
    `LIVE_IN_CODE_FLAGS` (a double-quoted array literal), so both quote styles
    are accepted.
    """
    m = re.search(r"export const " + re.escape(const_name) + r"[^\[]*\[([\s\S]*?)\]\s*\)?\s*;", src)
    if not m:
        fail_cannot_check(f"{const_name} declaration not found (registry/useMudavymDesign shape changed?)")
    return re.findall(r"['\"]([^'\"]+)['\"]", m.group(1))


def check_live_pages_agree(active_keys: set[str]) -> list[str]:
    """LIVE_PAGES (useMudavymDesign.ts) and LIVE_IN_CODE_FLAGS (the registry)
    must name exactly the same set of pages, and neither may also be ACTIVE —
    the exact disagreement live-review.md 2026-09-17 defect 2 found a green
    guard could not see (it only text-matched the cited line, never asking
    whether the line was reachable for that key).
    """
    if not USE_MUDAVYM_DESIGN.is_file():
        fail_cannot_check(f"{USE_MUDAVYM_DESIGN} not found")
    web_src = USE_MUDAVYM_DESIGN.read_text(encoding="utf-8")
    live_pages = extract_string_array(web_src, "LIVE_PAGES")
    if not live_pages:
        fail_cannot_check("LIVE_PAGES parsed to zero pages — extraction broken?")
    live_flag_keys = {f"mudavym_design_{p}" for p in live_pages}

    registry_src = REGISTRY.read_text(encoding="utf-8")
    live_in_code = set(extract_string_array(registry_src, "LIVE_IN_CODE_FLAGS"))

    bad: list[str] = []
    still_active = sorted(live_flag_keys & active_keys)
    if still_active:
        bad.append(
            "LIVE_PAGES key(s) still declared ACTIVE in the registry (the flag "
            f"would be offered as a live switch that changes nothing): {', '.join(still_active)}"
        )
    missing_from_registry = sorted(live_flag_keys - live_in_code)
    if missing_from_registry:
        bad.append(
            "LIVE_PAGES page(s) with no LIVE_IN_CODE_FLAGS entry: "
            f"{', '.join(missing_from_registry)}"
        )
    extra_in_registry = sorted(live_in_code - live_flag_keys)
    if extra_in_registry:
        bad.append(
            "LIVE_IN_CODE_FLAGS key(s) not in LIVE_PAGES (stale — page was "
            f"pulled back behind a flag but the registry wasn't updated): {', '.join(extra_in_registry)}"
        )
    bad.extend(check_flip_script_agrees(set(live_pages)))
    return bad


def _module_constant(tree: ast.Module, name: str) -> ast.expr | None:
    for node in tree.body:
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.target.id == name:
            return node.value
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == name for t in node.targets):
            return node.value
    return None


def check_flip_script_agrees(live_pages: set[str]) -> list[str]:
    """The founder's flip script keeps its own copy of the live set
    (`LIVE_IN_CODE`) so it can refuse a flip that changes nothing. That copy
    drifted once: `settings` went live in code with PR #419 (2026-09-19) and
    the script kept writing its column and reporting success until
    2026-09-25. Its live set must be exactly the slugs it knows (`PAGES`)
    that `LIVE_PAGES` resolves in code.

    Parsed with `ast`, not a regex: the tuple's comments quote words.
    """
    if not FLIP_SCRIPT.is_file():
        fail_cannot_check(f"{FLIP_SCRIPT} not found")
    try:
        tree = ast.parse(FLIP_SCRIPT.read_text(encoding="utf-8"))
    except SyntaxError as exc:
        fail_cannot_check(f"{FLIP_SCRIPT.name} does not parse: {exc}")
    pages_node = _module_constant(tree, "PAGES")
    live_node = _module_constant(tree, "LIVE_IN_CODE")
    # LIVE_IN_CODE is `frozenset({...})`; unwrap the call to its one argument.
    if isinstance(live_node, ast.Call) and len(live_node.args) == 1:
        live_node = live_node.args[0]
    try:
        pages = set(ast.literal_eval(pages_node)) if pages_node is not None else set()
        flip_live = set(ast.literal_eval(live_node)) if live_node is not None else set()
    except ValueError:
        fail_cannot_check(f"{FLIP_SCRIPT.name}: PAGES / LIVE_IN_CODE are no longer literals")
    if not pages or not flip_live:
        fail_cannot_check(f"{FLIP_SCRIPT.name}: PAGES or LIVE_IN_CODE parsed empty — shape changed?")

    bad: list[str] = []
    missing = sorted((pages & live_pages) - flip_live)
    if missing:
        bad.append(
            f"{FLIP_SCRIPT.name} LIVE_IN_CODE is missing page(s) LIVE_PAGES resolves in code "
            f"(a flip would write a column nothing reads and report success): {', '.join(missing)}"
        )
    extra = sorted(flip_live - (pages & live_pages))
    if extra:
        bad.append(
            f"{FLIP_SCRIPT.name} LIVE_IN_CODE names page(s) that are not a known slug in LIVE_PAGES "
            f"(a real flip would be refused as a no-op): {', '.join(extra)}"
        )
    return bad


def extract_mudavym_pages() -> list[str]:
    """`export const MUDAVYM_PAGES = [ ... ] as const;` — same shape as the
    other arrays but terminated by `] as const;` instead of a bare `];`, so it
    needs its own anchor rather than reusing `extract_string_array`.
    """
    if not USE_MUDAVYM_DESIGN.is_file():
        fail_cannot_check(f"{USE_MUDAVYM_DESIGN} not found")
    src = USE_MUDAVYM_DESIGN.read_text(encoding="utf-8")
    m = re.search(r"export const MUDAVYM_PAGES = \[([\s\S]*?)\]\s*as const\s*;", src)
    if not m:
        fail_cannot_check("MUDAVYM_PAGES declaration not found (useMudavymDesign.ts shape changed?)")
    # Strip `//` line comments first — the array is interleaved with prose
    # comments that themselves contain quoted words (contractions like
    # "founder's", quoted phrases from the founder's own answers), which a
    # bare quote-scan would mistake for page slugs.
    body = re.sub(r"//[^\n]*", "", m.group(1))
    candidates = re.findall(r"['\"]([^'\"]+)['\"]", body)
    slug = re.compile(r"^[a-z][a-z0-9_]*$")
    pages = [c for c in candidates if slug.match(c)]
    if not pages:
        fail_cannot_check("MUDAVYM_PAGES parsed to zero pages — extraction broken?")
    return pages


def check_every_page_reachable(active_keys: set[str]) -> list[str]:
    """Every MUDAVYM_PAGES key must resolve for SOME house, some way: either
    LIVE_PAGES (in code, for every house) or an ACTIVE `mudavym_design_<page>`
    flag (a real column and real gating code a house can turn on). A page in
    neither is unreachable forever — the gate always returns `false` and
    nothing anywhere offers a switch — which none of the checks above catch,
    since they only compare LIVE_PAGES against LIVE_IN_CODE_FLAGS / the flip
    script and never look at MUDAVYM_PAGES itself. A page in BOTH is also
    wrong (an ACTIVE switch nothing can ever change, the disagreement
    check_live_pages_agree already catches from the other side, restated here
    so this check is a complete partition on its own).
    """
    pages = extract_mudavym_pages()
    web_src = USE_MUDAVYM_DESIGN.read_text(encoding="utf-8")
    live_pages = set(extract_string_array(web_src, "LIVE_PAGES"))

    bad: list[str] = []
    for page in pages:
        in_live = page in live_pages
        in_active = f"mudavym_design_{page}" in active_keys
        if not in_live and not in_active:
            bad.append(
                f"{page}: a page no house can ever see: not live in code and no switch"
            )
        elif in_live and in_active:
            bad.append(
                f"{page}: in LIVE_PAGES and still an ACTIVE flag — a switch that cannot change anything"
            )
    return bad


def check_features_section_anchor() -> list[str]:
    """Every `useMudavymDesign.ts:N` FeaturesSection.tsx hard-codes must be a
    line whose text still contains `checkFeatureFlag` — the same gate the
    registry's own `readBy` anchors point at, checked the same way.
    """
    if not FEATURES_SECTION.is_file():
        fail_cannot_check(f"{FEATURES_SECTION} not found")
    section_src = FEATURES_SECTION.read_text(encoding="utf-8")
    line_nos = sorted(set(int(n) for n in re.findall(r"useMudavymDesign\.ts:(\d+)", section_src)))
    symbolic = SYMBOLIC_FEATURES_ANCHOR in section_src
    if not line_nos and not symbolic:
        fail_cannot_check(
            "no useMudavymDesign.ts:N or symbolic "
            f"{SYMBOLIC_FEATURES_ANCHOR!r} anchor found in FeaturesSection.tsx — shape changed?"
        )
    if not USE_MUDAVYM_DESIGN.is_file():
        fail_cannot_check(f"{USE_MUDAVYM_DESIGN} not found")
    hook_src = USE_MUDAVYM_DESIGN.read_text(encoding="utf-8")
    content = hook_src.splitlines()
    bad: list[str] = []
    if symbolic and ".checkFeatureFlag(" not in hook_src:
        bad.append(
            f"FeaturesSection.tsx names {SYMBOLIC_FEATURES_ANCHOR!r}, but useMudavymDesign.ts "
            "no longer calls .checkFeatureFlag( — the Settings page names a gate that is gone"
        )
    for line_no in line_nos:
        if line_no < 1 or line_no > len(content):
            bad.append(f"FeaturesSection.tsx cites useMudavymDesign.ts:{line_no}, past EOF ({len(content)} lines)")
        elif "checkFeatureFlag" not in content[line_no - 1]:
            bad.append(
                f"FeaturesSection.tsx cites useMudavymDesign.ts:{line_no}, which no longer reads "
                f"checkFeatureFlag (line reads: {content[line_no - 1].strip()[:80]!r})"
            )
    return bad


KEY_RE = re.compile(r"^\s*key:\s*([\"'])([^\"']+)\1", re.M)
READBY_RE = re.compile(r"readBy:\s*(?:\"([^\"]*)\"|'([^']*)')")


def parse_active_entries(active_src: str) -> list[tuple[str, str | None]]:
    """One (key, readBy-or-None) per `key:` entry, either quote style.

    Each entry is the text from its `key:` to the next `key:`, so a readBy is
    paired only with its own key. (The first version of this guard paired a key
    with the NEXT entry's readBy when the quote style differed, and dropped the
    entries in between without a word: a 3-of-5 PASS.) A readBy that does not
    parse comes back as None, which main() turns into CANNOT CHECK.
    """
    marks = list(KEY_RE.finditer(active_src))
    out: list[tuple[str, str | None]] = []
    for i, m in enumerate(marks):
        end = marks[i + 1].start() if i + 1 < len(marks) else len(active_src)
        r = READBY_RE.search(active_src[m.start():end])
        out.append((m.group(2), (r.group(1) if r.group(1) is not None else r.group(2)) if r else None))
    return out


def check_anchor(key: str, read_by: str, root: Path = ROOT) -> list[str]:
    """Problems with one readBy anchor; exits 2 when it cannot be checked.

    Two shapes: `path:line[,line...]` (every cited line must hold a gate) and
    `path#needle` (the needle must occur in the file, and at least one line
    holding it must hold a gate, so the anchor survives line drift but not the
    gate's removal).
    """
    needle = None
    if "#" in read_by:
        rel, needle = read_by.split("#", 1)
        lines: list[int] = []
        if not needle:
            return [f"{key}: readBy '{read_by}' has an empty needle after #"]
    else:
        m = re.match(r"^(.*):(\d+(?:,\d+)*)$", read_by)
        if not m:
            return [f"{key}: readBy '{read_by}' is not path:line or path#needle"]
        rel, lines = m.group(1), [int(n) for n in m.group(2).split(",")]
    target = root / ("apps/api-gateway/src/" + rel if not rel.startswith("apps/") else rel)
    if not target.is_file():
        fail_cannot_check(f"{key}: anchor file {target} not found")
    content = target.read_text(encoding="utf-8").splitlines()
    pattern = next((p for f, p in GATE_PATTERNS if f.search(str(target))), None)
    if pattern is None:
        fail_cannot_check(
            f"{key}: no gate pattern registered for {target.name} — add one to GATE_PATTERNS"
        )
    bad: list[str] = []
    if needle is not None:
        hits = [ln for ln in content if needle in ln]
        if not hits:
            bad.append(f"{key}: {rel} no longer contains {needle!r}")
        elif not any(pattern.search(ln) for ln in hits):
            bad.append(f"{key}: {rel} contains {needle!r} but no such line holds the expected gate")
        return bad
    for line_no in lines:
        if line_no < 1 or line_no > len(content):
            bad.append(f"{key}: {rel}:{line_no} is past EOF ({len(content)} lines)")
        elif not pattern.search(content[line_no - 1]):
            bad.append(
                f"{key}: {rel}:{line_no} does not contain the expected gate "
                f"(line reads: {content[line_no - 1].strip()[:80]!r})"
            )
    return bad


def main() -> None:
    if not REGISTRY.is_file():
        fail_cannot_check(f"registry not found at {REGISTRY}")
    src = REGISTRY.read_text(encoding="utf-8")
    active = src.split("INACTIVE_FEATURE_FLAGS")[0]

    parsed = parse_active_entries(active)
    if not parsed:
        fail_cannot_check("no ACTIVE entries with readBy found — registry shape changed?")
    unparsed = [k for k, r in parsed if r is None]
    if unparsed:
        fail_cannot_check(f"ACTIVE entries with no parseable readBy: {', '.join(unparsed)}")
    entries = [(k, r) for k, r in parsed if r is not None]

    active_keys = {key for key, _ in entries}
    bad: list[str] = []
    bad.extend(check_live_pages_agree(active_keys))
    bad.extend(check_every_page_reachable(active_keys))
    bad.extend(check_features_section_anchor())
    for key, read_by in entries:
        bad.extend(check_anchor(key, read_by))

    if bad:
        print(f"FAIL -- {len(bad)} stale readBy anchor(s):")
        for b in bad:
            print(f"  - {b}")
        sys.exit(1)

    print(f"PASS -- {len(entries)} ACTIVE flag anchors all resolve to real gates.")


if __name__ == "__main__":
    main()
