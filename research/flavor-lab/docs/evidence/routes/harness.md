**Lean-style verification chain for the flavor lab: claim types, the checks for each, a minimal design, costs and five forks**

Main finding: Lean can only check deduction. When Lean accepts a proof, the kernel does not guarantee that "the theorem statement says what you meant" [W https://ammkrn.github.io/type_checking_in_lean4/trust/trust.html]. Most of what the lab claims is measurement, so the useful analogue is not Lean itself. It is Lean's structure: a small trusted checker, untrusted producers that must hand over a certificate, and a dependency graph where a claim turns green only when everything it depends on is green.

Nothing was edited, written or downloaded.

**What the lab already checks**
- **Dataset cards** check that origin and generator agree, that a simulator dataset records its seed, and that a derived dataset names its parents [R flavorlab/provenance.py:54-67]. They also refuse laundering through a synthetic parent [R provenance.py:108-114].
- **The scoring door** refuses test labels whose lineage holds synthetic or LLM-written data [R flavorlab/evaluation.py:56-63].
- **Splits** are frozen with a sha256 [R flavorlab/splits.py:62-71].
- **Test opens** need a filled pre-registration that names the split sha [R flavorlab/testlog.py:59-70], is committed as it stands [R testlog.py:118-120], and is used once unless flagged "adaptive" [R testlog.py:109-111].
- **The value-ledger test** re-reads the line each summary row cites [R tests/test_value_ledger.py:34-64] and has a mutation self-test [R test_value_ledger.py:78-93].
- **Mutation scripts** break each guard once and expect red; the schema script last recorded "25/25 RED" [R tests/mutate_schema.py:1-6].
- **The repo claim checker** treats a check that cannot run as a failure, and bans stderr suppression in verify commands [R scripts/check_decision_claims.sh:44-77].

**Gaps found this session**
- **G1. Run records do not say which code or data produced them.** A record holds target, cards, split sha, value and flag, but no code commit and no input-data sha [R evaluation.py:84-89]. Grepping `results/` for commit or sha fields matched no file.
- **G2. Numbers in prose have no anchor to a result.** "a constant 'dry' scores 0.888" [R docs/evidence/design/LAB-PROGRAM.md:193] matches nothing in `results/`. LAB-PROGRAM has 23 lines with a two-decimal figure and VALUE-PROGRAM has 87 [R grep -c].
- **G3. A claim can depend on an input it does not state.** "246 at 85% gives LB 0.7996" [R LAB-PROGRAM.md:191]. Recomputed this session: true for 209 of 246 (84.96%) at z=1.96, which gives 0.79957. At exactly 85% it gives 0.80002, which is a pass.
- **G4. The pre-registration is prose, so nothing checks the reported number against it.** The check only looks for section headings and placeholders [R testlog.py:59-70]. No pre-registration exists yet: `docs/prereg` is absent.

**Claim types, the strongest check for each, and what stays unprovable**

1. **Provenance** ("dataset X is real, from Y, under licence Z").
   - Check: sha pin, card, lineage closure and laundering check (built), extended to the PROV relations used, wasDerivedFrom and wasAttributedTo [W https://www.w3.org/TR/prov-o/].
   - Unprovable: that the upstream really measured what it says, for example Alko's lab sugar.
   - Bound: a `source_attestation` field holding the cited page, its date and an "assigner unverified" flag. SLSA provenance has the same limit: it rests on trusting the builder [W https://slsa.dev/spec/v1.0/provenance].
2. **Arithmetic or deductive** (Wilson bounds, "a constant passes ±1", Holm).
   - Check: recompute from the stated inputs inside the checker. This is the only class Lean could truly prove.
   - Unprovable: nothing, provided every input is stated (G3).
3. **Measured result** (a number from a run).
   - Check: a run attestation (code commit, refusing "+dirty" on a test partition, input card shas, seed, split sha, library versions) plus a re-run that matches within a stated tolerance. The lab already has a git-head helper that marks a dirty tree [R flavorlab/__main__.py:42-51].
   - Unprovable: that the result generalises.
   - Bound: the confidence interval, the pre-registered population, and a label naming the test population.
4. **Confirmatory** ("beats the baseline", "win").
   - Check: a machine-readable pre-registration block (primary metric, contenders, decision number, alpha, Holm family). The checker runs the decision rule itself and compares its verdict with the text. This addresses the forking-paths problem that pre-registration targets [W https://www.researchgate.net/publication/323712495_The_preregistration_revolution].
   - Unprovable: an analysis nobody declared.
   - Bound: the exposure log, which is built [R results/TEST_LOG.jsonl, 3 lines].
5. **Prose summary or citation** (ledger rows, numbers in docs, the results page).
   - Check: the value-ledger pattern made general. Each number carries an anchor to a result file and a JSON path, the checker compares at the stated precision, and a linter fails any bare figure without an anchor or a [U] tag.
   - Unprovable: whether the sentence's wording claims more than the number shows.
   - Bound: a reviewer gate, as the repo already does for PRs.
6. **Label validity** (for example, "the Alko sweetness word is the EU rule").
   - Check: the validation report path is required [R evaluation.py:61-62]. Add the report's sha to the card, and keep rule tests against the legal text [R tests/test_m0_contract.py:28-66].
7. **External facts from web research** ([W]).
   - Check: URL, date and an exact quote under 15 words, and the quote must appear in the cited source. The automatic re-check needs the network, so it runs on a schedule, not in CI.
   - Storing page snapshots would be downloads, which need a per-file yes [R .planning/decisions/0263-*.md:231].
8. **Claims written by an LLM** (agent findings, judge verdicts).
   - Check: a mandatory tag on every claim, and the tag must resolve. An [R path:line] tag's line must contain the quoted token, as the ledger test does [R test_value_ledger.py:54-55]. A [W] tag must appear in the session's log of fetched URLs.
   - LLM judge output is carded synthetic. Checks run at generation time, as DSPy hard assertions do (retry, then halt) [W https://arxiv.org/abs/2312.13382].
9. **Absence** ("no Turkish panel exists").
   - Cannot be proven.
   - Bound: record what was searched and when, with an expiry date after which the claim must be re-run or dropped.
10. **Taste truth** (body, tannin, sweetness: the open edge of ruling 29 [R 0263-*.md:229]).
    - The answer key is a panel, not an instrument.
    - Check: tag every claim with its answer key as "agrees with panel P", and require panel reliability statistics such as repeatability, discrimination and agreement, as ISO 11132:2021 describes [W https://www.iso.org/standard/50124.html].
    - Unprovable: that "body" is objective.
11. **Licence and use.**
    - Check: the licence class is carried down the lineage closure, and the guard fails if a model meant to ship has a non-commercial ancestor. Today the class is only documented in a comment [R provenance.py:29-32].
12. **Checker correctness** (does each guard actually work).
    - Check: every guard registers a mutation, and a meta-test fails when a checker has none. A mutation that changes nothing counts as a failed test.
    - Optional second, independent implementation for each primary metric, like Lean's external checkers lean4lean and lean4checker [W https://github.com/digama0/lean4lean].

**Minimal design that fits the existing code**
- **The trusted checker:** one new module, `flavorlab/claims.py` (about 300–450 lines [U]), plus `results/CLAIMS.jsonl`.
- **Each claim row holds:** id, kind (1–12 above), statement, value, precision, source (file plus JSON path), depends_on (claim ids, card ids, pre-registration id) and status.
- **One check rule per kind.** A cannot-run state is a failure, with exit 2, the same contract as the repo checker [R check_decision_claims.sh:44-47].
- **Dependency graph:** a claim is green only when all its dependencies are green, which is the blueprint idea of `\uses` and `\leanok` [W https://github.com/PatrickMassot/leanblueprint]. `site.py` already reads every number from files [R flavorlab/site.py:1-5], so it can render the graph.
- **`evaluate()` additions (closes G1):** add `code_commit` and `input_shas` to the record, and refuse "+dirty" when the partition is test.
- **New command `python -m flavorlab verify`:** fast checks on every pytest run, plus a nightly `--rerun` that re-executes the reproduction list [R site.py:20-27].
- **Pre-registration:** an appended block that `open_test` parses. It does not replace the prose sections.
- **Prose linter:** covers lab docs and the site first, with the existing 23 and 87 figure lines grandfathered as [U] until they are backfilled.

**What it would cost (my estimates, not measured [U])**
- **Phase A:** claim rows, resolver, linter and mutations. 1–2 sessions, about 600 lines including tests.
- **Phase B:** run attestation and the re-run harness. About 1 session.
- **Phase C:** pre-registration block and the decision-rule executor. About 1 session.
- **Phase D:** the dependency graph on the site. About half a session.
- **Backfill:** the 110 prose figure lines, at a few minutes each.
- **Optional:** second metric implementations at about 0.5 session per metric.
- **Ongoing:** one claim row for each number published.
- For scale today: 178 tests [R grep -c "def test" tests/test_*.py] and 3,655 lines in `flavorlab/*.py` [R wc -l].

**Forks for the founder, recommendation first**
1. **Use real Lean?** I recommend not now. It would only cover kinds 2 and 12, which Python recomputation already covers; real Lean would add a toolchain to the trusted base.
2. **Linter scope:** I recommend lab docs and the site first, then ADR 0263.
3. **Block or warn on an untagged figure:** I recommend blocking for new lines and warning for grandfathered ones.
4. **Web evidence:** I recommend quote plus URL plus date, with no snapshots, because snapshots would need a per-file yes under ruling 24.
5. **Independent second implementation:** I recommend it only for each pre-registration's primary metric.

**What I did not cover**
- I did not read VALUE-PROGRAM.md, or LAB-PROGRAM.md and P-ground-truth-first.md in full; I only grepped them and read excerpts.
- I did not run pytest.
- The PNAS page returned 403, so I relied on search snippets and a ResearchGate copy.
- The datasheets page I read listed only some of the paper's sections [W https://arxiv.org/abs/1803.09010].
- Proof-carrying code comes from search snippets only (Necula 1997 [W https://www.cs.cornell.edu/courses/cs7194/2019sp/slides/necula.pdf]); I did not read that page.
- I did not check Lean's `checkdecls` [U].

Files consulted:
- /Users/aldemirkonuk/Projects/worktrees/wine-inventory-6051ef/research/flavor-lab/flavorlab/{provenance,evaluation,testlog,splits,site,__main__}.py
- /Users/aldemirkonuk/Projects/worktrees/wine-inventory-6051ef/research/flavor-lab/tests/test_value_ledger.py
- /Users/aldemirkonuk/Projects/worktrees/wine-inventory-6051ef/research/flavor-lab/tests/mutate_schema.py
- /Users/aldemirkonuk/Projects/worktrees/wine-inventory-6051ef/research/flavor-lab/docs/evidence/design/LAB-PROGRAM.md
- /Users/aldemirkonuk/Projects/worktrees/wine-inventory-6051ef/scripts/check_decision_claims.sh