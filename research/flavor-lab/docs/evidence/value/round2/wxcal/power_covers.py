# SYNTHETIC ONLY. Power sketch for H2: does the AS-ISSUED weather forecast cut out-of-sample covers error
# against the same learner without weather? e_t = rho*e_{t-1} + b*w_t + u_t (log covers residual after weekday),
# w_t = observed weather anomaly (share s of Var e). f_t = forecast available the day before: corr(f,w)=rf.
# Learner: OLS on [e_{t-1}] (baseline) vs [e_{t-1}, f_t] (challenger), expanding window from day 90.
# Ceiling: [e_{t-1}, w_t] (perfect foresight, ERA5-style). Test: one-sided 7-day block bootstrap on mean SE difference.
import numpy as np
rng = np.random.default_rng(11)
def run(N, s, rf=0.85, rho=0.2, sigma=0.25, reps=300, B=300, start=90):
    hit=0; gain=[]; ceil=[]
    for _ in range(reps):
        w = rng.standard_normal(N); f = rf*w + np.sqrt(1-rf**2)*rng.standard_normal(N)
        b = np.sqrt(s)*sigma; vu = max(sigma**2*(1-s) - rho**2*sigma**2, 1e-4)
        e = np.zeros(N)
        for t in range(1,N): e[t] = rho*e[t-1] + b*w[t] + np.sqrt(vu)*rng.standard_normal()
        se0=[]; se1=[]; se2=[]
        for t in range(start, N):
            y = e[1:t]; l = e[0:t-1]
            X0 = l[:,None]; X1 = np.column_stack([l, f[1:t]]); X2 = np.column_stack([l, w[1:t]])
            c0 = np.linalg.lstsq(X0,y,rcond=None)[0]; c1 = np.linalg.lstsq(X1,y,rcond=None)[0]; c2=np.linalg.lstsq(X2,y,rcond=None)[0]
            se0.append((e[t]-c0[0]*e[t-1])**2); se1.append((e[t]-c1[0]*e[t-1]-c1[1]*f[t])**2); se2.append((e[t]-c2[0]*e[t-1]-c2[1]*w[t])**2)
        se0=np.array(se0); se1=np.array(se1); se2=np.array(se2); d = se0-se1; n=len(d)
        gain.append(1-np.sqrt(se1.mean()/se0.mean())); ceil.append(1-np.sqrt(se2.mean()/se0.mean()))
        nb=int(np.ceil(n/7)); bs=[]
        for _ in range(B):
            st=rng.integers(0,n-7,nb); idx=np.concatenate([np.arange(a,a+7) for a in st])[:n]; bs.append(d[idx].mean())
        if np.mean(np.array(bs)<=0) < 0.05: hit+=1
    return hit/reps, np.mean(gain), np.mean(ceil)
print("N s power RMSE_gain_asissued RMSE_gain_ceiling")
for N in (180, 365, 730):
    for s in (0.04, 0.10):
        p,g,c = run(N,s); print(N, s, round(p,2), round(g,4), round(c,4))
