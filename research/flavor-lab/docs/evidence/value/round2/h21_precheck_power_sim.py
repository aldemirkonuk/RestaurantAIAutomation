"""H21 COUNT-RANK: does the precheck classify correctly, and is the identifiable test powered? SYNTHETIC ONLY.

Logged policy = the shipped rule (oldest first, K/3 per week, ~21-day cadence). 26 weeks total:
13 dev + 13 test (the count gate's minimum). Per count we observe |counted - book|.

Precheck (as written): Gamma shape of per-item |variance| rates on dev, NB marginal MLE with
exposure. "shape >= 1 kills".

Identifiable proxy test (the $ metric is not observable: no stockout or lost-sale log exists):
rank items on dev by EB rate x margin; on test, realized margin-weighted |variance| per week per item.
Statistic = share of the test total captured by the dev top third, minus 1/3 (what the uniform
rule's item-blind order captures in expectation). One-sided 95% item bootstrap. Power = P(lower > 0).

Scenarios add (i) loss proportional to velocity, (ii) a POS-batch lag artefact: a count taken
before the night's batched depletion lands reads -d, the next count +d (self-reversing, no real
loss), with d ~ a day's sales and probability rising with velocity.
"""
import numpy as np
from scipy import optimize, special

rng = np.random.default_rng(7)


def house(K, a, mean_loss, mode, lag):
    mu = np.clip(rng.lognormal(np.log(2.0), 0.9, K), 0.1, 30.0)
    cost = np.clip(rng.lognormal(np.log(15.0), 0.5, K), 4.0, 80.0)
    g = rng.gamma(a, 1.0 / a, K) if np.isfinite(a) else np.ones(K)
    lam = mean_loss * g * (mu / mu.mean() if mode == "prop" else 1.0)
    W = 26; nb = K // 3
    last = np.zeros(K, int); obs = []  # (item, week, |v|, exposure)
    pending = np.zeros(K)  # lag artefact owed back at the next count
    for w in range(1, W + 1):
        age = w - last
        pick = np.argsort(-age, kind="stable")[:nb]
        for i in pick:
            v = rng.poisson(lam[i] * age[i]) + pending[i]
            pending[i] = 0
            if lag and rng.random() < min(0.6, 0.12 * mu[i]):
                d = max(1, rng.poisson(mu[i] / 7))
                v = v + d; pending[i] = -d  # book still holds d unsold-on-paper now; the batch lands after the reset
            obs.append((i, w, abs(v), age[i]))
            last[i] = w
    return mu, cost, lam, np.array(obs, float)


def nb_shape_mle(y, t):
    def nll(p):
        a, m = np.exp(p)
        return -np.sum(special.gammaln(y + a) - special.gammaln(a) - special.gammaln(y + 1)
                       + a * np.log(a / (a + m * t)) + y * np.log(m * t / (a + m * t) + 1e-300))
    r = optimize.minimize(nll, x0=[0.0, np.log(max(y.sum() / t.sum(), 1e-3))], method="Nelder-Mead")
    return float(np.exp(r.x[0]))


def one(K, a, mean_loss, mode, lag):
    mu, cost, lam, obs = house(K, a, mean_loss, mode, lag)
    margin = 2 * cost
    dev = obs[obs[:, 1] <= 13]; test = obs[obs[:, 1] > 13]
    yd = np.bincount(dev[:, 0].astype(int), weights=dev[:, 2], minlength=K)
    td = np.bincount(dev[:, 0].astype(int), weights=dev[:, 3], minlength=K)
    yt = np.bincount(test[:, 0].astype(int), weights=test[:, 2], minlength=K)
    tt = np.bincount(test[:, 0].astype(int), weights=test[:, 3], minlength=K)
    ok = td > 0
    a_hat = nb_shape_mle(yd[ok], td[ok]) if yd.sum() > 0 else np.inf
    m_hat = yd.sum() / td.sum()
    lam_hat = (yd + min(a_hat, 50)) / (td + min(a_hat, 50) / max(m_hat, 1e-6))
    score = lam_hat * margin
    real = np.where(tt > 0, yt / np.maximum(tt, 1), 0) * margin
    top = np.argsort(-score)[: K // 3]
    stat = real[top].sum() / max(real.sum(), 1e-9) - 1 / 3
    boots = []
    for _ in range(300):
        b = rng.integers(0, K, K)
        rb, sb = real[b], score[b]
        tb = np.argsort(-sb)[: K // 3]
        boots.append(rb[tb].sum() / max(rb.sum(), 1e-9) - 1 / 3)
    lo = np.quantile(boots, 0.05)
    # oracle: what share of TRUE phantom-loss margin the dev top third holds
    true_share = (lam * margin)[top].sum() / max((lam * margin).sum(), 1e-9) - 1 / 3 if mean_loss > 0 else 0.0
    return a_hat, stat, lo > 0, true_share


if __name__ == "__main__":
    print("SYNTHETIC. K items, 13 dev + 13 test weeks, shipped oldest-first rule logged; 200 houses per row")
    print("cols: P(precheck passes: a_hat<1) | median a_hat | mean stat (top-third share - 1/3) | power | mean TRUE-loss share gain")
    rows = [
        (50, 0.2, 0.15, "indep", False), (50, 0.5, 0.15, "indep", False), (50, 2.0, 0.15, "indep", False),
        (50, 0.5, 0.40, "indep", False), (50, 2.0, 0.40, "indep", False),
        (50, 2.0, 0.15, "prop", False), (50, 0.5, 0.15, "prop", False),
        (50, 2.0, 0.15, "indep", True), (50, np.inf, 0.0, "indep", True), (50, 0.5, 0.15, "indep", True),
        (20, 0.5, 0.15, "indep", False), (20, 0.2, 0.40, "indep", False),
    ]
    for K, a, ml, mode, lag in rows:
        R = [one(K, a, ml, mode, lag) for _ in range(200)]
        ah = np.array([r[0] for r in R]); st = np.array([r[1] for r in R])
        pw = np.mean([r[2] for r in R]); ts = np.mean([r[3] for r in R])
        print(f"K={K} a={a} loss={ml:.2f} {mode:5s} lag={lag!s:5s} :: pass={np.mean(ah < 1):.2f}  "
              f"med a_hat={np.median(ah):6.2f}  stat={st.mean():+.3f}  power={pw:.2f}  true_gain={ts:+.3f}")
