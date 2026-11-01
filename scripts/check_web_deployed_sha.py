#!/usr/bin/env python3
"""Is mudavym.com serving the web build it should be? (ADR 0219)

WHY THIS EXISTS
---------------
On 2026-09-21 two production merges (#421, #424) were refused by Vercel's
`api-deployments-free-per-day` cap. mudavym.com kept serving #418's build for
hours, and nothing noticed: `.github/workflows/deploy.yml`'s Stage 3 was
written to check the web only for HTTP 200 (the previous build answers 200
perfectly), and with VERCEL_PRODUCTION_URL unset it was skipped outright; no
web code embedded a commit id anywhere a check could read. That is the exact
"a liveness 200 proves *a* process is up, never WHICH build" fault
`check_deployed_sha.py` already closed for the gateway (ADR 0097), one
service over, for a static site instead of a running process.

The web build now writes `<meta name="mudavym:commit" content="…">` into
every page it serves (apps/web/src/lib/build-provenance.ts). This script
reads that tag back with a plain GET and turns it into a verdict.

WHY A RANGE, NOT "running == the sha that was pushed"
------------------------------------------------------
The Vercel project that serves mudavym.com has no Ignored Build Step
(apps/web/vercel.json carries no `ignoreCommand`), so Vercel builds EVERY
push to main, docs-only pushes included. When one of those builds is refused
(the 2026-09-21 cap) or fails, production keeps the previous build. If the
refused push touched nothing the web build reads, the served page is what it
would have been anyway, and the criterion of the option the founder chose
still holds: the check "fails when it differs from the latest web change on
main" (ADR 0219; the asking session wrote that wording, he selected it). So
this script resolves FLOOR, the newest commit at-or-before `--sha` that
touches a path the web build reads (`resolve_watched_commit.resolve()`, the
resolver Stage 2 uses for the gateway), and requires
`FLOOR ⪯ running ⪯ tip(main)`. Stage 2 asserts `running == FLOOR` for the
gateway instead; that fits Railway, which rebuilds only on watched paths, and
would fail here on every docs-only merge that Vercel did build.

tip(main), AND A MAIN THAT MOVES DURING THE CHECK
-------------------------------------------------
`--tip` defaults to `--sha`. deploy.yml passes a freshly fetched origin/main
plus `--refresh-remote origin`. With a refresh remote set, a served commit
that is not an ancestor of tip (typically a merge that landed, and that
Vercel built, while this check waited) triggers one `git fetch` of main and a
re-classification against the new tip before it can be called DIVERGENT.
Without that, every merge landing during another merge's audit would turn the
earlier audit red. A commit that is still off main after the refresh stays
DIVERGENT.

WHAT EACH OUTCOME MEANS
------------------------
  MATCH           running IS tip(main).                                    exit 0
  UNCHANGED       running IS FLOOR, and FLOOR != tip(main): nothing
                  web-affecting has landed since this build, so nothing
                  was expected to change. Correct, not stale.              exit 0
  SUPERSEDED      FLOOR < running < tip(main): a LATER web-affecting
                  merge already redeployed since this check was asked
                  to run. Also correct.                                    exit 0
  STALE           running predates FLOOR: mudavym.com has NOT picked up
                  a web-affecting commit that should already be live.
                  This is the exact shape of the 2026-09-21 defect.        exit 1
  PAGE_MALFORMED  the page answered 200 but without a single, readable
                  mudavym:commit tag (missing, empty, or two tags that
                  disagree) — the route moved, or something else is
                  answering in its place. Retrying will not fix this,
                  so polling stops immediately.                            exit 2
  NETWORK_UNREACHABLE  the host never answered 200 at all (timeout,
                  connection refused, a non-200 status). Transient by
                  nature, so polling continues to the deadline.            exit 2
  UNKNOWN_MARKER  production reports the literal build-time marker
                  "unknown": a build ran, but no VERCEL_GIT_COMMIT_SHA /
                  RAILWAY_GIT_COMMIT_SHA / git checkout reached it.        exit 3
  DIVERGENT       running is a real commit this checkout knows about,
                  but it is NOT an ancestor of tip(main) — production is
                  serving something off the branch this check trusts (a
                  foreign alias, a stale preview promoted by hand, a
                  shallow clone that never fetched the real history).      exit 4
  CANNOT_RESOLVE  FLOOR or tip(main) could not be resolved at all before
                  any polling started — bad arguments, an unfetched
                  history, or an inconsistent FLOOR/--tip pair — or git
                  itself failed while classifying mid-poll. Exit 5
                  blocks exactly like a failure, same rule as every
                  other "cannot check" state in this repo (never a
                  silent pass — see absence-reported-as-health).           exit 5

Every non-zero exit blocks the caller exactly the same way — the distinct
numbers are for a human or a workflow log to tell the failure classes apart
at a glance, never a hint that some of them matter less.

USAGE
-----
    python3 scripts/check_web_deployed_sha.py \\
        --url https://mudavym.com/ \\
        --sha "$PUSHED_SHA" \\
        [--tip "$(git rev-parse origin/main)"] [--refresh-remote origin] \\
        [--paths ...] [--repo-dir .] [--timeout-seconds 600] [--poll-seconds 15]
    python3 scripts/check_web_deployed_sha.py --print-floor --sha "$PUSHED_SHA"
    python3 scripts/check_web_deployed_sha.py --check-paths

The default `--paths` (DEFAULT_PATHS below, the one list deploy.yml uses for
both FLOOR and the check) are what the web build reads: apps/web itself; the
two workspace packages apps/web/package.json depends on (`@wineops/ui`,
packages/ui, and, since 2026-10-31, `@wineops/floor-core`,
packages/floor-core); the lockfile, workspace manifest and root package.json
the install resolves; turbo.json (the buildCommand is
`turbo run build --filter=@wineops/web`); and the two gateway files the web
bundle imports directly
(apps/web/src/pages/inventory/command/ReceivingWorkspace.tsx imports
apps/api-gateway/src/procurement/price-currency.ts, which imports
apps/api-gateway/src/common/iso-4217.ts; turbo.json lists the same two as
globalDependencies). A path missing from this list lets a stale build pass,
so `--check-paths` exits 1 when a non-test source file under IMPORT_ROOTS
(apps/web, packages/ui, packages/floor-core) reaches a file this list does
not cover, or when a listed path no longer exists.

How `--check-paths` reads an import: where `from`, `import`, `import(`,
`require(` or `@import` is followed by a specifier in ' or " quotes (one in
back quotes, or built at run time, is not read). A relative specifier
(./ or ../) is resolved against the importing file. A bare one is any
specifier that starts with `@wineops/`: a `?` or `#` suffix is dropped,
then `@wineops/<pkg>` (the text up to the next /) is resolved to the
workspace package directory whose package.json `name` it is (any
packages/* directory, so the directory need not be called <pkg>), and the
rest, `<sub>`, under that directory's src/, which is where apps/web's vite,
vitest and tsconfig aliases point (the check assumes that layout; it does
not read the alias files). The path that gives is normalised, so a `..`
that climbs out of src/ is followed to the file it names, which must be
covered on its own. That package directory must itself be covered
by a watched path, and the import is followed into the file it resolves
to. A bare `@wineops/` import whose name no packages/*/package.json gives,
or that resolves to no file, is a gap too, never skipped, whatever the
name looks like (empty, a capital letter, a leading _). Imports are
followed transitively. A CLAIMS row runs `--check-paths` on every pull request.

`--timeout-seconds` defaults to 600s (10 minutes): Vercel's measured median
web build was 72s (`vercel ls`, 2026-09-22: 19 READY builds, mean 69s, max 104s), and 600s
leaves generous room for queueing — the exact failure mode two Hobby-cap
refusals on 2026-09-21 showed can happen at all.

SELF-TEST
---------
Builds a real, throwaway git repository on disk (the same technique
`resolve_watched_commit.py --self-test` uses), a clone of it (to prove the
tip refresh against a real `git fetch`), synthetic source trees (for
`--check-paths`; one of them holds each import form listed above, once as a
bare @wineops import and once as a relative one; another holds bare
specifiers with a `?` query, a `#` hash or a trailing /, and names that no
package.json gives: an empty one, a capitalised one and a _-led one; a
third, a bare sub-path that climbs out of its package with ..) AND a real
HTTP server on localhost, and drives every state
above through the real `poll()`/`classify_commit()` path — including STALE,
DIVERGENT and SUPERSEDED, the three cases that would otherwise never be
exercised until a deploy actually went wrong — and then through the CLI, so
the exit code deploy.yml acts on is asserted, not only the state behind it.
Before any of that it checks that every DEFAULT_PATHS entry is an entry of
scripts/vercel_should_build.sh's PATHS, failing closed when that file yields
no entry at all, and runs the same comparison on synthetic PATHS lists.

    python3 scripts/check_web_deployed_sha.py --self-test
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import resolve_watched_commit  # noqa: E402  (sys.path must be set first)

# The literal name build-provenance.ts writes. Kept as a constant so the
# self-test can assert it has not drifted from the TS source of truth rather
# than the two ever being allowed to silently disagree.
COMMIT_META_NAME = "mudavym:commit"

# Must equal apps/web/src/lib/build-provenance.ts's UNKNOWN_COMMIT. Same
# reason: the self-test cross-checks this against the TS file's own text.
UNKNOWN_COMMIT = "unknown"

# Every path the web build reads. See the USAGE section above for why each one
# is here; `--check-paths` fails when the web's own imports outgrow it.
DEFAULT_PATHS = [
    "apps/web",
    "packages/ui",
    "packages/floor-core",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "package.json",
    "turbo.json",
    "apps/api-gateway/src/procurement/price-currency.ts",
    "apps/api-gateway/src/common/iso-4217.ts",
]

# Where a web-bundle import graph starts: every non-test source file here.
IMPORT_ROOTS = ["apps/web", "packages/ui", "packages/floor-core"]

# A git sha as a page may report it: hex, 7 to 40 characters. Anything else is
# refused before it reaches a git argument list (an option-shaped value such
# as "--output=x" must never be handed to `git cat-file`).
_SHA_RE = re.compile(r"[0-9a-fA-F]{7,40}")

# Shortest prefix accepted as identifying a revision at all — mirrors
# check_deployed_sha.py's own MIN_PREFIX (its docstring: "where git itself
# stops calling a prefix ambiguous"). A shorter value is refused before it
# ever reaches git, rather than trusted to whatever git's own ambiguity
# threshold happens to be for a given repository size.
MIN_PREFIX = 7

MATCH = "MATCH"
UNCHANGED = "UNCHANGED"
SUPERSEDED = "SUPERSEDED"
STALE = "STALE"
PAGE_MALFORMED = "PAGE_MALFORMED"
NETWORK_UNREACHABLE = "NETWORK_UNREACHABLE"
UNKNOWN_MARKER = "UNKNOWN_MARKER"
DIVERGENT = "DIVERGENT"
CANNOT_RESOLVE = "CANNOT_RESOLVE"

EXIT_FOR = {
    MATCH: 0,
    UNCHANGED: 0,
    SUPERSEDED: 0,
    STALE: 1,
    PAGE_MALFORMED: 2,
    NETWORK_UNREACHABLE: 2,
    UNKNOWN_MARKER: 3,
    DIVERGENT: 4,
    CANNOT_RESOLVE: 5,
}

# States a poll loop must not keep retrying past: the answer will not change
# by asking again within the deadline, because the fault is structural
# (wrong route/response shape), not a deploy still in flight.
TERMINAL_STATES = {PAGE_MALFORMED}


# ── reading the page ────────────────────────────────────────────────────────

_META_TAG_RE = re.compile(r"<meta\b[^>]*>", re.IGNORECASE)
_NAME_ATTR_RE = re.compile(r"""\bname\s*=\s*(?:"([^"]*)"|'([^']*)')""", re.IGNORECASE)
_CONTENT_ATTR_RE = re.compile(r"""\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')""", re.IGNORECASE)


