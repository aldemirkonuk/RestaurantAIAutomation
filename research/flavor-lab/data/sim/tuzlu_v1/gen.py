"""Feed generator for the Tuzlu Rüzgar owner-quarter sim.

Writes run/feed/:
  mappings.json        POS item name -> inventory sku + sale unit/volume
  sku_rows.json        inventory row name -> sku (+ price for duplicate names)
  orders-wNN.json      one Mudavym order per beverage PO line (one order = one shelf item)
  unplaceable.json     PO lines with no shelf row (ice, pantry, back-bar ingredients, food)
  pos-YYYY-MM-DD.json  that day's closed checks, true-dated, PDT clock
"""
import json, random, os, datetime as dt
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
V = os.path.join(HERE, '..', 'venue')
OUT = os.path.join(HERE, 'feed')
os.makedirs(OUT, exist_ok=True)

q = json.load(open(os.path.join(V, 'quarter-ledger.json')))
m = json.load(open(os.path.join(V, 'menu-beverage.json')))
food = json.load(open(os.path.join(V, 'menu-food.json')))
w01 = json.load(open(os.path.join(HERE, 'w01-pars-count.json')))

# ---- inventory rows by sku -------------------------------------------------
ROWS = {}  # sku -> {name, price?}
for x in w01:
    if x.get('sku'):
        ROWS[x['sku']] = {'name': x['name']}
ROWS['wine:ksara-blanc-de-blancs-2024']['menuPrice'] = 58
ROWS['wine:schramsberg-blanc-de-blancs-2021']['menuPrice'] = 98
json.dump(ROWS, open(os.path.join(OUT, 'sku_rows.json'), 'w'), ensure_ascii=False)

# ---- POS item names + prices ----------------------------------------------
wines = {w['sku_id']: w for w in m['wines']}
raki = {r['sku_id']: r for r in m['raki']}
spirits = {s['sku_id']: s for s in m['spirits']}
draft = {d['sku_id']: d for d in m['beer']['draft']}
pkg = {b['sku_id']: b for b in m['beer']['packaged']}
cocktails = {c['menu_item_id']: c for c in m['cocktails']}
na_items = {n['menu_item_id']: n for n in m['non_alcoholic']}
foods = {f['id']: f for f in food['items']}

AUTUMN = {'cm_pancar': ('Pancar Salatası', 12), 'hm_mantar': ('Kekikli Mantar', 15),
          'mn_hunkar_begendi': ('Hünkar Beğendi', 36), 'mn_uskumru': ('Izgara Uskumru', 29), 'ds_ayva': ('Ayva Tatlısı', 14)}

