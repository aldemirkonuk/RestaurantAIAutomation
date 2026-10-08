"""Judge, round 2. Closed-form re-checks. SYNTHETIC ONLY: no real data is read."""
from math import log, sqrt, comb, erf
Phi = lambda x: 0.5 * (1 + erf(x / sqrt(2)))
print("H17 soft-day null fire rate P(day < 0.92 x mean of k same-weekday days), lognormal sd s:")
for s in (0.15, 0.25, 0.40):
    for k in (4, 12):
        print(f"  s={s:.2f} k={k:2d}: {Phi((log(0.92) + s*s/2) / (s*sqrt(1 + 1/k))):.3f}")
print("Plowhorse/puzzle P(X>=2) of top-margin half among top-volume half, independent ranks:")
for N in (8, 12):
    h = N // 2
    p01 = sum(comb(h, x) * comb(N - h, h - x) for x in (0, 1)) / comb(N, h)
    print(f"  N={N}: {1 - p01:.3f}")
print("H16 break-even shortfall c/(theta*m):", round(7.5 / (0.3 * 0.7), 1), round(7.5 / (0.5 * 0.7), 1))
print("H16 signal share var_day/(var_day+CV_check^2), sd 0.2, 7 checks/day, CV^2 1.25/7:",
      round(0.04 / (0.04 + 1.25 / 7), 3))
print("H21 bar m = 250/(69.3*v_b):", {vb: round(250 / (69.3 * vb), 3) for vb in (14.3, 18.4, 18.8, 25.1)})
from datetime import date, timedelta
print("H21 earliest 26-week gate:", date(2026, 9, 2) + timedelta(weeks=26))
