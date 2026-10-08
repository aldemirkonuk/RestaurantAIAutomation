"""H20 adversary, part 2. SYNTHETIC ONLY. Imports the generator and allocators from h20adv_sim.py.

Budget = capital of k x FULL-history mean weekly usage (the strongest form of baseline (c)).
Every baseline is rescaled to that budget; the challenger (pooled NB + greedy) spends it too.
Baselines: rule4 (k x trailing-4-week usage), ruleAll (k x all-history usage),
view30 (shipped inventory_analytics reorder_point: max(1, ceil(10*sold_30d/30)), baseline.sql:3379),
norm90 (shipped inventory-science ROP: mean*P + z*sd*sqrt(P) on 90 days, analytics.service.ts:602).
"""
import sys
import numpy as np
exec(open(__file__.replace("h20adv_sim2.py", "h20adv_sim.py")).read().split("def run(")[0])

def signflip_p(d, nperm=2000, rng=None):
    nb = len(d) // 2
    blocks = d[:nb * 2].reshape(nb, 2).sum(1)
    obs = blocks.mean()
    signs = rng.choice([-1, 1], size=(nperm, nb))
    null = (signs * blocks).mean(1)
    return (1 + (null >= obs).sum()) / (nperm + 1), nb


METHODS = ["rule4", "ruleAll", "view30", "norm90", "nb", "emp", "oracle"]


def zfit(mu, sd, cost, budget):
    def par(z):
        return np.maximum(0, np.ceil(mu * P + z * sd * np.sqrt(P))).astype(int)
    lo, hi = -3.0, 8.0
    for _ in range(40):
        mid = (lo + hi) / 2
        if (par(mid) * cost).sum() <= budget:
            lo = mid
        else:
            hi = mid
    return par(lo)


def run2(K, dev_w, test_w, k_rule, seed, wk_mean=2.0):
    rng = np.random.default_rng(seed)
    days = (dev_w + test_w) * 7 + P
    m_week = np.exp(np.log(wk_mean) + 0.9 * rng.standard_normal(K))
    mu_d = m_week / 7.0
    size = np.exp(np.log(0.6) + 0.5 * rng.standard_normal(K))
    cost = np.exp(np.log(15.0) + 0.5 * rng.standard_normal(K))
    p = size / (size + mu_d)
    D = rng.negative_binomial(size[:, None], p[:, None], size=(K, days))
    margin = 2 * cost
    out = {m: [] for m in METHODS}
    for w in range(dev_w, dev_w + test_w):
        t = w * 7
        hist = D[:, :t]
        fut = D[:, t:t + P].sum(1)
        ruleAll_raw = k_rule * hist.sum(1) / (t / 7.0)
        ruleAll = np.ceil(ruleAll_raw).astype(int)
        budget = float((ruleAll * cost).sum())
        if budget <= 0:
            for m in out:
                out[m].append(0.0)
            continue
        rule4 = rescale_to_budget(k_rule * hist[:, -28:].sum(1) / 4.0, cost, budget)
        view30 = rescale_to_budget(np.where(hist[:, -30:].sum(1) > 0,
                                            np.maximum(1, np.ceil(10 * hist[:, -30:].sum(1) / 30)), 0).astype(float),
                                   cost, budget)
        h90 = hist[:, -90:]
        norm90 = zfit(h90.mean(1), h90.std(1, ddof=1), cost, budget)
        S = {"rule4": rule4, "ruleAll": ruleAll, "view30": view30, "norm90": norm90,
             "nb": greedy(nb_pooled_sf(hist), cost, budget),
             "emp": greedy(emp_sf(hist), cost, budget),
             "oracle": greedy(true_sf(mu_d, size), cost, budget)}
        for m in METHODS:
            out[m].append(float((margin * np.maximum(fut - S[m], 0)).sum()))
    return {m: np.array(v) for m, v in out.items()}


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "voi"
    MS = 30.44 / P  # per-window score -> per house-month
    rng = np.random.default_rng(11)
    if mode == "voi":
        print("=== VoI (synthetic). $ margin-weighted shortage per house-month at w=1, equal capital ===")
        print("    'X-nb' = X's exposure minus the pooled-NB challenger's (positive = challenger saves); mean [p10,p90] over 40 houses")
        for wk_mean in (2.0, 0.7):
            for K in (20, 50):
                for k_rule in (1.5, 2.0):
                    for dev_w in (13, 26):
                        agg = {m: [] for m in METHODS}
                        for s in range(40):
                            r = run2(K, dev_w, 13, k_rule, 5000 + 1000 * K + 10 * dev_w + s + int(k_rule * 7) + int(wk_mean * 100), wk_mean)
                            for m in METHODS:
                                agg[m].append(r[m].mean() * MS)
                        a = {m: np.array(v) for m, v in agg.items()}
                        def ci(x):
                            return f"{x.mean():6.0f}[{np.percentile(x, 10):5.0f},{np.percentile(x, 90):5.0f}]"
                        best_free = min(["rule4", "ruleAll", "view30", "norm90"], key=lambda m: a[m].mean())
                        print(f"wk_med={wk_mean} K={K} k={k_rule} dev={dev_w}w | exp: " +
                              " ".join(f"{m}={a[m].mean():.0f}" for m in METHODS) +
                              f" | best_free={best_free} | {best_free}-nb {ci(a[best_free] - a['nb'])}"
                              f" | emp-nb {ci(a['emp'] - a['nb'])} | {best_free}-oracle {ci(a[best_free] - a['oracle'])}")
    elif mode == "power":
        print("=== Power (synthetic), one house, one-sided sign-flip on 2-week blocks of weekly-scored deltas, alpha .05, k=1.5 ===")
        for K in (20, 50):
            for dev_w, test_w in ((26, 12), (26, 26), (26, 52)):
                res = {b: 0 for b in ("ruleAll", "norm90", "emp")}
                n = 60
                for s in range(n):
                    r = run2(K, dev_w, test_w, 1.5, 900 + 1000 * K + test_w * 13 + s)
                    for b in res:
                        pv, nb = signflip_p(r[b] - r["nb"], rng=rng)
                        res[b] += pv < 0.05
                print(f"K={K} dev={dev_w} test={test_w}w ({test_w // 2} blocks): " +
                      " ".join(f"nb vs {b}: {res[b] / n:.2f}" for b in res))
