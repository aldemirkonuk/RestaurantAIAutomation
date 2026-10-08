"""Second pass (synthetic only): margin-weighted allocation, week-block power,
H2 decision cost at the shipped 0.4 threshold vs a cost threshold, H3 at higher loss."""
import numpy as np
from scipy import stats
import ordering_sims as o

rng = np.random.default_rng(7)
P = o.P

def greedy_margin(cdf_fn, cost, margin, budget, Smax=200):
    K = len(cost); S = np.zeros(K, dtype=int); spent = 0.0
    tail = np.array([1 - cdf_fn(i, 0) for i in range(K)])
    while True:
        gain = tail * margin / cost
        fits = (spent + cost <= budget + 1e-9) & (gain > 1e-12) & (S < Smax)
        if not fits.any(): break
        i = int(np.argmax(np.where(fits, gain, -1)))
        S[i] += 1; spent += cost[i]; tail[i] = 1 - cdf_fn(i, S[i])
    return S

def run(K, T_dev, T_test, rule, rng):
    mu_w, r_d, cost = o.make_house(K, rng)
    margin = 2 * cost
    d = o.daily_demand(mu_w, r_d, (T_dev + T_test) * 7 + P, rng)
    hist = d[:, :T_dev * 7]
    starts = [T_dev * 7 + 7 * c for c in range(T_test)]
    ts = o.protect_sums(d, starts, P)                       # K x T_test
    S_h = np.full(K, 6) if rule == "default6" else o.house_rule(hist, rule)
    B = float((S_h * cost).sum())
    S = {"house": S_h,
         "oracle": greedy_margin(o.nb_cdf_true(mu_w, r_d), cost, margin, B),
         "nb": greedy_margin(o.nb_cdf_fit(hist), cost, margin, B),
         "emp": greedy_margin(o.emp_cdf_fit(hist), cost, margin, B)}
    lost = {k: (np.maximum(ts - v[:, None], 0) * margin[:, None]) for k, v in S.items()}  # $ margin at w=1, K x T
    cap = {k: float((v * cost).sum()) for k, v in S.items()}
    return lost, cap

print("=== H1 VOI, margin-weighted greedy (synthetic; $ of margin exposed to stockout per house-month at w=1) ===")
for rule in ("default6", 1.5, 2.0):
    for T_dev in (8, 13, 26):
        acc = {k: [] for k in ("house", "oracle", "nb", "emp")}; capd = []
        for rep in range(40):
            lost, cap = run(50, T_dev, 13, rule, rng)
            for k in acc: acc[k].append(lost[k].sum() / 13 * 4.33)
            capd.append(cap["nb"] - cap["house"])
        h = np.mean(acc["house"])
        print(f"rule={rule!s:8} dev={T_dev:2}w  exposed$/mo house={h:7.0f}  saved: oracle={h-np.mean(acc['oracle']):6.0f}"
              f" nb={h-np.mean(acc['nb']):6.0f} emp={h-np.mean(acc['emp']):6.0f}  nb-vs-emp={np.mean(acc['emp'])-np.mean(acc['nb']):5.0f}"
              f"  capital diff nb-house=${np.mean(capd):.0f}")

print("\n=== H1 power at one house: unit = week (portfolio), 2-week blocks, one-sided sign-flip .05 ===")
for K in (20, 50):
    for T_dev, T_test in ((8, 8), (13, 13), (26, 26), (26, 52)):
        R = 80; pw = {"house": 0, "emp": 0}; gains = {"house": [], "emp": []}
        for rep in range(R):
            lost, cap = run(K, T_dev, T_test, 1.5, rng)
            for base in ("house", "emp"):
                wk = lost[base].sum(axis=0) - lost["nb"].sum(axis=0)          # per test week
                nb_ = len(wk) // 2
                blk = wk[:nb_ * 2].reshape(nb_, 2).sum(axis=1)
                obs = blk.sum()
                null = (rng.choice([-1, 1], size=(4000, nb_)) * blk[None, :]).sum(axis=1)
                p = (np.sum(null >= obs) + 1) / 4001
                pw[base] += p < 0.05
                gains[base].append(obs / max(lost[base].sum(), 1e-9))
        print(f"K={K:2} dev={T_dev:2}w test={T_test:2}w  gain vs house1.5={np.mean(gains['house']):+.2f} power={pw['house']/R:.2f}"
              f" | vs empirical greedy (A3) gain={np.mean(gains['emp']):+.2f} power={pw['emp']/R:.2f}")

print("\n=== H2 decision cost per item-decision ($), c_miss=$18, c_fa=$5 (decisions-map EST) ===")
cm, cf = 18.0, 5.0; tstar = cf / (cf + cm)
print(f"cost threshold c_fa/(c_fa+c_miss) = {tstar:.3f} vs shipped 0.4")
for mu_w in (0.5, 1.0, 2.0, 5.0):
    for r in (0.3, 1.0):
        K = 4000; mw = np.full(K, mu_w); rd = np.full(K, r)
        d = o.daily_demand(mw, rd, 97, rng); hist, fut = d[:, :90], d[:, 90:97].sum(axis=1)
        m = hist.mean(axis=1); s = hist.std(axis=1, ddof=1)
        out = []
        for on_hand in (1, 2, 4):
            mu, sg = m * 7, s * np.sqrt(7)
            with np.errstate(divide="ignore", invalid="ignore"):
                pn = np.where(sg > 0, 1 - stats.norm.cdf((on_hand - mu) / sg), (on_hand < mu).astype(float))
            n7 = r * 7; mu7 = np.maximum(m * 7, 1e-6); pnb = 1 - stats.nbinom.cdf(on_hand - 1, n7, n7 / (n7 + mu7))
            ev = (fut >= on_hand)
            c = lambda pr, t: np.mean(np.where(pr > t, cf * (~ev), cm * ev))
            out.append((c(pn, .4), c(pnb, .4), c(pn, tstar), c(pnb, tstar)))
        print(f"mu={mu_w:3.1f}/wk size={r:3.1f}  " + "  ".join(
            f"oh{oh}: n.4={a:5.2f} nb.4={b:5.2f} n*={cc:5.2f} nb*={dd:5.2f}" for oh, (a, b, cc, dd) in zip((1, 2, 4), out)))

print("\n=== H3 at higher unrecorded loss (mean .4 units/item/week) ===")
