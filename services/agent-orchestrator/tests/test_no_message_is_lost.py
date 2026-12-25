"""Messages that used to be acknowledged and then vanish."""

import asyncio
import json
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from agents import provider_communication_agent as pca
from agents.buffer_manager import BufferManagerAgent, BufferWindow
from agents.notification_agent import NotificationAgent
from agents.provider_communication_agent import ProviderCommunicationAgent
from agents.provider_conversation_agent import ProviderConversationAgent
from core.base_agent import BaseAgent
from core.message_bus import MessageBus


class _Keys:
    """idempotency_keys: message_id is the primary key."""

    def __init__(self):
        self.rows = {}

    def table(self, name):
        if name != "idempotency_keys":
            return MagicMock()
        return _Query(self.rows)


class _Query:
    def __init__(self, rows):
        self.rows, self.op, self.row, self.key = rows, "select", None, None

    def select(self, *_):
        return self

    def insert(self, row):
        self.op, self.row = "insert", row
        return self

    def delete(self):
        self.op = "delete"
        return self

    def eq(self, column, value):
        assert column == "message_id"
        self.key = value
        return self

    def execute(self):
        if self.op == "insert":
            assert self.row["message_id"] not in self.rows, "duplicate primary key"
            self.rows[self.row["message_id"]] = self.row
            return SimpleNamespace(data=[self.row])
        if self.op == "delete":
            self.rows.pop(self.key, None)
            return SimpleNamespace(data=[])
        return SimpleNamespace(
            data=[self.rows[self.key]] if self.key in self.rows else []
        )


class _Agent(BaseAgent):
    async def initialize(self):
        pass

    def get_subscribed_routing_keys(self):
        return []

    async def process_message(self, message):
        self.seen = getattr(self, "seen", []) + [message]
        if message.get("raise"):
            raise RuntimeError("down")
        await asyncio.sleep(message.get("sleep", 0))
        await self.publish("x", "y", {"n": message.get("n")})


def _agent(name="a", keys=None, **config):
    bus = MagicMock()
    bus.publish = AsyncMock(return_value=True)
    return _Agent(
        name,
        bus,
        SimpleNamespace(supabase=keys or _Keys()),
        {"retry_delay_seconds": 0, **config},
    )


# --- one event, several subscribers ----------------------------------------


async def test_a_second_agent_still_gets_an_event_the_first_one_handled():
    keys = _Keys()
    first, second = _agent("notification", keys), _agent("procurement", keys)
    event = {"event_id": "evt-1"}

    for agent in (first, second, first, second):
        await agent._process_with_retry(event)

    assert len(first.seen) == 1
    assert len(second.seen) == 1


async def test_the_bus_dedupes_per_queue_not_per_event():
    bus = MessageBus("amqp://unused")
    handlers = {}

    def queue(name):
        async def consume(handler, **_):
            handlers[name] = handler
            return f"tag-{name}"

        return SimpleNamespace(consume=consume, name=name)

    bus.queues = {"q.a": queue("q.a"), "q.b": queue("q.b")}
    got = {"q.a": [], "q.b": []}

    def delivery():
        message = MagicMock()
        message.exchange, message.routing_key = "stock.events", "stock.state.changed"
        message.headers = {"x-idempotency-key": "same-event"}
        message.body = json.dumps({"payload": {"n": 1}}).encode()
        message.timestamp = None
        message.ack, message.reject = AsyncMock(), AsyncMock()
        message.process.return_value.__aenter__ = AsyncMock()
        message.process.return_value.__aexit__ = AsyncMock(return_value=False)
        return message

    for name in list(bus.queues):
        await bus.consume(name, _collector(got[name]))
    for name in ("q.a", "q.b", "q.a", "q.b"):
        await handlers[name](delivery())

    assert len(got["q.a"]) == 1
    assert len(got["q.b"]) == 1


def _collector(sink):
    async def callback(body):
        sink.append(body)

    return callback


# --- circuit breaker --------------------------------------------------------


