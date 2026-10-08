"""Third pass (synthetic only): H3 count priority at two loss levels, in $; H1 power vs default par 6."""
import numpy as np
import ordering_sims as o
import ordering_sims2 as o2   # re-runs pass 2 on import; output discarded by caller
rng = np.random.default_rng(11)

def h3(a, mean_loss, reps=60, K=50, W=39):
    res = {"uniform": [], "persist": [], "eb": []}
    for rep in range(reps):
        mu_w, r_d, cost = o.make_house(K, rng); margin = 2 * cost
        lam = rng.gamma(a, mean_loss / a, K)
        S = np.maximum(1, np.ceil(2 * mu_w)).astype(int)
        dem = o.daily_demand(mu_w, r_d, W * 7, rng).reshape(K, W, 7).sum(axis=2)
        loss = rng.poisson(lam[:, None], size=(K, W))
        for pol in res:
            book = S.astype(float).copy(); act = S.astype(float).copy()
            last = np.zeros(K); var_sum = np.zeros(K); n_cnt = np.zeros(K); lastvar = np.zeros(K)
            lost_margin = 0.0
            for w in range(W):
                q = np.maximum(S - book, 0); book += q; act += q
                sold = np.minimum(dem[:, w], act)
                if w >= 13: lost_margin += ((dem[:, w] - sold) * margin).sum()
                act -= sold; book -= sold
                l = np.minimum(loss[:, w], act); act -= l; book = np.maximum(book, 0)
                nb = K // 3; age = w - last
                if pol == "uniform": pick = np.argsort(-age, kind="stable")[:nb]
                elif pol == "persist": pick = np.argsort(-(lastvar + 1e-3 * age))[:nb]
                else:
                    lam_hat = (var_sum + 0.5) / (n_cnt + 0.5 / max(mean_loss, 1e-3))
                    pick = np.argsort(-(lam_hat * age))[:nb]
                v = book[pick] - act[pick]
                var_sum[pick] += v; n_cnt[pick] += age[pick]; lastvar[pick] = v
                book[pick] = act[pick]; last[pick] = w
            res[pol].append(lost_margin / 26 * 4.33)
    u = np.array(res["uniform"]); e = np.array(res["eb"]); p_ = np.array(res["persist"])
    print(f"loss mean={mean_loss:.2f}/item/wk shape a={a:3.1f}: stockout margin $/mo at w=1  uniform={u.mean():6.0f}"
          f"  persistence={p_.mean():6.0f}  EB-ranked={e.mean():6.0f}  saved EB-vs-uniform={np.mean(u-e):5.0f}"
          f" (sd across houses {np.std(u-e):4.0f})")

print("=== H3 count priority, $ of margin lost to stockouts (synthetic, K=50, 26 scored weeks) ===")
for ml in (0.15, 0.4):
    for a in (0.2, 0.5, 2.0):
        h3(a, ml)

print("\n=== H1 power vs the DEFAULT par 6 (strawman check), week units, 2-wk blocks ===")
for K in (20, 50):
    for T_dev, T_test in ((8, 8), (13, 13)):
        R = 60; pw = 0; g = []
        for rep in range(R):
            lost, cap = o2.run(K, T_dev, T_test, "default6", rng)
            wk = lost["house"].sum(axis=0) - lost["nb"].sum(axis=0)
            nb_ = len(wk) // 2; blk = wk[:nb_ * 2].reshape(nb_, 2).sum(axis=1)
            null = (rng.choice([-1, 1], size=(4000, nb_)) * blk[None, :]).sum(axis=1)
            pw += (np.sum(null >= blk.sum()) + 1) / 4001 < 0.05
            g.append(blk.sum() / lost["house"].sum())
        print(f"K={K} dev={T_dev}w test={T_test}w  gain={np.mean(g):+.2f}  power={pw/R:.2f}")
