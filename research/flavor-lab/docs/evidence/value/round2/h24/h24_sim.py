"""H24 adversary: SYNTHETIC ONLY. No real data is read.

Reproduces the walk-forward rule shape of commodity-alert.ts (K=12 median
baseline, quantile 1 - fires/obs-per-year, history floor 36, threshold from
observations strictly before t) on simulated monthly log-price paths, and asks:
  A. the candidate's z arithmetic (lift 0.114 at n = 12/18/25, p ~ 0.6);
  B. how many fires does the 14-day quiet window merge on a MONTHLY series;
  C. under a no-information null (random walk with drift tuned so the 3-month
     benchmark hit rate ~ 0.544), what is the true SD of the hit-rate lift,
     the design effect against a binomial SD, the implied effective N, and the
     false-positive rate of the naive one-sided z test;
  D. power of a cluster-honest test (null SD from C) for a +11.4 pp lift;
  E. the egg daily series after 40 reports: expected fires past the floor.
"""
import math
import random
import statistics as st

random.seed(20261003)

# ---------- A ----------
print("A. candidate z arithmetic (independent episodes, binomial)")
for p in (0.544, 0.6, 0.658):
    zs = [0.114 / math.sqrt(p * (1 - p) / n) for n in (12, 18, 25, 76)]
    print(f"   p={p}: n=12 {zs[0]:.2f}  n=18 {zs[1]:.2f}  n=25 {zs[2]:.2f}  n=76 (all fires) {zs[3]:.2f}")


def quantile(vals, q):
    s = sorted(vals)
    if len(s) == 1:
        return s[0]
    pos = q * (len(s) - 1)
    lo, hi = math.floor(pos), math.ceil(pos)
    return s[lo] if lo == hi else s[lo] + (s[hi] - s[lo]) * (pos - lo)


def path(n, mu, sigma, phi):
    """log price with AR(1) monthly changes (phi = momentum)."""
    x, d, out = 0.0, 0.0, []
    for _ in range(n):
        d = phi * d + random.gauss(mu * (1 - phi), sigma)
        x += d
        out.append(math.exp(x))
    return out


def qsorted(s, q):
    if len(s) == 1:
        return s[0]
    pos = q * (len(s) - 1)
    lo, hi = math.floor(pos), math.ceil(pos)
    return s[lo] if lo == hi else s[lo] + (s[hi] - s[lo]) * (pos - lo)


def backtest(v, k=12, floor=36, rate=2 / 12, H=3):
    import bisect
    moves = [None] * len(v)
    for t in range(k, len(v)):
        med = st.median(v[t - k:t])
        moves[t] = v[t] / med - 1
    fires, hits, bench_n, bench_hits, fire_idx = 0, 0, 0, 0, []
    hist = []
    for t in range(k, len(v) - H):
        if t > k:
            bisect.insort(hist, moves[t - 1])
        if t < floor or len(hist) < 2:
            continue
        thr = qsorted(hist, 1 - rate)
        if not thr > 0:
            continue
        up = v[t + H] > v[t]
        bench_n += 1
        bench_hits += up
        if moves[t] >= thr:
            fires += 1
            hits += up
            fire_idx.append(t)
    return fires, hits, bench_n, bench_hits, fire_idx


def episodes(fire_idx, gap_months):
    if not fire_idx:
        return 0
    e = 1
    for a, b in zip(fire_idx, fire_idx[1:]):
        if b - a > gap_months:
            e += 1
    return e


# drift: P(3-month change > 0) = Phi(3 mu / (sigma sqrt3)) = 0.544
SIG = 0.025
MU = 0.11 * SIG / math.sqrt(3)
N = 440
SIMS = 1500

for phi, label in ((0.0, "null: random walk, no information"), (0.3, "momentum phi=0.3"), (0.5, "momentum phi=0.5")):
    lifts, nf, ep_quiet, ep_run, ep_3m, bh = [], [], [], [], [], []
    for _ in range(SIMS):
        v = path(N, MU, SIG, phi)
        f, h, bn, bhit, idx = backtest(v)
        if f == 0:
            continue
        lifts.append(h / f - bhit / bn)
        nf.append(f)
        bh.append(bhit / bn)
        ep_quiet.append(episodes(idx, 0))   # 14-day quiet window on monthly data merges nothing
        ep_run.append(episodes(idx, 1))     # consecutive months = one episode
        ep_3m.append(episodes(idx, 3))      # fires within the 3-month horizon = one episode
    sd = st.pstdev(lifts)
    mf = st.mean(nf)
    pb = st.mean(bh)
    binom = math.sqrt(pb * (1 - pb) / mf)
    print(f"\n{label}: sims={len(lifts)}")
    print(f"   mean fires {mf:.1f}, mean benchmark hit {pb:.3f}")
    print(f"   episodes: quiet-window(14d) {st.mean(ep_quiet):.1f} | consecutive-run {st.mean(ep_run):.1f} | within-3m {st.mean(ep_3m):.1f}")
    print(f"   mean lift {st.mean(lifts):+.3f}; SD of lift {sd:.4f} vs binomial {binom:.4f}; design effect {(sd/binom)**2:.2f}; effective N {pb*(1-pb)/sd**2:.1f}")
    if phi == 0.0:
        null_sd = sd
        fp = sum(1 for L, f in zip(lifts, nf) if L / math.sqrt(pb * (1 - pb) / f) > 1.645) / len(lifts)
        print(f"   naive one-sided z>1.645 false-positive rate under the null: {fp:.3f}")
        q95 = sorted(lifts)[int(0.95 * len(lifts))]
        print(f"   null 95th percentile of lift: {q95:+.3f}; observed product lift +0.114 -> z_cluster {0.114/sd:.2f}")
    else:
        crit = sorted(null_lifts)[int(0.95 * len(null_lifts))]
        power = sum(1 for L in lifts if L > crit) / len(lifts)
        print(f"   power vs null-calibrated 95% critical value ({crit:+.3f}): {power:.2f}")
    if phi == 0.0:
        null_lifts = lifts

# ---------- E: egg daily series after 40 reports ----------
print("\nE. egg series, day grain: rate = 2/365; 40 observations, floor 36, K = 12")
rate = 2 / 365
moves_at_floor = 36 - 12
print(f"   moves available at the floor: {moves_at_floor}; quantile 1-rate = {1-rate:.4f} -> position {(1-rate)*(moves_at_floor-1):.2f} of {moves_at_floor-1} (i.e. at the sample max)")
print(f"   expected fires in 4 post-floor observations if calibrated: {4*rate:.3f}")
# probability a new observation exceeds the max of 24 exchangeable moves = 1/25
print(f"   if exchangeable: P(fire) per obs ~ 1/{moves_at_floor+1} = {1/(moves_at_floor+1):.3f}; over 4 obs ~ {1-(1-1/(moves_at_floor+1))**4:.2f}")
print("   (5-day rolling average => consecutive daily moves are strongly correlated; exchangeability overstates independence)")

# ---------- F: years to 30 episodes ----------
print("\nF. years to F out-of-sample fires at a budget (no clustering; clustering only lengthens this)")
for b in (1, 2, 4):
    print(f"   budget {b}/yr: F=30 -> {30/b:.1f} y ; F=60 -> {60/b:.1f} y (plus the 36-obs floor)")
