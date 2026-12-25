"""A failed or cut-off read is never a number, and a lost write is never success.

Every fake below behaves like PostgREST where it matters: a select returns at
most 1000 rows without saying so, `maybe_single()` answers None for no row, and
an unknown column is an error.
"""

import asyncio
import importlib.util
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException

SERVER_ROW_CAP = 1000
SUBMISSION_COLUMNS = {
    "id",
    "signature_hash",
    "matched_master_id",
    "payload",
    "field_confidence",
    "restaurant_id",
    "status",
}


class FakeQuery:
    def __init__(self, db, table):
        self.db, self.table = db, table
        self.tests, self.window, self.single = [], None, False
        self.op, self.values, self.alias = "select", None, {}

    def select(self, columns, **_kw):
        for part in columns.split(","):
            alias, _, column = part.strip().rpartition(":")
            if self.table == "master_wine_library_submissions" and column != "*":
                if column not in SUBMISSION_COLUMNS:
                    raise RuntimeError(f"column {column} does not exist")
            if alias:
                self.alias[alias] = column
        return self

    def _write(self, op, values, **_kw):
        self.op, self.values = op, values
        return self

    def insert(self, values):
        return self._write("insert", values)

    def update(self, values):
        return self._write("update", values)

    def upsert(self, values, **_kw):
        return self._write("upsert", values)

    def _where(self, test):
        self.tests.append(test)
        return self

    def eq(self, column, value):
        return self._where(lambda r: r.get(column) == value)

    def gte(self, column, value):
        return self._where(lambda r: str(r.get(column)) >= value)

    def lt(self, column, value):
        return self._where(lambda r: str(r.get(column)) < value)

    def in_(self, column, values):
        return self._where(lambda r: r.get(column) in values)

    def ilike(self, column, pattern):
        needle = pattern.strip("%").lower()
        return self._where(lambda r: needle in (r.get(column) or "").lower())

    @property
    def not_(self):
        return SimpleNamespace(
            is_=lambda column, _null: self._where(lambda r: r.get(column) is not None)
        )

    def is_(self, column, _null):
        return self._where(lambda r: r.get(column) is None)

    def order(self, *_a, **_kw):
        return self

    def range(self, start, end):
        self.window = (start, end + 1)
        return self

    def limit(self, size):
        self.window = (0, size)
        return self

    def maybe_single(self):
        self.single = True
        return self

    def execute(self):
        if (self.table, self.op) in self.db.broken:
            raise RuntimeError(f"{self.op} on {self.table} failed")
        rows = self.db.rows.setdefault(self.table, [])
        if self.op in ("insert", "upsert"):
            new = self.values if isinstance(self.values, list) else [self.values]
            new = [
                {"id": f"{self.table}-{len(rows) + i}", **v} for i, v in enumerate(new)
            ]
            rows.extend(new)
            return SimpleNamespace(data=new, count=len(new))
        hits = [r for r in rows if all(t(r) for t in self.tests)]
        if self.op == "update":
            for row in hits:
                row.update(self.values)
            return SimpleNamespace(data=hits, count=len(hits))
        hits = [{**r, **{a: r.get(c) for a, c in self.alias.items()}} for r in hits]
        if self.single:
            return SimpleNamespace(data=hits[0], count=1) if hits else None
        start, end = self.window or (0, len(hits))
        return SimpleNamespace(
            data=hits[start : min(end, start + SERVER_ROW_CAP)], count=len(hits)
        )


class FakeDb:
    def __init__(self, broken=(), **rows):
        self.rows, self.broken = rows, set(broken)

    def table(self, name):
        return FakeQuery(self, name)


# ── Spend ────────────────────────────────────────────────────────────────────

NOW = datetime.now(timezone.utc)
MONTH = NOW.strftime("%Y-%m")


def _spend_rows(count, cost):
    return [
        {
            "id": i,
            "provider": "anthropic",
            "restaurant_id": "house",
            "cost_usd": cost,
            "timestamp": NOW.isoformat(),
        }
        for i in range(count)
    ]


def test_the_house_cap_counts_spend_past_the_first_thousand_rows():
    from api.onboarding_routes import PER_RESTAURANT_CAP_USD, _preflight_cap_check

    spent = _preflight_cap_check(FakeDb(api_spend=_spend_rows(2500, 0.001)), "house")
    assert spent == pytest.approx(2.5)
    assert spent > PER_RESTAURANT_CAP_USD


