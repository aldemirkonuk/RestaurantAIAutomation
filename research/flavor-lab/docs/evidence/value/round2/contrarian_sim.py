"""Synthetic-only arithmetic for the contrarian angle. No real data is read.

1. Soft-day rule (recommendations.service.ts:268-281 + comparisons.ts:37-58) fire rate
   under a no-persistence null: x / mean(history of k same weekdays) - 1 < -0.08.
2. anomaly_day (insight-generator.service.ts:1607-1636): robust z of each of the last
   14 days against ALL other observed days of a 90-day window, |z| >= 3, under a weekly
   pattern with no anomaly, versus a same-weekday robust z.
3. Fisher-z minimum detectable r at 80% power, one-sided, alpha 0.05 and Holm 0.05/3.
4. Simulated power of a lag-1 residual persistence test with AR(1) residuals.
"""
import math
import numpy as np

rng = np.random.default_rng(20261003)

def mad(x):
    m = np.median(x)
    return 1.4826 * np.median(np.abs(x - m))

print("== 1. soft-day fire rate under iid lognormal noise (no persistence) ==")
for sigma in (0.10, 0.15, 0.25, 0.40):
    row = []
    for k in (3, 6, 12):
        sims = 200_000
        x = np.exp(rng.normal(0, sigma, sims))
        h = np.exp(rng.normal(0, sigma, (sims, k))).mean(axis=1)
        fire = (x / h - 1) < -0.08
        row.append(f"k={k}: {fire.mean():.3f}")
    print(f"sigma={sigma:.2f}  " + "  ".join(row))

print("\n== 2. anomaly_day false flags per 14-day scan, no anomaly planted ==")
patterns = {
    "flat":        [1, 1, 1, 1, 1, 1, 1],
    "mild":        [0.85, 0.9, 0.95, 1.0, 1.25, 1.35, 1.1],
    "dinner-house":[0.6, 0.7, 0.8, 0.95, 1.5, 1.7, 1.2],
}
for name, pat in patterns.items():
    for sigma in (0.15, 0.25):
        runs = 4000
        any_all, any_wd = 0, 0
        for _ in range(runs):
            days = 90
            wd = np.arange(days) % 7
            v = np.array(pat)[wd] * np.exp(rng.normal(0, sigma, days))
            hit_all = hit_wd = False
            for i in range(days - 14, days):
                rest = np.delete(v, i)
                d = mad(rest)
                if d > 0 and abs((v[i] - np.median(rest)) / d) >= 3:
                    hit_all = True
                same = np.delete(v[wd == wd[i]], np.where(np.where(wd == wd[i])[0] == i)[0])
                d2 = mad(same)
                if d2 > 0 and abs((v[i] - np.median(same)) / d2) >= 3:
                    hit_wd = True
            any_all += hit_all
            any_wd += hit_wd
        print(f"{name:13s} sigma={sigma:.2f}: P(>=1 flag) all-days={any_all/runs:.3f}  same-weekday={any_wd/runs:.3f}")

print("\n== 3. Fisher-z MDE r, 80% power, one-sided ==")
for alpha, lab in ((0.05, "a=.05"), (0.05 / 3, "Holm a=.0167")):
    za = {0.05: 1.6449, 0.05 / 3: 2.1280}[alpha]
    out = []
    for n in (30, 45, 60, 90, 154, 180, 365):
        r = math.tanh((za + 0.8416) / math.sqrt(n - 3))
        out.append(f"n={n}: {r:.3f}")
    print(lab, "  ".join(out))

print("\n== 4. simulated power, lag-1 persistence of same-weekday residuals ==")
def power(n, rho, sims=4000, alpha=0.05):
    za = {0.05: 1.6449, 0.05 / 3: 2.1280}[alpha]
    hits = 0
    for _ in range(sims):
        e = np.empty(n + 1)
        e[0] = rng.normal()
        for t in range(1, n + 1):
            e[t] = rho * e[t - 1] + math.sqrt(1 - rho ** 2) * rng.normal()
        r = np.corrcoef(e[:-1], e[1:])[0, 1]
        z = math.atanh(r) * math.sqrt(n - 3)
        hits += z > za
    return hits / sims
for rho in (0.0, 0.1, 0.2, 0.3):
    print(f"rho={rho}: " + "  ".join(f"n={n}: {power(n, rho):.2f}" for n in (45, 60, 90, 180)))
