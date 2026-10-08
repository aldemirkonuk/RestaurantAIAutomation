# SYNTHETIC ONLY. No real data. Power sketch for H1 (soft-day alert, tonight-softness).
# Model: log daily revenue residual e_t = rho*e_{t-1} + b*x_t + u_t, Var(e)=sigma^2,
# x_t = advance-known calendar+forecast-weather index (N(0,1)), share s of Var(e).
# Soft(t) := e_t < log(0.92) (8% below the same-weekday mean; weekday mean treated as known).
# B0 (shipped, tz-corrected): fire for t+1 iff soft(t). C: fire for t+1 iff rho_hat*e_t + b_hat*x_{t+1} < k,
# k set on the training half so C fires as often as B0 there. Metric: precision on test half, C - B0.
# Test: one-sided moving-block bootstrap (7-day blocks) of the precision difference.
import numpy as np, sys
rng = np.random.default_rng(7)
def sim(N, s, rho=0.2, sigma=0.25, reps=400, B=300):
    hits = 0; dprec = []; fires = []
    for _ in range(reps):
        x = rng.standard_normal(N+1)
        var_u = sigma**2*(1-s) - (rho**2)*sigma**2  # approx stationary split
        var_u = max(var_u, 1e-4)
        b = np.sqrt(s)*sigma
        e = np.zeros(N+1)
        for t in range(1, N+1):
            e[t] = rho*e[t-1] + b*x[t] + np.sqrt(var_u)*rng.standard_normal()
        thr = np.log(0.92)
        soft = e < thr
        h = N//2
        # fit on train
        Y = e[2:h+1]; X = np.column_stack([e[1:h], x[2:h+1]])
        coef, *_ = np.linalg.lstsq(X, Y, rcond=None)
        pred = coef[0]*e[:-1] + coef[1]*x[1:]   # prediction for t+1 made at t
        b0 = soft[:-1]                            # fire for t+1 iff soft(t)
        rate = b0[1:h].mean()
        k = np.quantile(pred[1:h], rate)
        c = pred < k
        lab = soft[1:]
        te = slice(h, N)
        L, F0, F1 = lab[te], b0[te], c[te]
        def prec(F, L):
            return L[F].mean() if F.sum() > 0 else np.nan
        d = prec(F1, L) - prec(F0, L)
        dprec.append(d); fires.append(F0.sum())
        # block bootstrap
        n = len(L); nb = int(np.ceil(n/7)); ds = []
        for _ in range(B):
            starts = rng.integers(0, n-7, nb)
            idx = np.concatenate([np.arange(s0, s0+7) for s0 in starts])[:n]
            ds.append(prec(F1[idx], L[idx]) - prec(F0[idx], L[idx]))
        ds = np.array(ds); ds = ds[~np.isnan(ds)]
        if np.mean(ds <= 0) < 0.05: hits += 1
    return hits/reps, np.nanmean(dprec), np.mean(fires)
print("N_total s power mean_dprec mean_B0_fires_in_test")
for N in (180, 365, 730):
    for s in (0.05, 0.10, 0.20):
        p, d, f = sim(N, s)
        print(N, s, round(p,2), round(d,3), round(f,1))
