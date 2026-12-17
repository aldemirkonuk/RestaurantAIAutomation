# 0413 — The lab harness makes floors comparable, stamps results, and opens tasting data once

Status: **Proposed** 2026-12-11. Not locked; a lock is the founder's. Built under the `/goal` "create a profound harness" (Opus workflow, adversarial judge).

## Decision (proposed)
1. `likinglab/floor.py`: one function runs a result and its shuffled floor with the same repeat count on the same pair set, and records both. An unequal floor raises.
2. `likinglab/stamp.py`: every results file carries code hashes, upstream result hashes, seed and Python version; `python -m likinglab.stamp <files>` exits 1 when any input moved.
3. `likinglab/open_once.py` + `results/OPENED.jsonl`: tasting data is opened once per stated purpose, append-only.

## Why
The shuffled floors at `protocols.py` `null_gain` (default `reps=4`), `null_questions.py`, `broad.py` and `edge.py` were drawn with one repeat against a multi-repeat result, which makes the floor look stricter than it is. Claim `ADR-0365-SHUFFLED-FLOOR-HAS-EQUAL-REPEATS` greps code text, not the result.

## Not done (stated plainly)
- Existing callers are NOT yet moved onto `floor.py`; only the module and 4 unit tests exist.
- `check_findings.py` stale/quote/floor guards and the `truth_label`/`answer_timing` fields (`manifest.py:131`) are not built.
- Claims are not yet rewritten to read results JSON.

## Open founder forks
Tasting seal (is `open_once` strict, or may a dataset be reopened for a new purpose, `allow_reuse`); stamp strictness (fail or warn on stale); whether this follows the 2026-11-11 "build whole, then one batch review" ruling.

## Rejected
Porting the old wine lab (SommBench, EXP-S1 pre-registration, frozen hashed splits): frozen on `ws/wine-inventory-6051ef`, heavier than the question needs.
