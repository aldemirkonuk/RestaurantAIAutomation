#!/usr/bin/env python3
"""The mechanical half of the batch verifier (.claude/skills/verify-batch).

    verify_batch.py --base origin/main [--jobs 3] [--out DIR] [--only guard,web]

Runs, several at a time: every offline guard CI runs, the typecheck and the
tests related to what changed in each workspace, the web build, the gateway
boot, and the crowding measurement of each changed page.

Exit 0  everything that applies ran and passed
Exit 1  something failed
Exit 2  something that applies could not run. That is not a pass.
"""
import argparse
import concurrent.futures as cf
import json
import os
import pathlib
import re
import socket
import subprocess
import sys
import tempfile
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
WEB = ROOT / "apps/web"
FIXTURES = WEB / "e2e/ux/fixtures"
PAGE = re.compile(r"apps/web/src/pages/([a-z-]+)/")
SHARED_LOOK = ("apps/web/src/components/mudavym/", "apps/web/src/lib/mudavym/", "apps/web/src/styles/")


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True)


def guard_commands(ci_text):
    """Read from ci.yml, so a guard CI gains is one this gains."""
    found = re.findall(r"run:\s*((?:python3 |node )?(?:\./)?scripts/check_\S+(?: --self-test)?)\s*$", ci_text, re.M)
    return sorted(set(found))


def plan(files, out):
    """(name, command, cwd) for everything the change calls for."""

    def under(prefix):
        return [f[len(prefix):] for f in files if f.startswith(prefix) and (ROOT / f).exists()]

    def code(names, *ends):
        return [n for n in names if n.endswith(ends) and not n.endswith(".d.ts")]

    jobs = [
        (f"guard {g.split('scripts/')[1]}", g.split(), ROOT)
        for g in guard_commands((ROOT / ".github/workflows/ci.yml").read_text())
    ]
    shared = bool(under("packages/")) or "pnpm-lock.yaml" in files
    web = under("apps/web/")
    gateway = under("apps/api-gateway/")
    mobile = under("apps/mobile/")

    if web or shared:
        jobs.append(("web typecheck", ["npx", "tsc", "--noEmit"], WEB))
        jobs.append(("web build", ["npx", "vite", "build", "--outDir", str(out / "web-dist"), "--emptyOutDir"], WEB))
        src = code(web, ".ts", ".tsx", ".css", ".mjs")
        if shared:
            jobs.append(("web tests", ["npx", "vitest", "run"], WEB))
        elif src:
            jobs.append(("web tests", ["npx", "vitest", "related", "--run", *src], WEB))
    if gateway or shared:
        d = ROOT / "apps/api-gateway"
        jobs.append(("gateway typecheck", ["npx", "tsc", "--noEmit", "-p", "tsconfig.spec.json"], d))
        jobs.append(("gateway boots", ["./scripts/check_gateway_boots.sh"], ROOT))
        src = code(gateway, ".ts")
        if shared:
            jobs.append(("gateway tests", ["npx", "jest"], d))
        elif src:
            jobs.append(("gateway tests", ["npx", "jest", "--passWithNoTests", "--findRelatedTests", *src], d))
    if mobile or shared:
        d = ROOT / "apps/mobile"
        jobs.append(("mobile typecheck", ["npx", "tsc", "--noEmit"], d))
        jobs.append(("mobile tests", ["npx", "jest"], d))
    if code(under("services/agent-orchestrator/"), ".py"):
        jobs.append(("python tests", [sys.executable, "-m", "pytest", "-q", "--no-header"], ROOT / "services/agent-orchestrator"))
    if under("scripts/lanes/"):
        jobs.append(("lane map", [sys.executable, "scripts/lanes/check.py"], ROOT))
    return jobs


def state_of(name, code):
    if code == 0:
        return "passed"
    if code in (126, 127) or (code == 2 and name.startswith(("guard", "pages"))):
        return "could not run"
    return "failed"


