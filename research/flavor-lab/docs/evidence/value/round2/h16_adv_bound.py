"""H16 adversary: SYNTHETIC. Upper bound on the decision quantity at a small house.
At 7 checks/day, even near-perfect demand persistence: is the $ shortfall tonight on fire days
above the break-even c/(theta*m)? No real data."""
import numpy as np
from h16_adv_voi import shortfall
c, m = 7.5, 0.7
for cpd in (7, 20):
    for rho in (0.5, 0.9):
        S, f, R = shortfall(rho, 0.20, cpd, reps=100)
        print(f"cpd {cpd:3d} Rbar ${R:6.0f}/day rho_true {rho:.1f}: S=${S:6.1f} per fire | break-even theta .3 ${c/(0.3*m):.1f}, theta .5 ${c/(0.5*m):.1f}")
