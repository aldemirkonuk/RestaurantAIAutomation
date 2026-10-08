"""Judge, round 2. SYNTHETIC ONLY: no real data is read.
Converts the H21 dollar bar into decision units (bottles of |book error| found per count).
House model and policies copied from h21_adversary_sim.py (p_d=0.7, no noise, indep loss).
Prints, per cell: stockout $ per house-month (w=1) and |variance| bottles found per count,
for uniform and EB x margin; v_b = $ saved per extra bottle found per house-month."""
import numpy as np
rng = np.random.default_rng(20261003)

def make_house(K):
    mu_w = np.clip(rng.lognormal(np.log(2.0), 0.9, K), 0.1, 30.0)
    r_w = np.clip(rng.lognormal(np.log(0.6), 0.5, K), 0.1, 5.0) * 7
    cost = np.clip(rng.lognormal(np.log(15.0), 0.5, K), 4.0, 80.0)
    return mu_w, r_w, cost

def run(K=50, W=39, burn=13, a=0.5, mean_loss=0.15, p_d=0.7):
    mu_w, r_w, cost = make_house(K); margin = 2 * cost
    lam = mean_loss * rng.gamma(a, 1.0 / a, K)
    p = r_w / (r_w + mu_w)
    dem = rng.negative_binomial(r_w[:, None], p[:, None], size=(K, W))
    loss = rng.poisson(lam[:, None], size=(K, W))
    disc_u = rng.random((K, W))
    S = np.maximum(1, np.ceil(2 * mu_w)).astype(int)
    out = {}
    for pol in ("uniform", "ebm"):
        book = S.astype(float).copy(); act = S.astype(float).copy()
        last = np.zeros(K); abs_sum = np.zeros(K); expo = np.zeros(K)
        lost = 0.0; found = 0.0; ncount = 0
        for w in range(W):
            q = np.maximum(S - book, 0); book += q; act += q
            sold = np.minimum(dem[:, w], act); short = dem[:, w] - sold
            if w >= burn: lost += (short * margin).sum()
            act -= sold; book -= sold
            l = np.minimum(loss[:, w], act); act -= l
            disc = (short > 0) & (act == 0) & (book > 0) & (disc_u[:, w] < p_d)
            if disc.any():
                v = np.abs(book[disc] - act[disc]); abs_sum[disc] += v
                expo[disc] += w - last[disc]; book[disc] = act[disc]; last[disc] = w
            nb = K // 3; age = w - last
            if pol == "uniform": score = age
            else:
                lam_hat = (abs_sum + 0.5) / (expo + 0.5 / max(mean_loss, 1e-3))
                score = lam_hat * age * margin
            pick = np.argsort(-score, kind="stable")[:nb]
            v = np.abs(book[pick] - act[pick])
            if w >= burn: found += v.sum(); ncount += nb
            abs_sum[pick] += v; expo[pick] += age[pick]
            book[pick] = act[pick]; last[pick] = w
        out[pol] = (lost / (W - burn) * 4.33, found / ncount, ncount / (W - burn) * 4.33)
    return out

print("SYNTHETIC. K=50, p_d=0.7, 13 burn + 26 scored weeks, 200 houses per cell, w=1")
for a, ml in ((0.2, 0.15), (0.5, 0.15), (2.0, 0.15), (0.5, 0.40), (0.2, 0.40)):
    R = [run(a=a, mean_loss=ml) for _ in range(200)]
    dS = np.array([r["uniform"][0] - r["ebm"][0] for r in R])
    dF = np.array([r["ebm"][1] - r["uniform"][1] for r in R])
    nc = R[0]["ebm"][2]
    vb = dS.mean() / (dF.mean() * nc) if dF.mean() > 0 else float("nan")
    print(f"a={a:3.1f} loss={ml:.2f} :: saving/house-month={dS.mean():+6.1f} (sd {dS.std():5.1f}) | "
          f"found/count uni={np.mean([r['uniform'][1] for r in R]):.3f} ebm={np.mean([r['ebm'][1] for r in R]):.3f} "
          f"gain/count={dF.mean():+.3f} (sd {dF.std():.3f}) | counts/month={nc:.1f} | v_b=${vb:.1f}/extra bottle found")
