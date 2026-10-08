"""Synthetic VOI and power sketches for the ordering / par / count angle.

SYNTHETIC ONLY. No real data is read. Every parameter is an assumption stated
in the printout. Purpose: size the decision (dollars per house per month) and
the history a one-house test would need, before any pre-registration.
"""
import numpy as np
from scipy import stats

rng = np.random.default_rng(20261003)

# ---------------------------------------------------------------- house model
def make_house(K, rng):
    mu_w = np.clip(rng.lognormal(np.log(2.0), 0.9, K), 0.1, 30.0)   # units/week
    r_d = np.clip(rng.lognormal(np.log(0.6), 0.5, K), 0.1, 5.0)      # daily NB size
    cost = np.clip(rng.lognormal(np.log(15.0), 0.5, K), 4.0, 80.0)   # $/unit
    return mu_w, r_d, cost

def daily_demand(mu_w, r_d, days, rng):
    mu_d = mu_w / 7.0
    p = r_d / (r_d + mu_d)                      # numpy NB: mean = n(1-p)/p
    return rng.negative_binomial(r_d[:, None], p[:, None], size=(len(mu_w), days))

def protect_sums(d, start_days, P):
    return np.stack([d[:, s:s + P].sum(axis=1) for s in start_days], axis=1)

# order-up-to S reviewed weekly, lead time 3 d -> protection P = 10 d
P = 10

def greedy_alloc(cdf_fn, cost, budget, Smax=200):
    """Budget-constrained min expected shortage: add a unit where P(D>S)/c is largest."""
    K = len(cost)
    S = np.zeros(K, dtype=int)
    spent = 0.0
    tail = np.array([1 - cdf_fn(i, 0) for i in range(K)])
    while True:
        gain = tail / cost
        gain[S >= Smax] = -1
        i = int(np.argmax(gain))
        if gain[i] <= 0 or spent + cost[i] > budget + 1e-9:
            # try any cheaper item that still fits
            fits = (spent + cost <= budget + 1e-9) & (gain > 0)
            if not fits.any():
                break
            i = int(np.argmax(np.where(fits, gain, -1)))
        S[i] += 1
        spent += cost[i]
        tail[i] = 1 - cdf_fn(i, S[i])
    return S

def nb_cdf_true(mu_w, r_d):
    n = r_d * P
    mu_d = mu_w / 7.0
    p = r_d / (r_d + mu_d)
    return lambda i, s: stats.nbinom.cdf(s, n[i], p[i])

def nb_cdf_fit(hist_daily):
    """Gamma-Poisson EB on rates + pooled dispersion (shrunk MoM)."""
    K, T = hist_daily.shape
    tot = hist_daily.sum(axis=1)
    m = tot / T
    # pooled gamma prior on daily rate (MoM across items)
    a0_mean = m.mean(); a0_var = max(m.var() - a0_mean / T, 1e-6)
    beta = a0_mean / a0_var; alpha = a0_mean * beta
    mu_d = (tot + alpha) / (T + beta)
    v = hist_daily.var(axis=1, ddof=1)
    inv_r = np.where(v > m, (v - m) / np.maximum(m, 1e-6) ** 2, 0.0)
    inv_r = np.clip(inv_r, 0.05, 20)
    pooled = np.median(inv_r[m > 0]) if (m > 0).any() else 1.0
    inv_r = np.exp(0.3 * np.log(inv_r) + 0.7 * np.log(pooled))
    r_d = 1.0 / inv_r
    n = r_d * P
    p = r_d / (r_d + mu_d)
    return lambda i, s: stats.nbinom.cdf(s, n[i], p[i])

def emp_cdf_fit(hist_daily):
    K, T = hist_daily.shape
    sums = np.stack([hist_daily[:, s:s + P].sum(axis=1) for s in range(0, T - P + 1)], axis=1)
    return lambda i, s: (sums[i] <= s).mean()

def house_rule(hist_daily, mult):
    wk = hist_daily.sum(axis=1) / (hist_daily.shape[1] / 7.0)
    return np.maximum(1, np.ceil(mult * wk)).astype(int)

def evaluate(S, test_sums):
    short = np.maximum(test_sums - S[:, None], 0)
    over = np.maximum(S[:, None] - test_sums, 0)
    return short.sum(axis=1), over.sum(axis=1)

