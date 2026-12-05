"""One simulated check, encoded for each of the two ingresses.

There are two POS ingresses in this repo and they are not connected to each other:

  A. NestJS  POST /pos-hub/webhook/generic_webhook/:restaurantId
     -> PosHubService.ingest -> UPSERT pos_checks -> analytics/insights/goals.
     NO inventory write exists on this path, so posting here can never trigger a
     reorder. Shape: `CanonicalCheck` in apps/api-gateway/src/pos-hub/pos-types.ts.

  B. FastAPI POST /api/v1/pos/webhook/toast
     -> ToastAdapter.verify_webhook -> POSIntegrationAgent -> RabbitMQ
     -> BufferManager -> InventoryEngine (stock decrement)
     -> stock.threshold.breached -> ProcurementAgent (the reorder).

Getting B's shape right is fiddly, and two details are load-bearing.

**The guid must be top level.** `process_toast_webhook` computes its idempotency
key as `webhook_data.get("order_guid") or webhook_data.get("guid", "")` plus the
event type — read from the ENVELOPE, not from `data.order.guid`. A payload that
nests the guid only under `order` yields the key `":OrderCompleted"` for every
event, so the first order is processed and every subsequent one is discarded as a
duplicate. Silently. This is the single easiest way to build a simulator that
appears to work and delivers one check a night.

**The adapter and the handler disagree, and the handler wins.**
`ToastAdapter.normalize_event` parses `order.checks[].selections` using
`displayName` and `price`. `handle_order_completed` parses
`data.order.selections` using `itemGroup.name` and `preDiscountPrice` in CENTS.
Because `process_pos_event` forwards `event.raw_payload` — the original dict —
rather than the normalised `POSEvent.items`, the adapter's parsed items are never
read on this path. So the payload must satisfy the HANDLER. We emit both shapes:
the handler's because it is what functions, the adapter's because it costs nothing
and keeps the envelope honest if that dead path is ever revived.

That disagreement is worth naming as a finding rather than papering over: it means
the "provider-agnostic" POSEvent abstraction does not currently abstract. A second
POS adapter that correctly normalised into `POSEvent.items` would produce a
payload the handler reads as empty, which then triggers the polling saga.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from scripts.simulate.service import Check

#: Toast event type that routes to `handle_order_completed`. The handler_map also
#: accepts OrderItemVoided / OrderRefunded / MenuItemModified.
EVENT_ORDER_COMPLETED = "OrderCompleted"

#: Category name the wine-detection path scores highest. Sending a real category
#: is not cheating — a real Toast menu has one, and omitting it would test the
#: keyword fallback exclusively.
WINE_CATEGORIES = {"Wine", "Wine by the Glass"}

#: Our category label -> the label `POSIntegrationAgent.wine_menu_categories`
#: actually accepts (`pos_integration_agent.py:89`). That list contains "Wine" and
#: "Glass Wine" but NOT "Wine by the Glass", and `is_wine_item` treats a non-empty
#: category as authoritative — so an unrecognised wine category is read as a
#: definitive NOT-wine, which is worse than sending none at all. A real restaurant
#: configuring Toast picks whatever name it likes and hits the same wall.
AGENT_CATEGORY = {
    "Wine": "Wine",
    "Wine by the Glass": "Glass Wine",
}


def canonical_check(check: Check) -> dict[str, Any]:
    """Ingress A payload — `CanonicalCheck`.

    `is_wine` is deliberately NOT set. The hub resolves it via pos_item_mappings
    and then a keyword heuristic, and asserting our own answer here would mean the
    run measures nothing about whether that resolution works. The simulator's job
    is to feed the real path, not to pre-answer it.
    """
    return {
        "externalCheckId": check.external_check_id,
        "openedAt": check.opened_at.isoformat(),
        "closedAt": check.closed_at.isoformat(),
        # `genericAdapter.normalize` reads `r.voided ?? r.is_voided ?? false`,
        # and `applyStockEffects` branches on it to RETURN stock rather than
        # deplete it. Sending it explicitly (rather than relying on the
        # adapter's default) is what makes the ADR 0093 void scenario a real
        # second post of the same check id rather than a duplicate of the first.
        "voided": bool(getattr(check, "voided", False)),
        "tableRef": check.table_ref,
        "serverExternalId": check.server_external_id,
        "serverName": check.server_name,
        "covers": check.covers,
        "subtotal": check.subtotal,
        "total": check.total,
        "tip": check.tip,
        "items": [
            {
                "name": item.name,
                "externalItemId": item.external_item_id,
                "category": item.category,
                "qty": item.quantity,
                "price": item.price,
            }
            for item in check.items
        ],
    }


def toast_webhook(check: Check, restaurant_guid: str) -> dict[str, Any]:
    """Ingress B payload — Toast-shaped, satisfying the handler.

    See the module docstring for why `order_guid` sits at the top level and why the
    items appear under `data.order.selections` with prices in cents.
    """
    selections = [
        {
            # The handler reads the item name from itemGroup.name. Not displayName.
            "itemGroup": {"name": item.name},
            # BOTH keys, because the agent reads two different ones off this same
            # object: `is_wine_item` (:631) checks `menuGroup.category`, while the
            # decision logger (:390) checks `menuGroup.name`. Sending only `name`
            # — which is what Toast's real API returns — leaves classification on
            # the keyword fallback and detected 14 of 123 lines in a live run,
            # while the decision log simultaneously recorded the correct category.
            # Filed as a finding; sending both is what makes the pipeline work
            # against the code as written.
            "menuGroup": {
                "name": item.category,
                "category": AGENT_CATEGORY.get(item.category, item.category),
            },
            "quantity": item.quantity,
            # CENTS. handle_order_completed divides by 100.
            "preDiscountPrice": int(round(item.price * 100)),
            "itemGuid": item.external_item_id,
            "guid": item.external_item_id,
            # Kept for the adapter's (currently unread) parser.
            "displayName": item.name,
            "price": item.price,
            "modifiers": [],
        }
        for item in check.items
    ]

    order = {
        "guid": check.external_check_id,
        "restaurantGuid": restaurant_guid,
        "closedDate": check.closed_at.isoformat(),
        "openedDate": check.opened_at.isoformat(),
        "selections": selections,
        # The adapter's shape, so the envelope satisfies both readers.
        "checks": [{"selections": selections}],
    }

    return {
        "eventType": EVENT_ORDER_COMPLETED,
        # Both spellings, because process_toast_webhook reads `event_type` for the
        # idempotency key and `eventType` for routing.
        "event_type": EVENT_ORDER_COMPLETED,
        # TOP LEVEL. Without this every check after the first is dropped as a
        # duplicate of the empty-guid key.
        "order_guid": check.external_check_id,
        "guid": check.external_check_id,
        "restaurantGuid": restaurant_guid,
        "createdDate": check.closed_at.isoformat(),
        "data": {"order": order},
        # Some readers look for the order at the envelope root.
        "order": order,
    }


def idempotency_key(check: Check) -> str:
    """The key ingress B will compute for this payload.

    Reproduced here so a test can assert that two different checks produce two
    different keys — the property whose absence silently collapses a whole night
    of service into one processed order.
    """
    return f"{check.external_check_id}:{EVENT_ORDER_COMPLETED}"


#: Provider key the ADR 0093 harness posts through. `applyStockEffects` puts it
#: verbatim into the depletion idempotency key, so it is part of that key's
#: contract, not a caller's choice.
GENERIC_SOURCE = "generic_webhook"


#: Price token `saleLineKeys` writes when a line carries no readable price.
NO_PRICE = "np"


def _js_to_fixed_4(value: float) -> str:
    """`Number(value).toFixed(4)`, exactly.

    JavaScript picks the LARGER candidate on an exact tie of the binary value
    (0.03125 -> "0.0313"), where Python's `format` rounds half to even
    ("0.0312"). `Decimal(float)` is the exact binary value, and ROUND_HALF_UP
    rounds away from zero, which is what `toFixed` does after taking the sign.
    `-0` prints without its sign in JavaScript.
    """
    if value == 0:
        value = 0.0
    return str(Decimal(value).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP))


def sale_line_keys(
    external_check_id: str,
    lines: Sequence[Mapping[str, Any]],
    *,
    source: str = GENERIC_SOURCE,
) -> list[str]:
    """The idempotency key of EVERY line of one check, in line order.

    Mirrors `saleLineKeys` in `apps/api-gateway/src/pos-hub/sale-line.ts`
    (r57 decision D2), which `applyStockEffects` calls once per check and reads
    as `lineKeys[lineNo]`:

        if (lineId) return `pos:${source}:${checkId}:L:${lineId}`;
        const same = `${it.external_item_id ?? it.name}|${it.modifiers ?? ""}|${price}`;
        return `pos:${source}:${checkId}:${same}:#${nth}`;

    Three properties are load-bearing:

    * The line's POSITION is not part of the key. A check re-sent with an
      earlier line removed keeps every later line's key, so it is not depleted
      a second time (the defect D2 closed).
    * `nth` counts identical lines (same item, modifiers and unit price) over
      the WHOLE check, food included, because `saleLineKeys` runs over the full
      item list before the wine-only loop starts.
    * It is NOT `payloads.idempotency_key`. That function is the *Toast*
      envelope key (`<order_guid>:OrderCompleted`), one per check, computed by
      `process_toast_webhook` on the other ingress entirely.

    Each line may carry `line_id`, `external_item_id`, `name`, `modifiers` and
    `price`; a missing key reads as the adapter's null.
    """
    seen: dict[str, int] = {}
    keys: list[str] = []
    for line in lines:
        raw_id = line.get("line_id")
        line_id = "" if raw_id is None else str(raw_id).strip()
        if line_id:
            keys.append(f"pos:{source}:{external_check_id}:L:{line_id}")
            continue
        raw_price = line.get("price")
        price = (
            NO_PRICE
            if raw_price is None or math.isnan(float(raw_price))
            else _js_to_fixed_4(float(raw_price))
        )
        item = line.get("external_item_id")
        if item is None:
            item = line.get("name")
        modifiers = line.get("modifiers")
        same = f"{item}|{'' if modifiers is None else modifiers}|{price}"
        nth = seen.get(same, 0)
        seen[same] = nth + 1
        keys.append(f"pos:{source}:{external_check_id}:{same}:#{nth}")
    return keys
