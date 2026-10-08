"""H21 COUNT-RANK adversary sim. SYNTHETIC ONLY. No real data is read.

Re-derives the finder's ordering_sims3.py H3 arm, self-contained, then adds what the
finder left out:
  (a) loss proportional to velocity (shrink scales with throughput) vs independent;
  (b) a free ABC baseline: age x trailing velocity x margin (INVENTORY_SOTA_PLAN.md:182);
  (c) stockout self-discovery: a server who reaches for an absent bottle corrects the book
      with probability p_d that week (an unscheduled count);
  (d) two-sided recording noise (receipts/mapping), mean zero;
  (e) EB x margin, which is what the hypothesis states (the finder's EB ignores margin).
House model copied from ordering_sims.make_house (lognormal demand, median 2/wk; cost median $15).
"""
import numpy as np

rng = np.random.default_rng(20261003)


def make_house(K):
    mu_w = np.clip(rng.lognormal(np.log(2.0), 0.9, K), 0.1, 30.0)
    r_w = np.clip(rng.lognormal(np.log(0.6), 0.5, K), 0.1, 5.0) * 7  # weekly NB size ~ daily x7
    cost = np.clip(rng.lognormal(np.log(15.0), 0.5, K), 4.0, 80.0)
    return mu_w, r_w, cost


def run_house(K=50, W=39, burn=13, a=0.5, mean_loss=0.15, loss_mode="indep",
              p_d=0.0, noise=0.0, policies=("uniform", "persist", "abc", "eb", "ebm", "ebv")):
    mu_w, r_w, cost = make_house(K)
    margin = 2 * cost
    g = rng.gamma(a, 1.0 / a, K)
    if loss_mode == "indep":
        lam = mean_loss * g
    else:  # proportional to velocity, same house mean
        lam = mean_loss * g * mu_w / mu_w.mean()
    p = r_w / (r_w + mu_w)
    dem = rng.negative_binomial(r_w[:, None], p[:, None], size=(K, W))
    loss = rng.poisson(lam[:, None], size=(K, W))
    nz = rng.random((K, W)) < noise
    sgn = np.where(rng.random((K, W)) < 0.5, -1, 1) * nz  # book error +-1, two-sided
    S = np.maximum(1, np.ceil(2 * mu_w)).astype(int)
    out = {}
    for pol in policies:
        book = S.astype(float).copy(); act = S.astype(float).copy()
        last = np.zeros(K); abs_sum = np.zeros(K); expo = np.zeros(K); lastvar = np.zeros(K)
        sold_hist = np.zeros(K)
        lost = 0.0
        for w in range(W):
            q = np.maximum(S - book, 0); book += q; act += q
            sold = np.minimum(dem[:, w], act)
            short = dem[:, w] - sold
            if w >= burn:
                lost += (short * margin).sum()
            act -= sold; book -= sold; sold_hist += sold
            l = np.minimum(loss[:, w], act); act -= l
            book = np.maximum(book + sgn[:, w], 0)
            # self-discovery: demand met an empty shelf while the book said otherwise
            disc = (short > 0) & (act == 0) & (book > 0) & (rng.random(K) < p_d)
            if disc.any():
                v = np.abs(book[disc] - act[disc])
                age_d = w - last[disc]
                abs_sum[disc] += v; expo[disc] += age_d; lastvar[disc] = v
                book[disc] = act[disc]; last[disc] = w
            nb = K // 3; age = w - last
            vel = sold_hist / (w + 1)
            if pol == "uniform":
                score = age
            elif pol == "persist":
                score = lastvar + 1e-3 * age
            elif pol == "abc":
                score = age * (vel + 0.1) * margin
            else:
                prior_mean = mean_loss if pol != "ebv" else mean_loss * (vel + 0.1) / (vel.mean() + 0.1)
                lam_hat = (abs_sum + 0.5) / (expo + 0.5 / np.maximum(prior_mean, 1e-3))
                score = lam_hat * age * (margin if pol in ("ebm", "ebv") else 1.0)
            pick = np.argsort(-score, kind="stable")[:nb]
            v = np.abs(book[pick] - act[pick])
            abs_sum[pick] += v; expo[pick] += age[pick]; lastvar[pick] = v
            book[pick] = act[pick]; last[pick] = w
        out[pol] = lost / (W - burn) * 4.33
    return out


def table(reps=80, **kw):
    res = [run_house(**kw) for _ in range(reps)]
    keys = res[0].keys()
    m = {k: np.array([r[k] for r in res]) for k in keys}
    u = m["uniform"]; abc = m["abc"]
    s = "  ".join(f"{k}={m[k].mean():5.0f}" for k in keys)
    best = max(("eb", "ebm", "ebv"), key=lambda k: (u - m[k]).mean())
    d_u = u - m[best]; d_abc = abc - m[best]
    return (f"{s} | uni-ABC={np.mean(u-abc):+5.0f} | best EB ({best}) vs uni {d_u.mean():+5.0f} (sd {d_u.std():3.0f})"
            f" vs ABC {d_abc.mean():+5.0f} (sd {d_abc.std():3.0f})")


if __name__ == "__main__":
    print("SYNTHETIC. $ margin lost to stockouts per house-month at w=1, K=50, 26 scored weeks, 80 houses/cell")
    for mode in ("indep", "prop"):
        for ml in (0.15, 0.40):
            for a in (0.2, 0.5, 2.0):
                for p_d, noise in ((0.0, 0.0), (0.7, 0.0), (0.7, 0.05)):
                    print(f"loss={mode:5s} mean={ml:.2f} a={a:3.1f} p_d={p_d:.1f} noise={noise:.2f} :: "
                          + table(a=a, mean_loss=ml, loss_mode=mode, p_d=p_d, noise=noise))
