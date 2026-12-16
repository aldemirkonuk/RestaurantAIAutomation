"""
SSRF-safe outbound image fetching.

Why this exists
---------------
`POST /api/v1/scan/wine` and `POST /api/v1/scan/menu` accept a field named
`image_base64` typed as a plain `Optional[str]`. Nothing validates that it is
base64. The agent then does::

    image_source = image_data or image_url
    if image_source.startswith("http"):
        response = await client.get(image_source)

so a caller who posts ``{"image_base64": "http://169.254.169.254/latest/..."}``
gets the orchestrator to issue that request from inside the deployment network
and hands back the failure/success signal. The field *name* is the only thing
suggesting base64; the code branches on the *value*. Neither scan router
carries an auth dependency.

What this module enforces
-------------------------
1. Scheme must be http/https (no file://, gopher://, ftp://).
2. Every resolved IP for the host must be publicly routable — loopback,
   private, link-local (incl. 169.254.169.254), CGNAT, multicast and reserved
   ranges are refused, for both IPv4 and IPv6.
3. Redirects are followed manually, and *every hop* is re-validated. Following
   redirects inside httpx would let a public host 302 to the metadata service.
4. Responses are size-capped and time-bounded so a hostile endpoint cannot
   stream forever into memory.

The check is done on the addresses the name actually resolves to, and
`fetch_response` then connects to that validated address (Host header and TLS
SNI/certificate name kept as the original host), so there is no second DNS
lookup for a rebinding answer to land in. The Playwright route guard still
validates then lets Chromium resolve for itself; that window is recorded in
ADR 0098 rather than left implied by silence.
"""

from __future__ import annotations

import ipaddress
import socket
from typing import Iterable
from urllib.parse import urlparse

# httpx is imported inside fetch_image_bytes, not here, so that the validation
# layer (assert_url_is_safe / _is_public) imports with the standard library
# alone. That keeps the guard testable in any environment -- including the
# bare-checkout CI job that re-verifies decision claims -- rather than only
# where the service's full dependency set is installed. A guard you can only
# run where everything is installed is a guard that stops being run.

__all__ = [
    "SsrfBlocked",
    "assert_url_is_safe",
    "is_url_safe",
    "fetch_response",
    "fetch_image_bytes",
    "playwright_route_guard",
]

# 10 MiB. Menu photographs from phone cameras land well under this; anything
# larger is either a mistake or an attempt to exhaust the worker's memory.
MAX_IMAGE_BYTES = 10 * 1024 * 1024
DEFAULT_TIMEOUT_SECONDS = 10.0
MAX_REDIRECTS = 3


class SsrfBlocked(ValueError):
    """Raised when a URL is refused before any network request is made."""


def _resolved_addresses(host: str) -> Iterable[ipaddress._BaseAddress]:
    """Every IP the host resolves to, as ip_address objects."""
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise SsrfBlocked(f"Cannot resolve host: {host}") from exc

    seen = set()
    for info in infos:
        addr = info[4][0]
        # IPv6 results can carry a scope suffix (fe80::1%eth0).
        addr = addr.split("%", 1)[0]
        if addr not in seen:
            seen.add(addr)
            yield ipaddress.ip_address(addr)


def _is_public(ip: ipaddress._BaseAddress) -> bool:
    """
    True only for addresses that are routable on the public internet.

    `is_global` already excludes loopback/private/link-local/reserved for both
    families. The explicit checks below are belt-and-braces for the ranges that
    matter most here and for IPv4-mapped IPv6 (::ffff:169.254.169.254), which
    `is_global` evaluates against the v6 rules rather than the embedded v4.
    """
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    if (
        ip.is_loopback
        or ip.is_private
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    ):
        return False
    return ip.is_global


def _validated_addresses(
    url: str, *, https_only: bool = False
) -> list[ipaddress._BaseAddress]:
    """Validate `url` and return the public addresses its host resolves to.

    `https_only` additionally refuses plain http, for callers (the research
    fetch-verify job) that never accept it.
    """
    parsed = urlparse(url)

    allowed = ("https",) if https_only else ("http", "https")
    if parsed.scheme not in allowed:
        raise SsrfBlocked(f"Refusing non-HTTP scheme: {parsed.scheme or '(none)'}")

    host = parsed.hostname
    if not host:
        raise SsrfBlocked("Refusing URL with no host")

    addresses = list(_resolved_addresses(host))
    for ip in addresses:
        if not _is_public(ip):
            raise SsrfBlocked(
                f"Refusing request to non-public address {ip} (host {host})"
            )
    return addresses