def extract_meta_commit(html: str) -> tuple[str | None, str]:
    """Read the mudavym:commit tag out of a served HTML page.

    Attribute-order agnostic (build-provenance.ts always writes name before
    content, but nothing should depend on that): scans every <meta> tag,
    keeps the ones named mudavym:commit, and requires every one of them (if
    more than one) to agree — a page with two disagreeing tags is exactly as
    unreadable as a page with none, and silently picking one would be a
    coin-flip pass on a broken page.
    """
    values: set[str] = set()
    tag_with_empty_content = False
    for tag in _META_TAG_RE.findall(html):
        name_match = _NAME_ATTR_RE.search(tag)
        name = (name_match.group(1) or name_match.group(2)) if name_match else None
        if name != COMMIT_META_NAME:
            continue
        content_match = _CONTENT_ATTR_RE.search(tag)
        content = (content_match.group(1) or content_match.group(2) or "").strip() if content_match else ""
        if content:
            values.add(content)
        else:
            tag_with_empty_content = True
    if not values:
        if tag_with_empty_content:
            return None, f'<meta name="{COMMIT_META_NAME}"> is present but its content is empty'
        return None, f'no <meta name="{COMMIT_META_NAME}"> tag in the response'
    if len(values) > 1:
        return None, f'more than one <meta name="{COMMIT_META_NAME}"> tag, disagreeing: {sorted(values)}'
    return next(iter(values)), "found"


