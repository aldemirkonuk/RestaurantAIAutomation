"""H17 ALERT-NULL adversary. SYNTHETIC ONLY: no real data is read, nothing is downloaded.

A. staff_spread at the grain the code actually uses: pos_checks over 90 days pooled
   (insight-generator.service.ts:590, :629-636 on origin/main 8c673db4b), not one week.
   Also under a 1000-row read cap (supabase/config.toml:18 max_rows = 1000; the query has
   no .order() or pagination; the production cap is UNVERIFIED).
B. staff_spread when servers differ only by SHIFT (lunch vs dinner), no trainable skill:
   the failure mode a planted null cannot label.
C. Soft day: Monte Carlo vs a one-line normal approximation (is it closed arithmetic?),
   and the power of the candidate's own variance-scaled fix at a 5% false-fire rate.
D. Weekly slide: distinct fire episodes per 30 days under rolling daily evaluation.
E. Plowhorse: Monte Carlo vs exact combinatorics under independence.
"""
import math
import numpy as np
from math import comb

rng = np.random.default_rng(20261003)
Phi = lambda z: 0.5 * (1 + math.erf(z / math.sqrt(2)))

print("== A. staff_spread false-fire rate, identical true means, per-check CV 0.6, 90-day pool ==")
cv = 0.6
s = math.sqrt(math.log(1 + cv ** 2))
for servers in (3, 5, 8):
    row = []
    for cpd in (5, 10, 30, 80):
        n_total = cpd * 90
        for cap_lab, n_read in (("full", n_total), ("cap1000", min(n_total, 1000))):
            per = max(3, n_read // servers)
            sims = 4000
            x = np.exp(rng.normal(0, s, (sims, servers, per))).mean(axis=2)
            pct = x.max(axis=1) / x.mean(axis=1) - 1
            row.append(f"cpd={cpd} {cap_lab}(n/server={per}): {(pct > 0.15).mean():.3f}")
    print(f"servers={servers}:\n   " + "\n   ".join(row))

print("\n== B. staff_spread with NO skill difference, servers split by shift only ==")
# lunch checks average $45, dinner $85 (illustrative); 5 servers: 2 lunch-only, 3 dinner-only
for lunch_mu, dinner_mu in ((45, 85), (60, 75), (70, 75)):
    sims = 4000
    hits = 0
    for _ in range(sims):
        avgs = []
        for mu in (lunch_mu, lunch_mu, dinner_mu, dinner_mu, dinner_mu):
            v = mu * np.exp(rng.normal(-s * s / 2, s, 300))
            avgs.append(v.mean())
        avgs = np.array(avgs)
        hits += (avgs.max() / avgs.mean() - 1) > 0.15
    print(f"lunch ${lunch_mu} / dinner ${dinner_mu}: P(fire) = {hits / sims:.3f}  (true trainable effect: none)")

print("\n== C. soft day: Monte Carlo vs closed-form approximation, k same-weekday history ==")
thr = math.log(0.92)
for sigma in (0.10, 0.15, 0.25, 0.40):
    for k in (3, 12):
        sims = 200_000
        x = np.exp(rng.normal(0, sigma, sims))
        h = np.exp(rng.normal(0, sigma, (sims, k))).mean(axis=1)
        mc = ((x / h - 1) < -0.08).mean()
        # ln H ~ approx N(mu_H, v_H) by moment matching of the mean of k lognormals
        m1 = math.exp(sigma ** 2 / 2)
        var_mean = (math.exp(sigma ** 2) - 1) * math.exp(sigma ** 2) / k
        vH = math.log(1 + var_mean / m1 ** 2)
        muH = math.log(m1) - vH / 2
        cf = Phi((thr + muH) / math.sqrt(sigma ** 2 + vH))
        print(f"sigma={sigma:.2f} k={k:2d}: MC={mc:.3f} closed-form={cf:.3f}")
print("   candidate's fix resid < -1.645*sigma (5% false fire), power on a -20% day:")
for sigma in (0.10, 0.15, 0.25, 0.40):
    k = 12
    se = sigma * math.sqrt(1 + 1 / k)
    print(f"   sigma={sigma:.2f}: power={Phi((-math.log(0.8)) / se - 1.645):.2f}   shipped rule power={Phi((math.log(0.92) - math.log(0.8)) / se):.2f}")

print("\n== D. weekly slide: rolling daily evaluation, distinct fire episodes per 30 days ==")
for sigma in (0.15, 0.25, 0.40):
    sims = 4000
    eps = []
    fire_days = []
    for _ in range(sims):
        x = np.exp(rng.normal(0, sigma, 44))
        f = []
        for t in range(14, 44):
            cur = x[t - 7:t].sum()
            prev = x[t - 14:t - 7].sum()
            f.append(cur / prev - 1 < -0.10)
        f = np.array(f)
        fire_days.append(f.sum())
        eps.append(int(f[0]) + int(((~f[:-1]) & f[1:]).sum()))
    print(f"sigma={sigma:.2f}: fire-days/30={np.mean(fire_days):.1f}  episodes/30={np.mean(eps):.2f}")

print("\n== E. plowhorse (>=2 in the fast/low-margin quadrant), MC vs exact, independence ==")
def exact(N):
    # median split: top half by velocity (h = N//2 when N even, strict > median), same for margin.
    # Under independence the low-margin set is a uniform random subset of size N - hm.
    hv = N // 2           # strictly above the median for even N, continuous data
    lm = N - N // 2       # not strictly above the margin median
    # count X = |fast AND low-margin| ~ Hypergeometric(N, hv, lm)
    p = sum(comb(hv, x) * comb(N - hv, lm - x) for x in range(2, min(hv, lm) + 1)) / comb(N, lm)
    return p
for N in (6, 8, 12, 20):
    sims = 20000
    hits = 0
    for _ in range(sims):
        v = rng.gamma(1.0, 1.0, N)
        m = rng.normal(0, 1, N)
        hits += ((v > np.median(v)) & ~(m > np.median(m))).sum() >= 2
    print(f"N={N}: MC={hits / sims:.3f} exact={exact(N):.3f}")
