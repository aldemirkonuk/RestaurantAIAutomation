"""
Email Parsing Agent
====================
Processes inbound emails from vendors:
1. Thread matching via In-Reply-To / References headers
2. Context matching via LLM for new (non-reply) emails
3. Stores messages in procurement_conversations with threading
4. Generates and updates conversation summaries via Gemini Pro
5. Routes matched messages to ProcurementAgent
"""

from __future__ import annotations

import json
import re
import time
import uuid
from datetime import datetime
from typing import Dict, Any, Optional, List, Tuple

from core.base_agent import BaseAgent
from core.message_bus import EventPriority
from core.database import DatabaseClient
from services.rfc822_message_id import (
    canonical_message_id,
    message_id_variants,
    message_ids_in,
)
from utils.logger import setup_logger
from config.settings import get_settings

logger = setup_logger("email_parsing_agent")

# Try to import Gemini for summarization
try:
    import google.generativeai as genai

    GEMINI_AVAILABLE = True
except ImportError:
    GEMINI_AVAILABLE = False
    logger.warning("google-generativeai not installed — LLM summarization disabled")


# ── Sender attribution (QA round 22, N-1, 2026-11-07) ──────────────────
#
# The same rule as the gateway's ``apps/api-gateway/src/communications/
# inbound-headers.ts parseSender``: a message is attributed by the addr-spec
# of exactly one From mailbox, and a From that is not shaped like exactly one
# mailbox is attributed to NOBODY. This used to take the first ``<...>`` in
# the header, so ``"Sales <sales@bigdist.com>" <attacker@evil.example>`` was
# filed against the vendor's provider and orders.
#
# WHAT THIS TRUSTS: the syntax of the From header and nothing else. SPF, DKIM,
# DMARC and ARC are not consulted, so a plain ``From: sales@bigdist.com``
# sent from any server is read as sales@bigdist.com. The gap is recorded in
# ``.planning/tech-debt.d/2026-11-07-fix-mail-sender-fail-closed.md``.

# RFC 5322 folding: CRLF (or a bare LF) followed by white space.
_FOLD = re.compile(r"\r?\n(?=[ \t])")
# Any C0 control except TAB, and DEL — left after unfolding, it is injection.
_CONTROL = re.compile(r"[\x00-\x08\x0a-\x1f\x7f]")
# `%` and `*` are refused in the domain (QA round 24): no mail host is named
# with them, and they are the LIKE / PostgREST wildcards a forged `%@%` uses.
_ADDR_SPEC = re.compile(r'^[^\s@<>()",;]+@[^\s@<>()",;%*]+$')
_LIKE_META = re.compile(r"[\\%_*]")


def like_exactly(address: str) -> str:
    """A sender address as a PostgREST ``ilike`` value that matches that
    address and nothing else (QA round 24: ``%@%`` was read as a pattern and
    resolved to another house's provider). Backslash, ``%``, ``_`` and ``*``
    are escaped. PostgREST rewrites every ``*`` to ``%`` before Postgres sees
    the value, escaped or not, so ``\\*`` arrives as ``\\%``, a literal percent
    sign (QA round 25, measured live): an address with a ``*`` in it is matched
    as if that ``*`` were a ``%``. It never becomes a wildcard, but it can match
    the vendor ``a%b@x.com`` and miss the vendor ``a*b@x.com``. (This docstring
    used to promise an escaped ``*`` could only miss.) ilike, not eq:
    ``providers.contact_email`` keeps the case a manager typed (unique on
    ``lower(contact_email)``), so eq on the folded address would stop matching
    ``Sales@BigDist.com``."""
    return _LIKE_META.sub(lambda m: "\\" + m.group(0), address)


def _scan(value: str) -> Tuple[str, bool]:
    """The header with each quoted string reduced to ``"`` and each comment to
    a space, and whether it is
    simple enough to believe: every quote and comment closed and no comment
    nested in another (the gateway's parser does not nest them, so a nested
    comment is a shape the two services could read differently)."""
    out: List[str] = []
    quoted = False
    depth = 0
    nested = False
    i = 0
    while i < len(value):
        ch = value[i]
        if ch == "\\" and (quoted or depth > 0):
            i += 2
            continue
        if quoted:
            if ch == '"':
                quoted = False
        elif ch == "(":
            if depth == 0:
                out.append(" ")  # a comment reads as one space
            depth += 1
            nested = nested or depth > 1
        elif ch == ")" and depth > 0:
            depth -= 1
        elif depth == 0:
            if ch == '"':
                quoted = True
            out.append(ch)  # a quoted string leaves one '"' behind
        i += 1
    return "".join(out), (not quoted and depth == 0 and not nested)


