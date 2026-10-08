# SYNTHETIC ONLY. Adversary simulation for H22 LEAD-TIME. No real data is read.
# Questions:
#  S1. With scheduled delivery days (the restaurant norm), does a trailing median of
#      realised lead time beat (c) a per-order promise or (d) the shipped schedule rule
#      (next delivery weekday after cutoff, what inferTerms already infers)?
#  S2. Is a vendor-cluster bootstrap / sign-flip test valid with 3-5 vendor clusters?
#  S3. Power: how often does the pre-registered pass (MAE gain >= 1 day vs best baseline,
#      one-sided 95% cluster interval excluding 0) fire when the challenger is truly better?
#  S4. Back-recorded orders (requested_at = delivered_at, procurement.service.ts:1265-1270)
#      and entry lag: how much do they move the trailing median?
import numpy as np
rng = np.random.default_rng(20261003)

def next_delivery(order_dow, days, cutoff_offset=1):
    # earliest delivery weekday at least cutoff_offset days after the order day
    for k in range(cutoff_offset, cutoff_offset + 8):
        if (order_dow + k) % 7 in days:
            return k
    return 7

def vendor_orders(n, days, p_slip=0.10, entry_lag_p=0.2, back_p=0.0, order_days=None):
    """Return arrays: true lead, recorded lead, schedule-rule forecast, promise."""
    out = []
    for i in range(n):
        dow = rng.choice(order_days) if order_days is not None else rng.integers(0, 7)
        sched = next_delivery(dow, days)
        slip = rng.integers(1, 4) if rng.random() < p_slip else 0
        true = sched + slip
        lag = rng.integers(1, 3) if rng.random() < entry_lag_p else 0
        rec = true + lag
        if rng.random() < back_p:
            rec = 0  # back-recorded from an invoice: requested_at = delivered_at
        out.append((true, rec, sched, sched))  # promise typed as the scheduled day
    return np.array(out, dtype=float)

def trailing_median(rec, k_min=8, window=30):
    f = np.full(len(rec), np.nan)
    for t in range(len(rec)):
        prev = rec[max(0, t - window):t]
        if len(prev) >= k_min:
            f[t] = np.median(prev)
    return f

print("== S1: who wins with scheduled deliveries (synthetic) ==")
cases = {
    "twice-weekly Tue/Fri, orders any day": dict(days={2, 5}),
    "weekly Thu, orders any day": dict(days={4}),
    "daily Mon-Sat, orders any day": dict(days={1, 2, 3, 4, 5, 6}),
    "weekly Thu, house orders Mon only": dict(days={4}, order_days=[1]),
}
for name, kw in cases.items():
    od = kw.pop("order_days", None)
    X = vendor_orders(4000, order_days=od, **kw)
    true, rec, sched, prom = X.T
    med = trailing_median(rec)
    m = ~np.isnan(med)
    mae = lambda f: np.mean(np.abs(f[m] - rec[m]))  # scored against what the ledger records
    print(f"{name:40s} MAE vs recorded: 7d={mae(np.full(len(rec),7.0)):.2f} "
          f"promise/schedule={mae(prom):.2f} trailing-median={mae(med):.2f} "
          f"median+promise-bias={mae(prom + np.nanmedian(rec[m]-prom[m])):.2f}")

print()
print("== S2: null calibration of a vendor-cluster test (synthetic) ==")
# Under H0 the challenger and the baseline have equal expected abs error, but vendors
# differ (one vendor's gain is +d, another's -d). Test = one-sided 95% percentile
# cluster bootstrap lower bound > 0, and exact sign-flip over vendor means.
def cluster_boot_lb(vmeans, B=2000):
    V = len(vmeans)
    idx = rng.integers(0, V, size=(B, V))
    bs = vmeans[idx].mean(axis=1)
    return np.quantile(bs, 0.05)

def signflip_p(vmeans):
    V = len(vmeans)
    obs = vmeans.mean()
    signs = np.array(np.meshgrid(*[[-1, 1]] * V)).reshape(V, -1).T
    null = (signs * np.abs(vmeans)).mean(axis=1)
    return np.mean(null >= obs - 1e-12)

for V in (3, 4, 5, 8, 12):
    rej_b = rej_s = 0
    R = 2000
    for _ in range(R):
        vm = rng.normal(0.0, 0.8, V)  # vendor-level mean gain, true mean 0
        vm = vm + rng.normal(0, 0.3 / np.sqrt(20), V)  # within-vendor noise, 20 orders
        rej_b += cluster_boot_lb(vm, B=400) > 0
        rej_s += signflip_p(vm) <= 0.05
    print(f"V={V:2d} vendors: false-positive rate at nominal 0.05 -> cluster bootstrap {rej_b/R:.3f}; "
          f"sign-flip {rej_s/R:.3f} (min attainable sign-flip p = {2**-V:.3f})")

print()
print("== S3: power of the pre-registered pass (synthetic) ==")
# True gain of the challenger over the best baseline is g days per order on average,
# heterogeneous across vendors (sd 0.5). Pass = point gain >= 1 day AND cluster
# bootstrap one-sided 95% LB > 0. Orders per vendor n, first 8 are burn-in (ADR 0111 floor).
for V in (3, 5):
    for n in (16, 30, 60):
        for g in (0.5, 1.0, 1.5):
            passes = 0
            R = 1000
            for _ in range(R):
                vg = rng.normal(g, 0.5, V)
                ev = n - 8
                vm = np.array([np.mean(rng.normal(x, 1.5, ev)) for x in vg])
                if vm.mean() >= 1.0 and cluster_boot_lb(vm, B=400) > 0:
                    passes += 1
            print(f"V={V} n/vendor={n:2d} (scored {n-8:2d}) true gain {g:.1f}d: pass rate {passes/R:.2f}")

print()
print("== S4: back-recorded zero-lead rows and entry lag move the label (synthetic) ==")
for back_p in (0.0, 0.2, 0.5):
    X = vendor_orders(4000, days={2, 5}, back_p=back_p)
    true, rec, sched, prom = X.T
    print(f"back-recorded share {back_p:.1f}: median recorded lead {np.median(rec):.1f}d "
          f"(true {np.median(true):.1f}d); mean recorded {rec.mean():.2f} vs true {true.mean():.2f}")