async def test_a_message_met_by_an_open_breaker_is_dead_lettered():
    agent = _agent(circuit_breaker_failure_threshold=1, max_retries=2)
    agent._send_to_dlq = AsyncMock()

    await agent._process_with_retry({"event_id": "1", "raise": True})
    agent._send_to_dlq.reset_mock()
    await agent._process_with_retry({"event_id": "2"})

    assert [m["event_id"] for m in agent.seen] == ["1"]
    agent._send_to_dlq.assert_awaited_once()
    assert agent._send_to_dlq.await_args.kwargs["message"]["event_id"] == "2"


# --- correlation id ---------------------------------------------------------


async def test_concurrent_messages_keep_their_own_correlation_id():
    agent = _agent()
    await asyncio.gather(
        agent._process_with_retry({"n": 1, "correlation_id": "one", "sleep": 0.02}),
        agent._process_with_retry({"n": 2, "correlation_id": "two"}),
    )
    sent = {
        c.kwargs["message_body"]["n"]: c.kwargs["correlation_id"]
        for c in agent.message_bus.publish.await_args_list
    }
    assert sent == {1: "one", 2: "two"}


# --- buffer manager ---------------------------------------------------------


def _buffers(row, publish=None):
    database = MagicMock()
    failed = isinstance(row, Exception)
    database.get_inventory_item = AsyncMock(
        side_effect=row if failed else None, return_value=None if failed else row
    )
    agent = BufferManagerAgent("buffer_manager", MagicMock(), database, {})
    agent.publish = publish or AsyncMock(return_value=True)
    return agent


def _window(sold):
    window = BufferWindow("inv-1", 30)
    window.add_sale(sold, datetime.utcnow(), {})
    return window


def _keys_published(agent):
    return [c.kwargs["routing_key"] for c in agent.publish.await_args_list]


ROW = {"stock_live": 10, "threshold_min": 1, "wine_name": "W", "restaurant_id": "r"}


async def test_a_sale_landing_during_evaluation_is_not_deleted_with_the_window():
    agent = _buffers(None)

    async def slow_read(*_, **__):
        await agent._handle_sale_event(
            {"payload": {"inventory_id": "inv-1", "quantity": 2}}
        )
        return ROW

    agent.database.get_inventory_item = slow_read
    agent.active_buffers["inv-1"] = _window(3)

    await agent._emergency_flush()

    assert (
        agent.publish.await_args.kwargs["message_body"]["payload"]["stock_after"] == 7
    )
    assert agent.active_buffers["inv-1"].total_sold == 2


@pytest.mark.parametrize("broken", ["read", "publish"])
async def test_a_window_that_could_not_be_evaluated_keeps_its_sales(broken):
    agent = _buffers(
        RuntimeError("db down") if broken == "read" else ROW,
        AsyncMock(return_value=broken != "publish"),
    )
    agent.active_buffers["inv-1"] = _window(3)

    await agent._emergency_flush()
    assert agent.active_buffers["inv-1"].total_sold == 3

    agent.database.get_inventory_item = AsyncMock(return_value=ROW)
    agent.publish = AsyncMock(return_value=True)
    await agent._emergency_flush()
    assert (
        agent.publish.await_args.kwargs["message_body"]["payload"]["stock_after"] == 7
    )
    assert agent.active_buffers == {}


async def test_a_flush_cancelled_mid_window_keeps_its_sales_and_newer_ones():
    agent = _buffers(None)
    reading = asyncio.Event()

    async def stuck_read(*_, **__):
        reading.set()
        await asyncio.Event().wait()

    agent.database.get_inventory_item = stuck_read
    agent.active_buffers["inv-1"] = _window(3)
    flush = asyncio.create_task(agent._emergency_flush())
    await reading.wait()
    await agent._handle_sale_event(
        {"payload": {"inventory_id": "inv-1", "quantity": 2}}
    )
    flush.cancel()
    with pytest.raises(asyncio.CancelledError):
        await flush

    assert agent.active_buffers["inv-1"].total_sold == 5


