"""Arithmetic only. Kill-direction n at Holm alpha 0.025 (m=2) and 0.05; void-spike Poisson power; switchback n."""
import math
from datetime import date, timedelta
def n_kill(rs, z): return 3 + (z / math.atanh(rs)) ** 2
print("rho*   n(a=.05)  n(Holm .025)")
for rs in (0.298, 0.24, 0.179, 0.16, 0.12, 0.095):
    print(f"{rs:.3f}  {n_kill(rs,1.6449):7.0f}  {n_kill(rs,1.96):7.0f}")
start = date(2026, 8, 24)
for n in (44, 76, 120, 148, 208):
    print(f"day {n} after 2026-08-24 -> {start + timedelta(days=n)}")
def pois_sf(k, lam):  # P(X >= k)
    s = 0.0; t = math.exp(-lam)
    for i in range(k): s += t; t *= lam / (i + 1)
    return 1 - s
print("\nvoid spike, 4-week window, p0=0.02, doubling")
for cpd in (7, 30, 100):
    lam0 = 0.02 * cpd * 28; k = 0
    while pois_sf(k, lam0) > 0.05: k += 1
    print(f"checks/day={cpd}: lam0={lam0:.1f} threshold={k} alpha={pois_sf(k,lam0):.3f} power={pois_sf(k,2*lam0):.2f}")
print("\nswitchback fire-days per arm, one-sided .05, 80%: 2*(1.645+0.842)^2*s^2/d^2")
for s, d in ((0.2, 0.10), (0.2, 0.05), (0.25, 0.10)):
    print(f"sigma={s} lift={d}: {2*(1.6449+0.8416)**2*s*s/(d*d):.0f} per arm")
