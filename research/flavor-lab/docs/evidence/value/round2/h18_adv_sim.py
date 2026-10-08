# SYNTHETIC ONLY. Adversary sim for H18 (WX-COVERS-ASISSUED). No real data of any kind is read.
# Log covers y_t = mu + dow + A*annual(t) + br*rain_t + bT*Tanom_t + e_t,  e AR(1) rho=.2, sd sig.
# Rain: Palo-Alto-like seasonal occurrence (~60 wet days/yr, dry May-Sep), from a thresholded AR(1) latent.
# Forecast at lead L: latent_fc = rf_L*latent + noise -> PoP; Tanom_fc corr rT_L with Tanom.
# Baseline (A3): additive Holt-Winters period 7 on log covers, lead-L forecast; challenger adds a ridge on the
# HW lead-L residual with [PoP, Tfc, Tfc^2], refit every 14 days on an expanding window from day 90.
# Test per lead: one-sided centered 7-day moving-block bootstrap on mean(SE_base - SE_chal); Holm at .05 over 3 leads.
# "Alpha" (A4) = lead-1 Holm-significant AND lead-1 RMSE gain >= 3%.
import numpy as np, sys
from scipy.stats import norm
rng = np.random.default_rng(int(sys.argv[1]) if len(sys.argv) > 1 else 7)
MONTH_P = [.38, .35, .30, .15, .06, .02, .01, .01, .02, .08, .25, .35]  # Jan..Dec wet-day prob (EST, Palo-Alto-like)
RF = {1: .85, 2: .80, 3: .75}; RT = {1: .90, 2: .85, 3: .80}

def weather(N, start_doy=246):  # start 3 Sep
    doy = (start_doy + np.arange(N)) % 365
    month = np.minimum((doy / 30.42).astype(int), 11)
    thr = norm.ppf(1 - np.array(MONTH_P)[month])
    lat = np.zeros(N); lat[0] = rng.standard_normal()
    for t in range(1, N): lat[t] = .6 * lat[t-1] + .8 * rng.standard_normal()
    rain = (lat > thr).astype(float)
    T = np.zeros(N); T[0] = rng.standard_normal() * 2.5
    for t in range(1, N): T[t] = .7 * T[t-1] + np.sqrt(1 - .49) * 2.5 * rng.standard_normal()
    fc = {}
    for L in (1, 2, 3):
        lf = RF[L] * lat + np.sqrt(1 - RF[L]**2) * rng.standard_normal(N)
        pop = 1 - norm.cdf(thr - lf)  # PoP from the forecaster's noisy latent
        Tf = RT[L] * T + np.sqrt(1 - RT[L]**2) * 2.5 * rng.standard_normal(N)
        fc[L] = (pop, Tf)
    return doy, rain, T, fc

def hw(y, alpha=.2, gamma=.1, m=7, L=1):
    N = len(y); l = np.full(N, np.nan); S = np.zeros(N)
    l[m-1] = y[:m].mean(); S[:m] = y[:m] - l[m-1]
    for t in range(m, N):
        l[t] = alpha * (y[t] - S[t-m]) + (1 - alpha) * l[t-1]
        S[t] = gamma * (y[t] - l[t]) + (1 - gamma) * S[t-m]
    f = np.full(N, np.nan)
    for t in range(m - 1 + L, N):
        f[t] = l[t-L] + S[t-m]  # uses only information up to day t-L (L <= m)
    return f

def run_one(N, br, bT, A, sig=.20, alpha=.2):
    doy, rain, T, fc = weather(N)
    dow = np.array([0, -.15, -.10, -.05, .10, .25, .15])[np.arange(N) % 7]
    annual = np.cos(2 * np.pi * (doy - 200) / 365)  # peaks mid-July, trough mid-Jan (aligned with wet season)
    e = np.zeros(N)
    for t in range(1, N): e[t] = .2 * e[t-1] + np.sqrt(1 - .04) * sig * rng.standard_normal()
    y = 4.4 + dow + A * annual + br * rain + bT * T + e
    out = {}
    for L in (1, 2, 3):
        f = hw(y, alpha=alpha, L=L); r = y - f
        pop, Tf = fc[L]; X = np.column_stack([pop, Tf, Tf**2])
        se0, se1 = [], []
        for o in range(90, N, 14):
            tr = np.arange(14, o); tr = tr[~np.isnan(r[tr])]
            Xm, Xs = X[tr].mean(0), X[tr].std(0) + 1e-9
            Z = (X[tr] - Xm) / Xs; zc = r[tr] - r[tr].mean()
            beta = np.linalg.solve(Z.T @ Z + 10 * np.eye(3), Z.T @ zc)
            te = np.arange(o, min(o + 14, N))
            pred = f[te] + r[tr].mean() + ((X[te] - Xm) / Xs) @ beta
            base = f[te] + r[tr].mean()  # same learner, weather columns forced to 0
            se0 += list((y[te] - base)**2); se1 += list((y[te] - pred)**2)
        se0, se1 = np.array(se0), np.array(se1); d = se0 - se1; n = len(d)
        gain = 1 - np.sqrt(se1.mean() / se0.mean())
        nb = int(np.ceil(n / 7)); dc = d - d.mean(); bs = np.empty(400)
        for b in range(400):
            st = rng.integers(0, n - 7, nb); idx = (st[:, None] + np.arange(7)).ravel()[:n]; bs[b] = dc[idx].mean()
        p = (1 + np.sum(bs >= d.mean())) / 401
        out[L] = (gain, p)
    ps = sorted([(out[L][1], L) for L in out]); rej = set();
    for k, (p, L) in enumerate(ps):
        if p <= .05 / (3 - k): rej.add(L)
        else: break
    return out[1][0], 1 in rej, (1 in rej) and out[1][0] >= .03

if __name__ == "__main__":
    reps = int(sys.argv[2]) if len(sys.argv) > 2 else 200
    # (name, rain effect, temp effect per C, annual amplitude, residual sd, HW alpha)
    scen = [("planted null sig.10", 0, 0, 0, .10, .2),
            ("null wx + annual A=.08, HW a=.05, sig.10", 0, 0, .08, .10, .05),
            ("lit-like sig.20", -.08, .005, 0, .20, .2), ("lit-like sig.10", -.08, .005, 0, .10, .2),
            ("strong sig.20", -.15, .01, 0, .20, .2), ("strong sig.10", -.15, .01, 0, .10, .2),
            ("strong sig.10 + annual A=.08 a=.05", -.15, .01, .08, .10, .05)]
    print("SYNTHETIC. scenario | N | mean lead-1 RMSE gain | P(lead-1 Holm-significant) | P(A4 alpha: sig AND gain>=3%)")
    for name, br, bT, A, sg, al in scen:
        for N in (365, 730):
            g, s_, a = zip(*[run_one(N, br, bT, A, sig=sg, alpha=al) for _ in range(reps)])
            print(f"{name} | {N} | {np.mean(g):.4f} | {np.mean(s_):.3f} | {np.mean(a):.3f}", flush=True)
