"""SYNTHETIC power simulation for H25 (short-ship risk). No real data is read.

Setup (all assumptions, UNVERIFIED, taken from the candidate's own sketch):
- one house, D deliveries/month, each delivery is one order row (procurement_orders is line-shaped,
  ADR 0207:78), V vendors with heterogeneous base short rates around a house mean of p0.
- true model: logit P(short) = a_vendor + beta * z(log order size) + gamma * z(weekday-ish noise covariate)
- forward split: first half of the months = dev (fit), second half = test.
- A2 baseline: each vendor's trailing short rate, EB-shrunk to the house mean (beta-binomial, prior strength k),
  computed from dev only (no look-ahead).
- challenger: logistic regression with vendor dummies + covariates, ridge, fitted on dev.
- metric: Brier improvement (baseline - challenger) on test, one-sided 95% bootstrap lower bound, resampled
  by vendor-month cluster (A7).
- power = share of runs whose lower bound > 0 ("win"), and > MDE (a pre-registered minimum effect).
"""
import numpy as np

rng = np.random.default_rng(20261003)


def sim_once(months, D, V, p0, beta, gamma, k=20.0, B=400):
    n = months * D
    month = np.repeat(np.arange(months), D)
    vendor = rng.integers(0, V, n)
    # heterogeneous vendor base rates: logit spread sd 0.5 around p0
    a = np.log(p0 / (1 - p0)) + rng.normal(0, 0.5, V)
    x1 = rng.normal(0, 1, n)  # standardized log order size
    x2 = rng.normal(0, 1, n)  # second covariate
    eta = a[vendor] + beta * x1 + gamma * x2
    p = 1 / (1 + np.exp(-eta))
    y = (rng.random(n) < p).astype(float)
    dev = month < months // 2
    test = ~dev
    # A2: EB vendor rate from dev
    house = y[dev].mean() if y[dev].sum() > 0 else 1e-3
    base = np.empty(n)
    for v in range(V):
        m = dev & (vendor == v)
        base[vendor == v] = (y[m].sum() + k * house) / (m.sum() + k)
    # challenger: ridge logistic, newton steps
    X = np.column_stack([np.eye(V)[vendor], x1, x2])
    w = np.zeros(X.shape[1])
    lam = 1.0
    Xd, yd = X[dev], y[dev]
    for _ in range(25):
        pd = 1 / (1 + np.exp(-(Xd @ w)))
        g = Xd.T @ (pd - yd) + lam * w
        H = (Xd * (pd * (1 - pd))[:, None]).T @ Xd + lam * np.eye(len(w))
        w -= np.linalg.solve(H, g)
    chal = 1 / (1 + np.exp(-(X @ w)))
    d = (base - y) ** 2 - (chal - y) ** 2  # >0 means challenger better
    # cluster = vendor-month on the test half
    cl = (vendor * 1000 + month)[test]
    dt = d[test]
    ids = np.unique(cl)
    sums = np.array([dt[cl == c].sum() for c in ids])
    cnts = np.array([(cl == c).sum() for c in ids])
    boots = []
    for _ in range(B):
        s = rng.integers(0, len(ids), len(ids))
        boots.append(sums[s].sum() / cnts[s].sum())
    lb = np.quantile(boots, 0.05)
    shorts_test = int(y[test].sum())
    return dt.mean(), lb, shorts_test, int(y.sum())


def power(months, D, V, p0, beta, gamma, R=300, mde=0.0):
    wins, gains, st, sa = 0, [], [], []
    for _ in range(R):
        g, lb, s_t, s_a = sim_once(months, D, V, p0, beta, gamma)
        wins += lb > mde
        gains.append(g)
        st.append(s_t)
        sa.append(s_a)
    return wins / R, float(np.mean(gains)), float(np.median(st)), float(np.median(sa))


if __name__ == "__main__":
    print("SYNTHETIC. One house. Brier gain of covariate model over EB vendor rate; power = P(one-sided 95% LB > 0)")
    print("months D V p0 beta gamma | power  mean_gain  median_shorts_test  median_shorts_total")
    for months, D, V, p0, beta, gamma in [
        (12, 20, 3, 0.05, 0.0, 0.0),   # null: covariates carry nothing (size check)
        (12, 20, 3, 0.05, 0.5, 0.3),   # moderate: OR 1.65 per sd of log size
        (12, 20, 3, 0.05, 1.0, 0.5),   # strong: OR 2.7 per sd
        (6, 20, 3, 0.05, 1.0, 0.5),    # the count gate's 26 weeks
        (24, 20, 3, 0.05, 1.0, 0.5),   # two years
        (12, 20, 3, 0.15, 1.0, 0.5),   # a much flakier vendor pool
        (12, 60, 5, 0.05, 1.0, 0.5),   # a 3x busier house
    ]:
        pw, g, st, sa = power(months, D, V, p0, beta, gamma)
        print(f"{months:>6} {D:>3} {V} {p0:.2f} {beta:.1f} {gamma:.1f} | {pw:.2f}  {g:+.5f}  {st:.0f}  {sa:.0f}")
