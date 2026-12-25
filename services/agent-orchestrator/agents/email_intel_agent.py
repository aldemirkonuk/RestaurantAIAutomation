"""
Email Intelligence Agent — Phase 24
=====================================
Inbox triage brain that classifies every inbound Gmail as OPERATIONAL / PROMO / NOISE
using Gemini Flash, extracts deal details from PROMO emails using Claude Haiku,
computes urgency scores (D-16), links to calendar events (D-17), queries cross-vendor
prices (D-18), and accumulates items in Redis digest keys.

Architecture (D-01):
- Subscribes to email.events / email.inbound.received (the key producers actually emit)
- OPERATIONAL → in-app notice, plus invoice matching when the letter reads as one
- PROMO       → Haiku extract + urgency + calendar + price + vendor_promotions INSERT + Redis digest
- NOISE       → silent discard
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from config.settings import Settings
from agents.email_parsing_agent import like_exactly, sender_address, sender_unconfirmed
from core.base_agent import BaseAgent
from core.notifications import notify_restaurant
from models.email_intel import EmailClassification, PromoDetails
from services.model_clients import (
    get_anthropic_client,
    get_gemini_client,
    get_haiku_client,
    get_haiku_semaphore,
)

logger = logging.getLogger(__name__)

WINE_EVENT_TYPES = ["tasting", "tasting_event", "high_volume_expected"]

# Taxonomy v2. The v1 three-line definition put every measured classification
# error in one place: NOISE. Its list ("newsletters, surveys, automated receipts,
# marketing with no specific offer") omitted most of what actually arrives —
# office closures, event invitations, greetings, recruitment, range marketing —
# so those fell through to OPERATIONAL or PROMO. Stating the tests as a
# stop-at-first-match order and making NOISE the explicit default took
# gemini-3.5-flash-lite from 92.3% to 100% on the tuned fixture and 80% to 100%
# on a held-out set written afterwards (54/54 combined).
#
# Module-level so scripts/eval_email_classification.py measures the SAME string
# production sends — an eval with its own copy of the prompt silently stops
# testing the thing that ships. Keep the `{subject}` / `{body}` placeholders.
CLASSIFICATION_PROMPT = (
    "You are an email classifier for a fine-dining restaurant beverage procurement system.\n"
    "Classify this vendor email as OPERATIONAL, PROMO, or NOISE. Apply these tests in "
    "order and stop at the first match.\n\n"
    "1. OPERATIONAL - the email concerns a SPECIFIC transaction or this account's state: "
    "an order, delivery, invoice, credit note, payment, statement, quote, stock shortage "
    "or substitution on an order, or a change to this account's terms or contacts. A "
    "discount already applied to a named order is still OPERATIONAL.\n"
    "2. PROMO - not the above, and the email makes a CONCRETE commercial offer the reader "
    "could act on: a discount, a deal, a limited-time or limited-quantity allocation, a "
    "price special, or an incentive with a stated deadline, price, or quantity limit. A "
    "general price increase with no offer is OPERATIONAL, not PROMO.\n"
    "3. NOISE - everything else. This is the default and it is broad: newsletters, blog "
    "and content pushes, surveys and prize draws, event and tasting invitations (with or "
    "without a fee), trade-show announcements, office-closure and holiday notices, "
    "seasonal greetings, recruitment notices, and product-range marketing that names no "
    "price, discount, deadline, or quantity. Automated acknowledgements that reference no "
    "specific order are NOISE.\n\n"
    "Subject: {subject}\n\nBody:\n{body}\n\n"
    'Respond ONLY with valid JSON: {{"category": "...", "confidence": 0.0-1.0, '
    '"reasoning": "...", "provider_name": "...", "urgency": "low|medium|high"}}'
)
STALE_EMAIL_HOURS = (
    18  # per premortem R-06: skip digest accumulation for emails older than this
)


class EmailIntelAgent(BaseAgent):
    """
    Email intelligence triage agent.

    Subscribes to email.inbound.received and classifies every inbound message
    as OPERATIONAL, PROMO, or NOISE using Gemini Flash, then routes accordingly.
    """

    def __init__(
        self,
        message_bus,
        database,
        config: Optional[Dict[str, Any]] = None,
        redis_client=None,
        agent_name: str = "email_intel_agent",
    ):
        # agent_name and config exist to satisfy the orchestrator's factory, which
        # builds EVERY agent as (agent_name, message_bus, database, config) — see
        # AgentOrchestrator._create_lazy_proxies. Registering this agent was the
        # documented fix for the dead inbound pipeline, but instantiation still
        # raised TypeError, so it never subscribed.
        super().__init__(
            agent_name=agent_name,
            message_bus=message_bus,
            database=database,
            config=config or {},
        )
        self._redis_client = redis_client
        # Created in initialize() — MUST be inside a running event loop
        self.haiku_semaphore: Optional[Any] = None
        self._settings: Optional[Settings] = None

    @property
    def redis(self):
        """Explicit client if injected (tests), else the one DatabaseClient owns."""
        return self._redis_client or getattr(self.database, "redis", None)

    @property
    def settings(self) -> Settings:
        if self._settings is None:
            self._settings = Settings()
        return self._settings

    def get_subscribed_routing_keys(self) -> List[Tuple[str, str]]:
        """
        Subscribe to email.inbound.received — the key that actually has publishers.

        This used to be email.inbound.raw, which NOTHING publishes: the three real
        producers (the provider-agnostic inbound webhook, the Gmail bridge, and the
        communications controller) all emit email.inbound.received. So this agent
        sat on a dead queue and no inbound email was ever classified, independently
        of whether it was registered.

        Nothing here publishes to it: the gateway bridge files every message on
        this key, so a copy sent back would be filed as a second letter.
        """
        return [("email.events", "email.inbound.received")]

    async def initialize(self) -> None:
        # Create haiku_semaphore inside running event loop (AI-SPEC §3 pitfall 4)
        self.haiku_semaphore = get_haiku_semaphore()
        self.logger.info(
            "EmailIntelAgent initialized — listening on email.inbound.received"
        )

    # =========================================================================
    # MESSAGE ENTRY POINT
    # =========================================================================

    async def process_message(self, message: Dict[str, Any]) -> None:
        """Main entry point. Receives full message dict from BaseAgent queue."""
        payload = message

        # The dedicated-domain door sends no Gmail id. Its Message-ID is the
        # sender's own and one letter can go to two houses, so the house is in
        # that key. With neither id there is nothing to compare: never fall back
        # to one shared key, which would drop every later letter.
        if payload.get("gmail_message_id"):
            idempotency_key = f"email_intel:{payload['gmail_message_id']}"
        elif payload.get("message_id_header"):
            idempotency_key = (
                f"email_intel:{payload.get('restaurant_id') or ''}:"
                f"{payload['message_id_header']}"
            )
        else:
            idempotency_key = ""

        if idempotency_key and await self._check_idempotency(idempotency_key):
            self.logger.debug(f"Skipping duplicate email: {idempotency_key}")
            return

        # Outbound SENT emails: link only, no classification (D-01)
        if payload.get("direction") == "outbound":
            await self._link_sent_email(payload)
            await self._mark_processed(idempotency_key, {"status": "linked_outbound"})
            return

        try:
            await self._triage_inbound(payload)
            await self._mark_processed(idempotency_key, {"status": "ok"})
        except Exception as e:
            self.logger.error(f"EmailIntelAgent processing failed: {e}")
            await self._send_to_dlq(
                message=payload,
                error=str(e),
                retry_count=0,
                original_exchange="email.events",
                original_routing_key="email.inbound.received",
            )
            raise

    # =========================================================================
    # TRIAGE: CLASSIFY → ROUTE
    # =========================================================================

    async def _triage_inbound(self, payload: Dict[str, Any]) -> None:
        email_body = (payload.get("body") or payload.get("snippet") or "")[:8192]
        email_subject = payload.get("subject", "")[:500]
        restaurant_id = payload.get("restaurant_id", "")
        received_at_str = payload.get("received_at") or payload.get("internalDate")

        classification = await self._classify_email(
            email_subject, email_body, restaurant_id=restaurant_id or None
        )

        await self.log_decision(
            decision_type="email_classification",
            inputs={"subject": email_subject, "body_preview": email_body[:200]},
            output={
                "category": classification.category,
                "confidence": classification.confidence,
            },
            reasoning=classification.reasoning,
            confidence=classification.confidence,
            restaurant_id=restaurant_id or None,
        )

        if classification.category == "NOISE":
            # Silent discard per D-03
            self.logger.debug(f"NOISE email discarded: {email_subject[:80]}")
            return

        # PROVINT-04: unknown sender (informational). Publishers send `from`.
        sender_email = sender_address(payload.get("from"))
        if (
            sender_email
            and restaurant_id
            and not sender_unconfirmed(
                payload.get("ingress_authentication_results"), sender_email
            )
            and await self._detect_unknown_sender(restaurant_id, sender_email)
        ):
            await self._notify_unknown_sender(restaurant_id, sender_email, payload)

        if classification.category == "OPERATIONAL":
            await self._notify(
                restaurant_id=restaurant_id,
                notification_type="email_classified_operational",
                title=f"New message from {classification.provider_name or 'vendor'}",
                message=f"OPERATIONAL: {email_subject[:80]}",
                priority="high",
                action_url="/providers",
            )
            # D-32-15: Invoice signal detected → trigger invoice match pipeline
            _invoice_keywords = (
                "invoice",
                "inv #",
                "inv-",
                "payment request",
                "bill ",
                "amount due",
            )
            _body_lower = email_body.lower()
            _subj_lower = email_subject.lower()
            if any(kw in _subj_lower or kw in _body_lower for kw in _invoice_keywords):
                await self.publish(
                    "provider.events",
                    "provider.invoice.received",
                    {
                        "restaurant_id": restaurant_id,
                        "provider_id": payload.get("provider_id", ""),
                        "provider_name": classification.provider_name or "",
                        "email_body": email_body,
                        "gmail_thread_id": payload.get("gmail_thread_id", ""),
                    },
                )

        elif classification.category == "PROMO":
            # Check email age — skip digest accumulation for stale emails (premortem R-06)
            is_stale = self._is_stale(received_at_str)
            await self._handle_promo(payload, classification, restaurant_id, is_stale)

    # =========================================================================
    # GEMINI FLASH CLASSIFICATION
    # =========================================================================

    async def _classify_email(
        self, subject: str, body: str, restaurant_id: Optional[str] = None
    ) -> EmailClassification:
        from google.genai import types as genai_types

        gemini = get_gemini_client()
        prompt = CLASSIFICATION_PROMPT.format(subject=subject, body=body)
        _t0 = time.perf_counter()
        response = gemini.models.generate_content(  # spend logged below (P1)
            model=self.settings.gemini_model,
            contents=prompt,
            config=genai_types.GenerateContentConfig(
                response_mime_type="application/json",
                safety_settings=[
                    genai_types.SafetySetting(
                        category="HARM_CATEGORY_DANGEROUS_CONTENT",
                        threshold="BLOCK_ONLY_HIGH",
                    ),
                    genai_types.SafetySetting(
                        category="HARM_CATEGORY_HARASSMENT",
                        threshold="BLOCK_ONLY_HIGH",
                    ),
                    genai_types.SafetySetting(
                        category="HARM_CATEGORY_HATE_SPEECH",
                        threshold="BLOCK_ONLY_HIGH",
                    ),
                    genai_types.SafetySetting(
                        category="HARM_CATEGORY_SEXUALLY_EXPLICIT",
                        threshold="BLOCK_ONLY_HIGH",
                    ),
                ],
            ),
        )
        _elapsed_ms = int((time.perf_counter() - _t0) * 1000)

        # OD-75: the parse decides the outcome, so the emit sits in a `finally`
        # BELOW it. json.loads here raises into the caller, which is exactly why
        # the emit cannot simply move down: the spend row is owed whether or not
        # the model returned JSON. `finally` writes it once on both paths.
        _outcome = "partial"  # call returned, output not usable — until proven
        try:
            raw = response.text or "{}"
            data = json.loads(raw)
            primary = EmailClassification(**data)
            _outcome = "success"
        finally:
            # P1: previously an unlogged model call (dark site)
            try:
                from services.spend_logger import (
                    estimate_llm_cost,
                    get_spend_logger,
                    usage_tokens,
                )

                _in, _out = usage_tokens(response)  # _out includes thinking tokens
                get_spend_logger().log(
                    provider="google",
                    model=self.settings.gemini_model,
                    input_tokens=_in,
                    output_tokens=_out,
                    cost_usd=estimate_llm_cost(self.settings.gemini_model, _in, _out),
                    restaurant_id=restaurant_id or None,
                    agent=self.agent_name,
                    task_type="email_classification",
                    choice=f"classification:{_outcome}",
                    outcome=_outcome,
                    duration_ms=_elapsed_ms,
                    correlation_id=getattr(self, "_current_correlation_id", None),
                    context={
                        "outcome_basis": "parse_v1",
                        "parse_failed": _outcome != "success",
                    },
                )
            except Exception:
                pass

        # Escalate only the genuinely uncertain minority. On the 54-case eval the
        # primary model was 54/54 and never dropped below the threshold, so this
        # is insurance rather than a cost centre — measured escalation rate 0%.
        # Sonnet is ~10x the primary's per-token price, which is exactly why the
        # gate is a floor and not a "when in doubt" default.
        if primary.confidence >= self.settings.email_intel_escalation_threshold:
            return primary

        escalated = await self._escalate_classification(
            subject, body, primary, restaurant_id=restaurant_id or None
        )
        return escalated or primary

    async def _escalate_classification(
        self,
        subject: str,
        body: str,
        primary: EmailClassification,
        restaurant_id: Optional[str] = None,
    ) -> Optional[EmailClassification]:
        """
        Re-classify a low-confidence email on the escalation model.

        Returns None on any failure so the caller keeps the primary verdict — a
        degraded classification beats dropping the email, and this path must not
        become a new way for inbound mail to disappear.
        """
        model_id = self.settings.email_intel_escalation_model
        try:
            client = get_anthropic_client()
            _t0 = time.perf_counter()
            response = await client.messages.create(
                model=model_id,
                max_tokens=512,
                messages=[
                    {
                        "role": "user",
                        "content": CLASSIFICATION_PROMPT.format(
                            subject=subject, body=body
                        ),
                    }
                ],
            )
            text = "".join(b.text for b in response.content if b.type == "text")
            _elapsed_ms = int((time.perf_counter() - _t0) * 1000)

            # OD-75: same defect as _classify_email — this site was NOT in the
            # reported list but grades identically. Escalation is the ~10x model,
            # so a prose answer here is the most expensive way to record a
            # completed task that produced nothing.
            #
            # Sonnet is not constrained to JSON-only output the way the Gemini
            # call is (response_mime_type has no Anthropic equivalent), so dig
            # the object out rather than assuming the whole body is JSON.
            _result: Optional[EmailClassification] = None
            _parse_failed = False
            try:
                match = re.search(r"\{.*\}", text, re.DOTALL)
                if match:
                    _result = EmailClassification(**json.loads(match.group()))
                else:
                    _parse_failed = True
                    self.logger.warning(
                        "escalation returned no JSON object; keeping primary verdict"
                    )
            except (json.JSONDecodeError, ValueError, TypeError) as exc:
                _parse_failed = True
                self.logger.warning(
                    "escalation JSON parse failed, keeping primary verdict: %s", exc
                )

            try:
                from services.spend_logger import estimate_llm_cost, get_spend_logger

                _in = response.usage.input_tokens or 0
                _out = response.usage.output_tokens or 0
                get_spend_logger().log(
                    provider="anthropic",
                    model=model_id,
                    input_tokens=_in,
                    output_tokens=_out,
                    cost_usd=estimate_llm_cost(model_id, _in, _out),
                    restaurant_id=restaurant_id or None,
                    agent=self.agent_name,
                    task_type="email_classification_escalation",
                    choice=(
                        "escalation:parse_failed"
                        if _parse_failed
                        else "escalation:parsed"
                    ),
                    outcome="partial" if _parse_failed else "success",
                    duration_ms=_elapsed_ms,
                    correlation_id=getattr(self, "_current_correlation_id", None),
                    context={
                        "primary_confidence": primary.confidence,
                        "outcome_basis": "parse_v1",
                        "parse_failed": _parse_failed,
                    },
                )
            except Exception:
                pass

            if _result is None:
                return None
            result = _result
            self.logger.info(
                "escalated classification",
                extra={
                    "primary": primary.category,
                    "primary_confidence": primary.confidence,
                    "escalated": result.category,
                    "escalation_model": model_id,
                },
            )
            return result
        except Exception as exc:
            self.logger.warning(
                "escalation to %s failed, keeping primary verdict: %s", model_id, exc
            )
            return None

    # =========================================================================
    # PROMO HANDLING: EXTRACT + SCORE + INSERT + DIGEST
    # =========================================================================

    async def _handle_promo(
        self,
        payload: Dict[str, Any],
        classification: EmailClassification,
        restaurant_id: str,
        is_stale: bool,
    ) -> None:
        email_body = (payload.get("body") or payload.get("snippet") or "")[:8192]
        email_subject = payload.get("subject", "")
        # Publishers send `from` and no provider_id.
        vendor_email = sender_address(payload.get("from")) or ""
        provider_id = payload.get("provider_id")
        if not provider_id and not sender_unconfirmed(
            payload.get("ingress_authentication_results"), vendor_email
        ):
            provider_id = self._provider_of_sender(restaurant_id, vendor_email)
        if not provider_id:
            # vendor_promotions.provider_id is NOT NULL: an offer from nobody in
            # this house's book cannot be stored, however often it is retried.
            self.logger.info("Promo from no known vendor of this house; not stored")
            return

        # Haiku extraction gated by semaphore (AI-SPEC §3, T-24-04-03)
        async with self.haiku_semaphore:
            details = await self._extract_promo(
                email_subject, email_body, restaurant_id=restaurant_id or None
            )

        # Dedup check, per house: dedup_hash is unique across the whole table, so
        # without the house one house's offer would suppress another's.
        today_str = date.today().isoformat()
        raw_hash = "|".join(
            (restaurant_id, str(provider_id), details.product_name or "", today_str)
        )
        dedup_hash = hashlib.sha256(raw_hash.encode()).hexdigest()

        try:
            existing = (
                self.database.supabase.table("vendor_promotions")
                .select("id")
                .eq("dedup_hash", dedup_hash)
                .eq("restaurant_id", restaurant_id)
                .execute()
            )
            if existing.data:
                self.logger.info(f"Suppressing duplicate promo: {dedup_hash[:16]}")
                return
        except Exception as e:
            self.logger.warning(f"Dedup check failed (proceeding): {e}")

        # Urgency score (D-16)
        urgency_score = await self._compute_urgency_score(
            restaurant_id, details.grape_variety, classification
        )

        # Calendar link (D-17)
        linked_event_ids = await self._find_linked_events(
            restaurant_id, details.grape_variety, details.region
        )

        # Cross-vendor price (D-18 — restaurant_inventory, NOT order_items.wine_id)
        last_price = await self._get_last_purchase_price(
            restaurant_id, details.grape_variety
        )

        # Insert to vendor_promotions
        insert_data: Dict[str, Any] = {
            "provider_id": provider_id,
            "restaurant_id": restaurant_id,
            "detected_from_email_subject": email_subject[:500],
            "product_name": details.product_name,
            "grape_variety": details.grape_variety,
            "region": details.region,
            "discount_pct": details.discount_pct,
            "discount_fixed": details.discount_fixed,
            "valid_until": details.valid_until,
            "promo_description": details.promo_description,
            "conditions": details.conditions,
            "min_quantity": details.min_quantity,
            "dedup_hash": dedup_hash,
            "urgency_score": float(urgency_score),
            "linked_event_ids": linked_event_ids,
            "last_comparison_price": last_price,
            "status": "active",
        }
        promo_id: Optional[str] = None
        try:
            result = (
                self.database.supabase.table("vendor_promotions")
                .insert(insert_data)
                .execute()
            )
            promo_id = result.data[0]["id"] if result.data else None
        except Exception as e:
            self.logger.error(f"vendor_promotions insert failed: {e}")
            raise

        # Redis digest accumulation — skip for stale emails per R-06 (STALE_EMAIL_HOURS check)
        if not is_stale and self.redis:
            try:
                digest_key = f"digest:{restaurant_id}:{today_str}"
                item = json.dumps(
                    {
                        "vendor": classification.provider_name or "",
                        "product": details.product_name,
                        "discount_pct": details.discount_pct,
                        "urgency_score": urgency_score,
                        "promo_id": str(promo_id) if promo_id else None,
                    }
                )
                pipe = self.redis.pipeline()
                pipe.lpush(digest_key, item)
                pipe.expire(digest_key, 36 * 3600)  # 36h TTL per D-09
                await pipe.execute()
            except Exception as e:
                self.logger.warning(
                    f"Redis digest accumulation failed (non-critical): {e}"
                )

        # In-app notification (D-03 — direct Supabase INSERT, NOT HTTP to NestJS)
        # No emoji in a stored notification title (house rule, 2026-09-03):
        # the inbox draws the register's own mark from `type`; a picture in the
        # row is unstylable and permanent.
        title = f"Deal: {details.product_name}"
        if details.discount_pct:
            title += f" at {details.discount_pct}% off"
        if classification.provider_name:
            title += f" from {classification.provider_name}"

        await self._notify(
            restaurant_id=restaurant_id,
            notification_type="email_classified_promo",
            title=title,
            message=(details.promo_description or "")[:200],
            priority="medium",
            action_url="/providers",
            metadata={"promo_id": str(promo_id), "provider_id": provider_id},
        )

    # =========================================================================
    # HAIKU EXTRACTION
    # =========================================================================

    async def _extract_promo(
        self, subject: str, body: str, restaurant_id: Optional[str] = None
    ) -> PromoDetails:
        haiku = get_haiku_client()
        prompt = (
            "Extract structured deal information from this promotional wine vendor email.\n"
            "Return ONLY values EXPLICITLY stated in the email — do NOT infer, estimate, or fabricate values.\n"
            "Return valid JSON with fields: product_name, grape_variety, region, discount_pct, "
            "discount_fixed, valid_until (ISO date or null), min_quantity, promo_description, "
            "conditions, confidence (0.0-1.0)\n\n"
            f"Subject: {subject}\n\nBody:\n{body}"
        )
        _t0 = time.perf_counter()
        response = await haiku.messages.create(
            model=self.settings.haiku_model,
            max_tokens=512,
            messages=[{"role": "user", "content": prompt}],
        )

        _elapsed_ms = int((time.perf_counter() - _t0) * 1000)

        # OD-75: outcome follows the parse, and the parse raises into the caller
        # (_handle_promo), so the emit lives in a `finally` — the row is owed on
        # both paths and must be written exactly once. Fence-stripping is inside
        # the try too: `raw.split("```")[1]` can IndexError on a half-fenced
        # answer, which would otherwise skip the emit entirely.
        _outcome = "partial"
        try:
            raw = response.content[0].text if response.content else "{}"
            raw = raw.strip()
            if raw.startswith("```"):
                raw = raw.split("```")[1]
                if raw.startswith("json"):
                    raw = raw[4:]
            data = json.loads(raw.strip())
            details = PromoDetails(**data)
            _outcome = "success"
        finally:
            # P1: previously an unlogged model call (dark site)
            try:
                from services.spend_logger import estimate_llm_cost, get_spend_logger

                _in = response.usage.input_tokens if hasattr(response, "usage") else 0
                _out = response.usage.output_tokens if hasattr(response, "usage") else 0
                get_spend_logger().log(
                    provider="anthropic",
                    model=self.settings.haiku_model,
                    input_tokens=_in,
                    output_tokens=_out,
                    cost_usd=estimate_llm_cost(self.settings.haiku_model, _in, _out),
                    restaurant_id=restaurant_id or None,
                    agent=self.agent_name,
                    task_type="promo_extraction",
                    choice=f"promo:{_outcome}",
                    outcome=_outcome,
                    duration_ms=_elapsed_ms,
                    correlation_id=getattr(self, "_current_correlation_id", None),
                    context={
                        "outcome_basis": "parse_v1",
                        "parse_failed": _outcome != "success",
                    },
                )
            except Exception:
                pass

        return details

    # =========================================================================
    # HELPERS
    # =========================================================================

    def _is_stale(self, received_at_str: Optional[Any]) -> bool:
        """Returns True if email is older than STALE_EMAIL_HOURS (premortem R-06)."""
        if not received_at_str:
            return False
        try:
            # Handle epoch-millisecond timestamps from Gmail internalDate
            if isinstance(received_at_str, (int, float)) or (
                isinstance(received_at_str, str) and received_at_str.isdigit()
            ):
                epoch_ms = int(received_at_str)
                received_dt = datetime.fromtimestamp(epoch_ms / 1000, tz=timezone.utc)
            else:
                received_dt = datetime.fromisoformat(
                    str(received_at_str).replace("Z", "+00:00")
                )
                if received_dt.tzinfo is None:
                    received_dt = received_dt.replace(tzinfo=timezone.utc)
            cutoff = datetime.now(tz=timezone.utc) - timedelta(hours=STALE_EMAIL_HOURS)
            return received_dt < cutoff
        except Exception:
            return False

    async def _compute_urgency_score(
        self,
        restaurant_id: str,
        grape_variety: Optional[str],
        classification: EmailClassification,
    ) -> float:
        """
        Urgency score formula (D-16):
          fit_map: STRONG_FIT=1.0, PARTIAL_FIT=0.6, NO_FIT=0.0, PENDING=0.3
          urgency = round(min(10.0, fit_score * stock_factor * calendar_prox * 10), 1)
          stock_factor = max(0.0, 1.0 - stock_live / (threshold_min * 2))
          calendar_prox = 1.0 (≤3d), 0.8 (≤7d), 0.5 (≤14d), 0.2 (≤30d), 0.1 (no event)
        """
        # Default: PARTIAL_FIT for PROMO emails without explicit inventory fit
        fit_score = 0.6

        # stock_factor from restaurant_inventory
        stock_live = 0
        threshold_min = 1
        try:
            inv_result = (
                self.database.supabase.table("restaurant_inventory")
                .select(
                    "stock_live, threshold_min, master_wine_library!inner(grape_variety)"
                )
                .eq("restaurant_id", restaurant_id)
                .not_.is_("stock_live", "null")
                .limit(1)
                .execute()
            )
            if inv_result.data and grape_variety:
                for row in inv_result.data:
                    mwl = row.get("master_wine_library") or {}
                    if isinstance(mwl, dict) and (
                        grape_variety.lower()
                        in (mwl.get("grape_variety") or "").lower()
                    ):
                        stock_live = row.get("stock_live", 0) or 0
                        threshold_min = max(1, row.get("threshold_min", 1) or 1)
                        break
        except Exception as e:
            self.logger.debug(f"stock_factor query failed (using defaults): {e}")

        stock_factor = max(0.0, 1.0 - stock_live / (threshold_min * 2))

        # calendar_prox: how soon is the nearest upcoming wine event?
        calendar_prox = 0.1  # default: no upcoming event
        try:
            today = date.today()
            future_30 = (today + timedelta(days=30)).isoformat()
            cal_result = (
                self.database.supabase.table("calendar_events")
                .select("event_date")
                .in_("event_type", WINE_EVENT_TYPES)
                .eq("restaurant_id", restaurant_id)
                .eq("status", "approved")
                .gte("event_date", today.isoformat())
                .lte("event_date", future_30)
                .order("event_date", desc=False)
                .limit(1)
                .execute()
            )
            if cal_result.data:
                nearest_date = date.fromisoformat(cal_result.data[0]["event_date"][:10])
                days_away = (nearest_date - today).days
                if days_away <= 3:
                    calendar_prox = 1.0
                elif days_away <= 7:
                    calendar_prox = 0.8
                elif days_away <= 14:
                    calendar_prox = 0.5
                elif days_away <= 30:
                    calendar_prox = 0.2
        except Exception as e:
            self.logger.debug(f"calendar_prox query failed (using default 0.1): {e}")

        urgency = round(min(10.0, fit_score * stock_factor * calendar_prox * 10), 1)
        return urgency

    async def _find_linked_events(
        self,
        restaurant_id: str,
        grape_variety: Optional[str],
        region: Optional[str],
    ) -> List[str]:
        """
        Calendar link (D-17): calendar_events WHERE event_type IN WINE_EVENT_TYPES
        OR description ILIKE '%{grape_variety}%' AND event_date BETWEEN today AND today+30
        AND status='approved'. Returns list of event UUIDs.
        """
        event_ids: List[str] = []
        try:
            today = date.today()
            future_30 = (today + timedelta(days=30)).isoformat()

            # Primary: match by wine-related event_type
            type_result = (
                self.database.supabase.table("calendar_events")
                .select("id")
                .eq("restaurant_id", restaurant_id)
                .eq("status", "approved")
                .in_("event_type", WINE_EVENT_TYPES)
                .gte("event_date", today.isoformat())
                .lte("event_date", future_30)
                .limit(10)
                .execute()
            )
            for row in type_result.data or []:
                if row.get("id"):
                    event_ids.append(row["id"])

            # Secondary: description text match on grape_variety (D-17 — no wine_requirements column)
            if grape_variety and len(event_ids) < 10:
                text_result = (
                    self.database.supabase.table("calendar_events")
                    .select("id")
                    .eq("restaurant_id", restaurant_id)
                    .eq("status", "approved")
                    .ilike("description", f"%{grape_variety}%")
                    .gte("event_date", today.isoformat())
                    .lte("event_date", future_30)
                    .limit(10)
                    .execute()
                )
                for row in text_result.data or []:
                    eid = row.get("id")
                    if eid and eid not in event_ids:
                        event_ids.append(eid)
        except Exception as e:
            self.logger.debug(f"Calendar link query failed (returning empty): {e}")

        return event_ids

    async def _get_last_purchase_price(
        self,
        restaurant_id: str,
        grape_variety: Optional[str],
    ) -> Optional[float]:
        """
        Cross-vendor price query (D-18): uses restaurant_inventory JOIN master_wine_library.
        NOTE: order_items.wine_id is VARCHAR not UUID — use restaurant_inventory instead (D-18 correction).
        """
        if not grape_variety:
            return None
        try:
            result = (
                self.database.supabase.table("restaurant_inventory")
                .select("last_purchase_price, master_wine_library!inner(grape_variety)")
                .eq("restaurant_id", restaurant_id)
                .not_.is_("last_purchase_price", "null")
                .order("updated_at", desc=True)
                .limit(10)
                .execute()
            )
            for row in result.data or []:
                mwl = row.get("master_wine_library") or {}
                if isinstance(mwl, dict):
                    variety = (mwl.get("grape_variety") or "").lower()
                    if (
                        grape_variety.lower() in variety
                        or variety in grape_variety.lower()
                    ):
                        price = row.get("last_purchase_price")
                        if price is not None:
                            return float(price)
        except Exception as e:
            self.logger.debug(f"last_purchase_price query failed: {e}")
        return None

    async def _link_sent_email(self, payload: Dict[str, Any]) -> None:
        """Link a SENT (outbound) email to existing procurement_conversations by gmail_thread_id."""
        gmail_thread_id = payload.get("gmail_thread_id", "")
        if not gmail_thread_id:
            return
        try:
            self.database.supabase.table("procurement_conversations").update(
                {"gmail_thread_id": gmail_thread_id}
            ).eq("gmail_thread_id", gmail_thread_id).execute()
        except Exception as e:
            self.logger.debug(f"_link_sent_email failed (non-critical): {e}")

    async def _notify(
        self,
        restaurant_id: str,
        notification_type: str,
        title: str,
        message: str,
        priority: str = "medium",
        action_url: str = "/providers",
        metadata: Optional[Dict[str, Any]] = None,
    ) -> None:
        """
        Insert in-app notification directly to Supabase notifications table (D-03).
        NOT an HTTP call to NestJS NotificationsService — direct DB insert per RESEARCH.md Q2.
        """
        if not restaurant_id:
            return
        try:
            insert_payload: Dict[str, Any] = {
                "restaurant_id": restaurant_id,
                "type": notification_type,
                "title": title,
                "message": message,
                "priority": priority,
                "action_url": action_url,
                "status": "unread",
            }
            if metadata:
                insert_payload["metadata"] = metadata
            self.database.supabase.table("notifications").insert(
                insert_payload
            ).execute()
        except Exception as e:
            self.logger.warning(f"Notification insert failed (non-critical): {e}")

    # =========================================================================
    # UNKNOWN SENDER DETECTION (PROVINT-04)
    # =========================================================================

    def _provider_of_sender(
        self, restaurant_id: str, sender_email: str
    ) -> Optional[str]:
        """The vendor of this house the address belongs to, or None. A failed
        read raises: it is not "no such vendor"."""
        restaurant_id = (restaurant_id or "").strip()
        sender_email = (sender_email or "").strip().lower()
        if not restaurant_id or not sender_email:
            return None
        result = (
            self.database.supabase.table("providers")
            .select("id")
            .eq("restaurant_id", restaurant_id)
            .ilike("contact_email", like_exactly(sender_email))
            .limit(1)
            .execute()
        )
        return result.data[0]["id"] if result.data else None

    async def _detect_unknown_sender(
        self,
        restaurant_id: str,
        sender_email: str,
        sender_name: str = "",
    ) -> bool:
        """
        PROVINT-04: Check if sender email exists as a known provider contact.
        Returns True if sender is unknown (not in providers or provider_contacts tables).
        Fails open — a lookup failure returns False to avoid blocking email processing.

        Both lookups answer for one house (QA round 25): a vendor of another
        house is unknown here. With no house there is no "here", so nothing is
        read and nothing is flagged.
        """
        restaurant_id = (restaurant_id or "").strip()
        if not restaurant_id:
            return False
        exactly = like_exactly((sender_email or "").strip().lower())
        try:
            result = (
                self.database.supabase.table("providers")
                .select("id")
                .eq("restaurant_id", restaurant_id)
                .ilike("contact_email", exactly)
                .limit(1)
                .execute()
            )
            if result.data:
                return False  # known provider

            # Also check provider_contacts table (secondary contacts)
            contact_result = (
                self.database.supabase.table("provider_contacts")
                .select("id, providers!inner(restaurant_id)")
                .eq("providers.restaurant_id", restaurant_id)
                .ilike("email", exactly)
                .limit(1)
                .execute()
            )
            return not bool(contact_result.data)
        except Exception as exc:
            self.logger.warning(
                "unknown_sender_check failed",
                extra={"error": str(exc), "sender": sender_email},
            )
            return False  # fail-open: don't block processing on check failure

    async def _notify_unknown_sender(
        self,
        restaurant_id: str,
        sender_email: str,
        message_payload: dict,
    ) -> None:
        """PROVINT-04: Notify manager about email from unknown sender (add to providers?)."""
        sender_name = message_payload.get("from_name", sender_email)
        subject = message_payload.get("subject", "(no subject)")
        # Routed through core.notifications. This insert previously omitted
        # recipient_id, notification_type and channels — all NOT NULL with no
        # default — so PROVINT-04 never notified anyone: every unknown sender was
        # logged as an error and dropped.
        await notify_restaurant(
            self.database,
            self.logger,
            restaurant_id,
            "unknown_sender",
            f"Email from unknown contact: {sender_name}",
            (
                f"Received email from {sender_name} <{sender_email}> "
                f"(subject: {subject[:80]}) — this address is not in your providers list. "
                "Would you like to add them as a provider?"
            ),
            metadata={
                "sender_email": sender_email,
                "sender_name": sender_name,
                "subject": subject,
                "action": "add_to_providers",
            },
        )
