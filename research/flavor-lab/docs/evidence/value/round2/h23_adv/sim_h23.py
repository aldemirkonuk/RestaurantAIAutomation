# SYNTHETIC ONLY. No real data is read. H23 adversary simulation.
# Models one house buying L shelf-stable lines weekly from a primary vendor,
# with the shipped rule's mechanics: two 'quoted' own-paper sightings per purchase
# (order_confirmed then receipt_verified, both class 'quoted'), cross-vendor grouping,
# 30-day window, >=3 earlier sightings, flag at >=2% / >=10% below the earlier mean.
import numpy as np, sys

def run(seed, weeks, L=30, p_change=0.08, p_promo=0.03, promo=-0.10, noise_sd=0.0,
        p_alt=0.15, alt_gap=0.04, exclude_same_purchase=True, mnar=False):
    rng = np.random.default_rng(seed)
    rows = []  # (line, vendor, day, price, purchase_id)
    pid = 0
    for line in range(L):
        base = {0: 1.0, 1: 1.0 + rng.normal(alt_gap, 0.02)}
        last_paid = None
        for w in range(weeks):
            # sticky list-price changes (drift slightly up), per vendor
            for v in (0, 1):
                if rng.random() < p_change:
                    base[v] *= np.exp(rng.normal(0.005, 0.03))
            v = 1 if rng.random() < p_alt else 0
            price = base[v]
            if rng.random() < p_promo:
                price *= (1 + promo)  # one-week promo, reverts next week
            if mnar and last_paid is not None and price > last_paid * 1.03 and rng.random() < 0.5:
                continue  # house skips / defers when price rose: informative missingness
            d = 7 * w + rng.integers(0, 2)
            p_conf = price * np.exp(rng.normal(0, noise_sd))
            p_rcpt = p_conf * np.exp(rng.normal(0, noise_sd))  # credits, short-ship, normalisation
            rows.append((line, v, d, p_conf, pid))
            rows.append((line, v, d + 2, p_rcpt, pid))
            pid += 1
            last_paid = price
    rows.sort(key=lambda r: (r[0], r[2]))
    out = []  # (line, flagged2, flagged10, r, has_label)
    by_line = {}
    for r in rows:
        by_line.setdefault(r[0], []).append(r)
    for line, rs in by_line.items():
        for i, (ln, v, d, p, pu) in enumerate(rs):
            earlier = [x for x in rs[:i] if d - 30 <= x[2] <= d]
            if len(earlier) < 3:
                continue
            m = np.mean([x[3] for x in earlier])
            frac = (m - p) / m
            nxt = [x[3] for x in rs[i + 1:] if x[1] == v and d < x[2] <= d + 28
                   and (not exclude_same_purchase or x[4] != pu)]
            if not nxt:
                out.append((line, frac >= 0.02, 0.10 <= frac <= 0.6, np.nan, False))
                continue
            out.append((line, frac >= 0.02, 0.10 <= frac <= 0.6, np.median(nxt) / p - 1, True))
    return np.array(out, dtype=float)

def lift(a, col):
    lab = a[a[:, 4] == 1]
    f = lab[lab[:, col] == 1]; n = lab[lab[:, col] == 0]
    if len(f) == 0 or len(n) == 0:
        return np.nan, 0, 0
    return 100 * (np.nanmean(f[:, 3]) - np.nanmean(n[:, 3])), len(f), len(set(f[:, 0]))

if __name__ == "__main__":
    weeks = 26
    print("SYNTHETIC. 30 lines, weekly buys, 26 weeks (6 months), one house.")
    for name, kw in [
        ("promo-revert, no noise", dict()),
        ("NULL: no promo, noise 3%", dict(p_promo=0.0, noise_sd=0.03)),
        ("NULL: no promo, noise 1.5%", dict(p_promo=0.0, noise_sd=0.015)),
        ("NULL: no promo, no noise", dict(p_promo=0.0)),
        ("promo-revert + MNAR", dict(mnar=True)),
        ("promo-revert, same-purchase receipt kept in label", dict(exclude_same_purchase=False)),
    ]:
        res = []
        for s in range(200):
            a = run(s, weeks, **kw)
            res.append(lift(a, 1) + lift(a, 2))
        res = np.array(res, dtype=float)
        l2, n2, id2, l10, n10, id10 = [np.nanmean(res[:, k]) for k in range(6)]
        pass2 = np.nanmean(res[:, 0] >= 3.0)
        print(f"{name:52s} lift@2%={l2:5.2f}pp nflags={n2:5.1f} ids={id2:4.1f} P(lift>=3pp)={pass2:.2f} | "
              f"lift@10%={l10:5.2f}pp nflags={n10:4.1f} ids={id10:4.1f}")
