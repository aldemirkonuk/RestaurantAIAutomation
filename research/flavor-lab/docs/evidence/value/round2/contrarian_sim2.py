"""Synthetic only. 5: staff_spread fire rate under no true server effect.
6: plowhorse_repricing fire rate when velocity and margin are independent noise.
7: VOI and kill-bound arithmetic for the soft-day rule."""
import math, numpy as np
rng = np.random.default_rng(7)
print("== 5. staff_spread: P(top server avg check > mean of server avgs by 15%), no true effect ==")
cv = 0.6; s = math.sqrt(math.log(1+cv**2))
for k in (2,3,5,8):
    out=[]
    for n in (3,10,30,100):
        sims=20000
        x = np.exp(rng.normal(0,s,(sims,k,n))).mean(axis=2)
        pct = x.max(axis=1)/x.mean(axis=1)-1
        out.append(f"n={n}: {(pct>0.15).mean():.2f}")
    print(f"servers={k}: "+"  ".join(out))
print("\n== 6. plowhorse_repricing (>=2 plowhorses), velocity and margin independent ==")
for N in (4,6,8,12,20,40):
    sims=20000; hits=0
    for _ in range(sims):
        v = rng.gamma(1.0,1.0,N); m = rng.normal(0,1,N)
        hv = v>np.median(v); hm = m>np.median(m)
        hits += ((hv)&(~hm)).sum()>=2
    print(f"N={N}: P(fire)={hits/sims:.2f}")
print("\n== 7. soft-day break-even persistence rho* = c/(theta*d*R*m) ==")
c=7.5; d=0.15; m=0.70
for R in (800,1500,3000,6000):
    for theta in (0.3,0.5):
        print(f"R=${R}/day theta={theta}: rho*={c/(theta*d*R*m):.3f}")
print("\n   n needed so the one-sided 95% upper bound at r_hat=0 sits below rho*: n > 3 + (1.645/atanh(rho*))^2")
for rs in (0.05,0.08,0.10,0.12,0.16,0.24):
    print(f"rho*={rs}: n>{3+(1.645/math.atanh(rs))**2:.0f}")
print("\n   EVPI per house-month, two-point prior P(rho=0)=P(rho=rho1)=0.5, fires/month f")
for R,f in ((1500,10),(3000,10),(1500,13)):
    theta=0.3; rho1=0.2
    b = theta*rho1*d*R*m
    act = 0.5*(b-c)+0.5*(-c); best_prior=max(act,0)
    perfect = 0.5*max(b-c,0)+0.5*0
    print(f"R={R} f={f}: benefit|rho1={b:.2f} cost={c} EV(act)={act:.2f} EVPI/fire={perfect-best_prior:.2f} EVPI/month=${(perfect-best_prior)*f:.0f}")
