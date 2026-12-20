# 0441 — Retire process decisions and tooling that no longer pay for themselves

- **Status:** Locked for the four groups; the per-ADR selection awaits the founder's review of this branch
- **Date:** 2026-12-19
- **Decider:** Aldemir (founder)
- **Keywords:** retire, tombstone, audit gate, org structure, agent cards, loop contract, citation pairing

## Context

The founder, 2026-12-19: "remove all the old legacy not needed ones that are either casuing bottleneck, inefficiency harm to system rather than good". Asked which groups, he picked all four offered (dead CI audit workflow, org-structure corpus, citation and freeze checks, superseded ADRs) and added "all ADR where it holds back the system".

Later the same day he asked to remove ADRs 0005, 0010 and 0011, and to delete records that state common engineering knowledge, deciding quickly ("delete or keep"). Those were picked from titles, not full reads.

## Options considered

1. Delete with a tombstone (CLAUDE.md §4). Chosen.
2. Mark Superseded and keep the files. Rejected: leaves the reading and CI cost.
3. Do nothing. The audit workflow had not succeeded since 2026-11-07.

## Decision

Remove the items below. Every deleted file is recoverable from commit `94aa4c45a` (`git show 94aa4c45a:<path>`).

- CI: `pr-audit-gate.yml`, `agent-cards-weekly.yml`, `loop-watcher.yml`, jobs `loop-contract` and `agent-card-contract`, the two citation-pairing steps.
- Corpus: `.planning/01-org/`, `.planning/00-index/{cards.json,CARD-MAP.md,loops.json,LOOP-MAP.md}`.
- Scripts: `build_loop_index.py`, `build_agent_card_index.py`, `watch_loops.py`, `build_questions_files.py`, `build_vault_scaffold.py`, `check_citation_pairing.py`, `agents/run_card.py`.
- Skills that only wrapped the card runner: `fleet-census`, `harness-contract-audit`, `model-pin-census`, `registry-index-refresh`.
- One test that read the deleted workflow (`test_pr_audit_gates_own_pip_install_pins_a_version`).

## Retired ADRs (44)

- `.planning/decisions/0005-v3-to-v0-version-reset.md`
- `.planning/decisions/0007-org-structure.md`
- `.planning/decisions/0009-loop-vocabulary-contract.md`
- `.planning/decisions/0010-gemini-model-retirement.md`
- `.planning/decisions/0011-pos-sale-volume-contract.md`
- `.planning/decisions/0015-pos-referential-integrity.md`
- `.planning/decisions/0018-p2-plan-of-record.md`
- `.planning/decisions/0019-p2-build-scope.md`
- `.planning/decisions/0025-citations-must-disagree-loudly.md`
- `.planning/decisions/0028-phantom-relations-repoint-or-delete.md`
- `.planning/decisions/0030-pos-mapping-inventory-integrity.md`
- `.planning/decisions/0034-agent-stack-artifact.md`
- `.planning/decisions/0035-wave2-seam-reconciliation.md`
- `.planning/decisions/0036-cost-routing-two-plans-in-harmony.md`
- `.planning/decisions/0038-cards-run-as-declared-scripts.md`
- `.planning/decisions/0041-makeover-canvas-and-conflicted-palette.md`
- `.planning/decisions/0046-withdrawn-marks-and-mark-colour-risk.md`
- `.planning/decisions/0056-order-paths-write-columns-that-exist.md`
- `.planning/decisions/0057-receiving-write-path-integrity.md`
- `.planning/decisions/0058-order-status-is-an-enum-not-a-string.md`
- `.planning/decisions/0065-a-conversation-log-names-real-columns-and-refuses-a-missing-body.md`
- `.planning/decisions/0067-a-failed-read-is-never-an-empty-one.md`
- `.planning/decisions/0072-schema-parity-sees-what-it-claims.md`
- `.planning/decisions/0074-a-read-names-columns-that-exist.md`
- `.planning/decisions/0076-a-repoint-names-the-referencing-column.md`
- `.planning/decisions/0081-a-unique-index-decides-what-collides.md`
- `.planning/decisions/0085-a-fixture-tests-the-guard-not-the-checkout.md`
- `.planning/decisions/0087-the-jwt-library-we-use-is-the-one-we-declare.md`
- `.planning/decisions/0094-a-verifier-that-cannot-verify-does-not-admit.md`
- `.planning/decisions/0100-security-alerts-triaged-and-closed.md`
- `.planning/decisions/0122-a-foreign-key-names-a-table-that-exists.md`
- `.planning/decisions/0123-the-openapi-export-is-a-command-not-a-commit.md`
- `.planning/decisions/0136-session-2026-09-11-p1-readout-and-brand-sync-push.md`
- `.planning/decisions/0137-legacy-e2e-waves-d-e-g-are-retired-not-repointed.md`
- `.planning/decisions/0142-the-security-gate-can-fail.md`
- `.planning/decisions/0161-a-failed-queue-read-is-not-a-quiet-minute.md`
- `.planning/decisions/0170-a-vendor-email-body-is-text-never-markup.md`
- `.planning/decisions/0171-a-conversation-id-opens-only-for-the-house-that-owns-it.md`
- `.planning/decisions/0172-an-outbound-header-is-encoded-and-cannot-be-injected.md`
- `.planning/decisions/0179-unmounted-python-http-is-deleted-not-mounted.md`
- `.planning/decisions/0185-mudavym-com-sends-its-security-headers.md`
- `.planning/decisions/0212-a-new-migration-sorts-after-every-version-its-base-holds.md`
- `.planning/decisions/0220-claims-corpus-walkers-read-tracked-files-only.md`
- `.planning/decisions/0236-feature-flag-dto-follows-the-registry.md`

## Also changed

- Migration `20291220000000` drops the `training_datasets.model_version` default that still named the retired `gemini-2.0-flash`. The two retired rows in `spend_logger.py` stay on purpose, to re-cost old spend.

## Not done

- ADR 0240's register freeze stays. It exists to stop merge conflicts on two shared files, so removing it would add a bottleneck; the option offered to the founder described it wrongly.
- ADR 0265 was restored: a claim check reads it.
- ADRs 0045, 0050, 0106, 0131, 0182, 0382: flagged by review, held back (still read by the merge gate or claims, carry a live rule, or need a product call).
- ADRs 0029, 0039, 0090, 0178, 0237, 0240 each have one clause that holds work back; not edited.
- The local merge hook (`scripts/hooks/require_pr_audit.py`) is unchanged.

## Consequences

- The graders record (branch `docs/harness-rsi-tree`) says code changes merge through the ADR 0090 audit without a human click. The CI half of that audit is removed here and had not succeeded since 2026-11-07.
- That record links ADRs 0034 and 0179, both retired here.

- Two fewer CI jobs and three fewer workflows.
- Older documents that link to a deleted file now point nowhere.
- `scripts/bakeoff/` still names the deleted card index and ADR 0034; scoring that needs the card index will not run.
- Revisit if an org or agent-card contract is wanted again: recover from the commit above.

## Review trail

| Date | Who | What |
|---|---|---|
| 2026-12-19 | Founder | Chose all four groups plus any ADR holding the system back |
| 2026-12-19 | Session | Claim guard 1264/1264 and 141 gate tests passed after the removals |
