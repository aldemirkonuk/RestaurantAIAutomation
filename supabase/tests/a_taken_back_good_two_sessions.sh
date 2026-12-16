#!/bin/bash
# r115 onboarding-r115-2: the take-back against a write that names the same
# good in a column with no foreign key, in the same instant, in both orders.
# Needs two sessions, so it cannot be a .sql test. It COMMITS rows and removes
# them at the end: run it on a throwaway local database only.
#
#   PSQL="docker exec -i <container> psql -U postgres" THROWAWAY=yes \
#     bash supabase/tests/a_taken_back_good_two_sessions.sh
set -u
[ "${THROWAWAY:-}" = yes ] && [ -n "${PSQL:-}" ] || { sed -n 2,9p "$0"; exit 2; }
q() { $PSQL -At -q -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
tmp=$(mktemp -d); bad=0

seed() { # house sheet good
  q "with h as (insert into restaurants(name,slug) values ('Race house','r115-race-'||gen_random_uuid()) returning id),
      w as (insert into master_wine_library(wine_id,name,primary_type) values (left(md5(random()::text),16),'r115-race '||gen_random_uuid(),'wine') returning id),
      s as (insert into goods_imports(restaurant_id,file_name) select id,'race.csv' from h returning id,restaurant_id),
      g as (insert into restaurant_inventory(restaurant_id,master_wine_id,stock_live,threshold_min,is_active,wine_name,import_id)
            select s.restaurant_id,w.id,0,6,true,'Race wine',s.id from s,w returning id)
     select h.id||' '||s.id||' '||g.id from h,s,g"
}
write_for() { # table house good
  case $1 in
    inventory_events) echo "insert into inventory_events(restaurant_id,inventory_id,event_type,idempotency_key) values ('$2','$3','note',gen_random_uuid()::text)" ;;
    pour_events) echo "insert into pour_events(restaurant_id,inventory_id,pours,pour_ml,idempotency_key) values ('$2','$3',1,150,gen_random_uuid()::text)" ;;
    inventory_lot_revaluations) echo "insert into inventory_lot_revaluations(restaurant_id,inventory_id,qty_at_revaluation,new_unit_cost,new_cost_provenance) values ('$2','$3',1,1,'invoice')" ;;
  esac
}
say() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: wanted [$3], got [$2]"; bad=1; fi; }
left() { q "select (select count(*) from restaurant_inventory where id='$2')||' good '||(select count(*) from $1 where inventory_id='$2')||' row'"; }

for t in inventory_events pour_events inventory_lot_revaluations; do
  read -r H S G <<<"$(seed)"
  q "begin; set local role service_role; $(write_for $t "$H" "$G"); select pg_sleep(2); commit" >"$tmp/w" & sleep 0.7
  q "set role service_role; select take_back_goods_import('$S','$H',null)" >"$tmp/t"; wait
  say "$t: the write came first, so the good stays" "$(left $t "$G")" "1 good 1 row"

  read -r H S G <<<"$(seed)"
  q "begin; set local role service_role; select take_back_goods_import('$S','$H',null); select pg_sleep(2); commit" >"$tmp/t" & sleep 0.7
  out=$(q "set role service_role; $(write_for $t "$H" "$G")"); wait
  say "$t: the take-back came first, so the write is refused" "$(left $t "$G")" "0 good 0 row"
  case $out in *"taken back with the sheet"*) ;; *) echo "FAIL $t: the refusal said [$out]"; bad=1 ;; esac
done
for t in inventory_events pour_events inventory_lot_revaluations; do
  q "delete from $t where restaurant_id in (select id from restaurants where slug like 'r115-race-%')" >/dev/null
done
q "delete from restaurants where slug like 'r115-race-%'; delete from master_wine_library where name like 'r115-race %'"
rm -rf "$tmp"; exit $bad
