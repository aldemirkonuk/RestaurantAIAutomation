"""Supply-chain and CI hardening (security audit SC-04 .. SC-10, F-08).

Text-level checks, no network and no PyYAML (the `scripts-tests` CI job installs
only pytest and httpx). Each test names the audit finding it holds in place, so a
revert of one fix turns exactly one test red.

    python3 -P -m pytest -c /dev/null --confcutdir=scripts scripts/test_supply_chain_hardening.py -q

SUPPLY_CHAIN_ROOT points the suite at another checkout; the fail-before proof
runs it against an export of the commit before the fixes.
"""

from __future__ import annotations

import json
import os
import pathlib
import re

ROOT = pathlib.Path(os.environ.get("SUPPLY_CHAIN_ROOT") or pathlib.Path(__file__).resolve().parent.parent)
WORKFLOWS = sorted((ROOT / ".github" / "workflows").glob("*.yml"))
SHA40 = re.compile(r"^[0-9a-f]{40}$")


def _read(rel: str) -> str:
    return (ROOT / rel).read_text()


# --- SC-08: actions pinned to a commit, least privilege, no script injection ---


def test_workflows_were_found():
    assert len(WORKFLOWS) >= 6, f"expected the repo's workflows under {ROOT}/.github/workflows"


def test_sc08_every_action_is_pinned_to_a_full_commit_sha():
    unpinned = []
    for wf in WORKFLOWS:
        for n, line in enumerate(wf.read_text().splitlines(), 1):
            m = re.match(r"^\s*(?:-\s+)?uses:\s*(\S+)", line)
            if not m or m.group(1).startswith("./"):
                continue
            ref = m.group(1).split("@", 1)[1] if "@" in m.group(1) else ""
            if not SHA40.match(ref):
                unpinned.append(f"{wf.name}:{n} {m.group(1)}")
    assert not unpinned, "actions not pinned to a 40-hex commit sha:\n" + "\n".join(unpinned)


def test_sc08_every_workflow_declares_a_top_level_permissions_block():
    missing = [wf.name for wf in WORKFLOWS if not re.search(r"^permissions:", wf.read_text(), re.M)]
    assert not missing, f"no top-level `permissions:` (the token falls back to the repo default): {missing}"


def test_sc08_workflow_default_token_is_not_wider_than_read():
    for wf in WORKFLOWS:
        m = re.search(r"^permissions:\s*\n((?:[ \t]+.*\n|[ \t]*\n)+)", wf.read_text(), re.M)
        if not m or wf.name == "pr-audit-gate.yml":
            continue  # the gate documents each write scope inline and is owner-gated
        block = m.group(1)
        # `permissions: {}` and `contents: read` pass; any `: write` at the workflow level does not
        if wf.name in ("ci.yml", "schema-parity.yml", "loop-watcher.yml", "agent-cards-weekly.yml"):
            assert ": write" not in block, f"{wf.name} grants a write scope to every job"


def test_sc08_rollback_input_reaches_the_shell_through_env_only():
    text = _read(".github/workflows/deploy.yml")
    uses = [ln for ln in text.splitlines() if "inputs.rollback_target_sha" in ln]
    assert uses, "deploy.yml no longer reads rollback_target_sha"
    for ln in uses:
        stripped = ln.strip()
        # allowed: the dispatch input declaration and the env: mapping that carries it
        assert (
            stripped.startswith("rollback_target_sha:") or stripped.startswith("INPUT_ROLLBACK_TARGET_SHA:")
        ), f"rollback_target_sha is interpolated outside an env mapping: {stripped!r}"
    assert re.search(r'TARGET="\$INPUT_ROLLBACK_TARGET_SHA"', text), "the script must read the env var"
    assert "[0-9a-fA-F]{7,40}" in text, "the value must be checked to be a hex revision before it is printed"


def test_sc08_e2e_url_overrides_cannot_redirect_secrets():
    # Already held at the audited base (re-audit 2026-09-17, N4): an input may only name the
    # host the secret already names. Kept here so a revert is not silent.
    text = _read(".github/workflows/e2e-prod.yml")
    assert "api_url names a host this workflow may not target" in text
    assert "base_url names a host this workflow may not target" in text


# --- SC-07: images --------------------------------------------------------------

DOCKERFILES = ["apps/api-gateway/Dockerfile", "services/agent-orchestrator/Dockerfile"]


