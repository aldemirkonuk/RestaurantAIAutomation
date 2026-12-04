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
        hits.append(str(request.url))
        if request.url.host == "public.example":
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
