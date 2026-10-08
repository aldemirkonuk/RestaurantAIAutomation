"""SYNTHETIC/assumption arithmetic only. H19 adversary VoI re-derivation; no real data."""
# median real house: no stocked wine (LAB-PROGRAM.md:60) -> reorderList is empty -> 0 decisions
print("median real house: decisions/month = 0 -> VoI = $0.00")
# hypothetical wine-stocking house; decision days/week from simB (4.6-7.0), gain/decision from simB
for label, g_lo, g_hi in (("NB vs shipped (simB, 4 policies)", 0.041, 0.286),
                          ("NB vs continuity-corrected normal (simB)", -0.286, 0.052),
                          ("finder's oracle upper bound (h2_power)", 0.727, 0.727)):
    lo, hi = g_lo * 4.6 * 52 / 12, g_hi * 7.0 * 52 / 12
    print(f"{label:45s} ${lo:+.2f} .. ${hi:+.2f} per house-month")
# calendar arm, the finder's own formula: event weeks/yr x SKUs at risk x dP x cost / 12
for ew, sku, dp, c in ((6, 2, .10, 18), (8, 3, .15, 18), (10, 5, .20, 50)):
    print(f"calendar arm {ew}/{sku}/{dp}/{c}: ${ew*sku*dp*c/12:.2f} per house-month (x0 at a house stocking none)")
