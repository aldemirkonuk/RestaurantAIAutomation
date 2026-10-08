"""H20 PAR-QUANT adversary re-derivation. SYNTHETIC ONLY: no real data is read.

Independent of ordering_sims2.py. Same stated assumptions (K items, weekly mean
lognormal median 2 sd_log .9, daily NB size lognormal median .6, unit cost lognormal
median $15 sd_log .5, margin = 2*cost, protection period P = 10 days), plus the
baseline the candidate omitted: the SHIPPED inventory-science reorder point
(analytics.service.ts:602-607 -> inventory-science.ts:175-193: mean*L + z*sd*sqrt(L),
normal, per item, 90-day daily history), with z rescaled to equal capital.

Every method sees only history before the evaluation week (expanding window, rolling).
Score per evaluation week t: margin-weighted shortage over the P days starting at t,
sum_i margin_i * (D_i - S_i)+, all methods at the capital of the k*usage rule.
"""
import sys
import numpy as np
from scipy import stats

P = 10  # protection period, days


def gen_house(rng, K, days):
    m_week = np.exp(np.log(2.0) + 0.9 * rng.standard_normal(K))
    mu_d = m_week / 7.0
    size = np.exp(np.log(0.6) + 0.5 * rng.standard_normal(K))
    cost = np.exp(np.log(15.0) + 0.5 * rng.standard_normal(K))
    p = size / (size + mu_d)
    D = rng.negative_binomial(size[:, None], p[:, None], size=(K, days))
    return D, mu_d, size, cost


def greedy(sf_fn, cost, budget, smax=200):
    """Allocate integer par units by P(D>S)*margin/cost (margin/cost = 2 constant here)."""
    K = len(cost)
    S = np.zeros(K, dtype=int)
    spent = 0.0
    idx = np.arange(K)
    gain = sf_fn(idx, S)  # P(D > S)
    while True:
        afford = cost <= (budget - spent) + 1e-9
        if not afford.any():
            break
        g = np.where(afford & (S < smax), gain, -1.0)
        i = int(np.argmax(g))
        if g[i] <= 0:
            break
        S[i] += 1
        spent += cost[i]
        gain[i] = sf_fn(np.array([i]), S[i:i + 1])[0]
    return S


def rescale_to_budget(raw, cost, budget):
    """Scale a real-valued par vector by a common factor, round, to spend <= budget."""
    lo, hi = 0.0, 20.0
    for _ in range(40):
        mid = (lo + hi) / 2
        if (np.ceil(raw * mid) * cost).sum() <= budget:
            lo = mid
        else:
            hi = mid
    return np.ceil(raw * lo).astype(int)


def nb_pooled_sf(hist):
    """Empirical-Bayes Gamma-Poisson rate shrinkage + one pooled daily NB size."""
    K, n = hist.shape
    tot = hist.sum(1)
    rate = tot / n
    m, v = rate.mean(), rate.var()
    # gamma prior on item rate by moments (between-item), floor on variance
    v_between = max(v - m / n, 1e-6)
    a = m * m / v_between
    b = m / v_between
    lam = (a + tot) / (b + n)
    # pooled daily size: moments on items with any sale
    dv = hist.var(1)
    dm = hist.mean(1)
    ok = (dm > 0) & (dv > dm)
    if ok.sum() >= 3:
        size = np.median(dm[ok] ** 2 / (dv[ok] - dm[ok]))
    else:
        size = 1.0
    size = float(np.clip(size, 0.05, 50))
    sP = size * P
    pP = sP / (sP + lam * P)
    return lambda idx, S: stats.nbinom.sf(S, sP, pP[idx])


def emp_sf(hist):
    """Empirical CDF of P-day sums from history (A3, same allocator)."""
    K, n = hist.shape
    if n < P:
        return lambda idx, S: np.full(len(idx), 0.5)
    cs = np.concatenate([np.zeros((K, 1)), np.cumsum(hist, 1)], 1)
    sums = cs[:, P:] - cs[:, :-P]  # K x (n-P+1) overlapping windows
    srt = np.sort(sums, 1)
    nw = srt.shape[1]
    def sf(idx, S):
        cnt = np.array([np.searchsorted(srt[i], s, side="right") for i, s in zip(idx, S)])
        return 1.0 - cnt / nw
    return sf


def true_sf(mu_d, size):
    sP = size * P
    pP = sP / (sP + mu_d * P)
    return lambda idx, S: stats.nbinom.sf(S, sP[idx], pP[idx])


