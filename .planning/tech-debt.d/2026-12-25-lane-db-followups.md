## Lots split by a transfer before migration 20291222113600 keep no delivery — OPEN — 2026-12-25

Their row does not say which delivery they came from, so the migration repairs
none of them. A lot that a part transfer made stays `provisional` at its first
price and counts as received on the day it moved. How many there are in
production was not measured.

## A Toast restaurant is linked to a house by hand — OPEN — 2026-12-25

`restaurants.toast_restaurant_guid` (migration `20291222113700`) has no screen
and no route. An operator sets it with the service role after checking the guid
with Toast: `update restaurants set toast_restaurant_guid = '<guid>' where id =
'<house>'`. A route for it must prove the house owns the guid, because the guid
decides whose stock a sale draws.
