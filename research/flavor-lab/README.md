# Flavor lab

Predicts how a drink or dish tastes, how good it is, and how well two items pair,
on one shared flavor space. Wine first, then drinks, then food.
Decision record: [ADR 0263](../../.planning/decisions/0263-the-flavor-lab-lives-in-the-repo-labels-every-dataset-and-never-calls-a-guess-real.md).
Current state and next steps: [HANDOFF.md](HANDOFF.md).

## Layout

| Path | What |
|---|---|
| `flavorlab/space.py` | the contract: `FlavorVector`, 9 scalar dims + 11 aroma families, each with a confidence; `None` = unknown |
| `flavorlab/provenance.py` | dataset cards (real / derived / synthetic, licence class) and the registry check |
| `flavorlab/lexicon.py` | aroma words → families |
| `flavorlab/adapters/` | one adapter per source; `wine_library.py` reads Mudavym's wine module |
| `flavorlab/sources.py` | external sources, pinned by URL and sha256 |
| `flavorlab/experiments/` | one module per experiment; results land in `results/` |
| `data/REGISTRY.json` | every dataset's card (committed); `data/raw/`, `data/processed/` are gitignored |
| `docs/` | phase-0 map, data sources, evidence |

## Rules

1. Every dataset has a card. A guess is never labelled real, and nothing built from a synthetic parent can claim real (`check-registry` fails).
2. No model is scored on data it, or its labels' generator, was built from. Final numbers come from a real holdout, drawn once with a recorded seed.
3. Every metric is reported against a baseline, with an interval.
4. Schema changes go through `~/Projects/shared/PROPOSALS.md`; experiments are logged in `~/Projects/shared/EXPERIMENTS.md`.