def run(job, out):
    name, cmd, cwd = job
    log = out / (re.sub(r"\W+", "-", name)[:80] + ".log")
    start = time.time()
    try:
        with log.open("w") as fh:
            code = subprocess.run(
                cmd, cwd=cwd, stdout=fh, stderr=subprocess.STDOUT, timeout=1500, env={**os.environ, "CI": "1"}
            ).returncode
    except (OSError, subprocess.TimeoutExpired) as e:
        return dict(name=name, state="could not run", why=str(e)[:200], log=str(log))
    return dict(name=name, state=state_of(name, code), code=code, seconds=round(time.time() - start), log=str(log))


def pages_to_measure(files):
    if any(f.startswith(SHARED_LOOK) for f in files):
        return sorted(p.stem for p in FIXTURES.glob("[a-z]*.mjs"))
    return sorted({m[1] for f in files if (m := PAGE.match(f))})


def measure_pages(files, out):
    pages = pages_to_measure(files)
    rows = [
        dict(name=f"page {p}", state="could not run", why="no fixture")
        for p in pages
        if not (FIXTURES / f"{p}.mjs").exists()
    ]
    pages = [p for p in pages if (FIXTURES / f"{p}.mjs").exists()]
    if not pages:
        return rows
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = subprocess.Popen(
        ["npx", "vite", "--host", "127.0.0.1", "--port", str(port), "--strictPort"],
        cwd=WEB, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True,
    )
    try:
        for _ in range(60):
            with socket.socket() as s:
                if s.connect_ex(("127.0.0.1", port)) == 0:
                    break
            time.sleep(0.5)
        cmd = ["node", "apps/web/e2e/ux/measure.mjs", "--base", f"http://127.0.0.1:{port}",
               "--out", str(out / "pages"), "--pages", ",".join(pages)]
        rows.append(run(("pages " + ",".join(pages), cmd, ROOT), out))
    finally:
        os.killpg(server.pid, 15)
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="origin/main")
    ap.add_argument("--jobs", type=int, default=3)
    ap.add_argument("--out", type=pathlib.Path)
    ap.add_argument("--only", default="", help="comma list of name prefixes; never a verdict")
    a = ap.parse_args()
    out = (a.out or pathlib.Path(tempfile.mkdtemp(prefix="verify-batch-"))).resolve()
    out.mkdir(parents=True, exist_ok=True)

    diff = git("diff", "--name-only", "-z", f"{a.base}...HEAD")
    files = [f for f in diff.stdout.split("\0") if f]
    if diff.returncode or not files:
        print("could not check:", diff.stderr.strip() or f"nothing changed since {a.base}")
        return 2
    if git("status", "--porcelain", "-uno").stdout.strip():
        print("could not check: uncommitted changes, so what is tested is not what would merge")
        return 2

    only = tuple(w for w in a.only.split(",") if w)
    jobs = [j for j in plan(files, out) if not only or j[0].startswith(only)]
    with cf.ThreadPoolExecutor(a.jobs) as pool:
        results = list(pool.map(lambda j: run(j, out), jobs))
    if not only or "page" in only:
        results += measure_pages(files, out)

    migrations = [f for f in files if f.startswith("supabase/migrations/")]
    head = git("rev-parse", "HEAD").stdout.strip()
    report = dict(head=head, files=len(files), migrations=migrations, results=results)
    (out / "report.json").write_text(json.dumps(report, indent=1))

    failed = [r for r in results if r["state"] == "failed"]
    unrun = [r for r in results if r["state"] == "could not run"]
    for r in failed + unrun:
        print(f"{r['state'].upper()}: {r['name'][:80]}  {r.get('why', '')} {r.get('log', '')}")
    if migrations:
        print("MIGRATIONS reach the live database on merge, and a revert does not undo them:", *migrations, sep="\n  ")
    if only:
        print(f"PARTIAL RUN ({a.only}): not a verdict on the batch")
    passed = len(results) - len(failed) - len(unrun)
    print(f"{head[:12]}: {passed} passed, {len(failed)} failed, {len(unrun)} could not run. {out}/report.json")
    if failed:
        return 1
    return 2 if unrun or only or not results else 0


if __name__ == "__main__":
    sys.exit(main())
