# SYNTHETIC/EST VoI arithmetic for H22. Assumptions are the candidate's own, plus stated ones.
for spend in (10000, 20000, 30000):
    per_day = spend / 30.0
    for dL, label in ((5.0, "vs 7d constant, true L=2 (strawman; ADR 0051/0116 bug fix)"),
                      (1.0, "vs best baseline, at the pre-registered minimum effect"),
                      (0.5, "vs best baseline, at the 'keep the promise' line")):
        excess = per_day * dL          # one day of lead-time error = one day of demand in the ROP
        carry = excess * 0.015         # 1.5% a month on the excess
        print(f"spend ${spend:>6,}/mo dL={dL:3.1f}d excess ${excess:7,.0f} carry ${carry:6.2f}/mo  [{label}]")
# per stockout_imminent call: the flag is per SKU; with 0 wine SKUs at real houses there are 0 calls.
print("real houses today: 0 wine SKUs -> 0 getInventoryScience rows -> VoI $0")