def pos_item(key):
    """daily_units key -> (pos name, unit price, category, mapping or None)."""
    if key.startswith('event:'):
        return pos_item(key[len('event:'):])
    if key.startswith('booth:'):
        ident = key[len('booth:'):]
        if ident == 'uludag':
            return 'Booth Uludağ Gazoz', 5, 'non_alcoholic', {'sku': 'na:uludag-gazoz-250', 'sale_unit': 'bottle'}
        if ident == 'salgam':
            return 'Booth Şalgam', 5, 'non_alcoholic', {'sku': 'na:doganay-salgam-1000', 'sale_volume_ml': 250}
        return {'lahmacun': ('Booth Lahmacun', 10), 'sigara-cup': ('Booth Sigara Cup', 9),
                'ayran': ('Booth Ayran', 5)}[ident] + ('booth', None)
    if not key.startswith('bev:'):
        if key in AUTUMN:
            return AUTUMN[key] + ('food', None)
        f = foods[key]
        return f['name'], f['price_usd'], 'food', None
    _, kind, ident = key.split(':', 2)
    if kind in ('wine-gls', 'wine-btl', 'wine-carafe'):
        w = wines['wine:' + ident]
        label = f"{w['producer']} {w['wine_name']}"
        if kind == 'wine-gls':
            return f"{label} (glass)", w['by_glass_price'] or 17, 'wine', {'sku': w['sku_id'], 'sale_volume_ml': w.get('pour_ml') or 150}
        if kind == 'wine-btl':
            return f"{label} (bottle)", w['bottle_price'], 'wine', {'sku': w['sku_id'], 'sale_unit': 'bottle'}
        return f"{label} (carafe 500ml)", w['carafe_500ml_price'], 'wine', {'sku': w['sku_id'], 'sale_volume_ml': 500}
    if kind == 'raki-single':
        r = raki['raki:' + ident]
        return f"{r['name']} (single 50ml)", r['price_single'], 'raki', {'sku': r['sku_id'], 'sale_volume_ml': 50}
    if kind == 'raki-bottle':
        base, size = ident.rsplit('-', 1)
        r = raki['raki:' + base]
        price = [b['price'] for b in r['bottle_service'] if str(b['size_ml']) == size][0]
        label = '70cl' if size == '700' else '100cl'
        # one row holds both sizes (F-077): a bottle of either size is one bottle off that row
        return f"{r['name']} {label} bottle", price, 'raki', {'sku': r['sku_id'], 'sale_unit': 'bottle'}
    if kind == 'spirit':
        s = spirits['spirit:' + ident]
        return f"{s['name']} (50ml)", s['price_50ml'], 'spirits', {'sku': s['sku_id'], 'sale_volume_ml': 50}
    if kind == 'draft':
        d = draft['beer:' + ident]
        # keg rows cannot state a keg (bottleSizeMl max 18000) -> left unmapped
        return f"{d['name']} (draft {d['pour_ml']}ml)", d['price'], 'beer', None
    if kind == 'beer-pkg':
        b = pkg['beer:' + ident]
        return b['name'], b['price'], 'beer', {'sku': b['sku_id'], 'sale_unit': 'bottle'}
    if kind == 'cocktail':
        c = cocktails.get('bev:cocktail:' + ident)
        if c is None:  # Ayva Highball: September list
            return 'Ayva Highball', 16, 'cocktails', None
        return c['name'], c['price'], 'cocktails', None
    if kind == 'na':
        n = na_items['bev:na:' + ident]
        if ident == 'salgam':
            return n['name'], n['price'], 'non_alcoholic', {'sku': 'na:doganay-salgam-1000', 'sale_volume_ml': 250}
        if ident == 'leitz-eins-zwei-zero-glass':
            return n['name'], n['price'], 'non_alcoholic', {'sku': 'na:leitz-eins-zwei-zero-sparkling-riesling-750', 'sale_volume_ml': 150}
        if ident == 'leitz-eins-zwei-zero-bottle':
            return n['name'], n['price'], 'non_alcoholic', {'sku': 'na:leitz-eins-zwei-zero-sparkling-riesling-750', 'sale_unit': 'bottle'}
        sku = 'na:' + ident
        if sku in ROWS:
            return n['name'], n['price'], 'non_alcoholic', {'sku': sku, 'sale_unit': 'bottle'}
        return n['name'], n['price'], 'non_alcoholic', None  # made in house
    raise KeyError(key)

mappings, unmapped_bev = {}, set()
for day, units in q['daily_units'].items():
    for key in units:
        name, price, cat, mp = pos_item(key)
        if mp:
            assert mp['sku'] in ROWS, (key, mp['sku'])
            mappings[name] = dict(mp, externalItemId=key)
        elif key.startswith('bev:'):
            unmapped_bev.add(name)
json.dump({'mappings': mappings, 'unmapped_beverage_items': sorted(unmapped_bev)},
          open(os.path.join(OUT, 'mappings.json'), 'w'), ensure_ascii=False, indent=0)

# ---- POS checks per day ----------------------------------------------------
PDT = '-07:00'
def stamp(day, minutes):
    h, mi = divmod(int(minutes), 60)
    return f"{day}T{h:02d}:{mi:02d}:00{PDT}"

