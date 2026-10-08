"""Synthetic only: per-decision paired decision-cost and Brier differences for H2, and n for 80% power."""
import numpy as np
from scipy import stats
import ordering_sims as o
rng = np.random.default_rng(5)
cm, cf = 18.0, 5.0
# a mixed population of decision situations: slow movers with 1-4 on hand
K = 20000
mu_w = np.clip(rng.lognormal(np.log(1.0), 0.8, K), 0.1, 10); r = np.clip(rng.lognormal(np.log(0.6), 0.5, K), 0.1, 5)
oh = rng.integers(1, 5, K)
d = o.daily_demand(mu_w, r, 97, rng); hist, fut = d[:, :90], d[:, 90:97].sum(axis=1)
m = hist.mean(axis=1); s = hist.std(axis=1, ddof=1)
mu, sg = m * 7, s * np.sqrt(7)
with np.errstate(divide="ignore", invalid="ignore"):
    pn = np.where(sg > 0, 1 - stats.norm.cdf((oh - mu) / sg), (oh < mu).astype(float))
n7 = r * 7; mu7 = np.maximum(m * 7, 1e-6); pnb = 1 - stats.nbinom.cdf(oh - 1, n7, n7 / (n7 + mu7))
ev = fut >= oh
# the shipped rule only speaks when it fires for the top item; score situations where EITHER model fires
sel = (pn > 0.4) | (pnb > 0.4)
cost = lambda p: np.where(p > 0.4, cf * (~ev), cm * ev)
dc = (cost(pn) - cost(pnb))[sel]
db = ((pn - ev) ** 2 - (pnb - ev) ** 2)[sel]
for name, x in (("decision cost $", dc), ("Brier", db)):
    mean, sd = x.mean(), x.std(ddof=1)
    n80 = ((1.645 + 0.842) * sd / mean) ** 2 if mean > 0 else float("inf")
    print(f"{name:16} mean diff per decision={mean:+.3f} sd={sd:.3f}  decisions for 80% power (one-sided .05, iid)={n80:,.0f}")
print(f"share of situations where either fires: {sel.mean():.2f}; event rate there: {ev[sel].mean():.2f}")
print("NB here uses the TRUE dispersion (an optimistic challenger); a fitted one gains less.")
