# SYNTHETIC ONLY. Follow-up to h18_adv_sim.py: separates the HW alpha effect from the annual term,
# and probes whether PoP can proxy a strong annual term (seasonal confound) at small alpha.
import numpy as np, importlib.util, sys
spec=importlib.util.spec_from_file_location("m","h18_adv_sim.py"); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
m.rng=np.random.default_rng(23)
reps=int(sys.argv[1]) if len(sys.argv)>1 else 100
scen=[("strong sig.10 a=.05 no annual",-.15,.01,0,.10,.05),
      ("lit-like sig.10 a=.05 no annual",-.08,.005,0,.10,.05),
      ("lit-like sig.15 a=.05 no annual",-.08,.005,0,.15,.05),
      ("null wx + annual A=.15 a=.02 sig.10",0,0,.15,.10,.02)]
print("SYNTHETIC. scenario | N | mean lead-1 RMSE gain | P(Holm sig) | P(A4)")
for name,br,bT,A,sg,al in scen:
    for N in (365,730):
        g,s_,a=zip(*[m.run_one(N,br,bT,A,sig=sg,alpha=al) for _ in range(reps)])
        print(f"{name} | {N} | {np.mean(g):.4f} | {np.mean(s_):.3f} | {np.mean(a):.3f}",flush=True)
