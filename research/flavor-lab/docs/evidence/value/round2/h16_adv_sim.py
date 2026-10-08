"""H16 adversary: SYNTHETIC ONLY. No real data is read. No signal-label relation on real data.

Model of a dinner+lunch house in America/Los_Angeles (lunch closes before UTC midnight,
dinner closes after it, so UTC date D = local D-1 dinner + local D lunch).

Part 1: does arm A (lag-1 corr of UTC-date residuals) show rho > 0 when true day-to-day
        persistence is 0, because UTC D-1 and UTC D share local day D-1 (its lunch / its dinner)?
Part 2: attenuation of observed lag-1 rho of local-day residuals by check-count (Poisson) noise.
Part 3: what the shipped card's signal is at a 15:00 view vs after UTC midnight.
"""
import numpy as np

rng = np.random.default_rng(16)
WEEKDAY = np.array([0.0, -0.25, -0.15, -0.05, 0.10, 0.30, 0.25])  # log weekday effect (synthetic)


def simulate(n_days, rho, sig_day, lunch_share, checks_per_day, avg_check=60.0, sig_check=0.5,
             share_same_day=1.0):
    """Return local lunch and dinner revenue per local day.
    Day shock e_t is AR(1) with corr rho; both services of day t load on e_t (share_same_day=1 means
    lunch and dinner share the full same-day shock)."""
    e = np.zeros(n_days)
    innov = rng.normal(0, sig_day * np.sqrt(1 - rho ** 2), n_days)
    e[0] = rng.normal(0, sig_day)
    for t in range(1, n_days):
        e[t] = rho * e[t - 1] + innov[t]
    wd = WEEKDAY[np.arange(n_days) % 7]
    lam_day = checks_per_day * np.exp(wd + e)
    # idiosyncratic per-service shock (not shared) to allow partial coupling
    idio_l = rng.normal(0, sig_day * np.sqrt(max(0, 1 - share_same_day)), n_days)
    idio_d = rng.normal(0, sig_day * np.sqrt(max(0, 1 - share_same_day)), n_days)
    lam_l = lam_day * lunch_share * np.exp(idio_l)
    lam_d = lam_day * (1 - lunch_share) * np.exp(idio_d)
    def rev(lam):
        n = rng.poisson(lam)
        out = np.zeros(len(lam))
        for i, k in enumerate(n):
            if k:
                out[i] = (avg_check * np.exp(rng.normal(-sig_check ** 2 / 2, sig_check, k))).sum()
        return out
    return rev(lam_l), rev(lam_d)


def same_weekday_resid(series, burn=28, window=90):
    """Shipped baseline: mean of earlier observed same-weekday values in a 90-day window, >=3."""
    n = len(series)
    r = np.full(n, np.nan)
    for t in range(burn, n):
        hist = [series[s] for s in range(max(0, t - window), t) if (t - s) % 7 == 0 and series[s] > 0]
        if len(hist) >= 3 and series[t] > 0:
            m = np.mean(hist)
            r[t] = series[t] / m - 1
    return r


def lag1(r):
    a, b = r[:-1], r[1:]
    ok = ~np.isnan(a) & ~np.isnan(b)
    return np.corrcoef(a[ok], b[ok])[0, 1] if ok.sum() > 10 else np.nan


def part1_and_2(reps=300, n_days=400):
    print("PART 1/2 (synthetic): mean lag-1 rho_hat over reps; n_days=%d" % n_days)
    print("rho_true sig_day checks/day | local-day rho | UTC-date rho (arm A as written)")
    for rho in (0.0, 0.2):
        for sig_day in (0.10, 0.20):
            for cpd in (7, 40, 150):
                loc, utc = [], []
                for _ in range(reps):
                    L, D = simulate(n_days, rho, sig_day, 0.35, cpd)
                    local = L + D
                    utc_day = np.r_[np.nan, D[:-1]] + L  # UTC D = local D-1 dinner + local D lunch
                    utc_day = utc_day[1:]
                    loc.append(lag1(same_weekday_resid(local)))
                    utc.append(lag1(same_weekday_resid(utc_day)))
                print(f"  {rho:.1f}     {sig_day:.2f}    {cpd:4d}     |   {np.nanmean(loc):+.3f}       |   {np.nanmean(utc):+.3f}")


def part3(reps=300, n_days=400):
    """Signal the card shows vs tonight's (local D) dinner residual.
    view 15:00 PDT  -> latest complete UTC date is D-1 = local D-2 dinner + local D-1 lunch
    view after UTC midnight (17:00 PDT / 16:00 PST) -> UTC D = local D-1 dinner + local D lunch"""
    print("\nPART 3 (synthetic): corr(card signal, tonight's local dinner residual); sig_day 0.2, 40 checks/day")
    for rho in (0.0, 0.2):
        c_early, c_late, c_local = [], [], []
        for _ in range(reps):
            L, D = simulate(n_days, rho, 0.20, 0.35, 40)
            utc_day = np.r_[np.nan, D[:-1]] + L
            ru = same_weekday_resid(np.nan_to_num(utc_day))
            rl = same_weekday_resid(L + D)
            rd = same_weekday_resid(D)
            # tonight = local day t dinner
            t = np.arange(3, n_days)
            early = ru[t - 1]   # UTC t-1
            late = ru[t]        # UTC t (includes today's lunch)
            loc = rl[t - 1]     # local t-1 (the fixed rule, arm B)
            y = rd[t]
            for arr, sink in ((early, c_early), (late, c_late), (loc, c_local)):
                ok = ~np.isnan(arr) & ~np.isnan(y)
                sink.append(np.corrcoef(arr[ok], y[ok])[0, 1])
        print(f"  rho_true {rho:.1f}: card@15:00 PDT {np.mean(c_early):+.3f} | card after UTC midnight {np.mean(c_late):+.3f} | local D-1 (arm B) {np.mean(c_local):+.3f}")


if __name__ == "__main__":
    part1_and_2()
    part3()
