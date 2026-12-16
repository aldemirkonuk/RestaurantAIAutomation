"""Regression tests for AI-04 / AI-05 (SSRF): one guard for model-chosen and
third-party URLs, no redirect following into private ranges, no CERT_NONE.

Written to fail against the pre-fix tree."""

from __future__ import annotations

import socket
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from utils.safe_fetch import SsrfBlocked, fetch_response, playwright_route_guard

ORCH_ROOT = Path(__file__).resolve().parents[1]

PUBLIC_IP = "93.184.216.34"
METADATA_IP = "169.254.169.254"

HOSTS = {
    "public.example": PUBLIC_IP,
    "internal.example": METADATA_IP,
}


def _fake_getaddrinfo(host, *args, **kwargs):
    ip = HOSTS.get(host, host)
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 0))]


@pytest.fixture
def redirecting_network(monkeypatch):
    """public.example 302s to internal.example; records every URL requested.

    Patches the transport, not AsyncClient.get, so httpx's own redirect
    following (the vulnerable behaviour) is exercised for real.
    """
    monkeypatch.setattr(socket, "getaddrinfo", _fake_getaddrinfo)
    hits: list[str] = []

    async def handle(self, request):
        # The connection is pinned to the validated IP; the logical host is the
        # Host header.
        host = request.headers["host"]
        hits.append(host)
        if host == "public.example":
            return httpx.Response(
                302,
                headers={"location": "https://internal.example/latest/meta-data/"},
                request=request,
            )
        return httpx.Response(200, text="SECRET-METADATA", request=request)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", handle)
    return hits


# ---------------------------------------------------------------------------
# AI-04 -- model-chosen URL, redirect into a private range
# ---------------------------------------------------------------------------


async def test_fetch_response_refuses_redirect_into_private_range(redirecting_network):
    with pytest.raises(SsrfBlocked):
        await fetch_response("https://public.example/page")
    assert all("internal.example" not in h for h in redirecting_network)


async def test_research_fetch_verify_never_follows_redirect_to_internal(
    redirecting_network,
):
    from jobs import research_tasks

    with patch.object(
        research_tasks, "_get_cached_page_text", return_value=None
    ), patch.object(research_tasks, "_store_cached_page_text") as store, patch.object(
        research_tasks, "_fetch_with_playwright", new=AsyncMock(return_value="")
    ):
        ok = await research_tasks._fetch_verify_value(
            "13.5", "https://public.example/page", "tier_1", "alcohol_pct", MagicMock()
        )
    assert ok is False
    assert all("internal.example" not in h for h in redirecting_network)
    store.assert_not_called()


@pytest.mark.parametrize(
    "url",
    [
        "https://100.64.0.1/",  # CGNAT
        "https://0.0.0.1/",  # 0.0.0.0/8
        "https://[::ffff:10.0.0.1]/",  # IPv4-mapped IPv6
        "https://169.254.169.254/",
        "http://example.com/",  # plain http is never accepted for research
    ],
)
def test_research_is_safe_url_covers_ranges_the_old_list_missed(url):
    from jobs.research_tasks import _is_safe_url

    assert _is_safe_url(url) is False


async def test_playwright_route_guard_aborts_private_and_allows_public(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", _fake_getaddrinfo)

    def route_for(url):
        route = MagicMock()
        route.request.url = url
        route.abort = AsyncMock()
        route.continue_ = AsyncMock()
        return route

    internal = route_for("https://internal.example/x")
    await playwright_route_guard(internal)
    internal.abort.assert_awaited_once()
    internal.continue_.assert_not_awaited()

    public = route_for("https://public.example/x")
    await playwright_route_guard(public)
    public.continue_.assert_awaited_once()
    public.abort.assert_not_awaited()


# ---------------------------------------------------------------------------
# AI-05 -- image collector and crawler fetches
# ---------------------------------------------------------------------------


async def test_image_collector_does_not_follow_redirect_to_internal(
    redirecting_network,
):
    from services.image_collector import ManualUploadAdapter

    got = await ManualUploadAdapter()._download_image("https://public.example/i.jpg")
    assert got is None
    assert all("internal.example" not in h for h in redirecting_network)


async def test_crawler_pdf_fallback_is_guarded_and_verifies_tls(redirecting_network):
    from services.web_crawler import WebCrawlerService

    context = MagicMock()
    context.new_page = AsyncMock(side_effect=RuntimeError("no browser in test"))
    got = await WebCrawlerService._download_pdf(
        None, context, "https://public.example/menu.pdf"
    )
    assert got is None
    assert all("internal.example" not in h for h in redirecting_network)


def test_crawler_no_longer_disables_certificate_verification():
    source = (ORCH_ROOT / "services" / "web_crawler.py").read_text()
    assert "CERT_NONE" not in source
    assert "check_hostname = False" not in source


# ---------------------------------------------------------------------------
# Audit notes: real body cap, connection pinned to the validated address
# ---------------------------------------------------------------------------


class _EndlessStream(httpx.AsyncByteStream):
    """A hostile body that never ends; counts what was pulled from it."""

    def __init__(self):
        self.pulled = 0

    async def __aiter__(self):
        while True:
            self.pulled += 1024
            yield b"x" * 1024
            if self.pulled > 50 * 1024 * 1024:  # runaway guard for the test itself
                return


async def test_body_cap_aborts_the_read_instead_of_buffering_everything(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", _fake_getaddrinfo)
    stream = _EndlessStream()

    async def handle(self, request):
        return httpx.Response(200, stream=stream, request=request)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", handle)
    with pytest.raises(SsrfBlocked):
        await fetch_response("https://public.example/big", max_bytes=10_000)
    # Aborted just past the cap, not after reading the whole (endless) body.
    assert stream.pulled <= 10_000 + 2048


async def test_declared_content_length_over_cap_is_refused_before_reading(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", _fake_getaddrinfo)
    stream = _EndlessStream()

    async def handle(self, request):
        return httpx.Response(
            200, headers={"content-length": "999999"}, stream=stream, request=request
        )

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", handle)
    with pytest.raises(SsrfBlocked):
        await fetch_response("https://public.example/big", max_bytes=10_000)
    assert stream.pulled == 0


async def test_body_under_cap_is_returned_whole(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", _fake_getaddrinfo)

    async def handle(self, request):
        return httpx.Response(200, content=b"hello", request=request)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", handle)
    resp = await fetch_response("https://public.example/ok", max_bytes=10_000)
    assert resp.content == b"hello"


async def test_connection_is_pinned_to_the_validated_ip_not_resolved_again(
    monkeypatch,
):
    """A DNS answer that changes after validation must not be what we connect to."""
    calls = {"n": 0}

    def rebinding_getaddrinfo(host, *args, **kwargs):
        calls["n"] += 1
        ip = PUBLIC_IP if calls["n"] == 1 else METADATA_IP
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 0))]

    monkeypatch.setattr(socket, "getaddrinfo", rebinding_getaddrinfo)
    seen = {}

    async def handle(self, request):
        seen["url_host"] = request.url.host
        seen["host_header"] = request.headers["host"]
        seen["sni"] = request.extensions.get("sni_hostname")
        return httpx.Response(200, content=b"ok", request=request)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", handle)
    await fetch_response("https://rebind.example/x")
    assert seen["url_host"] == PUBLIC_IP
    assert seen["host_header"] == "rebind.example"
    assert seen["sni"] == "rebind.example"
    assert calls["n"] == 1