def test_the_monthly_total_counts_every_row_and_a_failed_read_is_not_zero():
    from jobs.spend_tasks import _get_monthly_spend

    rows = _spend_rows(1000, 0.03) + _spend_rows(1000, 0.02)
    assert _get_monthly_spend(FakeDb(api_spend=rows), "anthropic", MONTH) == (
        pytest.approx(50.0)
    )
    down = FakeDb(broken=[("api_spend", "select")])
    assert _get_monthly_spend(down, "anthropic", MONTH) is None


def test_the_daily_research_budget_counts_every_row():
    from jobs import research_tasks

    settings = SimpleNamespace(
        supabase_url="u", supabase_key="k", research_daily_budget_usd=2.0
    )
    db = FakeDb(api_spend=_spend_rows(2500, 0.001))
    with patch.object(
        research_tasks, "get_settings", return_value=settings
    ), patch.object(research_tasks, "create_client", return_value=db):
        assert asyncio.run(research_tasks._check_daily_budget()) is False


@pytest.mark.parametrize("sent", [True, False])
def test_a_cap_alert_is_marked_sent_only_when_it_was_sent(sent):
    from jobs import spend_tasks

    db = FakeDb(api_spend=_spend_rows(1, 45.0))
    settings = SimpleNamespace(supabase_url="u", supabase_key="k")
    with patch("supabase.create_client", return_value=db), patch(
        "config.settings.get_settings", return_value=settings
    ), patch.object(spend_tasks, "_send_alert_email", return_value=sent):
        spend_tasks.monthly_cap_check_task.run()
    assert len(db.rows.get("spend_alert_state", [])) == (1 if sent else 0)


# ── Trends ───────────────────────────────────────────────────────────────────


def _trend_db(**kw):
    return FakeDb(
        master_wine_library_submissions=[
            {"id": "s1", "signature_hash": "h1", "matched_master_id": "w1"},
            {"id": "s2", "signature_hash": "h2", "matched_master_id": None},
        ],
        restaurant_wine_roster=[
            {"restaurant_id": "r1", "signature_hash": "h1"},
            {"restaurant_id": "r2", "signature_hash": "h1"},
        ],
        menu_changes=[
            {
                "wine_signature_hash": "h1",
                "change_type": "added",
                "restaurant_id": "r1",
                "detected_at": NOW.isoformat(),
            }
        ],
        restaurant_directory=[
            {"id": "r1", "city": "Chicago"},
            {"id": "r9", "city": "Boston"},
        ],
        trending_wines=[
            {"wine_id": "w1", "window_days": 90, "trend_score": 2, "delta": 1},
            {"wine_id": "w9", "window_days": 90, "trend_score": 1, "delta": 1},
        ],
        **kw,
    )


def test_popularity_joins_on_the_column_submissions_really_have():
    from jobs.trend_tasks import _compute_popularity

    db = _trend_db()
    assert _compute_popularity(db) == 1
    assert db.rows["wine_popularity"][0]["wine_id"] == "w1"
    assert db.rows["wine_popularity"][0]["restaurant_count"] == 2


@pytest.mark.parametrize(
    "table", ["master_wine_library_submissions", "menu_changes", "wine_popularity"]
)
def test_an_unreadable_trend_input_fails_the_task_and_writes_no_counts(table):
    from jobs.trend_tasks import _compute_trending

    db = _trend_db(broken=[(table, "select")])
    before = len(db.rows["trending_wines"])
    with pytest.raises(RuntimeError):
        _compute_trending(db)
    assert len(db.rows["trending_wines"]) == before


def _trends(db, **kw):
    from api import analytics_routes

    with patch.object(analytics_routes, "_get_supabase", return_value=db):
        return analytics_routes.get_trends(_key="k", period="90d", **kw)


def test_the_city_filter_filters():
    assert [w.wine_id for w in _trends(_trend_db(), metro="chicago").trending_up] == [
        "w1"
    ]
    assert _trends(_trend_db(), metro="boston").trending_up == []


def test_a_city_that_cannot_be_read_is_not_answered_with_every_city():
    db = _trend_db(broken=[("restaurant_wine_roster", "select")])
    with pytest.raises(HTTPException) as err:
        _trends(db, metro="chicago")
    assert err.value.status_code == 503


WINE = "550e8400-e29b-41d4-a716-446655440000"


def _timeline(db):
    from api import analytics_routes

    with patch.object(analytics_routes, "_get_supabase", return_value=db):
        return analytics_routes.get_wine_timeline(WINE, _key="k")


def test_a_wine_no_house_carries_reads_zero_but_an_unreadable_one_does_not():
    library = [{"id": WINE, "name": "Barolo"}]
    assert (
        _timeline(FakeDb(master_wine_library=library)).restaurants_currently_carrying
        == 0
    )
    for table in ("master_wine_library_submissions", "wine_popularity"):
        with pytest.raises(HTTPException) as err:
            _timeline(FakeDb(broken=[(table, "select")], master_wine_library=library))
        assert err.value.status_code == 503


