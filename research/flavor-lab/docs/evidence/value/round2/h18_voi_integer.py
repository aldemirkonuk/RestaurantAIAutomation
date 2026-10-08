# ARITHMETIC + SYNTHETIC ONLY. VoI of a forecast-error reduction for next-day server staffing,
# continuous newsvendor vs whole servers. Every input is an assumption (EST). No data.
import numpy as np
from scipy.stats import norm
cu, co = 40.0, 110.0          # $ per server short / per server idle (one 5-h shift), EST, the finder's numbers
cr = cu/(cu+co); z = norm.ppf(cr)
def cont(sig): return (cu+co)*norm.pdf(z)*sig
def integer_cost(mu, sig):
    # demand D~N(mu,sig) in servers; staff k integer; cost cu*(D-k)+ + co*(k-D)+ ; pick best k
    best = 1e9
    for k in range(max(0,int(mu)-3), int(mu)+4):
        a = (k-mu)/sig
        under = sig*(norm.pdf(a) - a*(1-norm.cdf(a)))   # E(D-k)+
        over = under + (k-mu)                            # E(k-D)+
        best = min(best, cu*under + co*over)
    return best
rng = np.random.default_rng(5)
print("covers/day | resid CV | RMSE gain | continuous $/house-month | whole-server $/house-month (26 service days)")
for covers in (60, 80, 150):
    for cv in (0.10, 0.25):
        for g in (0.005, 0.013, 0.034):
            sig = cv*covers/25
            c = (cont(sig)-cont(sig*(1-g)))*26
            mus = covers/25*(1+rng.uniform(-.3,.3,4000))   # day-to-day expected level varies, so rounding position varies
            i = np.mean([integer_cost(m, sig) - integer_cost(m, sig*(1-g)) for m in mus])*26
            print(f"{covers} | {cv} | {g} | {c:.2f} | {i:.2f}")