def test_sc07_base_images_are_pinned_by_digest():
    for rel in DOCKERFILES:
        froms = re.findall(r"^FROM\s+(\S+)", _read(rel), re.M)
        assert froms, rel
        for ref in froms:
            if ref in ("base", "deps", "builder", "prod-deps", "runner"):
                continue  # a stage alias, not an image
            assert re.search(r"@sha256:[0-9a-f]{64}$", ref), f"{rel}: {ref} is not pinned by digest"


def test_sc07_node_is_a_maintained_lts_line():
    text = _read("apps/api-gateway/Dockerfile")
    majors = {int(m) for m in re.findall(r"^FROM\s+node:(\d+)", text, re.M)}
    assert majors and min(majors) >= 22, f"node {majors} is below 22 LTS (20 reached end of life 2026-04-30)"
    ci = _read(".github/workflows/ci.yml")
    assert re.search(r'NODE_VERSION:\s*"22\.x"', ci), "CI must test on the node the image runs"


def test_sc07_images_do_not_run_as_root():
    for rel in DOCKERFILES:
        users = re.findall(r"^USER\s+(\S+)", _read(rel), re.M)
        assert users and users[-1] not in ("root", "0"), f"{rel}: last USER is {users[-1:]}"


def test_sc07_gateway_runtime_image_ships_no_dev_dependencies():
    text = _read("apps/api-gateway/Dockerfile")
    assert re.search(r"pnpm install[^\n]*--prod", text), "no production-only install stage"
    runner = text.split("AS runner", 1)[1]
    assert not re.search(r"COPY --from=builder\s+\S*node_modules", runner), (
        "the runtime image copies the builder's node_modules (devDependencies included)"
    )
    assert "npm install -g pnpm" not in runner, "pnpm is not needed to run `node dist/main`"


def test_sc07_dockerignore_keeps_secrets_out_of_both_contexts():
    for rel in (".dockerignore", "services/agent-orchestrator/.dockerignore"):
        text = _read(rel)
        assert re.search(r"^\.env$", text, re.M) and re.search(r"^\.env\.\*$", text, re.M), rel
        assert re.search(r"^\.git$", text, re.M), rel
    assert re.search(r"^tests$", _read("services/agent-orchestrator/.dockerignore"), re.M)


def test_sc07_dependabot_watches_docker_and_actions_weekly():
    text = _read(".github/dependabot.yml")
    assert text.count('package-ecosystem: "docker"') >= 2, "base-image digests would never move"
    gha = text.split('package-ecosystem: "github-actions"', 1)[1]
    assert 'interval: "weekly"' in gha.split("package-ecosystem", 1)[0], "SHA-pinned actions need a weekly bump"


# --- SC-09: compose ---------------------------------------------------------------

COMPOSE = ["docker-compose.yml", "docker-compose.override.yml", "docker/label-studio/docker-compose.yml"]


def test_sc09_published_ports_are_bound_to_loopback():
    for rel in COMPOSE:
        for ln in _read(rel).splitlines():
            m = re.match(r'^\s*-\s*"?(\d[\d.:]*:\d+(?::\d+)?)"?', ln)
            if m and not ln.strip().startswith("#"):
                assert m.group(1).startswith("127.0.0.1:"), f"{rel}: {ln.strip()} is published on every interface"


def test_sc09_no_committed_default_passwords():
    banned = ("wineops_secret", "wineops2026", "labelstudio_pass", ":-admin}")
    for rel in COMPOSE:
        text = _read(rel)
        for b in banned:
            assert b not in text, f"{rel} still carries the committed value {b!r}"
        for ln in text.splitlines():
            if re.search(r"(PASSWORD|PASS|SECRET)\b", ln) and "${" in ln and not ln.strip().startswith("#"):
                assert ":?" in ln or ":-}" in ln, f"{rel}: a password variable has a default: {ln.strip()}"