def test_a_wine_that_does_not_exist_is_404_not_a_crash():
    with pytest.raises(HTTPException) as err:
        _timeline(FakeDb())
    assert err.value.status_code == 404


# ── Research metrics ─────────────────────────────────────────────────────────


def test_research_metrics_are_refused_when_a_table_cannot_be_read():
    from api import research_routes

    db = FakeDb(broken=[("research_runs", "select")])
    with patch.object(research_routes, "_get_supabase", return_value=db):
        with pytest.raises(HTTPException) as err:
            research_routes.get_research_metrics(_token="t")
    assert err.value.status_code == 503


# ── Studio decisions ─────────────────────────────────────────────────────────


def _decide(db, decision="approved"):
    from api import studio_routes
    from services.override_service import ApprovalDecision

    with patch.object(studio_routes, "_get_supabase", return_value=db):
        return studio_routes.decide_override(
            "ov1", ApprovalDecision(decision=decision), user={"sub": "admin"}
        )


def _pending_override():
    return {
        "id": "ov1",
        "promotion_status": "pending",
        "submission_id": "s1",
        "field_name": "region",
        "new_value": "Barolo",
        "actor_id": "a1",
    }


def test_an_approval_that_could_not_be_applied_stays_pending():
    db = FakeDb(override_events=[_pending_override()])  # its submission is gone
    with pytest.raises(HTTPException) as err:
        _decide(db)
    assert err.value.status_code == 503
    assert db.rows["override_events"][0]["promotion_status"] == "pending"


def test_the_second_of_two_reviewers_is_told_it_was_already_decided():
    db = FakeDb(
        override_events=[_pending_override()],
        master_wine_library_submissions=[{"id": "s1", "field_confidence": {}}],
    )
    row = db.rows["override_events"][0]
    read = FakeQuery.maybe_single

    def other_reviewer_wins(query):
        result = read(query)
        execute = query.execute

        def then_decided():
            answer = execute()
            answer.data = dict(answer.data)
            row["promotion_status"] = "rejected"
            return answer

        query.execute = then_decided
        return result

    with patch.object(FakeQuery, "maybe_single", other_reviewer_wins):
        with pytest.raises(HTTPException) as err:
            _decide(db)
    assert err.value.status_code == 409
    assert row["promotion_status"] == "rejected"
    assert db.rows["master_wine_library_submissions"][0]["field_confidence"] == {}


def test_revoking_someone_who_is_not_a_contributor_is_not_reported_as_done():
    from api import studio_routes

    with patch.object(studio_routes, "_get_supabase", return_value=FakeDb()):
        with pytest.raises(HTTPException) as err:
            studio_routes.revoke_contributor("nobody", user={"sub": "admin"})
    assert err.value.status_code == 404


def test_the_queue_names_a_wine_the_menu_scan_filed():
    from api.studio_routes import _hydrate_queue_rows

    db = FakeDb(
        master_wine_library_submissions=[{"id": "s1", "payload": {"wine_name": "Gavi"}}]
    )
    assert _hydrate_queue_rows(db, [{"submission_id": "s1"}])[0]["wine_name"] == "Gavi"


# ── Menu extraction ──────────────────────────────────────────────────────────


@pytest.mark.parametrize("saves", [True, False])
def test_wines_that_were_read_but_not_saved_are_named(saves):
    from api import onboarding_routes as routes

    wines = [{"wine_name": "Gavi", "completeness_score": 0.9}]
    result = SimpleNamespace(
        wines=wines,
        total_wines=1,
        total_cost_usd=0.01,
        scan_session_id="scan",
        pages_processed=1,
        needs_review_count=0,
        page_errors=[],
    )
    db = FakeDb(broken=[] if saves else [("master_wine_library_submissions", "insert")])
    extractor = SimpleNamespace(extract_menu=AsyncMock(return_value=result))
    enrich = MagicMock()
    enrich.delay.side_effect = RuntimeError("broker down")
    with patch.object(routes, "get_supabase_client", return_value=db), patch.object(
        routes, "get_claude_vision_extractor", return_value=extractor
    ), patch.object(routes, "haiku_enrich_task", enrich):
        answer = asyncio.run(
            routes.extract_menu_scan(
                routes.MenuScanRequest(restaurant_id="house", images=["x"]),
                caller={"kind": "admin"},
            )
        )
    if saves:  # a broker outage costs the enrichment, never the "saved" answer
        assert answer["unsaved_wines"] == []
        assert wines[0]["submission_id"]
    else:
        assert answer.status_code == 207
        assert b'"unsaved_wines":["Gavi"]' in answer.body
        assert "submission_id" not in wines[0]


