"""Read a whole PostgREST result, past the server's row cap."""

from typing import Any, Callable, Dict, List, Optional

# supabase/config.toml `max_rows`: a longer result is cut here without an error.
PAGE_SIZE = 1000


def fetch_all(
    build_query: Callable[[], Any],
    order_by: str = "id",
    max_rows: Optional[int] = None,
) -> List[Dict[str, Any]]:
    """Return every row of a select, or the first `max_rows` in `order_by` order.

    `build_query` returns a FRESH select each call, without a limit. A first answer shorter than
    the cap is already whole; only a full one is re-read page by page, ordered.
    Raises whatever the read raises, so a failed page is never a short total.
    """
    query = build_query()
    if max_rows is not None:
        query = query.limit(max_rows)
    first = query.execute().data or []
    if len(first) < PAGE_SIZE:
        return first[:max_rows]

    rows: List[Dict[str, Any]] = []
    while max_rows is None or len(rows) < max_rows:
        start = len(rows)
        page = (
            build_query()
            .order(order_by)
            .range(start, start + PAGE_SIZE - 1)
            .execute()
            .data
            or []
        )
        rows.extend(page)
        if len(page) < PAGE_SIZE:
            break
    return rows[:max_rows]