def one_house(K, T_dev_w, T_test_w, rule, rng):
    mu_w, r_d, cost = make_house(K, rng)
    days = (T_dev_w + T_test_w) * 7 + P
    d = daily_demand(mu_w, r_d, days, rng)
    hist = d[:, :T_dev_w * 7]
    test_starts = [T_dev_w * 7 + 7 * c for c in range(T_test_w)]
    test_sums = protect_sums(d, test_starts, P)
    if rule == "default6":
        S_h = np.full(K, 6)
    else:
        S_h = house_rule(hist, rule)
    B = float((S_h * cost).sum())
    S_o = greedy_alloc(nb_cdf_true(mu_w, r_d), cost, B)
    S_nb = greedy_alloc(nb_cdf_fit(hist), cost, B)
    S_em = greedy_alloc(emp_cdf_fit(hist), cost, B)
    out = {}
    for k, S in (("house", S_h), ("oracle", S_o), ("nb", S_nb), ("emp", S_em)):
        sh, ov = evaluate(S, test_sums)
        out[k] = (sh, ov, S)
    return out, cost

def voi_table():
    print("=== H1 VOI: budget-neutral par reallocation (synthetic) ===")
    print("K=50 items; weekly mean ~LN(median 2, sd_log .9); daily NB size ~LN(median .6);")
    print("cost ~LN(median $15, .5); margin = 2x cost; weekly review, 3-day lead -> 10-day protection;")
    print("budget = the house rule's own capital; shortage units per house per 4.33 weeks.")
    for rule in ("default6", 1.5, 2.0):
        for T_dev in (8, 13, 26):
            res = {k: [] for k in ("house", "oracle", "nb", "emp")}
            dollars = {k: [] for k in ("oracle", "nb", "emp")}
            for rep in range(40):
                out, cost = one_house(50, T_dev, 13, rule, rng)
                margin = 2 * cost
                for k in res:
                    res[k].append(out[k][0].sum() / 13 * 4.33)
                for k in dollars:
                    dollars[k].append(((out["house"][0] - out[k][0]) * margin).sum() / 13 * 4.33)
            h = np.mean(res["house"])
            print(f"rule={rule!s:8} T_dev={T_dev:2}w  short/mo house={h:6.1f}  oracle={np.mean(res['oracle']):6.1f}"
                  f"  nb={np.mean(res['nb']):6.1f}  emp={np.mean(res['emp']):6.1f}  "
                  f"| margin$/mo saved at w=1: oracle={np.mean(dollars['oracle']):7.0f} nb={np.mean(dollars['nb']):7.0f}"
                  f" emp={np.mean(dollars['emp']):7.0f}  (x w for walk-away share)")

def power_table():
    print("\n=== H1 power: one house, paired by item, one-sided sign-flip test at .05 ===")
    print("statistic: sum over items of (shortage_baseline - shortage_nb) on test weeks; baseline = best free")
    print("baseline on dev (house rule or empirical greedy, frozen); min effect = 10% of baseline shortage units")
    for K in (20, 50):
        for T_dev, T_test in ((8, 8), (13, 13), (26, 26)):
            passes = 0; passes_vs_emp = 0; eff = []; eff_emp = []
            R = 60
            for rep in range(R):
                out, cost = one_house(K, T_dev, T_test, 1.5, rng)
                base = out["house"][0]
                dlt = base - out["nb"][0]
                dlt_e = out["emp"][0] - out["nb"][0]
                eff.append(dlt.sum() / max(base.sum(), 1))
                eff_emp.append(dlt_e.sum() / max(out["emp"][0].sum(), 1))
                for arr, tag in ((dlt, "h"), (dlt_e, "e")):
                    obs = arr.sum()
                    flips = rng.choice([-1, 1], size=(2000, K))
                    null = (flips * arr[None, :]).sum(axis=1)
                    p = (np.sum(null >= obs) + 1) / 2001
                    if p < 0.05:
                        if tag == "h": passes += 1
                        else: passes_vs_emp += 1
            print(f"K={K:2} dev={T_dev:2}w test={T_test:2}w  mean rel. gain vs house1.5={np.mean(eff):+.2f}"
                  f" power={passes / R:.2f} | vs empirical greedy (A3) gain={np.mean(eff_emp):+.2f}"
                  f" power={passes_vs_emp / R:.2f}")

