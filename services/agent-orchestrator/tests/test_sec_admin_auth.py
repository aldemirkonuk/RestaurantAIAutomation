"""Regression tests for AI-06 (one fail-closed, constant-time admin verifier)
and AI-11 (self-evolution service: auth on every data route, loopback bind).

Written to fail against the pre-fix tree."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import FastAPI

ORCH_ROOT = Path(__file__).resolve().parents[1]
SELF_EVOLUTION_MAIN = ORCH_ROOT.parent / "self-evolution" / "main.py"


# ---------------------------------------------------------------------------
# AI-06 -- one fail-closed, constant-time admin verifier
# ---------------------------------------------------------------------------


def _procurement_app() -> FastAPI:
    from api.procurement_routes import router

    app = FastAPI()
    app.include_router(router)
    return app


async def _post_trigger(headers):
    transport = httpx.ASGITransport(app=_procurement_app())
    async with httpx.AsyncClient(transport=transport, base_url="http://t") as c:
        return await c.post(
            "/api/v1/procurement/trigger-draft",
            json={"order_id": "o-1"},
            headers=headers,
        )


async def test_trigger_draft_fails_closed_when_admin_key_unset(monkeypatch):
    monkeypatch.delenv("ADMIN_API_KEY", raising=False)
    with patch("api.procurement_routes._run_draft_generation", new=AsyncMock()):
        resp = await _post_trigger({"X-Admin-Key": "anything-non-empty"})
    assert resp.status_code == 401


async def test_trigger_draft_rejects_wrong_key_and_accepts_right_key(monkeypatch):
    monkeypatch.setenv("ADMIN_API_KEY", "right-key")
    with patch("api.procurement_routes._run_draft_generation", new=AsyncMock()):
        assert (await _post_trigger({"X-Admin-Key": "wrong"})).status_code == 401
        assert (await _post_trigger({"X-Admin-Key": "right-key"})).status_code == 200


def test_every_admin_router_uses_the_one_constant_time_verifier():
    from api import health_routes, procurement_routes, research_routes, synth_routes

    canonical = health_routes.verify_admin_key
    assert procurement_routes.verify_admin_key is canonical
    assert synth_routes.verify_admin_key is canonical
    assert research_routes.verify_admin_token is canonical


# ---------------------------------------------------------------------------
# AI-11 -- self-evolution service: auth on every data route, loopback bind
# ---------------------------------------------------------------------------


def _load_self_evolution():
    spec = importlib.util.spec_from_file_location(
        "self_evolution_main", SELF_EVOLUTION_MAIN
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules["self_evolution_main"] = module
    spec.loader.exec_module(module)
    return module


async def _call(app, method, path, headers=None, json=None):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://t") as c:
        return await c.request(method, path, headers=headers, json=json)


async def test_self_evolution_every_data_route_requires_the_admin_key(monkeypatch):
    monkeypatch.setenv("ADMIN_API_KEY", "right-key")
    mod = _load_self_evolution()
    public = {"/", "/health"}
    routes = [
        r
        for r in mod.app.routes
        if getattr(r, "methods", None)
        and r.path not in public
        and r.path not in {"/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"}
    ]
    assert len(routes) >= 9
    for r in routes:
        method = sorted(r.methods - {"HEAD", "OPTIONS"})[0]
        path = r.path.replace("{experiment_id}", "x").replace("{agent_name}", "x")
        no_key = await _call(mod.app, method, path, json={})
        wrong = await _call(
            mod.app, method, path, headers={"X-Admin-Key": "nope"}, json={}
        )
        assert no_key.status_code == 401, (method, r.path)
        assert wrong.status_code == 401, (method, r.path)


async def test_self_evolution_fails_closed_when_key_unset(monkeypatch):
    monkeypatch.delenv("ADMIN_API_KEY", raising=False)
    mod = _load_self_evolution()
    resp = await _call(
        mod.app, "GET", "/analytics/agent/x", headers={"X-Admin-Key": "anything"}
    )
    assert resp.status_code == 401


async def test_self_evolution_liveness_stays_open(monkeypatch):
    monkeypatch.setenv("ADMIN_API_KEY", "right-key")
    mod = _load_self_evolution()
    assert (await _call(mod.app, "GET", "/health")).status_code == 200


def test_self_evolution_binds_loopback_by_default(monkeypatch):
    import runpy

    monkeypatch.delenv("SELF_EVOLUTION_HOST", raising=False)
    with patch("uvicorn.run") as run:
        runpy.run_path(str(SELF_EVOLUTION_MAIN), run_name="__main__")
    assert run.call_args.kwargs["host"] == "127.0.0.1"