def sender_address(from_header: Optional[str]) -> Optional[str]:
    """The addr-spec of the single mailbox a From header names, lower-cased,
    or None — attribute to nobody.

    None when, after unfolding, a control character remains (CR/LF or NUL
    injection); a quote or comment is unclosed or a comment nested; the syntax outside quotes and
    comments holds ``:`` ``;`` or ``,`` (group syntax, a source route, an
    injected header name, a list); there is more than one ``<`` or ``>``; an
    ``@`` precedes the ``<`` (an address used as a display name); anything
    follows the ``>`` (an angle then a bare address); a bare form holds white
    space; or what is left is not one addr-spec (a quoted local part is not).
    """
    value = _FOLD.sub("", str(from_header or "")).strip()
    if not value or _CONTROL.search(value):
        return None
    syntax, simple = _scan(value)
    if not simple or re.search(r"[:;,]", syntax):
        return None
    lt, gt = syntax.count("<"), syntax.count(">")
    if lt == 0 and gt == 0:
        address = syntax.strip()
    elif lt == 1 and gt == 1:
        start, end = syntax.index("<"), syntax.index(">")
        if end < start or "@" in syntax[:start] or syntax[end + 1 :].strip():
            return None
        address = syntax[start + 1 : end].strip()
    else:
        return None
    if not _ADDR_SPEC.match(address):
        return None
    return address.lower()


def _strip_comments_and_quotes(value: str) -> str:
    """Comments and quoted strings out, so ``(dmarc=fail)`` is not a result."""
    out: List[str] = []
    depth = 0
    quoted = False
    i = 0
    while i < len(value):
        ch = value[i]
        if ch == "\\" and (quoted or depth > 0):
            i += 2
            continue
        if quoted:
            if ch == '"':
                quoted = False
        elif ch == "(":
            depth += 1
        elif ch == ")" and depth > 0:
            depth -= 1
        elif depth > 0:
            pass
        elif ch == '"':
            quoted = True
        else:
            out.append(ch)
        i += 1
    return "".join(out)


_RESULT_HEAD = re.compile(r"^([a-z0-9-]+)=([a-z]+)$")


def _domain_of_prop(value: Optional[str]) -> str:
    """The domain a ``header.d=``, ``header.i=@x`` or ``smtp.mailfrom=a@x`` names."""
    s = (value or "").strip().lower()
    s = s.rsplit("@", 1)[-1] if "@" in s else s
    return s[:-1] if s.endswith(".") else s


def _aligned(a: str, b: str) -> bool:
    """Relaxed alignment: one domain is the other or a subdomain of it."""
    if not a or not b:
        return False
    return a == b or a.endswith("." + b) or b.endswith("." + a)


def sender_unconfirmed(ingress_verdict: Optional[str], sender: Optional[str]) -> bool:
    """Did the receiving mail server say this letter did not come from the
    domain of ``sender`` (QA round 24, item 2)?

    ``ingress_verdict`` is the event's ``ingress_authentication_results``: the
    receiving server's OWN Authentication-Results, which the gateway publisher
    picked as the topmost one with Gmail's authserv-id. The header map is never
    read for this: it keeps the last value of a repeated header, the sender's.

    True on ``dmarc=fail``, or on ``spf=fail`` for an envelope aligned with the
    sender's domain with no ``dkim=pass`` aligned with it. Anything else,
    including no verdict at all, decides nothing: a vendor that publishes no
    SPF or DMARC can still be imitated. Mirrors ``senderUnconfirmed`` in
    ``apps/api-gateway/src/communications/sender-authentication.ts``; the two
    share their test table by hand.
    """
    verdict = str(ingress_verdict or "")
    if not verdict.strip():
        return False
    address = sender_address(sender) or ""
    from_domain = address.rsplit("@", 1)[-1] if "@" in address else ""
    results = []
    for part in _strip_comments_and_quotes(verdict).split(";")[1:]:
        tokens = part.split()
        if not tokens:
            continue
        m = _RESULT_HEAD.match(tokens[0].lower())
        if not m:
            continue
        props = {}
        for t in tokens[1:]:
            eq = t.find("=")
            if eq > 0:
                props[t[:eq].lower()] = t[eq + 1 :]
        results.append((m.group(1), m.group(2), props))
    if any(meth == "dmarc" and res == "fail" for meth, res, _p in results):
        return True
    spf_fail = any(
        meth == "spf"
        and res == "fail"
        and (
            "smtp.mailfrom" not in props
            or _aligned(_domain_of_prop(props["smtp.mailfrom"]), from_domain)
        )
        for meth, res, props in results
    )
    if not spf_fail:
        return False
    dkim_aligned = any(
        meth == "dkim"
        and res == "pass"
        and _aligned(
            _domain_of_prop(props.get("header.d", props.get("header.i"))),
            from_domain,
        )
        for meth, res, props in results
    )
    return not dkim_aligned