# ── Critic scores and web checks ─────────────────────────────────────────────


@pytest.mark.parametrize("searches_left,stamped", [(0, False), (2, False), (99, True)])
def test_scores_are_marked_fresh_only_after_a_whole_lookup(searches_left, stamped):
    from jobs import score_tasks

    left = [searches_left]

    def reserve(*_a):
        left[0] -= 1
        return left[0] >= 0

    db = FakeDb(master_wine_library=[{"id": "w1", "name": "Barolo"}])
    with patch.object(score_tasks, "_get_supabase_client", return_value=db), patch(
        "jobs.web_verify_tasks.check_and_reserve_search_budget", reserve
    ), patch(
        "services.serper_client.serper_search", AsyncMock(return_value=[])
    ), patch.object(
        score_tasks, "get_spend_logger"
    ):
        asyncio.run(score_tasks._score_async("w1"))
    wine = db.rows["master_wine_library"][0]
    assert ("scores_last_updated_at" in wine) is stamped
    assert ("critic_scores" in wine) is (searches_left > 0)


def test_a_wine_missing_from_the_library_is_not_retried_as_a_crash():
    from jobs import score_tasks

    with patch.object(score_tasks, "_get_supabase_client", return_value=FakeDb()):
        assert asyncio.run(score_tasks._score_async("w1")) is None


def test_the_nightly_sweep_sees_the_whole_library():
    from jobs import score_tasks

    db = FakeDb(master_wine_library=[{"id": i} for i in range(1500)])
    with patch.object(
        score_tasks, "_get_supabase_client", return_value=db
    ), patch.object(score_tasks, "score_lookup_task"):
        assert score_tasks.rescore_stale_wines_task()["queued"] == 1500


@pytest.mark.parametrize("budget", [True, False])
def test_a_wine_without_web_results_is_still_checked_against_the_rules(budget):
    from jobs import web_verify_tasks as tasks

    db = FakeDb(
        master_wine_library_submissions=[
            {"id": "s1", "payload": {"wine_name": "Gavi"}, "restaurant_id": "house"}
        ]
    )
    with patch.object(tasks, "_get_supabase_client", return_value=db), patch.object(
        tasks, "outside_lookup_allowed", return_value=(True, "")
    ), patch.object(
        tasks, "check_and_reserve_search_budget", return_value=budget
    ), patch(
        "services.serper_client.serper_search", AsyncMock(return_value=[])
    ), patch.object(
        tasks, "get_spend_logger"
    ), patch.object(
        tasks, "_queue_ontology"
    ) as rules:
        asyncio.run(tasks._verify_async("s1"))
    rules.assert_called_once_with("s1")


# ── Self-evolution ───────────────────────────────────────────────────────────


@pytest.fixture
def evolution():
    service = Path("self-evolution") / "main.py"
    path = next(
        p / service for p in Path(__file__).resolve().parents if (p / service).exists()
    )
    spec = importlib.util.spec_from_file_location("self_evolution_under_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_a_prompt_average_moves_toward_new_calls_instead_of_halving(evolution):
    row = {
        "id": 1,
        "agent_name": "a",
        "prompt_name": "p",
        "version": 1,
        "total_uses": 0,
        "total_successes": 0,
        "total_failures": 0,
    }
    db = FakeDb(prompt_versions=[row])
    with patch.object(evolution, "get_supabase", return_value=db):
        for tokens in (100, 200, 300):
            asyncio.run(
                evolution.record_prompt_usage(
                    evolution.PromptUsageRequest(
                        agent_name="a", prompt_name="p", tokens_used=tokens
                    )
                )
            )
    assert row["avg_tokens_used"] == 200


def test_an_agent_with_no_predictions_has_no_accuracy(evolution):
    with patch.object(evolution, "get_supabase", return_value=FakeDb()):
        answer = asyncio.run(evolution.get_agent_analytics("a"))
    assert answer["prediction_count"] == 0
    assert answer["avg_prediction_accuracy"] is None
    assert answer["avg_improvement_signal"] is None


def test_an_unknown_prediction_is_404(evolution):
    with patch.object(evolution, "get_supabase", return_value=FakeDb()):
        with pytest.raises(HTTPException) as err:
            asyncio.run(
                evolution.record_prediction_outcome(
                    evolution.PredictionOutcomeRequest(
                        prediction_id="x", actual_value={"value": 1}
                    )
                )
            )
    assert err.value.status_code == 404