def fetch(url: str, timeout: float) -> tuple[int, str]:
    """One GET. Returns (status, body); status 0 means the host never answered.

    Identical shape to check_deployed_sha.py's own fetch() (down to the
    CERTIFICATE_VERIFY_FAILED note — this machine's root certificates, not
    the deployed site, is the likely culprit for that one). Not imported from
    that file on purpose: it is a private helper there, and duplicating six
    lines here is cheaper than making a deploy-audit script for the gateway
    publicly importable by a deploy-audit script for the web.
    """
    req = urllib.request.Request(url, headers={"User-Agent": "deploy-audit-web"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        try:
            body = exc.read().decode("utf-8", "replace")
        except Exception:  # pragma: no cover - body already consumed
            body = ""
        return exc.code, body
    except Exception as exc:
        return 0, f"{type(exc).__name__}: {exc}"


# ── git-side classification ─────────────────────────────────────────────────


def git_rev_parse(repo_dir: str, ref: str) -> str:
    """The full 40-char sha `ref` names in `repo_dir`. Raises RuntimeError if unresolvable."""
    result = subprocess.run(
        ["git", "-C", repo_dir, "rev-parse", "--verify", f"{ref}^{{commit}}"],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        raise RuntimeError(f"git rev-parse could not resolve {ref!r}: {result.stderr.strip()}")
    return result.stdout.strip()


def commit_known(repo_dir: str, sha: str) -> bool:
    """True when `sha` names a real commit object this checkout has."""
    result = subprocess.run(
        ["git", "-C", repo_dir, "cat-file", "-e", f"{sha}^{{commit}}"],
        capture_output=True,
        text=True,
        check=False,
    )
    return result.returncode == 0


def is_ancestor(repo_dir: str, maybe_ancestor: str, descendant: str) -> bool:
    """True when `maybe_ancestor` is `descendant`, or an ancestor of it.

    `git merge-base --is-ancestor` is reflexive (a commit is its own
    ancestor, per git's own documentation) — that reflexivity is exactly
    what lets FLOOR == running classify as UNCHANGED rather than needing a
    separate equality branch.
    """
    result = subprocess.run(
        ["git", "-C", repo_dir, "merge-base", "--is-ancestor", maybe_ancestor, descendant],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode in (0, 1):
        return result.returncode == 0
    raise RuntimeError(
        f"git merge-base --is-ancestor {maybe_ancestor} {descendant} failed "
        f"(exit {result.returncode}): {result.stderr.strip()}"
    )


def classify_commit(repo_dir: str, reported: str, floor: str, tip: str) -> tuple[str, str]:
    """Where does the reported commit sit relative to [FLOOR, tip(main)]?

    Pure given a git repo to ask (no network, no clock) — every branch here
    is exercised directly by the self-test against a real repo, the same
    "prove the guard reaches the fault" standard resolve_watched_commit.py's
    own docstring holds itself to.
    """
    candidate = reported.strip()
    if len(candidate) < MIN_PREFIX:
        return (
            PAGE_MALFORMED,
            f'"{candidate}" is shorter than {MIN_PREFIX} characters — too short to '
            "identify a revision, so any answer would be a coin flip",
        )
    if not _SHA_RE.fullmatch(candidate):
        return (
            PAGE_MALFORMED,
            f'"{candidate[:60]}" is not a hex commit id of 7-40 characters',
        )
    if not commit_known(repo_dir, candidate):
        return (
            DIVERGENT,
            f"production reports {candidate}, which this checkout has never heard of "
            "(wrong branch, a foreign alias, or a shallow clone missing history)",
        )
    reported_sha = git_rev_parse(repo_dir, candidate)
    if not is_ancestor(repo_dir, reported_sha, tip):
        return (
            DIVERGENT,
            f"production reports {reported_sha}, which is NOT an ancestor of tip(main) "
            f"{tip} — off the branch this check trusts",
        )
    if not is_ancestor(repo_dir, floor, reported_sha):
        return (
            STALE,
            f"production reports {reported_sha}, which predates FLOOR {floor} — the "
            "last commit that should already be live. mudavym.com has not picked up "
            "a web-affecting merge.",
        )
    if reported_sha == tip:
        return MATCH, f"running {reported_sha}, exactly tip(main)"
    if reported_sha == floor:
        return (
            UNCHANGED,
            f"running {reported_sha} (= FLOOR): no web-affecting commit has landed "
            "since this build, so nothing was expected to change",
        )
    return (
        SUPERSEDED,
        f"running {reported_sha}, newer than FLOOR {floor} and at-or-before tip(main) "
        f"{tip} — a later web-affecting merge already redeployed",
    )


# ── polling ──────────────────────────────────────────────────────────────────


def poll(
    url: str,
    floor: str,
    tip: str,
    repo_dir: str,
    timeout_seconds: float,
    poll_seconds: float,
    sleep=time.sleep,
    now=time.monotonic,
    fetcher=fetch,
    refresh_tip=None,
) -> tuple[str, str]:
    """Poll the served page until it reports a build in [FLOOR, tip], or time runs out.

    `refresh_tip`, when given, is called (at most once per attempt) only when a
    served commit classifies DIVERGENT: it returns `(fresh_tip, "")` or
    `(None, why)`. A fresh tip is adopted only if it descends from the current
    one; then the attempt is classified again. This is what keeps a merge that
    lands during the check from turning this check red (see the module
    docstring, "A MAIN THAT MOVES").

    Polling is the point, same reasoning as check_deployed_sha.py: Vercel
    builds and swaps the deployment on its own schedule, so "not yet" and
    "never" look identical at any single instant. STALE, UNKNOWN_MARKER, and
    NETWORK_UNREACHABLE do NOT end the loop — during a build in flight the
    old page answers first, and treating that as final would fail every
    build that just needs a few more seconds. Only PAGE_MALFORMED ends it
    early: a structurally wrong response (the route moved, something else is
    answering) is not a timing condition, and retrying it for ten minutes
    only delays the report.
    """
    deadline = now() + timeout_seconds
    attempt = 0
    last: tuple[str, str] = (NETWORK_UNREACHABLE, f"no response from {url}")
    while True:
        attempt += 1
        status, body = fetcher(url, min(15.0, max(1.0, poll_seconds)))
        if status == 200:
            reported, why = extract_meta_commit(body)
            if reported is None:
                last = (PAGE_MALFORMED, why)
            elif reported == UNKNOWN_COMMIT:
                last = (
                    UNKNOWN_MARKER,
                    f'production reports commit="{UNKNOWN_COMMIT}": a build ran, but no '
                    "build-revision variable reached it",
                )
            else:
                last = classify_commit(repo_dir, reported, floor, tip)
                if last[0] == DIVERGENT and refresh_tip is not None:
                    fresh, why_not = refresh_tip()
                    if fresh is None:
                        last = (DIVERGENT, f"{last[1]} (refreshing tip(main) failed: {why_not})")
                    elif fresh != tip and is_ancestor(repo_dir, tip, fresh):
                        print(f"  tip(main) moved during the check: {tip} -> {fresh}")
                        tip = fresh
                        last = classify_commit(repo_dir, reported, floor, tip)
                    elif fresh != tip:
                        last = (
                            DIVERGENT,
                            f"{last[1]} (fetched tip(main) {fresh} does not descend from {tip}: "
                            "main was rewritten, so the fetched tip is not adopted)",
                        )
        elif status == 0:
            last = (NETWORK_UNREACHABLE, f"{url} did not answer — {body or 'no response'}")
        else:
            last = (NETWORK_UNREACHABLE, f"HTTP {status} from {url}")
        print(f"  attempt {attempt}: {last[0]} — {last[1]}")
        if last[0] in (MATCH, UNCHANGED, SUPERSEDED) or last[0] in TERMINAL_STATES:
            return last
        if now() >= deadline:
            return last
        sleep(poll_seconds)


_REF_NAME_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/-]*")


def make_refresher(repo_dir: str, remote: str, branch: str = "main"):
    """A `refresh_tip` for poll(): fetch `branch` from `remote`, return its sha."""
    if not (_REF_NAME_RE.fullmatch(remote) and _REF_NAME_RE.fullmatch(branch)):
        raise ValueError(f"refusing remote/branch names {remote!r}/{branch!r}")
    local_ref = f"refs/remotes/{remote}/{branch}"

    def refresh() -> tuple[str | None, str]:
        result = subprocess.run(
            ["git", "-C", repo_dir, "fetch", "--quiet", "--no-tags", remote, f"+refs/heads/{branch}:{local_ref}"],
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode != 0:
            return None, result.stderr.strip() or f"git fetch exited {result.returncode}"
        try:
            return git_rev_parse(repo_dir, local_ref), ""
        except RuntimeError as exc:
            return None, str(exc)

    return refresh


# ── does DEFAULT_PATHS cover everything the web bundle imports? ─────────────

_SOURCE_EXTS = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css")
_RESOLVE_SUFFIXES = ("", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css", "/index.ts", "/index.tsx", "/index.js")
_REL_IMPORT_RE = re.compile(
    r"""(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|@import\s*)['"](\.\.?/[^'"\n]+)['"]"""
)
# A bare workspace import: any quoted specifier that starts with `@wineops/`.
# _workspace_spec splits it into `@wineops/<pkg>` and `/<sub>`; the name is
# resolved to the packages/* directory whose package.json names it
# (_workspace_packages), then `<sub>` under that directory's src/, where
# apps/web's vite.config.ts, vitest.config.ts and tsconfig.json aliases
# point. Until 2026-10-31 only relative imports were followed, so a package
# the web reached by name was never checked against the watched paths. The
# pattern does not judge the name itself: one that no package.json gives
# (an empty one, a capital letter, a leading _) is reported, never skipped.
_WORKSPACE_IMPORT_RE = re.compile(
    r"""(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|@import\s*)['"](@wineops/[^'"\n]*)['"]"""
)


def _workspace_spec(spec: str) -> tuple[str, str]:
    """`@wineops/<pkg>[/<sub>][?query|#hash]` -> (`@wineops/<pkg>`, `/<sub>` or '').

    The `?` or `#` suffix and everything after it is dropped first, so
    `@wineops/fc?raw` gives the name `@wineops/fc`, not a name with the query
    in it. `<pkg>` runs to the first / after the scope and may be empty.
    `/<sub>` is returned as written (a trailing /, a ..); check_paths
    normalises the path it builds from it.
    """
    rest = re.split(r"[?#]", spec[len("@wineops/"):], maxsplit=1)[0]
    pkg, slash, sub = rest.partition("/")
    return f"@wineops/{pkg}", slash + sub


def _is_test_or_tooling(rel_path: str) -> bool:
    """Files `vite build` never bundles: tests, stories, Playwright, Storybook config."""
    parts = rel_path.split("/")
    name = parts[-1]
    return (
        ".test." in name
        or ".spec." in name
        or ".stories." in name
        or "__tests__" in parts
        or "e2e" in parts
        or ".storybook" in parts
        or "node_modules" in parts
        or "dist" in parts
    )


def _covered(rel_path: str, paths: list[str]) -> bool:
    return any(rel_path == p or rel_path.startswith(p.rstrip("/") + "/") for p in paths)


def _workspace_packages(repo_root: str) -> dict[str, str]:
    """package.json `name` -> its packages/* directory (repo-relative), for each one that names itself.

    pnpm links a workspace dependency by this name, so this directory is where
    a bare `@wineops/<pkg>` import lands, whatever the directory is called. A
    package.json that cannot be read, or that has no string `name`, adds no
    entry; an import of that name is then reported as naming no package.
    """
    found: dict[str, str] = {}
    base = os.path.join(repo_root, "packages")
    try:
        entries = sorted(os.listdir(base))
    except OSError:
        return found
    for d in entries:
        try:
            with open(os.path.join(base, d, "package.json"), encoding="utf-8") as fh:
                name = json.load(fh).get("name")
        except (OSError, ValueError, AttributeError):
            continue
        if isinstance(name, str) and name:
            found.setdefault(name, f"packages/{d}")
    return found


def _sh_paths(sh_source: str) -> list[str]:
    """scripts/vercel_should_build.sh's PATHS entries, as the self-test's drift guard reads them.

    The block runs from a line that is `PATHS=(` to the next line that starts
    with `)`. An
    entry is a double-quoted string once each line's text from its first # on
    is dropped, so a path named only in a comment, whole-line or trailing, is
    not an entry. A single-quoted entry (one bash would read) is not read
    either, so a DEFAULT_PATHS entry given only that way shows as missing:
    the guard fails closed on it.
    """
    block = re.search(r"^PATHS=\(\n(.*?)^\)", sh_source, re.S | re.M)
    if not block:
        return []
    return [m for line in block.group(1).splitlines() for m in re.findall(r'"([^"]+)"', line.split("#", 1)[0])]


def _sh_drift(sh_source: str, default_paths: list[str]) -> list[str]:
    """The self-test's drift guard: [] only when every `default_paths` entry is a PATHS entry.

    It fails closed. A source with no PATHS entry at all (an empty file, which
    is also what an unreadable one is read as, a file with no `PATHS=(`
    block, or a block whose entries are all commented out) is reported as
    such, never compared as an empty list that nothing could be missing from.
    """
    entries = _sh_paths(sh_source)
    if not entries:
        return ["scripts/vercel_should_build.sh has no PATHS=( entry"]
    return [
        f"DEFAULT_PATHS entry {p} is not in scripts/vercel_should_build.sh's PATHS"
        for p in default_paths
        if p not in entries
    ]


def check_paths(
    repo_root: str, paths: list[str], roots: list[str] | None = None
) -> tuple[int, list[str], int]:
    """(exit code, problems, files scanned). 0 covered, 1 a gap, 2 cannot check.

    Starts from every non-test source file under `roots` (IMPORT_ROOTS unless
    given), follows every relative import and every bare `@wineops/...`
    import transitively (so a gateway file the web imports is scanned too,
    and ITS imports are followed), and reports: each reached file that no
    entry of `paths` covers; each workspace package directory a bare import
    lands in that no entry of `paths` covers; each bare `@wineops/` import
    whose name (after _workspace_spec) no packages/*/package.json gives, or
    that resolves to no file; each root
    with source files that `paths` does not cover; and each listed path that
    no longer exists, since `git log -- <missing path>` would silently watch
    nothing.
    """
    roots = list(IMPORT_ROOTS) if roots is None else roots
    problems: list[str] = []
    for p in paths:
        if not os.path.exists(os.path.join(repo_root, p)):
            problems.append(f"watched path {p} does not exist")
    workspace = _workspace_packages(repo_root)
    queue: list[str] = []
    for root in roots:
        found = 0
        for d, dirs, files in os.walk(os.path.join(repo_root, root)):
            # Sorted, so the walk, and which importer a problem names, is the
            # same on every filesystem.
            dirs[:] = sorted(x for x in dirs if x not in ("node_modules", "dist", ".turbo"))
            for f in sorted(files):
                rel = os.path.relpath(os.path.join(d, f), repo_root).replace(os.sep, "/")
                if f.endswith(_SOURCE_EXTS) and not _is_test_or_tooling(rel):
                    queue.append(rel)
                    found += 1
        # A root's own files start out `seen`, so a file import that reaches
        # them is never checked below. A root that `paths` does not cover is
        # therefore a gap of its own, even when nothing imports it.
        if found and not _covered(root, paths):
            problems.append(f"import root {root} has source files no watched path covers")
    if not queue:
        return 2, [f"scanned zero source files under {roots} in {repo_root}"], 0
    seen = set(queue)
    unwatched_packages: set[str] = set()
    scanned = 0
    while queue:
        rel = queue.pop()
        scanned += 1
        try:
            text = open(os.path.join(repo_root, rel), encoding="utf-8", errors="replace").read()
        except OSError as exc:
            problems.append(f"could not read {rel}: {exc}")
            continue
        bases = [
            os.path.normpath(os.path.join(os.path.dirname(rel), spec.split("?")[0])).replace(os.sep, "/")
            for spec in _REL_IMPORT_RE.findall(text)
        ]
        for spec in _WORKSPACE_IMPORT_RE.findall(text):
            name, sub = _workspace_spec(spec)
            pkg_dir = workspace.get(name)
            if pkg_dir is None:
                problems.append(f"{rel} imports {spec}, which no packages/*/package.json names")
                continue
            # Checked on the package directory, not only on the file the
            # import reaches: that file starts out `seen` when the package is
            # an import root, so the file check alone would pass a package
            # that is an import root but in no watched path.
            if not _covered(pkg_dir, paths) and pkg_dir not in unwatched_packages:
                unwatched_packages.add(pkg_dir)
                problems.append(f"{rel} imports {name}, whose workspace directory {pkg_dir} no watched path covers")
            # Normalised, as the relative bases above are: a sub-path that
            # climbs out with .. is then named as the file it reaches, not
            # counted as covered because its text starts with pkg_dir.
            base = os.path.normpath(f"{pkg_dir}/src{sub}").replace(os.sep, "/")
            if not any(os.path.isfile(os.path.join(repo_root, base + s)) for s in _RESOLVE_SUFFIXES):
                problems.append(f"{rel} imports {spec}, which resolves to no file under {pkg_dir}/src")
                continue
            bases.append(base)
        for base in bases:
            target = next(
                (base + s for s in _RESOLVE_SUFFIXES if os.path.isfile(os.path.join(repo_root, base + s))),
                None,
            )
            if target is None or target in seen:
                continue
            seen.add(target)
            if not _covered(target, paths):
                problems.append(f"{rel} imports {target}, which no watched path covers")
            if target.endswith(_SOURCE_EXTS):
                queue.append(target)
    return (1 if problems else 0), problems, scanned


def resolve_floor(repo_dir: str, sha: str, paths: list[str]) -> tuple[str | None, str]:
    """FLOOR as a full sha, or (None, why). The one resolution main() and --print-floor share."""
    try:
        raw = resolve_watched_commit.resolve(repo_dir, sha, paths)
        if raw is None:
            return None, (
                f"no commit at or before {sha} touches any of {paths}; the web has never "
                "had a build to compare against"
            )
        return git_rev_parse(repo_dir, raw), ""
    except (RuntimeError, ValueError) as exc:
        return None, f"could not resolve FLOOR: {exc}"


ADVICE = {
    STALE: (
        "mudavym.com has not picked up a web-affecting commit that should already be\n"
        "live. This is the exact shape of the 2026-09-21 defect (#421, #424 refused by\n"
        "Vercel's deployment cap and never retried). Check Vercel deployments for the\n"
        "expected commit BEFORE assuming a slow build — if it is missing entirely,\n"
        "recover with Vercel's dashboard 'Create Deployment' from branch main, never a\n"
        "CLI upload from a checkout (a CLI upload sends the local disk, not the git\n"
        "tree: on 2026-09-21 the root .vercelignore's bare `logs` dropped a tracked page\n"
        "from one, since anchored by #428; see ADR 0219)."
    ),
    PAGE_MALFORMED: (
        "The page answered 200 without a single, readable mudavym:commit tag. Either\n"
        "the served build predates ADR 0219 (a pre-guard build has no tag at all — the\n"
        "same STALE condition wearing a different shape), or something else is\n"
        "answering at this URL. Fetch it by hand and read the <head>."
    ),
    NETWORK_UNREACHABLE: (
        "The host never answered 200 within the deadline. Read the reason on the line\n"
        "above rather than assuming the host is down: a non-200 status means something\n"
        "answered but not with the page; a timeout means nothing answered at all."
    ),
    UNKNOWN_MARKER: (
        'Production is running A build, but it reports commit="unknown": no build\n'
        "variable reached it. Vercel sets VERCEL_GIT_COMMIT_SHA for a git-connected\n"
        "build: check the project was not deployed from a CLI upload, and that the\n"
        "project setting exposing System Environment Variables is on. After the Railway\n"
        "move ADR 0219 names, RAILWAY_GIT_COMMIT_SHA must reach the build step. This is\n"
        "deliberately NOT a pass: an audit that accepts \"unknown\" verifies nothing\n"
        "while reporting success."
    ),
    DIVERGENT: (
        "Production is serving a commit that is not on the branch this check trusts.\n"
        "Common causes: a preview deployment was promoted to production by hand, a\n"
        "duplicate Vercel project's build got aliased to mudavym.com, or this checkout\n"
        "is shallow and never fetched the real history (this workflow's checkout step\n"
        "needs fetch-depth: 0, the same requirement Stage 2 already has for the\n"
        "gateway)."
    ),
    CANNOT_RESOLVE: (
        "FLOOR or tip(main) could not be established before any polling started, so\n"
        "this check does not know what to compare production against. Read the reason\n"
        "on the line above: it is either a git history problem (fetch-depth: 0 needed)\n"
        "or the arguments this script was called with."
    ),
}


# ── CLI ──────────────────────────────────────────────────────────────────────


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--url", default="https://mudavym.com/", help="the served page to read")
    ap.add_argument("--sha", default="", help="the sha this run was invoked for")
    ap.add_argument(
        "--tip",
        default="",
        help="tip(main) if it may have moved since --sha; defaults to --sha",
    )
    ap.add_argument("--paths", nargs="+", default=list(DEFAULT_PATHS))
    ap.add_argument("--repo-dir", default=".", help="git checkout to read (needs full history)")
    ap.add_argument("--timeout-seconds", type=float, default=600.0)
    ap.add_argument("--poll-seconds", type=float, default=15.0)
    ap.add_argument(
        "--refresh-remote",
        default="",
        help="re-fetch main from this remote when a served commit is not an ancestor of tip",
    )
    ap.add_argument("--print-floor", action="store_true", help="print FLOOR for --sha and exit")
    ap.add_argument(
        "--check-paths",
        action="store_true",
        help="exit 1 if the web bundle imports a file --paths does not cover (no network, no git)",
    )
    ap.add_argument("--self-test", action="store_true")
    args = ap.parse_args(argv)

    if args.self_test:
        return _self_test()

    if args.check_paths:
        code, problems, scanned = check_paths(args.repo_dir, args.paths)
        for p in problems:
            print(f"  - {p}")
        if code == 0:
            print(f"PASS — {scanned} files scanned; every import the web bundle reaches is watched.")
        elif code == 1:
            print("FAIL — the watched-path list does not match what the web build reads, so a")
            print("stale build could pass. Update DEFAULT_PATHS in scripts/check_web_deployed_sha.py:")
            print("add each file or package directory named above (a package belongs in IMPORT_ROOTS")
            print("and scripts/vercel_should_build.sh's PATHS too), remove each listed path that no")
            print("longer exists. (exit 1)")
        else:
            print("CANNOT CHECK — nothing was scanned. (exit 2)")
        return code

    if not args.sha.strip():
        print("FAIL — --sha is empty, so FLOOR cannot be resolved. (exit 5)")
        return 5
    if not args.paths:
        print("FAIL — --paths is empty, so every commit would match. (exit 5)")
        return 5

    sha = args.sha.strip()
    floor, why = resolve_floor(args.repo_dir, sha, args.paths)
    if floor is None:
        print(f"FAIL — {why}. (exit 5)")
        return 5
    if args.print_floor:
        print(floor)
        return 0

    if not args.url.strip():
        print("FAIL — --url is empty, so there is nothing to read. (exit 5)")
        return 5
    try:
        tip = git_rev_parse(args.repo_dir, args.tip.strip() or sha)
        refresher = make_refresher(args.repo_dir, args.refresh_remote) if args.refresh_remote.strip() else None
    except (RuntimeError, ValueError) as exc:
        print(f"FAIL — could not resolve tip(main): {exc} (exit 5)")
        return 5

    try:
        floor_reaches_tip = is_ancestor(args.repo_dir, floor, tip)
    except RuntimeError as exc:
        print(f"FAIL — could not compare FLOOR against tip(main): {exc} (exit 5)")
        return 5
    if not floor_reaches_tip:
        print(
            f"FAIL — FLOOR {floor} is not an ancestor of tip(main) {tip}; refusing to "
            "check against an inconsistent range. If main has moved since --sha, pass "
            "a fresh --tip. (exit 5)"
        )
        return 5

    print(f"== Is {args.url} serving a web build between FLOOR {floor} and tip(main) {tip}?")
    try:
        state, detail = poll(
            args.url, floor, tip, args.repo_dir, args.timeout_seconds, args.poll_seconds, refresh_tip=refresher
        )
    except RuntimeError as exc:
        # A git failure mid-poll must not surface as a traceback's exit 1,
        # which is STALE's code.
        print(f"::error::CANNOT_RESOLVE — git failed while classifying: {exc}")
        print(ADVICE[CANNOT_RESOLVE])
        print("(exit 5)")
        return 5
    code = EXIT_FOR[state]
    if state in (MATCH, UNCHANGED, SUPERSEDED):
        print(f"PASS — {state}: {detail}")
        return 0
    print(f"::error::{state} — {detail}")
    print(ADVICE[state])
    print(f"(exit {code})")
    return code


# ── self-test ────────────────────────────────────────────────────────────────


def _run_cli(args: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, __file__, *args], capture_output=True, text=True, check=False
    )


def _self_test() -> int:  # noqa: C901 - a linear list of scenarios, not real branching complexity
    import tempfile
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    failures: list[str] = []

    def case(name: str, got, want) -> None:
        ok = got == want
        print(f"  [{'ok' if ok else 'FAIL'}] {name}: got {got!r}, want {want!r}")
        if not ok:
            failures.append(f"{name}: got {got!r}, want {want!r}")

    # ── drift guard: this script's constants vs build-provenance.ts's ──────
    ts_path = os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "..", "apps", "web", "src", "lib", "build-provenance.ts"
    )
    try:
        ts_source = open(ts_path, encoding="utf-8").read()
    except OSError as exc:
        failures.append(f"could not read {ts_path} to check for constant drift: {exc}")
        ts_source = ""
    if ts_source:
        name_match = re.search(r"COMMIT_META_NAME\s*=\s*'([^']+)'", ts_source)
        unknown_match = re.search(r"UNKNOWN_COMMIT\s*=\s*'([^']+)'", ts_source)
        case(
            "COMMIT_META_NAME matches apps/web/src/lib/build-provenance.ts",
            name_match.group(1) if name_match else None,
            COMMIT_META_NAME,
        )
        case(
            "UNKNOWN_COMMIT matches apps/web/src/lib/build-provenance.ts",
            unknown_match.group(1) if unknown_match else None,
            UNKNOWN_COMMIT,
        )

    # ── drift guard: DEFAULT_PATHS vs vercel_should_build.sh's PATHS ───────
    # Vercel skips a preview build when no PATHS entry changed, and this script
    # certifies the build by DEFAULT_PATHS. A path in the second and not the
    # first would let a commit skip its preview while the check still watched
    # it: packages/floor-core was missing from both until 2026-10-31.
    sh_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "vercel_should_build.sh")
    try:
        sh_source = open(sh_path, encoding="utf-8").read()
    except OSError as exc:
        failures.append(f"could not read {sh_path} to check for watched-path drift: {exc}")
        sh_source = ""
    # Run on whatever was read, an empty string included: _sh_drift fails
    # closed on a source with no PATHS entry, so an emptied file is a failure.
    case(
        "every DEFAULT_PATHS entry is in scripts/vercel_should_build.sh's PATHS",
        _sh_drift(sh_source, DEFAULT_PATHS),
        [],
    )
    # The guard itself, on synthetic PATHS lists: taking out its comparison,
    # or its fail-closed read, fails at least one of these.
    case(
        "_sh_drift: a DEFAULT_PATHS entry missing from PATHS is named",
        _sh_drift('PATHS=(\n  "apps/web"\n  "vercel.json"\n)\n', ["apps/web", "turbo.json"]),
        ["DEFAULT_PATHS entry turbo.json is not in scripts/vercel_should_build.sh's PATHS"],
    )
    case(
        "_sh_drift: PATHS holding every entry, and more, reports nothing",
        _sh_drift('PATHS=(\n  "apps/web"\n  "vercel.json"\n  "turbo.json"\n)\n', ["apps/web", "turbo.json"]),
        [],
    )
    no_entry = ["scripts/vercel_should_build.sh has no PATHS=( entry"]
    case("_sh_drift: an empty file fails closed", _sh_drift("", ["apps/web"]), no_entry)
    case(
        "_sh_drift: a PATHS block whose only entry is commented out fails closed",
        _sh_drift('PATHS=(\n  # "apps/web"\n)\n', ["apps/web"]),
        no_entry,
    )
    case(
        "_sh_paths: a path named only in a whole-line or trailing # comment is not an entry",
        _sh_paths('PATHS=(\n  "apps/web" # "packages/x"\n  # "packages/y"\n  "turbo.json"\n)\n'),
        ["apps/web", "turbo.json"],
    )
    case("_sh_paths: no PATHS=( block reads as no entries", _sh_paths('OTHER=(\n  "apps/web"\n)\n'), [])

    # ── extract_meta_commit: every reading branch, string-level ────────────
    case(
        "reads a well-formed tag",
        extract_meta_commit('<head><meta name="mudavym:commit" content="abc1234"></head>'),
        ("abc1234", "found"),
    )
    case(
        "attribute order does not matter",
        extract_meta_commit('<meta content="abc1234" name="mudavym:commit">')[0],
        "abc1234",
    )
    case(
        "single quotes are read the same as double",
        extract_meta_commit("<meta name='mudavym:commit' content='abc1234'>")[0],
        "abc1234",
    )
    case("a page with no such tag reads as missing", extract_meta_commit("<head><title>x</title></head>")[0], None)
    case(
        "a tag with empty content reads as missing, not as an empty match",
        extract_meta_commit('<meta name="mudavym:commit" content="">')[0],
        None,
    )
    case(
        "two disagreeing tags read as missing, not a coin flip",
        extract_meta_commit(
            '<meta name="mudavym:commit" content="aaa1111"><meta name="mudavym:commit" content="bbb2222">'
        )[0],
        None,
    )
    case(
        "two AGREEING tags still read as one value",
        extract_meta_commit(
            '<meta name="mudavym:commit" content="aaa1111"><meta name="mudavym:commit" content="aaa1111">'
        )[0],
        "aaa1111",
    )
    case(
        "an unrelated meta tag of the same shape is ignored",
        extract_meta_commit('<meta name="robots" content="noindex">')[0],
        None,
    )

    # ── a real, throwaway git repo — the technique resolve_watched_commit.py
    #    --self-test already uses, extended with a divergent sibling branch ──
    git_env = {
        **os.environ,
        "GIT_AUTHOR_NAME": "t",
        "GIT_AUTHOR_EMAIL": "t@t",
        "GIT_COMMITTER_NAME": "t",
        "GIT_COMMITTER_EMAIL": "t@t",
    }

    def run(repo: str, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True, check=True, env=git_env)

    def commit(repo: str, path: str, message: str) -> str:
        full = os.path.join(repo, path)
        os.makedirs(os.path.dirname(full) or repo, exist_ok=True)
        with open(full, "a") as f:
            f.write(message + "\n")
        run(repo, "add", path)
        run(repo, "commit", "-m", message)
        return run(repo, "rev-parse", "HEAD").stdout.strip()

    print("== check_web_deployed_sha self-test (a real git repo + a real HTTP server)")
    with tempfile.TemporaryDirectory() as scratch_root:
        repo = os.path.join(scratch_root, "repo")
        os.makedirs(repo)
        run(repo, "init", "-q")
        run(repo, "checkout", "-q", "-b", "main")

        c1_old_web = commit(repo, "apps/web/x.ts", "touch web (old)")
        commit(repo, "README.md", "docs only")
        c3_floor = commit(repo, "apps/web/y.ts", "touch web again (this becomes FLOOR)")
        c4_tip = commit(repo, "README.md", "docs only — this is --sha")

        # A commit that is real, but never merged into main: sibling of c4,
        # unreachable from anything on the main line. The DIVERGENT case.
        run(repo, "checkout", "-q", "-b", "side", c4_tip)
        c5_divergent = commit(repo, "apps/web/z.ts", "a web change on a branch nobody merged")
        run(repo, "checkout", "-q", "main")

        c6_superseded_web = commit(repo, "apps/web/w.ts", "a LATER web change, after --sha")
        c7_later_tip = commit(repo, "README.md", "docs only — this is a fresher --tip")

        floor = git_rev_parse(repo, resolve_watched_commit.resolve(repo, c4_tip, ["apps/web"]))
        case("FLOOR resolves to the last web-touching commit at or before --sha", floor, c3_floor)

        # classify_commit: every branch, against the real repo.
        case("MATCH: running is exactly tip(main)", classify_commit(repo, c4_tip, floor, c4_tip)[0], MATCH)
        case(
            "MATCH tolerates an abbreviated sha",
            classify_commit(repo, c4_tip[:10], floor, c4_tip)[0],
            MATCH,
        )
        case("UNCHANGED: running is FLOOR, tip has moved on with no web change", classify_commit(repo, c3_floor, floor, c4_tip)[0], UNCHANGED)
        case(
            "STALE: running predates FLOOR — the 2026-09-21 shape",
            classify_commit(repo, c1_old_web, floor, c4_tip)[0],
            STALE,
        )
        case(
            "DIVERGENT: running is real but not on the trusted branch",
            classify_commit(repo, c5_divergent, floor, c4_tip)[0],
            DIVERGENT,
        )
        case(
            "DIVERGENT: an sha this checkout has never heard of at all",
            classify_commit(repo, "f" * 40, floor, c4_tip)[0],
            DIVERGENT,
        )
        case(
            "PAGE_MALFORMED: an implausibly short value is refused before it reaches git",
            classify_commit(repo, "abc12", floor, c4_tip)[0],
            PAGE_MALFORMED,
        )
        case(
            "PAGE_MALFORMED: an option-shaped value never reaches a git argument list",
            classify_commit(repo, "--output=/tmp/x", floor, c4_tip)[0],
            PAGE_MALFORMED,
        )
        case(
            "PAGE_MALFORMED: a 40-character non-hex value is refused",
            classify_commit(repo, "g" * 40, floor, c4_tip)[0],
            PAGE_MALFORMED,
        )
        # SUPERSEDED needs a FRESHER tip than --sha resolved to, simulating
        # "main moved further while this check was polling".
        case(
            "SUPERSEDED: a later web-affecting merge already redeployed",
            classify_commit(repo, c6_superseded_web, floor, c7_later_tip)[0],
            SUPERSEDED,
        )

        # CLI-level cases, exercising main()'s own argument handling and the
        # FLOOR-not-ancestor-of-tip sanity guard.
        cli_ok = _run_cli(
            ["--sha", c4_tip, "--paths", "apps/web", "--repo-dir", repo, "--url", "http://127.0.0.1:1", "--timeout-seconds", "0", "--poll-seconds", "0"]
        )
        # Port 1 refuses instantly, so this exercises NETWORK_UNREACHABLE end-to-end via the real CLI.
        case("CLI: an unreachable URL is NETWORK_UNREACHABLE, exit 2", cli_ok.returncode, 2)

        cli_no_sha = _run_cli(["--repo-dir", repo])
        case("CLI: an empty --sha is CANNOT_RESOLVE, exit 5, not a silent pass", cli_no_sha.returncode, 5)

        cli_no_paths = _run_cli(["--sha", c4_tip, "--paths", "apps/mobile", "--repo-dir", repo])
        case("CLI: no matching watched path is CANNOT_RESOLVE, exit 5", cli_no_paths.returncode, 5)

        cli_inconsistent = _run_cli(
            ["--sha", c6_superseded_web, "--tip", c5_divergent, "--paths", "apps/web", "--repo-dir", repo]
        )
        case(
            "CLI: a --tip that FLOOR cannot reach is refused as inconsistent, exit 5",
            cli_inconsistent.returncode,
            5,
        )

        cli_floor = _run_cli(["--print-floor", "--sha", c4_tip, "--paths", "apps/web", "--repo-dir", repo])
        case(
            "CLI: --print-floor prints the same FLOOR the check uses, exit 0",
            (cli_floor.returncode, cli_floor.stdout.strip()),
            (0, c3_floor),
        )

        # ── --check-paths, on a synthetic tree (never the enclosing checkout) ──
        tree = os.path.join(scratch_root, "tree")

        def write(rel: str, text: str) -> None:
            full = os.path.join(tree, rel)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "w") as f:
                f.write(text)

        write("apps/web/src/Page.tsx", "import { rung } from '../../api-gateway/src/money/rung'\n")
        write("apps/api-gateway/src/money/rung.ts", "import { iso } from '../common/iso'\nexport const rung = iso\n")
        write("apps/api-gateway/src/common/iso.ts", "export const iso = 1\n")
        write("apps/web/src/Page.test.tsx", "import { x } from '../../api-gateway/src/test-only/x'\n")
        write("apps/api-gateway/src/test-only/x.ts", "export const x = 1\n")
        write("packages/ui/src/index.tsx", "export const Button = 1\n")
        both = ["apps/web", "packages/ui", "apps/api-gateway/src/money/rung.ts", "apps/api-gateway/src/common/iso.ts"]
        case("check_paths: every reached file watched is exit 0", check_paths(tree, both)[0], 0)
        case(
            "check_paths: a transitive import (rung.ts -> iso.ts) left unwatched is exit 1",
            check_paths(tree, both[:3])[0],
            1,
        )
        case(
            "check_paths: a direct import left unwatched is exit 1",
            check_paths(tree, ["apps/web", "packages/ui"])[0],
            1,
        )
        case(
            "check_paths: a test file's import is not part of the bundle",
            any("test-only" in p for p in check_paths(tree, ["apps/web", "packages/ui"])[1]),
            False,
        )
        case(
            "check_paths: a listed path that no longer exists is exit 1",
            check_paths(tree, both + ["apps/api-gateway/src/renamed.ts"])[0],
            1,
        )
        case(
            "check_paths: an empty tree is CANNOT CHECK, exit 2, never a pass",
            check_paths(os.path.join(scratch_root, "empty"), both)[0],
            2,
        )

        # ── bare `@wineops/<pkg>` imports, on their own synthetic trees ──────
        # packages/charts is no import root, so only the bare-import resolution
        # can reach it: these cases fail if that resolution is removed.
        def write_in(root: str, rel: str, text: str) -> None:
            full = os.path.join(root, rel)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "w") as f:
                f.write(text)

        ws = os.path.join(scratch_root, "ws-tree")
        write_in(ws, "apps/web/src/Chart.tsx", "import { bar } from '@wineops/charts'\n")
        write_in(ws, "apps/web/src/Grid.tsx", "export { pie } from '@wineops/charts/pie'\n")
        write_in(ws, "apps/web/src/Chart.test.tsx", "import { y } from '@wineops/test-only'\n")
        write_in(ws, "packages/charts/package.json", '{"name": "@wineops/charts"}\n')
        write_in(ws, "packages/charts/src/index.ts", "export const bar = 1\n")
        write_in(ws, "packages/charts/src/pie.ts", "export const pie = 2\n")
        ws_gap = check_paths(ws, ["apps/web"])
        case(
            "check_paths: a package the web imports by bare @wineops name, left unwatched, is exit 1",
            (ws_gap[0], any("packages/charts/src/index.ts" in p for p in ws_gap[1])),
            (1, True),
        )
        case(
            "check_paths: a bare @wineops/<pkg>/<sub> import resolves under the package's src/",
            any("packages/charts/src/pie.ts" in p for p in ws_gap[1]),
            True,
        )
        case(
            "check_paths: a bare import's package watched is exit 0, and a test file's bare import is not followed",
            check_paths(ws, ["apps/web", "packages/charts"]),
            (0, [], 4),
        )
        case(
            "check_paths: a package's src/ watched but not its directory is exit 1, naming the directory",
            check_paths(ws, ["apps/web", "packages/charts/src"]),
            (1, ["apps/web/src/Grid.tsx imports @wineops/charts, whose workspace directory packages/charts no watched path covers"], 4),
        )

        # The name, not the directory, decides where a bare import lands.
        kit = os.path.join(scratch_root, "kit-tree")
        write_in(kit, "apps/web/src/Chart.tsx", "import { bar } from '@wineops/charts'\n")
        write_in(kit, "packages/chart-kit/package.json", '{"name": "@wineops/charts"}\n')
        write_in(kit, "packages/chart-kit/src/index.ts", "export const bar = 1\n")
        case(
            "check_paths: a bare import lands in the packages/* directory whose package.json names it",
            check_paths(kit, ["apps/web", "packages/chart-kit"]),
            (0, [], 2),
        )

        roots = os.path.join(scratch_root, "roots-tree")
        write_in(roots, "apps/web/src/Floor.tsx", "import { heat } from '@wineops/floor-core'\n")
        write_in(roots, "packages/floor-core/package.json", '{"name": "@wineops/floor-core"}\n')
        write_in(roots, "packages/floor-core/src/index.ts", "export const heat = 1\n")
        floor_dir_gap = (
            "apps/web/src/Floor.tsx imports @wineops/floor-core, "
            "whose workspace directory packages/floor-core no watched path covers"
        )
        case(
            "check_paths: an apps/web file imports @wineops/floor-core and packages/floor-core is in "
            "neither the watched paths nor the import roots: exit 1",
            check_paths(roots, ["apps/web"], ["apps/web"]),
            (1, [floor_dir_gap, "apps/web/src/Floor.tsx imports packages/floor-core/src/index.ts, which no watched path covers"], 2),
        )
        case(
            "check_paths: packages/floor-core an import root but in no watched path: exit 1, root and import both named",
            check_paths(roots, ["apps/web"], ["apps/web", "packages/floor-core"]),
            (1, ["import root packages/floor-core has source files no watched path covers", floor_dir_gap], 2),
        )
        case(
            "check_paths: every import root watched is exit 0",
            check_paths(roots, ["apps/web", "packages/floor-core"], ["apps/web", "packages/floor-core"])[0],
            0,
        )

        ws_missing = os.path.join(scratch_root, "ws-missing")
        write_in(ws_missing, "apps/web/src/A.tsx", "import x from '@wineops/nowhere'\n")
        write_in(ws_missing, "apps/web/src/B.tsx", "import y from '@wineops/charts/missing'\n")
        write_in(ws_missing, "apps/web/src/C.tsx", "import z from '@wineops/broken'\n")
        write_in(ws_missing, "packages/charts/package.json", '{"name": "@wineops/charts"}\n')
        write_in(ws_missing, "packages/charts/src/index.ts", "export const bar = 1\n")
        write_in(ws_missing, "packages/broken/package.json", '{"name": \n')
        write_in(ws_missing, "packages/broken/src/index.ts", "export const z = 1\n")
        missing = check_paths(ws_missing, ["apps/web", "packages/charts", "packages/broken"])
        case(
            "check_paths: a bare @wineops import that no packages/*/package.json names, or that resolves "
            "to no file, is exit 1, never skipped",
            (
                missing[0],
                sorted(p for p in missing[1] if "@wineops/" in p),
            ),
            (
                1,
                [
                    "apps/web/src/A.tsx imports @wineops/nowhere, which no packages/*/package.json names",
                    "apps/web/src/B.tsx imports @wineops/charts/missing, which resolves to no file under packages/charts/src",
                    "apps/web/src/C.tsx imports @wineops/broken, which no packages/*/package.json names",
                ],
            ),
        )

        # Every specifier that starts with @wineops/ is read, whatever follows
        # the scope. A query or hash is dropped before the name is looked up,
        # on the package root as well as on a sub-path, so those three land
        # in their (unwatched) packages, and the path built from a trailing /
        # is normalised, so the file is named as itself; a name no package.json
        # gives, however it is spelled, is reported. Each spec that lands has
        # its own package, so each importer is named: the directory problem
        # is reported once per package.
        odd = os.path.join(scratch_root, "odd-tree")
        odd_specs = {
            "Raw.tsx": "@wineops/raw?raw",
            "Hash.tsx": "@wineops/hash#top",
            "SubRaw.tsx": "@wineops/subraw/sub?url",
            "Slash.tsx": "@wineops/slash/",
            "Cap.tsx": "@wineops/Nowhere",
            "Under.tsx": "@wineops/_nowhere",
            "Empty.tsx": "@wineops/",
        }
        for pkg in ("raw", "hash", "subraw", "slash"):
            write_in(odd, f"packages/{pkg}/package.json", f'{{"name": "@wineops/{pkg}"}}\n')
            write_in(odd, f"packages/{pkg}/src/index.ts", "export const a = 1\n")
        write_in(odd, "packages/subraw/src/sub.ts", "export const b = 1\n")
        for n, s in odd_specs.items():
            write_in(odd, f"apps/web/src/{n}", f"import a from '{s}'\n")
        odd_unnamed = [
            f"apps/web/src/{n} imports {odd_specs[n]}, which no packages/*/package.json names"
            for n in ("Cap.tsx", "Under.tsx", "Empty.tsx")
        ]
        odd_landed = [
            ("Raw.tsx", "raw", "index.ts"),
            ("Hash.tsx", "hash", "index.ts"),
            ("SubRaw.tsx", "subraw", "sub.ts"),
            ("Slash.tsx", "slash", "index.ts"),
        ]
        got_odd = check_paths(odd, ["apps/web"], ["apps/web"])
        case(
            "check_paths: every @wineops/ specifier is read: a query or hash is dropped before the name "
            "is looked up, and an empty, capitalised or _-led name is reported",
            (got_odd[0], sorted(got_odd[1])),
            (
                1,
                sorted(
                    odd_unnamed
                    + [
                        f"apps/web/src/{n} imports @wineops/{pkg}, whose workspace directory packages/{pkg} "
                        "no watched path covers"
                        for n, pkg, _f in odd_landed
                    ]
                    + [
                        f"apps/web/src/{n} imports packages/{pkg}/src/{f}, which no watched path covers"
                        for n, pkg, f in odd_landed
                    ]
                ),
            ),
        )
        got_odd_watched = check_paths(odd, ["apps/web"] + [f"packages/{pkg}" for _n, pkg, _f in odd_landed], ["apps/web"])
        case(
            "check_paths: a query or hash import of a watched package resolves to a file; only the unnamed are left",
            (got_odd_watched[0], sorted(got_odd_watched[1])),
            (1, sorted(odd_unnamed)),
        )

        # A bare sub-path that climbs out of its package with .. reaches a
        # file outside it. The package is watched here, so only normalising
        # the path stops that file passing as covered by its text's prefix.
        climb = os.path.join(scratch_root, "climb-tree")
        write_in(climb, "apps/web/src/Climb.tsx", "import a from '@wineops/fc/../../../gw/out'\n")
        write_in(climb, "packages/fc/package.json", '{"name": "@wineops/fc"}\n')
        write_in(climb, "packages/fc/src/index.ts", "export const a = 1\n")
        write_in(climb, "gw/out.ts", "export const b = 1\n")
        case(
            "check_paths: a bare sub-path that climbs out of its watched package with .. is followed "
            "to the file it names, and that file's own coverage decides",
            check_paths(climb, ["apps/web", "packages/fc"], ["apps/web"]),
            (1, ["apps/web/src/Climb.tsx imports gw/out.ts, which no watched path covers"], 2),
        )

        # Every import form the docstring says is read, once as a bare
        # @wineops import and once as a relative one, each into its own
        # unwatched target, so a pattern that stops reading any one form
        # loses that form's lines from the list below. (Taking only the
        # `@import` alternative out changes nothing: `\bimport` also matches
        # the import in `@import`.)
        forms = os.path.join(scratch_root, "forms-tree")
        form_files = {
            "from": ("From.tsx", "import {{ a }} from '{}'\n"),
            "side": ("Side.tsx", "import '{}'\n"),
            "dyn": ("Dyn.tsx", "export const load = () => import('{}')\n"),
            "req": ("Req.cjs", "module.exports = require('{}')\n"),
            "css": ("style.css", "@import '{}';\n"),
        }
        for form, (name, line) in form_files.items():
            ext = ".css" if form == "css" else ".ts"
            write_in(forms, f"packages/{form}/package.json", f'{{"name": "@wineops/{form}"}}\n')
            write_in(forms, f"packages/{form}/src/index{ext}", "export const a = 1\n" if ext == ".ts" else "a{}\n")
            bare = f"@wineops/{form}" if form != "css" else "@wineops/css/index.css"
            write_in(forms, f"apps/web/src/bare/{name}", line.format(bare))
            write_in(forms, f"gw/{form}{ext}", "export const a = 1\n" if ext == ".ts" else "a{}\n")
            rel = f"../../../../gw/{form}" if form != "css" else "../../../../gw/css.css"
            write_in(forms, f"apps/web/src/rel/{name}", line.format(rel))
        got_forms = check_paths(forms, ["apps/web"], ["apps/web"])
        case(
            "check_paths: from, side-effect import, import(, require( and CSS @import are each read, bare and relative",
            (got_forms[0], sorted(got_forms[1])),
            (
                1,
                sorted(
                    [
                        f"apps/web/src/bare/{n} imports @wineops/{f}, whose workspace directory packages/{f} "
                        "no watched path covers"
                        for f, (n, _l) in form_files.items()
                    ]
                    + [
                        f"apps/web/src/bare/{n} imports packages/{f}/src/index{'.css' if f == 'css' else '.ts'}, "
                        "which no watched path covers"
                        for f, (n, _l) in form_files.items()
                    ]
                    + [
                        f"apps/web/src/rel/{n} imports gw/{f}{'.css' if f == 'css' else '.ts'}, "
                        "which no watched path covers"
                        for f, (n, _l) in form_files.items()
                    ]
                ),
            ),
        )

        # ── a real HTTP server, for the end-to-end poll() path ──────────────
        state_holder = {"body": "", "status": 200}

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802 - stdlib naming
                payload = state_holder["body"].encode()
                self.send_response(state_holder["status"])
                self.send_header("Content-Type", "text/html")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, *_args):  # silence default stderr logging
                pass

        server = HTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        origin = f"http://127.0.0.1:{server.server_address[1]}/"

        def page(commit_value: str) -> str:
            return f'<!doctype html><html><head><meta name="mudavym:commit" content="{commit_value}"></head></html>'

        def poll_once(body: str, status: int, floor_c: str, tip_c: str):
            state_holder["body"] = body
            state_holder["status"] = status
            return poll(origin, floor_c, tip_c, repo, timeout_seconds=0, poll_seconds=0, sleep=lambda _s: None)

        got_state, _ = poll_once(page(c4_tip), 200, floor, c4_tip)
        case("poll(): a served MATCH page ends the loop at exit 0", (got_state, EXIT_FOR[got_state]), (MATCH, 0))

        got_state, _ = poll_once(page(c1_old_web), 200, floor, c4_tip)
        case("poll(): a served STALE page reports exit 1", (got_state, EXIT_FOR[got_state]), (STALE, 1))

        got_state, _ = poll_once("<head><title>moved</title></head>", 200, floor, c4_tip)
        case("poll(): a page with no tag at all is PAGE_MALFORMED, exit 2", (got_state, EXIT_FOR[got_state]), (PAGE_MALFORMED, 2))

        got_state, _ = poll_once("", 502, floor, c4_tip)
        case("poll(): a 502 is NETWORK_UNREACHABLE, exit 2", (got_state, EXIT_FOR[got_state]), (NETWORK_UNREACHABLE, 2))

        got_state, _ = poll_once(page(UNKNOWN_COMMIT), 200, floor, c4_tip)
        case(
            'poll(): commit="unknown" is UNKNOWN_MARKER, exit 3 — never a pass',
            (got_state, EXIT_FOR[got_state]),
            (UNKNOWN_MARKER, 3),
        )

        got_state, _ = poll_once(page(c5_divergent), 200, floor, c4_tip)
        case("poll(): a served DIVERGENT commit reports exit 4", (got_state, EXIT_FOR[got_state]), (DIVERGENT, 4))

        got_state, _ = poll_once(page(c6_superseded_web), 200, floor, c7_later_tip)
        case("poll(): a served SUPERSEDED commit passes, exit 0", (got_state, EXIT_FOR[got_state]), (SUPERSEDED, 0))

        got_state, _ = poll_once(page(c3_floor), 200, floor, c4_tip)
        case("poll(): a served UNCHANGED commit passes, exit 0", (got_state, EXIT_FOR[got_state]), (UNCHANGED, 0))

        # main() end to end, as deploy.yml runs it. The step passes or fails on
        # main()'s exit code, and every case above reads poll()'s or
        # EXIT_FOR's value instead: with only those, main() could report
        # STALE as a pass and this self-test stayed green (mutation-tested
        # at the last call, 2026-09-22).
        for served, want_code, label in (
            (page(c4_tip), 0, "MATCH"),
            (page(c1_old_web), 1, "STALE"),
            ("<head><title>moved</title></head>", 2, "PAGE_MALFORMED"),
            (page(UNKNOWN_COMMIT), 3, "UNKNOWN_MARKER"),
            (page(c5_divergent), 4, "DIVERGENT"),
        ):
            state_holder["body"] = served
            state_holder["status"] = 200
            cli_served = _run_cli(
                ["--sha", c4_tip, "--paths", "apps/web", "--repo-dir", repo, "--url", origin,
                 "--timeout-seconds", "0", "--poll-seconds", "0"]
            )
            case(f"CLI end to end: a served {label} page exits {want_code}", cli_served.returncode, want_code)

        # ── main moves DURING the check: a real clone, a real `git fetch` ──
        # The clone is the CI checkout (tip frozen at c7); a merge then lands
        # on origin (c8) and "Vercel" serves it before the check polls.
        clone = os.path.join(scratch_root, "clone")
        subprocess.run(["git", "clone", "-q", repo, clone], capture_output=True, text=True, check=True, env=git_env)
        c8_landed_late = commit(repo, "README.md", "docs only — merged while the audit was waiting")

        def poll_clone(served: str, refresher):
            state_holder["body"] = page(served)
            state_holder["status"] = 200
            return poll(
                origin, floor, c7_later_tip, clone, timeout_seconds=0, poll_seconds=0,
                sleep=lambda _s: None, refresh_tip=refresher,
            )[0]

        case(
            "moving main, no refresh: a merge newer than the frozen tip reads DIVERGENT",
            poll_clone(c8_landed_late, None),
            DIVERGENT,
        )
        case(
            "moving main, refresh: one git fetch finds the new tip, the audit passes",
            poll_clone(c8_landed_late, make_refresher(clone, "origin", "main")),
            MATCH,
        )
        case(
            "refresh does not launder a commit that is off main after fetching",
            poll_clone(c5_divergent, make_refresher(clone, "origin", "main")),
            DIVERGENT,
        )
        case(
            "a refresh that fails stays DIVERGENT (never a pass)",
            poll_clone(c8_landed_late, lambda: (None, "fetch refused")),
            DIVERGENT,
        )
        case(
            "a fetched tip that does not descend from the old one (main rewritten) is not adopted",
            poll_clone(c5_divergent, lambda: (c5_divergent, "")),
            DIVERGENT,
        )
        try:
            make_refresher(clone, "--upload-pack=x", "main")
            refused = False
        except ValueError:
            refused = True
        case("an option-shaped remote name is refused", refused, True)

        # The self-test must be able to fail — a guard whose own test cannot
        # go red is the same fault one level up (checks-cannot-see-their-own-removal).
        sanity_state, _ = classify_commit(repo, c1_old_web, floor, c4_tip)
        if sanity_state != STALE:
            failures.append("classify_commit() no longer reports STALE for a build older than FLOOR")

        server.shutdown()

    if failures:
        print("\nFAIL — self-test found:")
        for f in failures:
            print(f"  - {f}")
        return 1
    print("\nPASS — every state reachable (MATCH/UNCHANGED/SUPERSEDED/STALE/PAGE_MALFORMED/")
    print("NETWORK_UNREACHABLE/UNKNOWN_MARKER/DIVERGENT/CANNOT_RESOLVE), stale and divergent included.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