SERVERS = ['Maya', 'Deniz', 'Lucas', 'Priya', 'Kerem']
daily = {d['date']: d for d in q['daily']}
pos_days = []
for day in sorted(q['daily_units']):
    d = daily[day]
    if not d.get('in_quarter'):
        continue
    rnd = random.Random('tr-' + day)
    lines = []
    for key, n in q['daily_units'][day].items():
        name, price, cat, mp = pos_item(key)
        lines += [(key, name, price, cat)] * int(n)
    special = defaultdict(list)
    for key, n in q['daily_units'][day].items():
        if key.startswith(('booth:', 'event:')):
            name, price, cat, mp = pos_item(key)
            special[key.split(':')[0]].append({'name': name, 'qty': int(n), 'price': price, 'category': cat, 'externalItemId': key})
    lines = [l for l in lines if not l[0].startswith(('booth:', 'event:'))]
    rnd.shuffle(lines)
    services = []
    if d['lunch_covers']:
        services.append(('L', d['lunch_covers'], 11 * 60 + 30, 14 * 60 + 30))
    if d['dinner_covers'] + d.get('event_covers', 0):
        services.append(('D', d['dinner_covers'] + d.get('event_covers', 0), 17 * 60 + 30, 23 * 60 + 15))
    total_covers = sum(s[1] for s in services)
    if services and services[-1][0] == 'L':  # lunch-only day: lunch takes every line
        services[-1] = ('D',) + services[-1][1:]
    checks = []
    for tag, covers, t0, t1 in services:
        n_checks = max(1, round(covers / 2.6))
        share = covers / total_covers
        take = lines[:round(len(lines) * share)] if tag == 'L' else lines
        if tag == 'L':
            lines = lines[len(take):]
        cov_left = covers
        for i in range(n_checks):
            c_cov = max(1, round(cov_left / (n_checks - i)))
            cov_left -= c_cov
            opened = rnd.uniform(t0, t1 - 75)
            closed = min(opened + rnd.uniform(55, 140), t1 + 30)
            checks.append({'externalCheckId': f"TR-{day}-{tag}{i+1:03d}", 'openedAt': stamp(day, opened),
                           'closedAt': stamp(day, closed), 'covers': c_cov,
                           'tableRef': f"T{rnd.randint(1, 24)}", 'serverName': rnd.choice(SERVERS), 'items': []})
        base = len(checks) - n_checks
        for j, (key, name, price, cat) in enumerate(take):
            checks[base + (j % n_checks)]['items'].append((key, name, price, cat))
    out = []
    gross = sum(p for c in checks for (_, _, p, _) in c['items'])
    for c in checks:
        agg = defaultdict(int)
        for it in c['items']:
            agg[it] += 1
        items = [{'name': n, 'qty': k, 'price': p, 'category': cat, 'externalItemId': key}
                 for (key, n, p, cat), k in agg.items()]
        sub = round(sum(i['qty'] * i['price'] for i in items), 2)
        if not items:
            continue
        tip = round(d['tips_card'] * sub / gross, 2) if gross else 0
        out.append(dict({k: v for k, v in c.items() if k != 'items'}, subtotal=sub,
                        total=round(sub * 1.0863 + sub * 0.04, 2), tip=tip, items=items))
    for kind, items in special.items():
        sub = round(sum(i['qty'] * i['price'] for i in items), 2)
        when = (12 * 60, 18 * 60) if kind == 'booth' else (18 * 60, 22 * 60 + 30)
        out.append({'externalCheckId': f"TR-{day}-{kind.upper()}", 'openedAt': stamp(day, when[0]),
                    'closedAt': stamp(day, when[1]), 'covers': 60 if kind == 'event' else None,
                    'tableRef': kind.upper(), 'serverName': 'Kerem' if kind == 'booth' else 'Owen',
                    'subtotal': sub, 'total': round(sub * 1.1263, 2), 'tip': 0, 'items': items})
        gross += sub
    json.dump(out, open(os.path.join(OUT, f'pos-{day}.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    pos_days.append((day, len(out), round(gross, 2), d['food_gross'] + d['beverage_gross']))

# ---- beverage orders -------------------------------------------------------
HOUSE_VENDOR = {
    'distributor-fine-wine': None, 'importer-turkish': None,  # by item, below
    'distributor-california-wine': 'Sarnelia Wine Selections',
    'distributor-spirits': 'Anise Quay Imports',
    'distributor-beer-local': 'Kegmoor Beverage Co.', 'distributor-beer-import': 'Kegmoor Beverage Co.',
    'distributor-na-beverage': 'Quillmere Mixers & Water', 'ice': 'Coldspire Clear Ice',
}
TURKISH_LIKE = ('Türkiye', 'Greece', 'Lebanon', 'Georgia')
def house_vendor(slot, item):
    if item.startswith('wine:'):
        w = wines[item]
        return 'Kumdere Selections' if w['country'] in TURKISH_LIKE else 'Sarnelia Wine Selections'
    if item.startswith('raki:') or item.startswith('spirit:'):
        return 'Anise Quay Imports'
    if item.startswith('beer:'):
        return 'Kegmoor Beverage Co.'
    if item.startswith('na:leitz'):
        return 'Sarnelia Wine Selections'
    if item.startswith('na:doganay'):
        return 'Kumdere Selections'
    if item.startswith('na:'):
        return 'Quillmere Mixers & Water'
    if item == 'item:clear-ice-cube-50mm':
        return 'Coldspire Clear Ice'
    return 'Yolbaşı Turkish Pantry' if slot == 'importer-turkish' else HOUSE_VENDOR.get(slot) or 'Anise Quay Imports'

def row_sku(item):
    if item.startswith('raki:'):
        return item.rsplit('-', 1)[0]
    return item

def pack_size(item):
    if item in pkg:
        return pkg[item]['case_size']
    for n in m['non_alcoholic_skus']:
        if n['sku_id'] == item:
            return n.get('case_size') or 1
    return 1

BEV = ('distributor-fine-wine', 'distributor-beer-local', 'importer-turkish', 'distributor-na-beverage',
       'distributor-spirits', 'distributor-california-wine', 'distributor-beer-import', 'ice')
deliv = {d['po']: d for d in q['deliveries']}
invs = {i['po']: i for i in q['invoices']}
week0 = dt.date(2026, 6, 29)
weeks, unplace = defaultdict(list), []
for po in sorted(q['purchase_orders'].values(), key=lambda p: (p['delivery_date'], p['po'])):
    if po['vendor'] not in BEV:
        unplace.append({'po': po['po'], 'vendor': po['vendor'], 'lines': len(po['lines']), 'total': po['total'], 'why': 'food/kitchen vendor: no shelf rows for ingredients'})
        continue
    dl = {l['item']: l for l in deliv[po['po']]['lines']}
    il = {l['item']: l for l in invs[po['po']]['lines']}
    wk = (dt.date.fromisoformat(po['delivery_date']) - week0).days // 7 + 1
    for n, l in enumerate(po['lines'], 1):
        sku = row_sku(l['item'])
        if sku not in ROWS:
            unplace.append({'po': po['po'], 'vendor': po['vendor'], 'item': l['item'], 'qty': l['qty_units'],
                            'unit': l['order_unit'], 'total': l['line_total'], 'why': 'no shelf row (not on the drinks list)'})
            continue
        unit = l['order_unit']
        ps = pack_size(l['item']) if unit == 'case' else 1
        d, inv = dl.get(l['item'], {}), il.get(l['item'])
        weeks[wk].append({
            'ref': f"{po['po']}#{n}", 'po': po['po'], 'slot': po['vendor'], 'vendor': house_vendor(po['vendor'], l['item']),
            'sku': sku, 'item': l['item'], 'placed': po['placed'], 'delivery': po['delivery_date'],
            'needsOwner': po.get('needs_owner_approval'), 'poTotal': po['total'],
            'quantity': l['qty_units'], 'unitType': unit, 'bottlesPerUnit': ps, 'priceUom': unit, 'pricePackSize': ps,
            'finalPrice': l['unit_price'],
            'door': {'received': d.get('received'), 'broken': d.get('broken', 0), 'refused': bool(d.get('refused')),
                     'note': d.get('note')},
            'invoice': {'qty': inv['qty'], 'unit_price': inv['unit_price'], 'invoice': invs[po['po']]['invoice'],
                        'date': invs[po['po']]['invoice_date']} if inv else None,
        })
for wk, rows in weeks.items():
    json.dump(rows, open(os.path.join(OUT, f'orders-w{wk:02d}.json'), 'w'), ensure_ascii=False, indent=0)
json.dump(unplace, open(os.path.join(OUT, 'unplaceable.json'), 'w'), ensure_ascii=False, indent=0)

print('mappings', len(mappings), 'unmapped bev items', len(unmapped_bev))
print('pos days', len(pos_days), 'checks', sum(p[1] for p in pos_days),
      'gross', round(sum(p[2] for p in pos_days)), 'ledger gross', round(sum(p[3] for p in pos_days)))
print('order lines by week', {k: len(v) for k, v in sorted(weeks.items())}, 'total', sum(len(v) for v in weeks.values()))
bev_unp = [u for u in unplace if 'item' in u]
print('unplaceable bev lines', len(bev_unp), round(sum(u['total'] for u in bev_unp)), 'food POs', len(unplace) - len(bev_unp),
      round(sum(u['total'] for u in unplace if 'item' not in u)))