async def test_a_flush_cancelled_after_the_handover_does_not_count_twice():
    async def publish(**kwargs):
        if kwargs["routing_key"] == "stock.threshold.breached":
            raise asyncio.CancelledError()
        return True

    agent = _buffers({**ROW, "threshold_min": 9}, AsyncMock(side_effect=publish))
    agent.active_buffers["inv-1"] = _window(3)
    with pytest.raises(asyncio.CancelledError):
        await agent._emergency_flush()

    assert _keys_published(agent) == ["stock.evaluated", "stock.threshold.breached"]
    assert agent.active_buffers == {}


def _probe(agent, **answer):
    query = agent.database.supabase.table.return_value.select.return_value
    query.eq.return_value.limit.return_value.execute = MagicMock(**answer)


async def test_a_window_whose_item_is_gone_is_set_aside_after_three_tries():
    agent = _buffers(None)
    _probe(agent, return_value=SimpleNamespace(data=[]))
    agent.logger = MagicMock()
    agent.active_buffers["inv-1"] = _window(3)

    for _ in range(2):
        await agent._emergency_flush()
        assert agent.active_buffers["inv-1"].total_sold == 3
    agent.logger.error.assert_not_called()

    await agent._emergency_flush()
    await agent._emergency_flush()
    assert agent.active_buffers == {}
    agent.logger.error.assert_called_once()
    insert = agent.database.supabase.table.return_value.insert
    insert.assert_called_once()
    kept = insert.call_args.args[0]
    assert kept["retry_count"] == 3
    assert [s["quantity"] for s in kept["message"]["sales"]] == [3]
    json.dumps(kept)


@pytest.mark.parametrize(
    "answer",
    [
        {"side_effect": RuntimeError("db down")},
        {"return_value": SimpleNamespace(data=[{"id": "inv-1"}])},
    ],
)
async def test_a_window_is_never_set_aside_for_a_row_that_only_failed_to_read(answer):
    agent = _buffers(None)
    _probe(agent, **answer)
    agent.active_buffers["inv-1"] = _window(3)
    for _ in range(5):
        await agent._emergency_flush()
    assert agent.active_buffers["inv-1"].total_sold == 3


@pytest.mark.parametrize(
    "row",
    [
        {**ROW, "sales_velocity_7d": None, "in_transit_quantity": None},
        RuntimeError("db down"),
    ],
)
async def test_a_manual_count_below_par_alerts_without_sales_history(row):
    agent = _buffers(row)
    await agent._handle_manual_override(
        {
            "payload": {
                "inventory_id": "inv-1",
                "restaurant_id": "r",
                "new_stock_live": 0,
                "old_stock_live": 4,
                "threshold_min": 3,
            }
        }
    )
    assert _keys_published(agent) == ["stock.threshold.breached"]


# --- the order's vendor letter ----------------------------------------------

ORDER = {"order_id": "o-1", "restaurant_id": "r", "provider_id": "p"}


class _Lock:
    def __init__(self):
        self.held = set()

    async def set(self, key, *_, **__):
        if key in self.held:
            return None
        self.held.add(key)
        return True

    async def delete(self, key):
        self.held.discard(key)


def _drafter(draft):
    agent = ProviderCommunicationAgent(
        message_bus=MagicMock(),
        database=SimpleNamespace(supabase=_Keys()),
        redis_client=_Lock(),
    )
    agent._draft_order_letter = draft
    agent._send_to_dlq = AsyncMock()
    return agent


@pytest.mark.parametrize("failure", [RuntimeError("db"), asyncio.CancelledError()])
async def test_a_failed_draft_is_drafted_again_on_retry(failure):
    draft = AsyncMock(side_effect=[failure, None])
    agent = _drafter(draft)
    message = {"routing_key": "procurement.order.created", "payload": ORDER}

    with pytest.raises(type(failure)):
        await agent.process_message(message)
    await agent.process_message(message)
    await agent.process_message(message)

    assert draft.await_count == 2


