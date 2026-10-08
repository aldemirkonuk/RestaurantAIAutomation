"""H25 value of information, re-derived. SYNTHETIC assumptions only, all UNVERIFIED. No real data."""
HOLD = 0.26 / 52            # HOLDING_RATE per week (analytics.service.ts:59 on origin/main)
cost = 15.0                 # $ per bottle wholesale (candidate's assumption)
hold_bw = cost * HOLD       # $ per bottle-week

# (a) the candidate's own sketch
D, p, M, w, prev = 20, 0.05, 50.0, 0.2, 0.30
gross_a = D * p * M * w * prev
print(f"(a) candidate sketch gross: ${gross_a:.2f}/house-month; holding ${hold_bw:.3f}/bottle-week")

# padding cost: to catch shorts the model must flag lines. At precision P, flags = D*p*recall/P.
# each pad = one case of 12 bottles held ~1 extra week (consumed on the next cycle).
for recall, prec in [(0.5, 0.25), (0.5, 0.10), (0.3, 0.30)]:
    flags = D * p * recall / prec
    pad_cost = flags * 12 * hold_bw
    print(f"    recall {recall} precision {prec}: {flags:.1f} pads/month, pad holding ${pad_cost:.2f}/month,"
          f" net ${gross_a - pad_cost:+.2f}")

# (b) a stockout-based derivation: a short ship costs margin only if the shelf runs out before the next truck.
for p_so, margin_btl, lost_btl, subst in [(0.2, 30.0, 3, 0.7), (0.5, 30.0, 6, 0.5), (0.1, 20.0, 2, 0.8)]:
    loss_per_short = p_so * margin_btl * lost_btl * (1 - subst)
    perfect = D * p * loss_per_short          # value of perfect foresight, before padding cost
    incremental = perfect * w                 # share the model adds over the free vendor rate (A2)
    print(f"(b) P(stockout|short) {p_so}, margin ${margin_btl}/btl, {lost_btl} btl lost, substitution {subst}:"
          f" perfect info ${perfect:.2f}/month, model over A2 ${incremental:.2f}/month,"
          f" per delivery ${incremental / D:.3f}")

# (c) the whole-program ceiling: at most two real houses, one year
print(f"(c) ceiling, 2 houses x 12 months at the candidate's gross: ${2 * 12 * gross_a:.0f}/year")
