"""H21 second pass, SYNTHETIC ONLY: compare the dev-ranked EB x margin top third against a
margin-only top third (a free, history-free ranking), not against the item-blind 1/3.
Reuses house() and nb_shape_mle() from h21_precheck_power_sim.py."""
import numpy as np
import h21_precheck_power_sim as s

rng = s.rng

def one(K, a, ml, mode, lag):
    mu, cost, lam, obs = s.house(K, a, ml, mode, lag)
    margin = 2 * cost
    dev = obs[obs[:, 1] <= 13]; test = obs[obs[:, 1] > 13]
    bc = lambda o, c: np.bincount(o[:, 0].astype(int), weights=o[:, c], minlength=K)
    yd, td, yt, tt = bc(dev, 2), bc(dev, 3), bc(test, 2), bc(test, 3)
    a_hat = s.nb_shape_mle(yd[td > 0], td[td > 0]) if yd.sum() > 0 else np.inf
    m_hat = yd.sum() / td.sum(); a_c = min(a_hat, 50)
    eb = (yd + a_c) / (td + a_c / max(m_hat, 1e-6)) * margin
    real = np.where(tt > 0, yt / np.maximum(tt, 1), 0) * margin
    def share(r, sc):
        return r[np.argsort(-sc)[: K // 3]].sum() / max(r.sum(), 1e-9)
    stat = share(real, eb) - share(real, margin)
    boots = []
    for _ in range(300):
        b = rng.integers(0, K, K)
        boots.append(share(real[b], eb[b]) - share(real[b], margin[b]))
    return a_hat < 1, stat, np.quantile(boots, 0.05) > 0

print("SYNTHETIC. EB x margin vs margin-only top third, 13 dev + 13 test weeks, 200 houses per row")
for K, a, ml, mode, lag in [(50, np.inf, 0.15, "indep", False), (50, 0.2, 0.15, "indep", False),
                             (50, 0.5, 0.15, "indep", False), (50, 2.0, 0.15, "indep", False),
                             (50, 0.5, 0.40, "indep", False), (50, np.inf, 0.0, "indep", True),
                             (50, 0.5, 0.15, "indep", True), (20, 0.5, 0.15, "indep", False)]:
    R = [one(K, a, ml, mode, lag) for _ in range(200)]
    pas = np.array([r[0] for r in R]); st = np.array([r[1] for r in R]); pw = np.array([r[2] for r in R])
    print(f"K={K} a={a} loss={ml:.2f} lag={lag!s:5s} :: precheck pass={pas.mean():.2f}  stat={st.mean():+.3f}  "
          f"power={pw.mean():.2f}  P(precheck pass AND test pass)={np.mean(pas & pw):.2f}")
