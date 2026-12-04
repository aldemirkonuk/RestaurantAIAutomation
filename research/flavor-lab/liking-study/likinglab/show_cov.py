"""Compact tables from a results JSON:  python3.11 -m likinglab.show_cov results/coverage_results.v1.json"""
import json, sys
with open(sys.argv[1]) as _f:
    r = json.load(_f)
def tab(d, keep=None):
    qs = sorted({int(k.split('@')[1]) for k in d}); ms = sorted({k.split('@')[0] for k in d})
    print('   %-34s' % 'q:' + ' '.join(f'{q:>7}' for q in qs))
    for m in ms:
        if keep and not any(m.startswith(k) for k in keep): continue
        print('   %-34s' % m[:34] + ' '.join((f"{d[f'{m}@{q}']['concordance']:7.3f}" if f'{m}@{q}' in d else ' ' * 7) for q in qs))
for k, v in r.items():
    if not isinstance(v, dict) or 'P1' not in v: continue
    print(f"== {k}: n={v['n_persons']} items={v['n_items']} shares=" + str({a[:12]: round(b, 3) for a, b in v['variance_shares'].items()}))
    tab(v['P1'])
    best = max(v['P1'].items(), key=lambda kv: kv[1]['concordance'])
    print('   best:', best[0], round(best[1]['concordance'], 3), 'gain vs pop', round(best[1].get('gain_vs_pop', 0), 3), [round(x, 3) for x in best[1].get('gain_ci', [0, 0])])
    for e in v:
        if e not in ('P1', 'n_persons', 'n_items', 'variance_shares', 'cold_items'): print('  ', e, json.dumps(v[e])[:420])
    if 'cold_items' in v: print('   cold:', {a: round(b['concordance'], 3) for a, b in v['cold_items'].items()})
if 'multicat_budget' in r:
    b = r['multicat_budget']; print('== budget n=', b['n_persons']); [print('   %-64s %.3f' % (a, x)) for a, x in b['shares'].items()]
    print('  ', {a: (round(x, 3) if isinstance(x, float) else x) for a, x in b.items() if a.startswith(('ceiling', 'popularity'))}); print('   retest', json.dumps(b['retest_by_category'])[:400])
