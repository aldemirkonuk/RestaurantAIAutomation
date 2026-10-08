"""SYNTHETIC ONLY. H19 adversary, sim B: one wine-stocking house, the rule as shipped.

- 40 SKUs, NB daily demand with weekday shape, weekly order-up-to review, vendor lead time 2-5 d.
- POS records SALES = min(demand, stock) (censored), which is all the shipped model ever sees.
- Each UTC day the card names reorderList[0] (needsReorder = on_hand <= normal ROP at z(0.95), L=7,
  sorted by the model's P) and fires when its P > 0.4 (recommendations.service.ts:310-313).
- Label E = 1{sales in (t, t+7] >= on_hand(t)}; the order policy ignores the card, so E is invariant.
- Paired daily decision cost (cm=18, cf=5) on days either model fires; weekly blocks; one-sided t on
  block sums at 0.05 and at Holm's first step 0.05/3. Power across replicate houses.
No real data is read.
"""
import sys
import numpy as np
from scipy import stats

cm, cf, thr, L, W = 18.0, 5.0, 0.4, 7, 90
Z95 = stats.norm.ppf(0.95)
WD = np.array([0.6, 0.7, 0.8, 1.0, 1.5, 1.6, 0.8]); WD = WD / WD.mean()


import os
SMULT = float(os.environ.get('SMULT', '2'))
SADD = float(os.environ.get('SADD', '1'))
EXCL0 = os.environ.get('EXCL0', '0') == '1'

def house(rng, K, days):
    mu_w = np.clip(rng.lognormal(np.log(1.0), 0.8, K), 0.1, 10)
    r = np.clip(rng.lognormal(np.log(0.6), 0.5, K), 0.1, 5)
    lt = rng.integers(2, 6, K)
    S = np.maximum(2, np.ceil(SMULT * mu_w + SADD)).astype(int)
    stock = S.copy(); pipe = np.zeros((K, days + 10), int)
    sales = np.zeros((K, days), int); oh = np.zeros((K, days), int)
    for t in range(days):
        stock += pipe[:, t]
        if t % 7 == 0:  # Monday review: order up to S net of pipeline
            q = np.maximum(0, S - stock - pipe[:, t + 1:].sum(axis=1))
            pipe[np.arange(K), t + lt] += q
        mu_d = mu_w / 7 * WD[t % 7]
        dem = rng.negative_binomial(r, r / (r + mu_d))
        s = np.minimum(dem, stock); stock -= s
        sales[:, t] = s; oh[:, t] = stock
    return sales, oh


def probs(sales, oh, t0):
    K, days = sales.shape
    cs = np.concatenate([np.zeros((K, 1)), sales.cumsum(axis=1)], axis=1)
    cs2 = np.concatenate([np.zeros((K, 1)), (sales ** 2).cumsum(axis=1)], axis=1)
    ts = np.arange(t0, days - L)
    sm = cs[:, ts + 1] - cs[:, ts + 1 - W]; sq = cs2[:, ts + 1] - cs2[:, ts + 1 - W]
    m = sm / W; var = np.maximum((sq - W * m ** 2) / (W - 1), 0); s = np.sqrt(var)
    o = oh[:, ts]
    fut = cs[:, ts + 1 + L] - cs[:, ts + 1]
    ev = fut >= o
    mu7, sg7 = m * L, s * np.sqrt(L)
    safe = np.where(sg7 > 0, sg7, 1)
    p_ship = np.where(sg7 > 0, 1 - stats.norm.cdf((o - mu7) / safe), (o < mu7).astype(float))
    p_cc = np.where(sg7 > 0, 1 - stats.norm.cdf((o - 0.5 - mu7) / safe), (o - 0.5 < mu7).astype(float))
    # pooled dispersion across the house's items, per day (moments, weighted by mean)
    a_i = np.where(m > 0, np.clip((var - m) / np.maximum(m ** 2, 1e-12), 0, 50), 0)
    a_h = (a_i * m).sum(axis=0) / np.maximum(m.sum(axis=0), 1e-9)
    n7 = (1 / np.maximum(a_h, 1e-3))[None, :] * L * np.ones_like(m)
    p_nb = np.where(o <= 0, 1.0, 1 - stats.nbinom.cdf(o - 1, n7, n7 / (n7 + np.maximum(mu7, 1e-9))))
    p_nb = np.where(mu7 > 0, p_nb, (o <= 0).astype(float))
    needs = o <= mu7 + Z95 * sg7
    if EXCL0:
        needs = needs & (o > 0)
    return dict(ship=p_ship, cc=p_cc, nb=p_nb), needs, ev, o


def decide(p, needs, ev, o, t=thr):
    pm = np.where(needs, p, -1.0)
    top = pm.argmax(axis=0); cols = np.arange(pm.shape[1])
    has = needs.any(axis=0)
    ptop = np.where(has, pm[top, cols], 0.0)
    etop = ev[top, cols] & has
    alert = ptop > t
    cost = np.where(alert, cf * (~etop), cm * etop)
    return alert, cost, o[top, cols]


def run(T, reps, K=40, seed=11, base="ship", ch="nb", t=thr):
    rng = np.random.default_rng(seed)
    pv, gains, ndec, zero_top, pv_lo = [], [], [], [], []
    for _ in range(reps):
        sales, oh = house(rng, K, 120 + T + L)
        P, needs, ev, o = probs(sales, oh, 120)
        a1, c1, o1 = decide(P[base], needs, ev, o, t)
        a2, c2, o2 = decide(P[ch], needs, ev, o, t)
        dec = a1 | a2
        diff = np.where(dec, c1 - c2, 0.0)
        nw = T // 7
        blocks = diff[: nw * 7].reshape(nw, 7).sum(axis=1)
        n = dec[: nw * 7].sum()
        ndec.append(n); gains.append(blocks.sum() / max(n, 1))
        zero_top.append(((o1 == 0) & a1).sum() / max(a1.sum(), 1))
        se = blocks.std(ddof=1) / np.sqrt(nw)
        tt = blocks.mean() / se if se > 0 else 0.0
        pv.append(1 - stats.t.cdf(tt, nw - 1))
    pv = np.array(pv)
    return (np.mean(gains), np.mean(ndec) / (T / 7), (pv < 0.05).mean(), (pv < 0.05 / 3).mean(), np.mean(zero_top))


if __name__ == "__main__":
    reps = int(sys.argv[1]) if len(sys.argv) > 1 else 200
    print(f"SMULT={SMULT} SADD={SADD} EXCL0={EXCL0}")
    print("SYNTHETIC. One wine-stocking house, 40 SKUs, rule as shipped (top item, P>0.4, one card per UTC day).")
    print("cols: test days | gain $/decision (mean over houses) | decision days/week | power @.05 | power @Holm .0167 | share of shipped alerts naming an item ALREADY at 0")
    for base, ch, t in (("ship", "nb", thr), ("cc", "nb", thr), ("ship", "cc", thr), ("ship", "nb", 5 / 23), ("cc", "nb", 5 / 23)):
        print(f"-- {base} -> {ch} at threshold {t:.3f}")
        for T in (182, 365, 730):
            g, dpw, p05, pholm, z = run(T, reps, base=base, ch=ch, t=t)
            print(f"   T={T:4d}  gain=${g:+.3f}  dec/wk={dpw:.2f}  power={p05:.2f}  holm={pholm:.2f}  at-zero={z:.2f}")
