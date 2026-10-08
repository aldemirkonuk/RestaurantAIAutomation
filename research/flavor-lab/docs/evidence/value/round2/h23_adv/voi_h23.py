# SYNTHETIC/EST arithmetic only. No data read.
import numpy as np
for W in (50,100,200):
    cover=3*W                      # extra 3 weeks of cover bought at the flag
    save=cover*0.05                # 5% rebound avoided when the dip is real
    carry_tw=0.015*(cover*3/2)/4.33  # time-weighted: extra stock runs down linearly over 3 weeks
    carry_full=0.015*cover*3/4.33    # all extra stock held the full 3 weeks (upper bound)
    best=0
    for carry in (carry_tw,carry_full):
        pis=np.linspace(0,1,1001)
        evpi=[p*(save-carry)+(1-p)*0-max(p*(save-carry)-(1-p)*carry,0) for p in pis]
        best=max(best,max(evpi))
    print(f"W=${W}/wk: save_if_real=${save:.2f} carry_tw=${carry_tw:.2f} carry_full=${carry_full:.2f} max EVPI/flag=${best:.2f}")
# house-month, counterfactual world where a non-wine key exists
for flags,shelf,W in ((12,0.35,100),(12,1.0,100),(12,0.35,50),(12,0.35,200)):
    W_evpi={50:1.2,100:2.4,200:4.8}[W]  # upper bound per flag from above (rounded)
    print(f"flags/mo={flags} shelf-stable share={shelf} W=${W}: EVPI ceiling/house-month=${flags*shelf*W_evpi:.2f}")