def assert_url_is_safe(url: str, *, https_only: bool = False) -> None:
    """Raise SsrfBlocked unless `url` is an http(s) URL on a public address."""
    _validated_addresses(url, https_only=https_only)


def is_url_safe(url: str, *, https_only: bool = False) -> bool:
    """
    Boolean form of `assert_url_is_safe`, for callers that want to branch
    rather than handle an exception (and for the decision-claim check, which
    must express the whole guard as one expression).
    """
    try:
        assert_url_is_safe(url, https_only=https_only)
        return True
    except SsrfBlocked:
        return False


def _pinned_request(url: str, ip: ipaddress._BaseAddress):
    """(url_for_connection, headers, extensions) that connect to `ip` only.

    The connection goes to the address that was just validated, so a second DNS
    answer cannot swap in an internal address between check and connect. The
    original host stays in the Host header and, for https, in SNI and
    certificate verification (httpcore's ``sni_hostname`` extension).
    """
    import httpx

    parsed = httpx.URL(url)
    host_header = parsed.host if parsed.port is None else f"{parsed.host}:{parsed.port}"
    pinned = parsed.copy_with(host=str(ip))
    extensions = {"sni_hostname": parsed.host} if parsed.scheme == "https" else {}
    return pinned, {"Host": host_header}, extensions


async def fetch_response(
    url: str,
    *,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    max_bytes: int = MAX_IMAGE_BYTES,
    headers: dict | None = None,
    https_only: bool = False,
):
    """
    Fetch `url` with SSRF and size guards, returning the httpx response.

    Redirects are resolved here (not by httpx) so each hop is validated; a hop
    to a private, link-local or non-http(s) address raises SsrfBlocked. Each hop
    connects to the address that was validated (no second resolution), and the
    body is streamed and aborted the moment it passes `max_bytes`. This is the
    one guarded fetch for every URL that came from a model or a third-party API
    (research source_url, image-search results, crawled PDF links).
    """
    import httpx

    current = url
    async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
        for _ in range(MAX_REDIRECTS + 1):
            addresses = _validated_addresses(current, https_only=https_only)
            target, pin_headers, extensions = _pinned_request(current, addresses[0])
            request = client.build_request(
                "GET",
                target,
                headers={**(headers or {}), **pin_headers},
                extensions=extensions,
            )
            response = await client.send(request, stream=True)
            try:
                if response.is_redirect:
                    location = response.headers.get("location")
                    if not location:
                        raise SsrfBlocked("Redirect without Location header")
                    # Relative redirects must be resolved against the current
                    # URL before they can be validated.
                    current = str(httpx.URL(current).join(location))
                    continue

                response.raise_for_status()
                declared = response.headers.get("content-length")
                if declared and declared.isdigit() and int(declared) > max_bytes:
                    raise SsrfBlocked(
                        f"Response exceeds {max_bytes} byte cap (declared {declared} bytes)"
                    )
                body = bytearray()
                async for chunk in response.aiter_bytes():
                    body.extend(chunk)
                    if len(body) > max_bytes:
                        raise SsrfBlocked(
                            f"Response exceeds {max_bytes} byte cap (aborted while reading)"
                        )
                # Already decoded by aiter_bytes: drop the encoding/length
                # headers so the returned response does not decode twice.
                kept = [
                    (k, v)
                    for k, v in response.headers.multi_items()
                    if k.lower() not in ("content-encoding", "content-length")
                ]
                return httpx.Response(
                    response.status_code,
                    headers=kept,
                    content=bytes(body),
                    request=response.request,
                )
            finally:
                await response.aclose()

    raise SsrfBlocked(f"Too many redirects (>{MAX_REDIRECTS})")


async def fetch_image_bytes(
    url: str,
    *,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    max_bytes: int = MAX_IMAGE_BYTES,
) -> bytes:
    """Fetch `url` with SSRF and size guards, returning the raw body."""
    response = await fetch_response(url, timeout=timeout, max_bytes=max_bytes)
    return response.content


async def playwright_route_guard(route) -> None:
    """
    Playwright request interceptor: abort any request (including every redirect
    hop and sub-resource) that targets a non-public address.

    Install with ``await context.route("**/*", playwright_route_guard)`` (or on
    a page). Without it Chromium follows redirects to internal hosts unchecked,
    because the first-URL check never sees the later hops.
    """
    import asyncio

    url = route.request.url
    scheme = urlparse(url).scheme
    if scheme in ("data", "blob", "about"):
        await route.continue_()
        return
    # getaddrinfo blocks; keep it off the event loop.
    if await asyncio.to_thread(is_url_safe, url):
        await route.continue_()
    else:
        await route.abort("blockedbyclient")