# ------------------------------------------------- H2 stockout calibration
def h2_sketch():
    print("\n=== H2: shipped normal P(stockout in 7d) vs true NB, intermittent items (synthetic) ===")
    print("90-day history; alert fires at P>0.4 (recommendations.service.ts:313)")
    rows = []
    for mu_w in (0.5, 1.0, 2.0, 5.0):
        for r in (0.3, 1.0):
            K = 4000
            mw = np.full(K, mu_w); rd = np.full(K, r)
            d = daily_demand(mw, rd, 97, rng)
            hist, fut = d[:, :90], d[:, 90:97].sum(axis=1)
            m = hist.mean(axis=1); s = hist.std(axis=1, ddof=1)
            for on_hand in (1, 2, 4):
                mu = m * 7; sg = s * np.sqrt(7)
                with np.errstate(divide="ignore", invalid="ignore"):
                    pn = np.where(sg > 0, 1 - stats.norm.cdf((on_hand - mu) / sg), (on_hand < mu).astype(float))
                # NB predictive (plug-in true size, estimated mean) — a fair challenger
                n7 = r * 7; mu7 = np.maximum(m * 7, 1e-6); p7 = n7 / (n7 + mu7)
                pnb = 1 - stats.nbinom.cdf(on_hand - 1, n7, p7)   # P(D >= on_hand)
                ev = (fut >= on_hand).astype(float)                # demand exhausts shelf
                bn = np.mean((pn - ev) ** 2); bb = np.mean((pnb - ev) ** 2)
                fire_n = pn > 0.4; fire_b = pnb > 0.4
                rows.append((mu_w, r, on_hand, ev.mean(), pn.mean(), pnb.mean(), bn, bb,
                             fire_n.mean(), fire_b.mean(), ev[fire_n].mean() if fire_n.any() else np.nan,
                             ev[~fire_n].mean() if (~fire_n).any() else np.nan))
    print("mu/wk size onhand  P(event)  meanP_norm meanP_nb  Brier_norm Brier_nb  fire_norm fire_nb  hit|fire  miss|nofire")
    for r_ in rows:
        print("  %4.1f  %3.1f   %d     %.3f     %.3f     %.3f     %.3f     %.3f     %.2f     %.2f     %.2f     %.2f" % r_)

# ------------------------------------------------- H3 count priority
def h3_sketch():
    print("\n=== H3: count priority under a fixed count budget (synthetic) ===")
    print("K=50; budget = K/3 counts per week (= the 21-day uniform rule); book-driven weekly order-up-to")
    print("S = ceil(2 x weekly mean); unrecorded loss ~ Poisson(lambda_i)/week, lambda_i ~ Gamma(shape a, mean .15)")
    for a in (0.2, 0.5, 2.0):
        res = {"uniform": [], "persist": [], "eb": []}
        for rep in range(40):
            K = 50; W = 39
            mu_w, r_d, cost = make_house(K, rng)
            lam = rng.gamma(a, 0.15 / a, K)
            S = np.maximum(1, np.ceil(2 * mu_w)).astype(int)
            dem = daily_demand(mu_w, r_d, W * 7, rng).reshape(K, W, 7).sum(axis=2)
            loss = rng.poisson(lam[:, None], size=(K, W))
            for pol in res:
                book = S.astype(float).copy(); act = S.astype(float).copy()
                last = np.zeros(K); var_sum = np.zeros(K); n_cnt = np.zeros(K)
                lastvar = np.zeros(K)
                short_tot = 0.0
                for w in range(W):
                    # order up to S on the BOOK figure (arrives same week)
                    q = np.maximum(S - book, 0)
                    book += q; act += q
                    sold = np.minimum(dem[:, w], act)
                    short_tot += (dem[:, w] - sold).sum() if w >= 13 else 0
                    act -= sold; book -= sold
                    lost = np.minimum(loss[:, w], act); act -= lost
                    book = np.maximum(book, 0)
                    # counts
                    nb = K // 3
                    age = w - last
                    if pol == "uniform":
                        pick = np.argsort(-age, kind="stable")[:nb]
                    elif pol == "persist":
                        pick = np.argsort(-(lastvar + 1e-3 * age))[:nb]
                    else:
                        # EB posterior mean loss rate x weeks since count
                        a0, b0 = 0.5, 0.5 / 0.15
                        lam_hat = (var_sum + a0) / (n_cnt + b0)
                        pick = np.argsort(-(lam_hat * age))[:nb]
                    v = book[pick] - act[pick]
                    var_sum[pick] += v; n_cnt[pick] += age[pick]; lastvar[pick] = v
                    book[pick] = act[pick]; last[pick] = w
                res[pol].append(short_tot / 26 * 4.33)
        print(f"shape a={a:3.1f}  stockout units/mo: uniform={np.mean(res['uniform']):5.1f}"
              f" persistence={np.mean(res['persist']):5.1f}  EB-ranked={np.mean(res['eb']):5.1f}")

if __name__ == "__main__":
    voi_table()
    power_table()
    h2_sketch()
    h3_sketch()
