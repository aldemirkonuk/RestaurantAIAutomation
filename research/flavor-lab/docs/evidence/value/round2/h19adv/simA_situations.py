"""SYNTHETIC ONLY. H19 adversary, sim A: the finder's situation-level setup (h2_power.py),
re-run with the baselines it left out. No real data is read.

Question: how much of the finder's +$0.727/decision is (i) the off-by-one between the shipped
P(D > on_hand) and the label D >= on_hand, which a continuity correction fixes in one line,
and (ii) the use of the TRUE dispersion instead of a fitted, pooled one?
"""
import numpy as np
from scipy import stats

rng = np.random.default_rng(5)
cm, cf, thr = 18.0, 5.0, 0.4
K = 40000
mu_w = np.clip(rng.lognormal(np.log(1.0), 0.8, K), 0.1, 10)
r = np.clip(rng.lognormal(np.log(0.6), 0.5, K), 0.1, 5)
oh = rng.integers(1, 5, K)
mu_d = mu_w / 7.0
d = rng.negative_binomial(r[:, None], (r / (r + mu_d))[:, None], size=(K, 97))
hist, fut = d[:, :90], d[:, 90:97].sum(axis=1)
m = hist.mean(axis=1); s = hist.std(axis=1, ddof=1)
mu7, sg7 = m * 7, s * np.sqrt(7)
ev = fut >= oh


def norm_p(x):
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(sg7 > 0, 1 - stats.norm.cdf((x - mu7) / sg7), (x <= mu7).astype(float))


p_ship = np.where(sg7 > 0, 1 - stats.norm.cdf((oh - mu7) / np.where(sg7 > 0, sg7, 1)), (oh < mu7).astype(float))
p_cc = norm_p(oh - 0.5)                                  # one-line continuity correction
p_pois = 1 - stats.poisson.cdf(oh - 1, np.maximum(mu7, 1e-9))
# NB with the TRUE dispersion (the finder's oracle)
n7 = r * 7
p_nb_true = 1 - stats.nbinom.cdf(oh - 1, n7, n7 / (n7 + np.maximum(mu7, 1e-9)))
# NB with a FITTED dispersion, pooled across a house's 40 items (empirical Bayes by moments)
H = 40
idx = np.arange(K) // H
alpha_i = np.where(m > 0, (s ** 2 - m) / np.maximum(m ** 2, 1e-12), np.nan)  # 1/r per item
w = m  # weight by mean, a common moment pooling
alpha_house = np.array([np.nansum(np.clip(alpha_i[idx == h], 0, 50) * w[idx == h]) / max(np.nansum(w[idx == h]), 1e-9)
                        for h in range(K // H)])
r_fit = 1.0 / np.maximum(alpha_house[idx], 1e-3)
n7f = r_fit * 7
p_nb_fit = 1 - stats.nbinom.cdf(oh - 1, n7f, n7f / (n7f + np.maximum(mu7, 1e-9)))
# empirical frequency of 7-day windows in the trailing 90 days with sales >= on_hand (A2 (b))
cs = np.concatenate([np.zeros((K, 1)), hist.cumsum(axis=1)], axis=1)
w7 = cs[:, 7:] - cs[:, :-7]                               # 84 windows
p_emp = (w7 >= oh[:, None]).mean(axis=1)

models = {"shipped normal P(D>oh)": p_ship, "normal + continuity corr.": p_cc, "Poisson (A3)": p_pois,
          "empirical 7d freq (A2b)": p_emp, "NB fitted, pooled": p_nb_fit, "NB TRUE dispersion": p_nb_true}
cost = lambda p, t=thr: np.where(p > t, cf * (~ev), cm * ev)
print("SYNTHETIC. K=%d situations, cm=$%.0f cf=$%.0f, threshold %.2f" % (K, cm, cf, thr))
print("Expected cost per situation (all situations) and per-decision gain vs shipped, scored where either fires:")
for name, p in models.items():
    sel = (p_ship > thr) | (p > thr)
    dc = (cost(p_ship) - cost(p))[sel]
    n80 = ((1.645 + 0.842) * dc.std(ddof=1) / dc.mean()) ** 2 if dc.mean() > 0 else float("inf")
    brier = ((p - ev) ** 2).mean()
    print(f"  {name:28s} cost/situation=${cost(p).mean():.3f}  gain/decision=${dc.mean():+.3f} "
          f"(n80 iid={n80:,.0f})  Brier={brier:.4f}")
# challenger vs the trivial continuity-corrected baseline
print("Gain per decision of each challenger vs the CONTINUITY-CORRECTED normal (the free one-line fix):")
for name in ("Poisson (A3)", "empirical 7d freq (A2b)", "NB fitted, pooled", "NB TRUE dispersion"):
    p = models[name]
    sel = (p_cc > thr) | (p > thr)
    dc = (cost(p_cc) - cost(p))[sel]
    n80 = ((1.645 + 0.842) * dc.std(ddof=1) / dc.mean()) ** 2 if dc.mean() > 0 else float("inf")
    print(f"  {name:28s} gain/decision=${dc.mean():+.3f} sd={dc.std(ddof=1):.2f} n80 iid={n80:,.0f}")
# threshold arithmetic
t_opt = cf / (cf + cm)
print(f"Cost-optimal threshold cf/(cf+cm) = {t_opt:.3f}")
for name in ("shipped normal P(D>oh)", "normal + continuity corr.", "NB fitted, pooled"):
    p = models[name]
    print(f"  {name:28s} cost/situation at 0.4=${cost(p).mean():.3f}  at {t_opt:.3f}=${cost(p, t_opt).mean():.3f}")
print("Paired per-situation cost difference (baseline - challenger), mean and se, all situations:")
for t in (thr, t_opt):
    for base in ("shipped normal P(D>oh)", "normal + continuity corr."):
        for ch in ("NB fitted, pooled", "NB TRUE dispersion", "Poisson (A3)"):
            x = cost(models[base], t) - cost(models[ch], t)
            print(f"  thr={t:.3f} {base:28s} -> {ch:20s} {x.mean():+.3f} (se {x.std(ddof=1)/np.sqrt(K):.3f})")
# mean predicted P vs event rate where the shipped rule is in the slow-mover cell (mu 0.5/wk, oh 1)
cell = (np.abs(mu_w - 0.5) < 0.15) & (oh == 1)
print(f"slow-mover cell n={cell.sum()}: event rate {ev[cell].mean():.3f}; mean P shipped {p_ship[cell].mean():.3f}, "
      f"cc {p_cc[cell].mean():.3f}, NB fitted {p_nb_fit[cell].mean():.3f}, Poisson {p_pois[cell].mean():.3f}")
