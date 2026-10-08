"""Mutation check for schema 1.1.0 / adapter 2.0.0: each guard broken once, its test must go red.

Run from research/flavor-lab while nobody else edits the lab:  python3.11 tests/mutate_schema.py
Each file is copied (cp -p) before it is mutated and restored after, even on error.
Not collected by pytest (no test_ prefix). Every line must print RED; the last line counts
survivors and no-ops, and must be 0. Last run: 2026-10-03, 25/25 RED, 0.
"""
import shutil, subprocess, sys, pathlib, tempfile
LAB = pathlib.Path.cwd()
SNAP = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(tempfile.mkdtemp(prefix="flavorlab-mut-"))
SNAP.mkdir(exist_ok=True)
T = "tests/test_space_and_wine_adapter.py"
M = [  # (name, file, old, new, test selector)
 ("drop None=>conf0", "flavorlab/space.py", 'if v is None and c != 0.0:', 'if False:', "test_basis_invariants"),
 ("accept rule:", "flavorlab/space.py", 'RESERVED_PREFIXES: tuple[str, ...] = ("rule:", "censored:")', 'RESERVED_PREFIXES: tuple[str, ...] = ()', "test_basis_invariants"),
 ("match + $ (not fullmatch)", "flavorlab/space.py", 'if not BASIS_RE.fullmatch(basis):', 'if not re.match(BASIS_RE.pattern + "$", basis):', "test_basis_invariants"),
 ("base0 overwrites not_assessed", "flavorlab/adapters/wine_library.py", 'cells = {d: c if d in NOT_ASSESSED else (None, 0.0, unknown("generator_unknown")) for d, c in cells.items()}', 'cells = {d: (None, 0.0, unknown("generator_unknown")) for d in SCALAR_DIMS}', "test_unknown_wine_is_empty or test_reason_precedence"),
 ("base0 overwrites (corpus)", "flavorlab/adapters/wine_library.py", 'cells = {d: c if d in NOT_ASSESSED else (None, 0.0, unknown("generator_unknown")) for d, c in cells.items()}', 'cells = {d: (None, 0.0, unknown("generator_unknown")) for d in SCALAR_DIMS}', "test_no_wine_zero_without_source_on_the_corpus"),
 ("salt 0.0", "flavorlab/adapters/wine_library.py", '        cells[d] = (None, 0.0, unknown("not_assessed"))', '        cells[d] = (0.0, 0.9, "val:wine.salt@1") if d == "salt" else (None, 0.0, unknown("not_assessed"))', "test_no_wine_zero_without_source_on_the_corpus"),
 ("tannin->bitterness", "flavorlab/adapters/wine_library.py", '    warmth, warmth_conf, warmth_basis, abv, abv_field = _alcohol(structure, base_conf)', '    cells["bitterness"] = cells["astringency"]\n    warmth, warmth_conf, warmth_basis, abv, abv_field = _alcohol(structure, base_conf)', "test_bitterness_independent_of_tannin"),
 ("none->0.2", "flavorlab/adapters/wine_library.py", 'TANNIN = {"none": 0.0,', 'TANNIN = {"none": 0.2,', "test_astringency_from_tannin_claim"),
 ("unknown written 0.0", "flavorlab/space.py", '            rec[d] = self.values[d]\n', '            rec[d] = 0.0 if self.values[d] is None else self.values[d]\n', "test_no_zero_fill"),
 ("insert fillna(0)", "flavorlab/site.py", '\n', '\n_ = None  # df.fillna(0)\n', "test_no_zero_fill"),
 ("from_record default", "flavorlab/space.py", 'version = rec.get("schema_version")', 'version = rec.get("schema_version", SCHEMA_VERSION)', "test_from_record_refuses"),
 ("READABLE_AT dropped", "flavorlab/space.py", 'READABLE_AT: Mapping[str, str] = {"1.0.0": "bf111eab2"}', 'READABLE_AT: Mapping[str, str] = {}', "test_from_record_refuses"),
 ("pooled non-null", "flavorlab/__main__.py", '    stats["knowledge"] = dict(knowledge)', '    stats["knowledge"] = dict(knowledge)\n    stats["non_null_by_dim"] = {}', "test_coverage_counts_by_basis"),
 ("abv<=0 -> None", "flavorlab/space.py", 'if a != a or a < 0 or a > 100:', 'if a != a or a <= 0 or a > 100:', "test_alcohol_warmth_from_abv or test_adapter_uses"),
 ("bool accepted as ABV", "flavorlab/space.py", '    if isinstance(abv_pct, bool):', '    if False:', "test_alcohol_warmth_from_abv"),
 ("inline (a-9)/7", "flavorlab/adapters/wine_library.py", '    w = alcohol_warmth_from_abv(abv)', '    w = None if abv is None else round(min(1.0, max(0.0, (float(abv) - 9) / 7)), 4)', "test_adapter_uses"),
 ("level basis without wine.", "flavorlab/adapters/wine_library.py", '"val:wine.alcohol_level_vfrac@1"}', '"val:alcohol_level_vfrac@1"}', "test_adapter_uses or test_coverage_counts_by_basis"),
 ("origin derived", "flavorlab/adapters/wine_library.py", '"origin": "synthetic",', '"origin": "derived",', "test_vector_origin_equals_card"),
 ("to_record drops basis", "flavorlab/space.py", '            rec[f"{d}_basis"] = self.basis[d]\n', '', "test_basis_roundtrip or test_record_shape"),
 ("swap precedence", "flavorlab/adapters/wine_library.py", '    if _absent(raw):\n        return None, 0.0, unknown("not_extracted")\n    v = table.get(_key(raw))', '    v = None if _absent(raw) else table.get(_key(raw))', "test_reason_precedence"),
 ("adapter 1.0.0", "flavorlab/adapters/wine_library.py", 'WINE_ADAPTER_VERSION = "2.0.0"', 'WINE_ADAPTER_VERSION = "1.0.0"', "test_v1_artifacts_untouched"),
 ("writer check off", "flavorlab/__main__.py", '            check_vector_matches_card(v, *VECTOR_ORIGIN)\n', '', "test_writer_refuses"),
 ("pin via diff (blind to ??)", "flavorlab/__main__.py", '"status", "--porcelain", "--", str(lab)]', '"diff", "--name-only", "HEAD", "--", str(lab)]', "test_pin_marks_untracked"),
 ("retired copy back", "site/template.html", '<h2 id="h-space">', '<p>wine: known zero</p><h2 id="h-space">', "test_site_has_no_retired_copy"),
 ("site skips from_record", "flavorlab/site.py", '            v = FlavorVector.from_record(json.loads(line))', '            v = type("V", (), {**(r := json.loads(line)), "values": r, "conf": {}, "basis": {}, "extras": {}, "aromas": {}})', "test_site_loads_through"),
]
bad = 0
for name, f, old, new, sel in M:
    p = LAB / f; snap = SNAP / (f.replace("/", "__"))
    shutil.copy2(p, snap)
    try:
        src = p.read_text()
        if src.count(old) < 1: print(f"NO-OP  {name}: pattern not found"); bad += 1; continue
        p.write_text(src.replace(old, new, 1))
        if sel is None:
            print(f"SKIP   {name}: no test targets the writer check on the real corpus (see note)"); continue
        r = subprocess.run([sys.executable, "-m", "pytest", "-q", "-x", T, "-k", sel], capture_output=True, text=True)
        red = r.returncode != 0
        print(("RED    " if red else "GREEN! ") + name)
        bad += (not red)
    finally:
        shutil.copy2(snap, p)
print("mutations surviving or no-op:", bad)
sys.exit(1 if bad else 0)