async def test_the_bus_copy_drafts_when_the_http_trigger_fails():
    async def draft(payload):
        calls.append(1)
        await asyncio.sleep(0.01)
        if len(calls) == 1:
            raise RuntimeError("db")

    calls = []
    agent = _drafter(draft)
    with patch.object(pca, "DRAFT_LOCK_POLL_SECONDS", 0.01):
        http, bus = await asyncio.gather(
            agent._handle_order_created(ORDER),
            agent.process_message(
                {"routing_key": "procurement.order.created", "payload": ORDER}
            ),
            return_exceptions=True,
        )
    assert isinstance(http, RuntimeError) and bus is None
    assert len(calls) == 2


# --- a notification that reached nobody --------------------------------------


async def _notify(manager, sms=None):
    with patch("agents.notification_agent.get_settings", return_value=MagicMock()):
        agent = NotificationAgent(
            "notification_agent", MagicMock(), MagicMock(), {"mock_mode": True}
        )
    agent._check_idempotency = AsyncMock(return_value=False)
    agent._mark_processed = AsyncMock()
    agent._track_notification_delivery = AsyncMock(return_value="d-1")
    agent._mark_delivery_sent = AsyncMock()
    agent._mark_delivery_failed = AsyncMock()
    lookup = agent.database.supabase.table.return_value.select.return_value
    lookup.eq.return_value.single.return_value.execute.return_value.data = {
        "users": manager
    }
    agent._get_notification_preferences = AsyncMock(return_value={})
    agent._select_channels = AsyncMock(return_value=["sms"])
    agent.sms_client = MagicMock(send_sms=AsyncMock(return_value=sms))
    await agent.process_message(
        {
            "routing_key": "stock.threshold.breached",
            "event_id": "e-1",
            "payload": {"restaurant_id": "r", "wine_name": "W"},
        }
    )
    return agent


@pytest.mark.parametrize(
    "manager,sms",
    [
        (None, None),
        ({"id": "m"}, None),
        ({"id": "m", "phone": "+1"}, {"success": False, "error": "rejected"}),
    ],
)
async def test_a_notification_nobody_got_is_recorded_as_failed(manager, sms):
    agent = await _notify(manager, sms)
    agent._mark_delivery_sent.assert_not_awaited()
    agent._mark_delivery_failed.assert_awaited_once()
    assert agent._mark_processed.await_args.kwargs["result"]["status"] == "failed"


async def test_a_notification_that_landed_is_recorded_as_sent():
    agent = await _notify({"id": "m", "phone": "+1"}, {"success": True})
    agent._mark_delivery_sent.assert_awaited_once()
    agent._mark_delivery_failed.assert_not_awaited()


# --- provider conversation ----------------------------------------------------


def _conversation():
    agent = ProviderConversationAgent.__new__(ProviderConversationAgent)
    agent.logger = MagicMock()
    agent._generate_embedding = AsyncMock(return_value=[0.0])
    agent.database = MagicMock()
    return agent


async def test_memory_search_names_the_house_the_function_requires():
    agent = _conversation()
    await agent._search_conversation_memory("p", "q", restaurant_id="r")
    args = agent.database.supabase.rpc.call_args[0][1]
    assert args["match_restaurant_id"] == "r"


async def test_the_memory_fallback_keeps_the_house_and_the_sensitive_limit():
    agent = _conversation()
    agent.database.supabase.rpc.side_effect = RuntimeError("down")
    filters = []

    class Q:
        def __getattr__(self, name):
            def step(*args, **_):
                if name == "eq":
                    filters.append(args)
                return SimpleNamespace(data=[]) if name == "execute" else self

            return step

    agent.database.supabase.table.return_value = Q()
    await agent._search_conversation_memory("p", "q", restaurant_id="r")
    assert ("restaurant_id", "r") in filters
    assert ("sensitive", False) in filters


@pytest.mark.parametrize("channel", ["sms", "whatsapp"])
async def test_a_channel_with_no_transport_is_not_reported_as_sent(channel):
    result = await _conversation()._send_message("p", "hi", channel, {"name": "V"})
    assert result["success"] is False
    assert ProviderConversationAgent._is_definite_send_refusal(result) is True
