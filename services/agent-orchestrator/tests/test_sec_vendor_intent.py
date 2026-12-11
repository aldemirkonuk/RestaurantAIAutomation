"""Regression tests for AI-02: keyword intent must not confirm on a refusal,
and no price is read from free text. Written to fail against the pre-fix tree."""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest


@pytest.mark.parametrize(
    "text",
    [
        "we cannot confirm this order",
        "unfortunately unable to accept your order at that price",
        "we can't confirm the quantity",
        "sorry, we will not be able to honour this",
        "we don't agree to the deal",
    ],
)
def test_vendor_email_refusals_are_never_read_as_confirmation(text):
    from agents.procurement_agent import ProcurementAgent

    assert ProcurementAgent._classify_vendor_email_intent(text) == "rejection"


@pytest.mark.parametrize(
    "text",
    [
        "we decline this order",
        "I have to decline, sorry",
        "Declined: the vendor cannot take the order",
        "we are declining the request",
    ],
)
def test_vendor_email_decline_phrasings_are_rejections(text):
    from agents.procurement_agent import ProcurementAgent

    assert ProcurementAgent._classify_vendor_email_intent(text) == "rejection"


@pytest.mark.parametrize(
    "text",
    [
        "that wine is not available",
        "this vintage is no longer available",
        "the item isn't available this month",
        "currently not in stock",
        "the case is not available until March",
    ],
)
def test_vendor_email_not_available_phrasings_are_unavailable(text):
    from agents.procurement_agent import ProcurementAgent

    assert ProcurementAgent._classify_vendor_email_intent(text) == "unavailable"


@pytest.mark.parametrize(
    "text",
    [
        "order confirmed for the Barolo but we decline the Chianti",
        "we confirm the Barolo, the Chianti is not available",
        "agreed on the price, however the second case is out of stock",
        "confirmed. Sorry, the Chianti is sold out",
    ],
)
def test_vendor_email_mixed_confirm_and_refusal_never_confirms(text):
    from agents.procurement_agent import ProcurementAgent

    assert ProcurementAgent._classify_vendor_email_intent(text) != "confirmed"


@pytest.mark.parametrize(
    "text", ["order confirmed, thank you", "we accept the offer", "agreed"]
)
def test_vendor_email_plain_confirmation_still_confirms(text):
    from agents.procurement_agent import ProcurementAgent

    assert ProcurementAgent._classify_vendor_email_intent(text) == "confirmed"


async def test_vendor_email_response_never_takes_a_price_from_free_text():
    from agents.procurement_agent import ProcurementAgent

    agent = ProcurementAgent.__new__(ProcurementAgent)
    agent.logger = MagicMock()
    agent._handle_intent_response = AsyncMock()
    await agent._handle_vendor_email_response(
        {
            "payload": {
                "order_id": "o-1",
                "subject": "Quote",
                "body": "price is $1.00 per bottle",
            }
        }
    )
    sent = agent._handle_intent_response.await_args.args[0]["payload"]
    assert sent["parsed_price"] is None