def test_sc09_no_removed_default_credential_survives_in_scripts_or_docs():
    # The compose files were not the only place the removed values lived: shell helpers printed or
    # sent them and the docker docs and the root completion note repeated them.
    banned = ("wineops_secret", "wineops2026", "labelstudio_pass")
    roots = ["scripts", "docker"]
    files = [f for f in os.listdir(str(ROOT)) if f.endswith((".md", ".sh", ".yml", ".env", ".example"))]
    this = os.path.abspath(__file__)
    paths = [os.path.join(str(ROOT), f) for f in files]
    for r in roots:
        for dp, dns, fns in os.walk(os.path.join(str(ROOT), r)):
            dns[:] = [d for d in dns if d not in ("node_modules", "__pycache__", ".git")]
            paths += [os.path.join(dp, f) for f in fns]
    for path in paths:
        if os.path.abspath(path) == this or not os.path.isfile(path):
            continue
        try:
            text = open(path, encoding="utf-8").read()
        except (UnicodeDecodeError, OSError):
            continue
        for b in banned:
            assert b not in text, f"{os.path.relpath(path, str(ROOT))} still carries the removed value {b!r}"


def test_sc09_health_check_reads_rabbitmq_credentials_from_the_environment():
    text = _read("scripts/health-check.sh")
    assert "RABBITMQ_USER" in text and "RABBITMQ_PASS" in text
    assert "-u wineops" not in text


# --- SC-10: build scripts ---------------------------------------------------------


def test_sc10_only_an_allowlist_of_dependencies_may_run_build_scripts():
    pnpm = json.loads(_read("package.json"))["pnpm"]
    allow = pnpm.get("onlyBuiltDependencies")
    assert allow, "pnpm 9 runs every dependency's lifecycle script unless this allowlist exists"
    # derived 2026-12-04 from the registry manifest of all 2189 lockfile packages: the only ones
    # carrying preinstall/install/postinstall are @nestjs/core and core-js(-pure) (advert only),
    # dtrace-provider (never wanted), fsevents (ships a prebuilt binary), and these three
    assert set(allow) == {"@swc/core", "bcrypt", "esbuild"}
    assert "neverBuiltDependencies" not in pnpm, "pnpm refuses both lists at once"


# --- SC-04: the reachable advisories ------------------------------------------------


def test_sc04_reachable_runtime_advisories_are_resolved_in_the_lockfile():
    lock = _read("pnpm-lock.yaml")
    # (vulnerable lockfile entry, why it mattered) -- each was clean-checked at its target version
    gone = {
        "  body-parser@1.20.3:": "GHSA-27r3-jxmh-p828 unauthenticated DoS on every JSON route",
        "  nodemailer@10.0.10:": "5 advisories in address parsing",
        "  socket.io-parser@4.2.5:": "GHSA-2m8v-j782-fhvr, GHSA-677m-j7p3-52f9",
        "  engine.io@6.6.5:": "4 advisories",
        "  ws@8.18.3:": "GHSA-37g9-w4hg-h9qr, GHSA-58qx-3vcg-4xpx, GHSA-96hv-2xvq-fx4p",
        "  node-forge@1.3.3:": "26 advisories, reached through passport-azure-ad > node-jose",
    }
    left = [f"{k.strip()} ({why})" for k, why in gone.items() if k in lock]
    assert not left, "still resolved in pnpm-lock.yaml:\n" + "\n".join(left)
    ov = json.loads(_read("package.json"))["pnpm"]["overrides"]
    assert ov.get("body-parser") == "1.20.9" and ov.get("engine.io") == "6.6.13" and ov.get("node-forge") == "1.4.4"
    assert re.search(r'"nodemailer":\s*"\^10\.6\.3"', _read("apps/api-gateway/package.json"))


# --- SC-06: secret scan ---------------------------------------------------------------


def test_sc06_ci_scans_the_diff_for_secrets_and_the_gate_depends_on_it():
    ci = _read(".github/workflows/ci.yml")
    assert re.search(r"^  secret-scan:", ci, re.M), "no secret-scan job"
    job = ci.split("  secret-scan:", 1)[1].split("\n  no-seeded-defaults:", 1)[0]
    assert "--log-opts" in job and "--redact" in job
    assert "--all" not in job and "detect" not in job, "a full-history scan is red on day one"
    assert "sha256sum -c" in job, "the downloaded scanner must be checksum-verified"
    needs = ci.split("ci-complete:", 1)[1].split("steps:", 1)[0]
    assert "secret-scan" in needs, "CI Complete would pass while the secret scan fails"
    assert (ROOT / ".gitleaks.toml").exists()


# --- F-08: disclosure policy -------------------------------------------------------------


def test_f08_security_policy_has_a_private_reporting_route():
    text = _read("SECURITY.md")
    assert re.search(r"privately", text, re.I) and "Report a vulnerability" in text
    assert re.search(r"within \d+ business days", text)