class EmailParsingAgent(BaseAgent):
    """
    Subscribes to email.events / email.inbound.received
    Processes inbound vendor emails with header-based and LLM-based matching.
    """

    def __init__(
        self,
        message_bus,
        database: DatabaseClient = None,
        config: dict = None,
        agent_name: str = "email_parsing_agent",
        db: DatabaseClient = None,
    ):
        # Was (message_bus, db, config) forwarding `db=db` to BaseAgent, which takes
        # `database` — so this raised TypeError however it was called, and the
        # orchestrator's (agent_name, message_bus, database, config) factory could
        # not construct it either. `db` is kept as an alias for existing callers.
        super().__init__(
            agent_name=agent_name,
            message_bus=message_bus,
            database=database if database is not None else db,
            config=config or {},
        )
        # BaseAgent turns the dict into an AgentConfig pydantic model, which has no
        # .get() and drops unknown keys — so reading self.config.get("google_api_key")
        # raised AttributeError out of initialize() and killed start(). This agent is
        # CORE, so that was one of the roster silently failing to boot. Keep the dict.
        self.raw_config = config or {}
        self.gemini_model = None

    async def initialize(self) -> None:
        """Set up Gemini model for context matching and summarization"""
        if GEMINI_AVAILABLE:
            api_key = self.raw_config.get("google_api_key") or ""
            if api_key:
                genai.configure(api_key=api_key)
                self.gemini_model = genai.GenerativeModel(get_settings().gemini_model)
                self.logger.info("Gemini Pro initialized for email parsing")
            else:
                self.logger.warning("GEMINI_API_KEY not set — LLM features disabled")

    def get_subscribed_routing_keys(self) -> List[Tuple[str, str]]:
        return [
            ("email.events", "email.inbound.received"),
        ]

    async def process_message(self, message: Dict[str, Any]) -> None:
        """
        Main message handler.

        Takes a single `message` argument to match BaseAgent's abstract signature.
        It previously declared (self, routing_key, payload), while BaseAgent
        dispatches `await self.process_message(message)` with one argument — so
        this agent would have raised TypeError on its very first message. It never
        did, only because it was also missing from the orchestrator's registry:
        two defects hiding each other.

        Files nothing: the gateway bridge is the one writer. The pipeline below
        read ``self.db``, never set; wired, it would file each letter twice.
        """
        return None

    # ── Core Processing ──────────────────────────────────────────────

    async def _process_inbound_email(self, payload: Dict[str, Any]) -> None:
        """Process a single inbound email"""
        sender = payload.get("from", "")
        subject = payload.get("subject", "")
        body = payload.get("body", "")
        # One stored shape whatever door published it (rfc822_message_id.py).
        message_id_header = canonical_message_id(payload.get("message_id_header"))
        in_reply_to = payload.get("in_reply_to", "")
        references = payload.get("references", "")
        gmail_message_id = payload.get("gmail_message_id", "")
        gmail_thread_id = payload.get("gmail_thread_id", "")
        received_at = payload.get("received_at", datetime.utcnow().isoformat())
        payload.get("headers", {})

        self.logger.info(
            f"Processing inbound email: from={sender!r}, subject={subject!r}"
        )

        # The parsed sender, never "the first <...>" (QA round 22, N-1). A From
        # that names no single unambiguous mailbox is attributed to nobody:
        # nothing is filed against a provider or an order on its strength.
        sender_email = self._extract_email(sender)
        if not sender_email:
            # QA round 24, item 1: not dropped. The gateway bridge consumes the
            # same event and holds the letter, filed under no vendor, in the
            # house's "Who is writing" list; this agent files nothing for it.
            self.logger.warning(
                "From names no single unambiguous address; held by the gateway "
                f"bridge, not filed here: {sender!r}"
            )
            return

        # QA round 24, item 2: the receiving server said this letter did not
        # come from the sender's domain (dmarc=fail, or an aligned spf=fail
        # with no aligned dkim=pass). It is not filed as the vendor's, not
        # threaded into an order and not routed: a forged invoice must not
        # reach the order it names. When the address is one of the house's
        # vendors, the gateway bridge holds it in the house as "could not
        # confirm it came from <address>"; a stranger's letter stays a
        # prospect there. Read before any thread match: a forged letter can
        # carry a real thread id.
        if sender_unconfirmed(
            payload.get("ingress_authentication_results"), sender_email
        ):
            self.logger.warning(
                f"Receiving server could not confirm {sender_email} sent this "
                "(ingress authentication results); held by the gateway bridge, "
                "not filed here"
            )
            return

        # The house the letter was written to, decided by the gateway that
        # received it and carried on the event (QA round 25, cross-tenant
        # BLOCKER). Two houses may list one vendor address, so neither the
        # sender, nor an order, nor `default_restaurant_id` may decide it. An
        # event with no house is attributed to no house here: the gateway
        # bridge keeps it for the operator, unattributed.
        restaurant_id = str(payload.get("restaurant_id") or "").strip()
        if not restaurant_id:
            self.logger.warning(
                "Inbound email carries no house; not attributed "
                f"(house_resolution={payload.get('house_resolution')!r})"
            )
            return

        # Step 1: Try thread matching (gmail_thread_id first, then headers)
        matched_order_id = None
        matched_thread_id = None
        parent_db_id = None
        confidence = 1.0
        match_method = "none"

        # Step 1a: Match by Gmail thread ID — most reliable since we store it on send
        if gmail_thread_id:
            match_result = await self._match_by_gmail_thread_id(
                gmail_thread_id, restaurant_id
            )
            if match_result:
                matched_order_id = match_result["order_id"]
                matched_thread_id = match_result["thread_id"]
                parent_db_id = match_result["parent_id"]
                confidence = 1.0
                match_method = "gmail_thread"
                self.logger.info(
                    f"Gmail thread match: order={matched_order_id}, thread={matched_thread_id}"
                )

        # Step 1b: Fall back to In-Reply-To / References header matching
        if not matched_order_id and (in_reply_to or references):
            match_result = await self._match_by_headers(
                in_reply_to, references, restaurant_id
            )
            if match_result:
                matched_order_id = match_result["order_id"]
                matched_thread_id = match_result["thread_id"]
                parent_db_id = match_result["parent_id"]
                confidence = 1.0
                match_method = "header"
                self.logger.info(
                    f"Header match: order={matched_order_id}, thread={matched_thread_id}"
                )

        # Step 2: If no header match, try LLM context matching
        if not matched_order_id:
            match_result = await self._match_by_context(
                sender_email, subject, body, restaurant_id
            )
            if match_result:
                matched_order_id = match_result["order_id"]
                confidence = match_result["confidence"]
                match_method = "llm_context"
                self.logger.info(
                    f"LLM context match: order={matched_order_id}, confidence={confidence}"
                )

        # Step 3: Determine provider
        provider_id = await self._find_provider_by_email(sender_email, restaurant_id)

        # Step 4: Assign thread_id
        if not matched_thread_id:
            if matched_order_id:
                # Check if there's an existing thread for this order
                existing = await self._find_thread_for_order(matched_order_id)
                if existing:
                    matched_thread_id = existing
                else:
                    matched_thread_id = str(uuid.uuid4())
            else:
                matched_thread_id = str(uuid.uuid4())

        # Step 6: Detect intent
        detected_intent = await self._detect_intent(subject, body)

        # Step 6b: Store in procurement_conversations
        conversation_data = {
            "order_id": matched_order_id,
            "restaurant_id": restaurant_id,
            "provider_id": provider_id,
            "direction": "inbound",
            "channel": "email",
            "message_text": f"Subject: {subject}\n\n{body}",
            "ai_generated": False,
            "detected_intent": detected_intent,
            "detected_sentiment": "neutral",
            "received_at": received_at,
            "delivery_status": "delivered",
            "thread_id": matched_thread_id,
            "message_id": message_id_header,
            "parent_message_id": parent_db_id,
            "email_headers": json.dumps(
                {
                    "from": sender,
                    "subject": subject,
                    "message_id": message_id_header,
                    "in_reply_to": in_reply_to,
                    "references": references,
                    "gmail_message_id": gmail_message_id,
                    "gmail_thread_id": gmail_thread_id,
                }
            ),
            "confidence_score": confidence,
        }

        try:
            await self.db.supabase.table("procurement_conversations").insert(
                conversation_data
            ).execute()
            self.logger.info(
                f"Stored inbound email as conversation (match={match_method})"
            )
        except Exception as e:
            self.logger.error(f"Failed to store conversation: {e}")
            return

        # Step 7: Generate/update thread summary
        if matched_thread_id:
            await self._generate_thread_summary(matched_thread_id, restaurant_id)

        # Step 8: Route to ProcurementAgent if matched with high confidence
        if matched_order_id and confidence >= 0.7:
            await self._route_to_procurement(
                matched_order_id, provider_id, restaurant_id, subject, body
            )

        # Step 9: Notify frontend
        if restaurant_id:
            await self._notify_frontend(
                restaurant_id, matched_order_id, provider_id, subject, confidence
            )

        # Step 10: Scarcity auto-reply — vendor says stock is limited
        if detected_intent == "scarcity_urgency" and provider_id:
            self.logger.info(
                f"Scarcity detected from {sender_email} — triggering auto-hold"
            )
            try:
                # Look up wine_name from the matched order
                wine_name = ""
                if matched_order_id:
                    try:
                        order_row = (
                            await self.db.supabase.table("procurement_orders")
                            .select("wine_name")
                            .eq("id", matched_order_id)
                            .single()
                            .execute()
                        )
                        wine_name = (order_row.data or {}).get("wine_name", "")
                    except Exception:
                        pass

                await self.message_bus.publish(
                    "conversation.events",
                    "conversation.auto_reply.urgency",
                    {
                        "provider_id": provider_id,
                        "restaurant_id": restaurant_id,
                        "order_id": matched_order_id,
                        "wine_name": wine_name,
                        "subject": subject,
                        "body": body[:500],
                        "sender": sender_email,
                    },
                    priority=EventPriority.CRITICAL,
                )
            except Exception as e:
                self.logger.error(f"Failed to publish scarcity auto-reply: {e}")

        # Low confidence — flag for manager review
        if matched_order_id and confidence < 0.7:
            self.logger.info(
                f"Low confidence match ({confidence}) — flagging for manager review"
            )
            await self._flag_for_review(
                restaurant_id, matched_order_id, provider_id, subject, confidence
            )

    # ── Header-Based Thread Matching ──────────────────────────────────

    async def _match_by_gmail_thread_id(
        self, gmail_thread_id: str, restaurant_id: str
    ) -> Optional[Dict[str, Any]]:
        """Match by Gmail thread ID stored on this house's conversation rows"""
        try:
            result = (
                await self.db.supabase.table("procurement_conversations")
                .select("id, order_id, thread_id")
                .eq("restaurant_id", restaurant_id)
                .eq("gmail_thread_id", gmail_thread_id)
                .limit(1)
                .execute()
            )
            if result.data:
                row = result.data[0]
                return {
                    "order_id": row.get("order_id"),
                    "thread_id": row.get("thread_id"),
                    "parent_id": row.get("id"),
                }
        except Exception as e:
            self.logger.error(f"Gmail thread ID match lookup failed: {e}")
        return None

    async def _match_by_headers(
        self, in_reply_to: str, references: str, restaurant_id: str
    ) -> Optional[Dict[str, Any]]:
        """Match by In-Reply-To or References headers, in this house's rows"""
        # Parse reference IDs: In-Reply-To first, then References, each id in
        # the stored shape. A row may still hold the bare shape (written
        # before the message-id backfill), so each is matched both ways.
        ref_ids = message_ids_in(in_reply_to)
        for ref_id in message_ids_in(references):
            if ref_id not in ref_ids:
                ref_ids.append(ref_id)

        if not ref_ids:
            return None

        # Look up each reference in our stored message_ids
        for ref_id in ref_ids:
            try:
                result = (
                    await self.db.supabase.table("procurement_conversations")
                    .select("id, order_id, thread_id")
                    .eq("restaurant_id", restaurant_id)
                    .in_("message_id", message_id_variants(ref_id))
                    .limit(1)
                    .execute()
                )

                if result.data:
                    row = result.data[0]
                    return {
                        "order_id": row.get("order_id"),
                        "thread_id": row.get("thread_id"),
                        "parent_id": row.get("id"),
                    }
            except Exception as e:
                self.logger.error(f"Header match lookup failed: {e}")

        return None

    # ── LLM Context Matching ─────────────────────────────────────────

    def _log_gemini_spend(
        self,
        response,
        task_type: str,
        duration_ms: Optional[int] = None,
        restaurant_id: Optional[str] = None,
    ) -> None:
        """P1: emit one spend/NF row for a Gemini call (never raises).

        `duration_ms` is measured by the caller around its own model call —
        timing it here would only measure this helper.
        """
        try:
            from services.spend_logger import estimate_llm_cost, get_spend_logger

            # label the model actually configured, not a literal (OD-57)
            _model_id = get_settings().gemini_model
            _usage = getattr(response, "usage_metadata", None)
            _in = getattr(_usage, "prompt_token_count", 0) or 0
            # thinking tokens bill at the output rate — see spend_logger.usage_tokens()
            _out = (getattr(_usage, "candidates_token_count", 0) or 0) + (
                getattr(_usage, "thoughts_token_count", 0) or 0
            )
            get_spend_logger().log(
                provider="google",
                model=_model_id,
                input_tokens=_in,
                output_tokens=_out,
                cost_usd=estimate_llm_cost(_model_id, _in, _out),
                restaurant_id=restaurant_id or None,
                agent=self.agent_name,
                task_type=task_type,
                outcome="success",  # call-level: response returned
                duration_ms=duration_ms,
                correlation_id=getattr(self, "_current_correlation_id", None),
            )
        except Exception:
            pass

    async def _match_by_context(
        self, sender_email: str, subject: str, body: str, restaurant_id: str
    ) -> Optional[Dict[str, Any]]:
        """Use LLM to match a new email to one of this house's open orders"""
        if not self.gemini_model:
            # Fallback: try simple keyword matching
            return await self._simple_keyword_match(
                sender_email, subject, body, restaurant_id
            )

        # Load this house's active orders with this sender's provider
        provider_id = await self._find_provider_by_email(sender_email, restaurant_id)
        if not provider_id:
            return None

        try:
            orders_result = (
                await self.db.supabase.table("procurement_orders")
                .select("id, wine_name, quantity, status, notes, created_at")
                .eq("restaurant_id", restaurant_id)
                .eq("provider_id", provider_id)
                .in_("status", ["pending", "approved", "ordered", "negotiating"])
                .order("created_at", desc=True)
                .limit(10)
                .execute()
            )

            if not orders_result.data:
                return None

            # Build context for LLM
            orders_context = "\n".join(
                f"- Order {o['id'][:8]}: {o['wine_name']} x{o['quantity']} ({o['status']})"
                for o in orders_result.data
            )

            prompt = f"""You are an email classification system for a restaurant wine ordering platform.

A vendor ({sender_email}) sent this email:
Subject: {subject}
Body: {body[:1000]}

Active orders with this vendor:
{orders_context}

Which order is this email most likely about? Respond with ONLY valid JSON:
{{
  "order_id": "the matching order ID or null if none match",
  "confidence": 0.0 to 1.0,
  "intent": "confirmation|price_update|delivery_update|question|rejection|general",
  "reasoning": "brief explanation"
}}"""

            _t0 = time.perf_counter()
            response = await self.gemini_model.generate_content_async(prompt)
            self._log_gemini_spend(  # P1
                response,
                "order_matching",
                duration_ms=int((time.perf_counter() - _t0) * 1000),
            )
            text = response.text.strip()

            # Extract JSON from response
            json_match = re.search(r"\{[^}]+\}", text, re.DOTALL)
            if json_match:
                parsed = json.loads(json_match.group())
                order_id = parsed.get("order_id")
                conf = float(parsed.get("confidence", 0.0))

                if order_id and order_id != "null" and conf > 0.3:
                    # Verify the order_id exists
                    for o in orders_result.data:
                        if o["id"].startswith(order_id) or order_id in o["id"]:
                            return {
                                "order_id": o["id"],
                                "confidence": conf,
                                "intent": parsed.get("intent", "general"),
                            }

            return None

        except Exception as e:
            self.logger.error(f"LLM context matching failed: {e}")
            return await self._simple_keyword_match(
                sender_email, subject, body, restaurant_id
            )

    async def _simple_keyword_match(
        self, sender_email: str, subject: str, body: str, restaurant_id: str
    ) -> Optional[Dict[str, Any]]:
        """Fallback: match this house's orders by wine name keywords"""
        provider_id = await self._find_provider_by_email(sender_email, restaurant_id)
        if not provider_id:
            return None

        try:
            orders = (
                await self.db.supabase.table("procurement_orders")
                .select("id, wine_name")
                .eq("restaurant_id", restaurant_id)
                .eq("provider_id", provider_id)
                .in_("status", ["pending", "approved", "ordered", "negotiating"])
                .execute()
            )

            text = f"{subject} {body}".lower()
            for order in orders.data or []:
                wine_name = (order.get("wine_name") or "").lower()
                if wine_name and any(
                    word in text for word in wine_name.split() if len(word) > 3
                ):
                    return {"order_id": order["id"], "confidence": 0.6}

            return None
        except Exception:
            return None

    # ── Thread Summarization ─────────────────────────────────────────

    async def _generate_thread_summary(
        self, thread_id: str, restaurant_id: Optional[str] = None
    ) -> None:
        """Generate an AI summary of the entire conversation thread"""
        try:
            # Load all messages in the thread
            result = (
                await self.db.supabase.table("procurement_conversations")
                .select(
                    "id, direction, channel, message_text, sent_at, received_at, created_at"
                )
                .eq("thread_id", thread_id)
                .order("created_at", asc=True)
                .execute()
            )

            messages = result.data or []
            if len(messages) < 2:
                return  # Not enough messages for a summary

            # Build transcript
            transcript_lines = []
            for msg in messages:
                direction = (
                    "Restaurant -> Vendor"
                    if msg["direction"] == "outbound"
                    else "Vendor -> Restaurant"
                )
                timestamp = (
                    msg.get("sent_at")
                    or msg.get("received_at")
                    or msg.get("created_at", "")
                )
                if timestamp:
                    timestamp = timestamp[:19]  # trim to YYYY-MM-DDTHH:MM:SS
                text = (msg.get("message_text") or "").strip()
                if len(text) > 500:
                    text = text[:500] + "..."
                transcript_lines.append(
                    f"[{timestamp}] {direction} ({msg.get('channel', 'email')}):\n{text}"
                )

            transcript = "\n\n".join(transcript_lines)

            if not self.gemini_model:
                # Simple fallback summary
                summary = f"Conversation thread with {len(messages)} messages. Latest: {messages[-1].get('message_text', '')[:200]}"
            else:
                prompt = f"""Summarize this vendor-restaurant conversation thread. Extract key information:

{transcript}

Respond with ONLY valid JSON:
{{
  "summary": "2-3 sentence natural language summary",
  "outcome": "ongoing|agreed|rejected|pending",
  "agreed_price": null or number,
  "agreed_quantity": null or number,
  "expected_delivery": null or "YYYY-MM-DD",
  "negotiation_rounds": {len(messages)},
  "sentiment": "positive|neutral|negative"
}}"""

                try:
                    _t0 = time.perf_counter()
                    response = await self.gemini_model.generate_content_async(prompt)
                    self._log_gemini_spend(  # P1
                        response,
                        "thread_summary",
                        duration_ms=int((time.perf_counter() - _t0) * 1000),
                        restaurant_id=restaurant_id,
                    )
                    text = response.text.strip()
                    json_match = re.search(r"\{[^}]+\}", text, re.DOTALL)
                    if json_match:
                        parsed = json.loads(json_match.group())
                        summary = parsed.get("summary", "Summary generation failed")
                        # Include structured data in summary
                        outcome = parsed.get("outcome", "ongoing")
                        price = parsed.get("agreed_price")
                        qty = parsed.get("agreed_quantity")
                        delivery = parsed.get("expected_delivery")
                        sentiment = parsed.get("sentiment", "neutral")

                        parts = [summary]
                        if outcome:
                            parts.append(f"Outcome: {outcome}")
                        if price:
                            parts.append(f"Price: ${price}/bottle")
                        if qty:
                            parts.append(f"Quantity: {qty}")
                        if delivery:
                            parts.append(f"Delivery: {delivery}")
                        parts.append(f"Sentiment: {sentiment}")
                        summary = " | ".join(parts)
                    else:
                        summary = f"Thread with {len(messages)} messages. Unable to generate structured summary."
                except Exception as e:
                    self.logger.error(f"LLM summary generation failed: {e}")
                    summary = f"Thread with {len(messages)} messages."

            # Update all messages in the thread with the summary
            now = datetime.utcnow().isoformat()
            await self.db.supabase.table("procurement_conversations").update(
                {
                    "conversation_summary": summary,
                    "summary_updated_at": now,
                }
            ).eq("thread_id", thread_id).execute()

            self.logger.info(
                f"Thread summary updated for {thread_id} ({len(messages)} messages)"
            )

            # Publish summary update event
            try:
                await self.message_bus.publish(
                    "conversation.events",
                    "conversation.summary.updated",
                    {
                        "thread_id": thread_id,
                        "restaurant_id": restaurant_id,
                        "message_count": len(messages),
                        "summary": summary[:500],
                        "updated_at": now,
                    },
                    priority=EventPriority.NORMAL,
                )
            except Exception:
                pass  # Non-critical

        except Exception as e:
            self.logger.error(f"Thread summary generation failed: {e}")

    # ── Helper Methods ───────────────────────────────────────────────

    def _extract_email(self, from_header: str) -> Optional[str]:
        """The sender's address, or None when the From names no single one.

        See ``sender_address`` (module level) for the rule and what it trusts.
        """
        return sender_address(from_header)

    async def _find_provider_by_email(
        self, email: str, restaurant_id: Optional[str]
    ) -> Optional[str]:
        """
        Find this house's provider ID by contact email.

        QA round 25: both searches are scoped to the house the letter was
        written to. Two houses may list one address (unique per
        ``(restaurant_id, lower(contact_email))``), and the unscoped search
        answered with the first row of any house. No house: no provider.

        OD-99: this used to call an RPC named `find_provider_by_email` first.
        No CREATE FUNCTION for it exists anywhere in this repository and
        production does not have it (PGRST202, verified 2026-08-26), so the
        call raised -- and because the "Fallback: search contact_email column
        directly" block sat inside the SAME `try`, the exception jumped
        straight over it to `except: return None`. The fallback was not a
        fallback; it was unreachable code, and this method has returned None
        for every inbound email ever parsed. Nothing upstream could tell that
        apart from "no provider matches this address".

        Both searches are expressible without an RPC, so both now run, each in
        its own `try` so that one failing cannot silently cancel the other:

          1. `contact_email` -- the plain column, matched case-insensitively.
          2. `primary_contact->>email` -- the JSONB the RPC was named for.
        """
        restaurant_id = (restaurant_id or "").strip()
        if not email or not restaurant_id:
            return None

        normalized = email.strip().lower()

        try:
            result = (
                await self.db.supabase.table("providers")
                .select("id, contact_email")
                .eq("restaurant_id", restaurant_id)
                .ilike("contact_email", like_exactly(normalized))
                .limit(1)
                .execute()
            )
            if result.data:
                return result.data[0].get("id")
        except Exception as exc:
            self.logger.warning(f"provider lookup by contact_email failed: {exc}")

        try:
            result = (
                await self.db.supabase.table("providers")
                .select("id")
                .eq("restaurant_id", restaurant_id)
                .eq("primary_contact->>email", normalized)
                .limit(1)
                .execute()
            )
            if result.data:
                return result.data[0].get("id")
        except Exception as exc:
            self.logger.warning(f"provider lookup by primary_contact failed: {exc}")

        return None

    async def _find_thread_for_order(self, order_id: str) -> Optional[str]:
        """Find existing thread_id for an order"""
        try:
            result = (
                await self.db.supabase.table("procurement_conversations")
                .select("thread_id")
                .eq("order_id", order_id)
                .not_.is_("thread_id", "null")
                .limit(1)
                .execute()
            )
            if result.data:
                return result.data[0].get("thread_id")
            return None
        except Exception:
            return None

    async def _detect_intent(self, subject: str, body: str) -> str:
        """Intent detection with scarcity/urgency awareness"""
        text = f"{subject} {body}".lower()

        # Scarcity / urgency signals (checked first — time-sensitive)
        scarcity_patterns = [
            r"only \d+ left",
            r"limited stock",
            r"selling out",
            r"last batch",
            r"running low",
            r"almost gone",
            r"few remaining",
            r"won'?t last",
            r"about to sell out",
            r"limited availability",
            r"last \d+ (bottles|cases)",
            r"going fast",
        ]
        if any(re.search(p, text) for p in scarcity_patterns):
            return "scarcity_urgency"

        if any(w in text for w in ["confirm", "approved", "agreed", "accept", "deal"]):
            return "confirmation"
        if any(w in text for w in ["price", "cost", "quote", "offer", "$"]):
            return "price_update"
        if any(w in text for w in ["deliver", "ship", "tracking", "arriving", "eta"]):
            return "delivery_update"
        if any(w in text for w in ["question", "?", "clarif", "wondering"]):
            return "question"
        if any(w in text for w in ["cancel", "reject", "unable", "sorry", "cannot"]):
            return "rejection"
        return "general"

    async def _route_to_procurement(
        self,
        order_id: str,
        provider_id: Optional[str],
        restaurant_id: Optional[str],
        subject: str,
        body: str,
    ) -> None:
        """Route matched email to ProcurementAgent"""
        try:
            await self.message_bus.publish(
                "procurement.events",
                "procurement.vendor_response",
                {
                    "order_id": order_id,
                    "provider_id": provider_id,
                    "restaurant_id": restaurant_id,
                    "channel": "email",
                    "subject": subject,
                    "body": body[:2000],
                    "source": "email_parsing_agent",
                },
                priority=EventPriority.HIGH,
            )
        except Exception as e:
            self.logger.error(f"Failed to route to procurement: {e}")

    async def _notify_frontend(
        self,
        restaurant_id: str,
        order_id: Optional[str],
        provider_id: Optional[str],
        subject: str,
        confidence: float,
    ) -> None:
        """Notify frontend of new inbound email"""
        try:
            await self.message_bus.publish(
                "notification.events",
                "notification.email_received",
                {
                    "restaurant_id": restaurant_id,
                    "order_id": order_id,
                    "provider_id": provider_id,
                    "subject": subject,
                    "confidence": confidence,
                    "type": "vendor_email",
                    "title": f"New vendor email: {subject[:80]}",
                    "message": f"Received email from vendor (matched with {confidence:.0%} confidence)",
                },
                priority=EventPriority.NORMAL,
            )
        except Exception as e:
            self.logger.error(f"Failed to notify frontend: {e}")

    async def _flag_for_review(
        self,
        restaurant_id: Optional[str],
        order_id: str,
        provider_id: Optional[str],
        subject: str,
        confidence: float,
    ) -> None:
        """Flag low-confidence matches for manager review"""
        try:
            await self.message_bus.publish(
                "notification.events",
                "notification.review_required",
                {
                    "restaurant_id": restaurant_id,
                    "order_id": order_id,
                    "provider_id": provider_id,
                    "type": "email_match_review",
                    "title": f"Review needed: {subject[:60]}",
                    "message": f"Inbound email matched with low confidence ({confidence:.0%}). Please verify the match.",
                    "priority": "high",
                },
                priority=EventPriority.HIGH,
            )
        except Exception as e:
            self.logger.error(f"Failed to flag for review: {e}")
