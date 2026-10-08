"""H16 adversary, part 4: SYNTHETIC VoI re-derivation for Stage A. No real data.

Theta model (the candidate's): a brief on a fire day recovers theta x (expected $ shortfall tonight
vs the same-weekday baseline) at margin m, at cost c. Value per fire V = theta*m*S - c, where
S = E[baseline_t - rev_t | rule fired on local t-1], measured here in $ by simulation (it already
includes attenuation by check-count noise and the realised d).
Two-point prior rho in {0, 0.2} at 0.5 each (the candidate's). EVPI/fire = 0.5*max(0,V(.2)) + 0.5*max(0,V(0))
 - max(0, 0.5V(.2)+0.5V(0)).
"""
import numpy as np
from h16_adv_sim import simulate, same_weekday_resid

rng = np.random.default_rng(1616)
c, m = 7.50, 0.70


def shortfall(rho, sig_day, cpd, reps=150, n_days=400):
    S, fires, Rbar = [], [], []
    for _ in range(reps):
        L, D = simulate(n_days, rho, sig_day, 0.35, cpd)
        rev = L + D
        r = same_weekday_resid(rev)
        base = np.where(np.isnan(r), np.nan, rev / (1 + r))
        fire = r < -0.08
        t = np.arange(1, n_days)
        f = fire[t - 1] & ~np.isnan(base[t])
        S.append(np.nanmean(base[t][f] - rev[t][f]))
        fires.append(np.nanmean(fire[~np.isnan(r)]))
        Rbar.append(rev[28:].mean())
    return np.mean(S), np.mean(fires), np.mean(Rbar)


print("SYNTHETIC. sig_day=0.20 day-shock SD; checks/day sets size and Poisson noise; avg check $60")
print("cpd  Rbar$/day  fire-rate  S$(rho0)  S$(rho.2) | EVPI$/fire theta .1/.3/.5 | EVPI$/house-month (26 days) theta .3")
for cpd in (7, 20, 40, 80):
    S0, f0, R0 = shortfall(0.0, 0.20, cpd)
    S2, f2, R2 = shortfall(0.2, 0.20, cpd)
    ev = []
    for theta in (0.1, 0.3, 0.5):
        V0, V2 = theta * m * S0 - c, theta * m * S2 - c
        prior = max(0.0, 0.5 * V0 + 0.5 * V2)
        perfect = 0.5 * max(0.0, V0) + 0.5 * max(0.0, V2)
        ev.append(perfect - prior)
    month = ev[1] * 26 * 0.5 * (f0 + f2)
    print(f"{cpd:4d}  {0.5*(R0+R2):8.0f}   {0.5*(f0+f2):.3f}    {S0:7.1f}   {S2:7.1f}  |  {ev[0]:5.2f} / {ev[1]:5.2f} / {ev[2]:5.2f}   |  {month:6.1f}")
