"""SYNTHETIC ONLY. Adds a value-weighted baseline (age x margin, the 'count the dear items most'
rule vendors advise) and the unresolved-POS-mapping lag (a share of items deplete nothing until a
human maps them; their gap is unrecorded SALES, not loss) to h21_adversary_sim.run_house."""
import numpy as np
import h21_adversary_sim as s

rng = s.rng

def run(K=50, W=39, burn=13, a=0.5, mean_loss=0.15, p_d=0.7, unmapped=0.0):
    mu_w, r_w, cost = s.make_house(K); margin = 2 * cost
    lam = mean_loss * rng.gamma(a, 1.0 / a, K)
    p = r_w / (r_w + mu_w)
    dem = rng.negative_binomial(r_w[:, None], p[:, None], size=(K, W))
    loss = rng.poisson(lam[:, None], size=(K, W))
    um = rng.random(K) < unmapped  # sales of these items never deplete the book until counted
    S = np.maximum(1, np.ceil(2 * mu_w)).astype(int)
    out = {}
    for pol in ("uniform", "val", "eb", "ebm", "unmapped_first"):
        book = S.astype(float).copy(); act = S.astype(float).copy()
        last = np.zeros(K); abs_sum = np.zeros(K); expo = np.zeros(K); lost = 0.0
        for w in range(W):
            q = np.maximum(S - book, 0); book += q; act += q
            sold = np.minimum(dem[:, w], act); short = dem[:, w] - sold
            if w >= burn: lost += (short * margin).sum()
            act -= sold; book -= np.where(um, 0, sold)
            l = np.minimum(loss[:, w], act); act -= l; book = np.maximum(book, 0)
            disc = (short > 0) & (act == 0) & (book > 0) & (rng.random(K) < p_d)
            abs_sum[disc] += book[disc] - act[disc]; expo[disc] += w - last[disc]
            book[disc] = act[disc]; last[disc] = w
            age = w - last
            if pol == "uniform": score = age
            elif pol == "val": score = age * margin
            elif pol == "unmapped_first": score = age + 1000 * um
            else:
                lam_hat = (abs_sum + 0.5) / (expo + 0.5 / mean_loss)
                score = lam_hat * age * (margin if pol == "ebm" else 1)
            pick = np.argsort(-score, kind="stable")[: K // 3]
            abs_sum[pick] += np.abs(book[pick] - act[pick]); expo[pick] += age[pick]
            book[pick] = act[pick]; last[pick] = w
        out[pol] = lost / (W - burn) * 4.33
    return out

print("SYNTHETIC. $ stockout margin per house-month at w=1, K=50, p_d=0.7, 80 houses per row; saving vs uniform (sd)")
for a, ml, um in [(0.2, 0.15, 0.0), (0.5, 0.15, 0.0), (2.0, 0.15, 0.0), (0.5, 0.40, 0.0),
                  (2.0, 0.15, 0.3), (0.5, 0.15, 0.3)]:
    R = [run(a=a, mean_loss=ml, unmapped=um) for _ in range(80)]
    u = np.array([r["uniform"] for r in R])
    cells = "  ".join(f"{k}: {np.mean(u-np.array([r[k] for r in R])):+5.0f} ({np.std(u-np.array([r[k] for r in R])):3.0f})"
                      for k in ("val", "eb", "ebm", "unmapped_first"))
    print(f"a={a} loss={ml:.2f} unmapped={um:.1f} :: uniform={u.mean():5.0f}  {cells}")
