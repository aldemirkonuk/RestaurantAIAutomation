# SYNTHETIC power / VOI arithmetic for the procurement-and-price angle. No real data.
import numpy as np
from scipy import stats
rng = np.random.default_rng(20261003)
z_a, z_b = stats.norm.ppf(0.95), stats.norm.ppf(0.80)

print("== H1 BUY-NOW: flags needed (one-sided 0.05, 80%) ==")
for sigma in (0.04, 0.06, 0.08):
    for m in (0.02, 0.03, 0.05):
        n = ((z_a + z_b) * sigma / m) ** 2
        for icc, k in ((0.2, 2.0),):
            deff = 1 + (k - 1) * icc
            print(f"sigma={sigma:.2f} m*={m:.2f} n_flags={n:5.1f} with deff {deff:.1f} -> {n*deff:5.1f}")

# simulate flag rate for sticky weekly quotes: price changes with prob p each week,
# change ~ N(0, s) ; temporary promo with prob q lasting 1-2 weeks at -d
def flag_rate(p_change=0.08, s=0.05, q=0.03, d=0.10, weeks=520, thr=0.02, items=2000):
    flags = 0; sightings = 0
    for _ in range(items):
        base = 100.0; path = []
        promo_left = 0
        for w in range(weeks):
            if rng.random() < p_change: base *= np.exp(rng.normal(0, s))
            if promo_left == 0 and rng.random() < q: promo_left = rng.integers(1, 3)
            price = base * (1 - d) if promo_left > 0 else base
            if promo_left > 0: promo_left -= 1
            path.append(price)
        path = np.array(path)
        for t in range(4, weeks):
            earlier = path[t-3:t]   # weekly sightings: latest + 3 earlier inside 30 days
            sightings += 1
            if path[t] <= (1 - thr) * earlier.mean(): flags += 1
    return flags / sightings
for thr in (0.02, 0.10):
    r = flag_rate(thr=thr, items=300)
    print(f"flag rate per weekly sighting at thr={thr:.2f}: {r:.4f}; flags/month at 30 items: {r*30*4.33:.2f}")

print("== H1 EVPI per flag (cover c weeks, weekly spend s) ==")
def evpi(s, c, r_rev, carry_m, pA):
    carry = s * sum(range(1, c + 1)) * (carry_m / 4.33)
    gainA = r_rev * c * s - carry; gainB = -carry
    act = pA * gainA + (1 - pA) * gainB
    best_no_info = max(act, 0.0)
    perfect = pA * max(gainA, 0) + (1 - pA) * max(gainB, 0)
    return perfect - best_no_info, carry, gainA
for s in (50, 100, 200):
    for pA in (0.1, 0.3, 0.5):
        e, carry, gA = evpi(s, 3, 0.05, 0.015, pA)
        print(f"s=${s}/wk pA={pA} EVPI/flag=${e:5.2f} carry=${carry:4.2f} gainA=${gA:5.2f}")

print("== H2 CA posted increases: savings per event ==")
for spend in (500, 1500):
    for inc in (0.03, 0.05):
        for cover_w in (2, 4):
            carry = spend/4.33 * sum(range(1, cover_w+1)) * (0.015/4.33)
            gain = inc * cover_w * spend/4.33
            print(f"beer spend ${spend}/mo inc {inc:.0%} cover {cover_w}w: gain ${gain:5.1f} carry ${carry:4.1f} net ${gain-carry:5.1f}")
# power: forecast vs 10-day-notice baseline. Unit = (SKU, month) increase indicator; clustered by manufacturer.
# Brier skill: needs events. Event rate per SKU-year ~1 (EST). Simulate AUC test detectable with n events.
def auc_power(n_events, n_non, auc_true=0.65, sims=2000):
    hits = 0
    d = stats.norm.ppf(auc_true) * np.sqrt(2)
    for _ in range(sims):
        x1 = rng.normal(d, 1, n_events); x0 = rng.normal(0, 1, n_non)
        u = stats.mannwhitneyu(x1, x0, alternative="greater").pvalue
        hits += u < 0.05
    return hits / sims
for ne in (10, 20, 40, 80):
    print(f"AUC 0.65 vs 0.5, events={ne}, non-events={ne*11}: power={auc_power(ne, ne*11, sims=800):.2f}")

print("== H3 lead time: paired abs-error test, measured median vs 7-day constant ==")
for true_med, sd in ((3, 1.5), (5, 2.0), (6, 2.5)):
    gap = abs(7 - true_med)
    # paired difference in absolute error ~ gap with sd ~ sd
    n = ((z_a + z_b) * sd / max(gap - 0.0, 1e-9)) ** 2
    print(f"true median {true_med}d sd {sd}: completed orders needed ~{max(n,3):.1f} (plus ADR 0111 floor of 8 runs per vendor)")

print("== H4 egg: fires and years ==")
for budget in (2, 4):
    for need in (30, 60):
        print(f"budget {budget}/yr: {need} fires need {need/budget:.0f} years of forward reports")
# 40 daily reports: floor 36 + horizon H days -> evaluable points
for H in (5, 10, 15):
    ev = max(0, 40 - 36 - H)
    print(f"40 reports, floor 36, H={H}: evaluable periods={ev}")
# episode clustering on 36y monthly FAO at budget 2: 76 fires; if fires cluster into ~E episodes
for E in (12, 18, 25):
    se = np.sqrt(0.544*0.456/E)
    print(f"hit-rate lift 0.114 with {E} effective episodes: z~{0.114/se:.2f}")