def run(K, dev_w, test_w, k_rule, seed):
    rng = np.random.default_rng(seed)
    days = (dev_w + test_w) * 7 + P
    D, mu_d, size, cost = gen_house(rng, K, days)
    margin = 2 * cost
    out = {m: [] for m in ["rule", "shipped_norm", "nb", "emp", "oracle"]}
    for w in range(dev_w, dev_w + test_w):
        t = w * 7
        hist = D[:, :t]
        fut = D[:, t:t + P].sum(1)
        weekly4 = hist[:, -28:].sum(1) / 4.0
        rule = np.ceil(k_rule * weekly4).astype(int)  # k x trailing weekly usage
        budget = float((rule * cost).sum())
        if budget <= 0:
            for m in out:
                out[m].append(0.0)
            continue
        # shipped inventory-science ROP: 90-day daily mean/sd, L = P, normal; z rescaled to budget
        h90 = hist[:, -90:]
        mu, sd = h90.mean(1), h90.std(1, ddof=1)
        def norm_par(z):
            return np.maximum(0, np.ceil(mu * P + z * sd * np.sqrt(P))).astype(int)
        lo, hi = -3.0, 6.0
        for _ in range(40):
            mid = (lo + hi) / 2
            if (norm_par(mid) * cost).sum() <= budget:
                lo = mid
            else:
                hi = mid
        sn = norm_par(lo)
        s_nb = greedy(nb_pooled_sf(hist), cost, budget)
        s_emp = greedy(emp_sf(hist), cost, budget)
        s_or = greedy(true_sf(mu_d, size), cost, budget)
        for m, S in [("rule", rule), ("shipped_norm", sn), ("nb", s_nb), ("emp", s_emp), ("oracle", s_or)]:
            out[m].append(float((margin * np.maximum(fut - S, 0)).sum()))
    return {m: np.array(v) for m, v in out.items()}


def signflip_p(d, nperm=2000, rng=None):
    """One-sided sign-flip on 2-week blocks of d = baseline - challenger (positive = challenger wins)."""
    nb = len(d) // 2
    blocks = d[:nb * 2].reshape(nb, 2).sum(1)
    obs = blocks.mean()
    signs = rng.choice([-1, 1], size=(nperm, nb))
    null = (signs * blocks).mean(1)
    return (1 + (null >= obs).sum()) / (nperm + 1), nb


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "voi"
    rng = np.random.default_rng(7)
    WPM = 30.44 / 7  # evaluation weeks per month (each scores the next P days, overlapping)
    # per-month shortage: weekly-scored P-day windows overlap; rescale to days: each week's score
    # covers P days, so month shortage ~ mean_weekly_score * (30.44 / P)
    MS = 30.44 / P
    if mode == "voi":
        print("=== VoI (synthetic). $ margin exposed per house-month at w=1; saved = baseline - method ===")
        for K in (20, 50):
            for k_rule in (1.5, 2.0):
                for dev_w in (13, 26):
                    agg = {m: [] for m in ["rule", "shipped_norm", "nb", "emp", "oracle"]}
                    for s in range(40):
                        r = run(K, dev_w, 13, k_rule, 1000 * K + 10 * dev_w + s + int(k_rule * 7))
                        for m in agg:
                            agg[m].append(r[m].mean() * MS)
                    a = {m: np.array(v) for m, v in agg.items()}
                    def ci(x):
                        return f"{x.mean():7.1f} [{np.percentile(x, 10):7.1f},{np.percentile(x, 90):7.1f}]"
                    print(f"K={K} rule={k_rule} dev={dev_w}w | exposed(rule)={a['rule'].mean():7.0f} "
                          f"| nb vs rule {ci(a['rule'] - a['nb'])} | nb vs shipped_norm {ci(a['shipped_norm'] - a['nb'])} "
                          f"| shipped_norm vs rule {ci(a['rule'] - a['shipped_norm'])} | emp vs rule {ci(a['rule'] - a['emp'])} "
                          f"| oracle vs rule {ci(a['rule'] - a['oracle'])}")
    elif mode == "power":
        print("=== Power (synthetic), one house, one-sided sign-flip on 2-week blocks, alpha .05 ===")
        for K in (20, 50):
            for dev_w, test_w in ((26, 12), (26, 26), (26, 52)):
                for base in ("rule", "shipped_norm", "emp"):
                    hits, n = 0, 0
                    for s in range(60):
                        r = run(K, dev_w, test_w, 1.5, 77 + 1000 * K + test_w * 13 + s)
                        d = r[base] - r["nb"]
                        p, nb = signflip_p(d, rng=rng)
                        hits += p < 0.05
                        n += 1
                    print(f"K={K} dev={dev_w} test={test_w}w ({test_w // 2} blocks) nb vs {base:12s}: power={hits / n:.2f}")
