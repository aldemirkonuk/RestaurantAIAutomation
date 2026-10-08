"""SYNTHETIC ONLY. H26 MIX-PREP adversary: power of a weather term on daily beverage
category shares at one house, and newsvendor VoI for event prep. No real data is read.

(a) Power: daily beverage lines n_t ~ Poisson(L); 4 categories (beer, white/rose, red,
spirits); log-odds vs red get weekday effects and beta * z_t on beer and white/rose,
where z_t is an AR(1) temperature anomaly. The forecast issued 2 days ahead is
f_t = rho_f * z_t + sqrt(1-rho_f^2) * e_t (forecast-as-issued, not the actual).
Challenger = multinomial logit with weekday + f_t; same-learner baseline (A3) = same
model with weekday only; free baseline (A2) = trailing 4-week same-weekday share.
Forward split: last 25% of days are test. Metric: mean per-line log-loss difference,
one-sided 7-day block bootstrap p at alpha 0.05. Power = share of runs with p < 0.05
AND gain > 0. This ignores A4's minimum effect, so it is an UPPER bound on power.
"""
import numpy as np
from scipy.optimize import minimize

rng = np.random.default_rng(20261003)
K = 4  # 0 beer, 1 white/rose, 2 red (reference), 3 spirits
BASE = np.log(np.array([0.35, 0.20, 0.25, 0.20]) / 0.25)


def simulate(days, L, beta, rho_f=0.9):
    z = np.zeros(days)
    for t in range(1, days):
        z[t] = 0.7 * z[t - 1] + np.sqrt(1 - 0.49) * rng.standard_normal()
    f = rho_f * z + np.sqrt(1 - rho_f ** 2) * rng.standard_normal(days)
    wd = np.arange(days) % 7
    wd_eff = rng.normal(0, 0.10, size=(7, K)); wd_eff[:, 2] = 0
    eta = BASE[None, :] + wd_eff[wd]
    eta[:, 0] += beta * z; eta[:, 1] += beta * z
    p = np.exp(eta); p /= p.sum(1, keepdims=True)
    n = rng.poisson(L, size=days)
    y = np.array([rng.multinomial(n[t], p[t]) for t in range(days)])
    return y, f, wd


def design(f, wd, use_f):
    X = [np.ones_like(f)] + [(wd == d).astype(float) for d in range(1, 7)]
    if use_f:
        X.append(f)
    return np.column_stack(X)


def fit(X, y):
    P = X.shape[1]
    free = [0, 1, 3]

    def nll(w):
        W = np.zeros((P, K)); W[:, free] = w.reshape(P, 3)
        eta = X @ W
        lse = np.logaddexp.reduce(eta, axis=1)
        ll = (y * eta).sum() - (y.sum(1) * lse).sum()
        grad_eta = y - y.sum(1, keepdims=True) * np.exp(eta - lse[:, None])
        g = -(X.T @ grad_eta)[:, free]
        return -ll + 0.5 * 1e-3 * (w ** 2).sum(), g.ravel() + 1e-3 * w

    r = minimize(nll, np.zeros(P * 3), jac=True, method="L-BFGS-B")
    W = np.zeros((P, K)); W[:, free] = r.x.reshape(P, 3)
    return W


def day_logloss(X, W, y):
    eta = X @ W
    logp = eta - np.logaddexp.reduce(eta, axis=1)[:, None]
    return -(y * logp).sum(1)  # summed over lines that day


def trailing_share_logloss(y, wd, start):
    out = []
    for t in range(start, len(y)):
        past = [s for s in range(t - 28, t) if s >= 0 and wd[s] == wd[t]]
        c = y[past].sum(0) + 0.5  # Jeffreys-ish smoothing
        logp = np.log(c / c.sum())
        out.append(-(y[t] * logp).sum())
    return np.array(out)


def block_boot_p(d, B=400, block=7):
    n = len(d)
    nb = int(np.ceil(n / block))
    starts = rng.integers(0, n - block + 1, size=(B, nb))
    idx = (starts[:, :, None] + np.arange(block)[None, None, :]).reshape(B, -1)[:, :n]
    means = d[idx].mean(1)
    return (means <= 0).mean()


def run(days, L, beta, sims=200):
    win_sl, win_free, gain_sl = 0, 0, []
    for _ in range(sims):
        y, f, wd = simulate(days, L, beta)
        cut = int(days * 0.75)
        lines_test = y[cut:].sum()
        if lines_test == 0:
            continue
        Xc, Xb = design(f, wd, True), design(f, wd, False)
        Wc, Wb = fit(Xc[:cut], y[:cut]), fit(Xb[:cut], y[:cut])
        llc = day_logloss(Xc[cut:], Wc, y[cut:])
        llb = day_logloss(Xb[cut:], Wb, y[cut:])
        llf = trailing_share_logloss(y, wd, cut)
        d_sl = (llb - llc)  # positive = challenger better
        d_fr = (llf - llc)
        gain_sl.append(d_sl.sum() / lines_test)
        if d_sl.mean() > 0 and block_boot_p(d_sl) < 0.05:
            win_sl += 1
        if d_fr.mean() > 0 and block_boot_p(d_fr) < 0.05:
            win_free += 1
    return win_sl / sims, win_free / sims, float(np.median(gain_sl))


if __name__ == "__main__":
    print("SYNTHETIC. power (one-sided 0.05, no minimum effect) | vs same-learner | vs free trailing share | median per-line log-loss gain vs same-learner")
    for beta in (0.0, 0.05, 0.10, 0.20):
        for days, L in ((90, 5), (365, 20), (730, 20), (365, 60)):
            ps, pf, g = run(days, L, beta)
            print(f"beta={beta:.2f} days={days:4d} lines/day={L:3d} -> same-learner {ps:.2f} | free {pf:.2f} | gain {g:.5f} nats/line")

    # (b) Event-prep newsvendor VoI, SYNTHETIC assumptions stated inline.
    from scipy.stats import norm
    print("\nSYNTHETIC newsvendor VoI per guest event (normal demand, optimal stock at critical ratio)")
    for cu, co in ((18.0, 0.10), (18.0, 1.00), (5.0, 0.10), (18.0, 15.0)):
        cr = cu / (cu + co); zstar = norm.ppf(cr)
        for sigma in (2.0, 4.0, 8.0):
            cost = (cu + co) * sigma * norm.pdf(zstar)
            cost75 = (cu + co) * 0.75 * sigma * norm.pdf(zstar)
            print(f"cu={cu:5.2f} co={co:5.2f} CR={cr:.4f} sigma={sigma:3.0f} bottles: expected cost ${cost:6.2f}; "
                  f"a model cutting sigma 25% saves ${cost - cost75:5.2f}/event")
