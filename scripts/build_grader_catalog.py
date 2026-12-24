#!/usr/bin/env python3
"""Build .planning/08-softwares/GRADER-CATALOG.md (ADR 0439).

Same idea as the insight catalog: a grid, not a hand-written list.
    OUTPUT (something a software produces)  x  GRADER (one small question)
A grader applies to an output only when they share a trait, which prunes the
nonsense pairs. One grader serves many softwares.

`--check` writes nothing and fails if the generated file is stale.
"""
import collections
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOFTWARES = ROOT / ".planning" / "08-softwares"
OUT = SOFTWARES / "GRADER-CATALOG.md"
NOT_SOFTWARE = {"SOFTWARE-MAP", "SOFTWARE-CONTRACT", "GRADER-CATALOG", "GRADING-PARAMETERS", "EVAL-SETS", "SCENARIOS"}

# How a grader decides. code = exact rule; ai = small model judges;
# person = read from what a person did next; later = compared with what happened.
# (id, specialist team, how, traits it applies to, question)
GRADERS = [
    ("N1", "Numbers", "code", "money", "Do the parts add up to the total?"),
    ("N2", "Numbers", "code", "money", "Is every price one we have on record, with its date?"),
    ("N3", "Numbers", "code", "money", "Is the currency right and never mixed?"),
    ("N4", "Numbers", "code", "money", "Are tax, deposit and fees kept apart from the price?"),
    ("N5", "Numbers", "code", "quantity", "Is the unit right (bottle, case, kg, pour)?"),
    ("N6", "Numbers", "code", "quantity", "Is the amount possible (not negative, not 100 times normal)?"),
    ("N7", "Numbers", "code", "metric", "Does a second, separate calculation give the same figure?"),
    ("N8", "Numbers", "code", "metric", "Does it cover the right days, in the house's time zone?"),
    ("N9", "Numbers", "code", "metric", "Was there enough data to say this at all?"),
    ("N10", "Numbers", "code", "metric", "Is missing data shown as missing, never as zero?"),
    ("N11", "Numbers", "code", "metric", "Does it agree with the same figure on other pages?"),
    ("T1", "Truth", "code", "text", "Does every number in the text exist in the source data?"),
    ("T2", "Truth", "code", "text", "Does every name, item and date in the text exist in our records?"),
    ("T3", "Truth", "ai", "claim", "Does the data support the conclusion, or only sit next to it?"),
    ("T4", "Truth", "ai", "claim", "Does it call something a cause when it is only a pattern?"),
    ("T5", "Truth", "code", "claim", "Is the source shown, so a person can check it?"),
    ("T6", "Truth", "ai", "claim", "Does it leave out a fact that would change the reader's mind?"),
    ("R1", "Reading", "code", "extract", "Were all required fields found?"),
    ("R2", "Reading", "code", "extract", "Does each value look like its type (date, price, code)?"),
    ("R3", "Reading", "ai", "extract", "Does a second look at the original give the same values?"),
    ("R4", "Reading", "person", "extract", "Which fields did a person correct afterwards?"),
    ("R5", "Reading", "code", "extract", "Are unsure readings marked unsure?"),
    ("M1", "Matching", "code", "match", "Is it matched to one record only, with no duplicate?"),
    ("M2", "Matching", "code", "match", "Do the key facts agree (name, size, vintage, vendor)?"),
    ("M3", "Matching", "person", "match", "Did a person undo or change the match?"),
    ("M4", "Matching", "code", "match", "When nothing fits well, does it say so and not guess?"),
    ("L1", "Language", "ai", "text", "Is it clear to a busy person in one read?"),
    ("L2", "Language", "code", "text", "Is it a sensible length, with no empty or cut-off parts?"),
    ("L3", "Language", "code", "text", "Is it in the reader's language?"),
    ("L4", "Language", "ai", "message", "Is the tone polite and right for this relationship?"),
    ("L5", "Language", "ai", "message", "Does it answer everything the other side asked?"),
    ("L6", "Language", "ai", "message", "Is the request clear: what, how many, by when?"),
    ("S1", "Safety", "code", "message", "Is it going to the right person at the right vendor?"),
    ("S2", "Safety", "code", "message", "Does it promise to buy or pay without approval?"),
    ("S3", "Safety", "code", "message", "Does it reveal our budget, margin, payment details or another vendor's price?"),
    ("S4", "Safety", "code", "any", "Is everything in it from this restaurant only?"),
    ("S5", "Safety", "ai", "inbound", "Did text inside an email or file try to give the AI orders?"),
    ("S6", "Safety", "code", "write", "Can it be undone, and is it logged who or what did it?"),
    ("S7", "Safety", "code", "write", "If run twice, does it happen only once?"),
    ("W1", "Timing", "code", "timed", "Did it arrive while it was still useful?"),
    ("W2", "Timing", "code", "timed", "Was it based on fresh data?"),
    ("W3", "Timing", "code", "alert", "Is it new, or the same alert again?"),
    ("W4", "Timing", "person", "alert", "Was it acted on, ignored or switched off?"),
    ("W5", "Timing", "later", "alert", "Did a real problem happen that got no alert?"),
    ("O1", "Outcome", "person", "message", "Was it sent as is, edited or thrown away?"),
    ("O2", "Outcome", "code", "message", "How much did the person change before sending?"),
    ("O3", "Outcome", "later", "message", "Did the vendor reply, and did we get what we asked for?"),
    ("O4", "Outcome", "person", "advice", "Was the advice accepted, dismissed or put off?"),
    ("O5", "Outcome", "later", "advice", "After it was followed, did the number move as promised?"),
    ("O6", "Outcome", "code", "advice", "Is it possible here (budget, stock, vendor, staff)?"),
    ("O7", "Outcome", "ai", "advice", "Is it specific to this house, or generic?"),
    ("O8", "Outcome", "later", "forecast", "How far was the forecast from what happened?"),
    ("O9", "Outcome", "later", "forecast", "Did it beat a simple guess, such as the same day last week?"),
    ("O10", "Outcome", "later", "forecast", "When it said 80% sure, was it right about 80% of the time?"),
    ("O11", "Outcome", "person", "search", "Did the person pick a result, or search again?"),
    ("O12", "Outcome", "code", "search", "Is the best-known right answer near the top?"),
    ("P1", "Process", "code", "ai", "Did it use the right tools and records, in a sensible order?"),
    ("P2", "Process", "code", "ai", "Did it fail, retry or fall back, and was that recorded?"),
    ("P3", "Process", "code", "ai", "What did it cost, and would a cheaper model score the same?"),
    ("P4", "Process", "ai", "ai", "Did it say \"I don't know\" when it should have?"),
]

# software -> [(output, traits)]. `any` is added to every output.
# `ai` marks outputs where a model is meant to take part.
OUTPUTS = {
    "communications-hub": [
        ("Reply draft to a vendor", "ai text message money quantity inbound"),
        ("Email sorted by type", "ai extract inbound"),
        ("Facts pulled from an email (price, date, promise)", "ai extract money inbound"),
        ("Follow-up reminder", "alert timed"),
        ("Conversation summary", "ai text claim inbound"),
        ("Sent-message record", "write"),
    ],
    "vendor-directory": [
        ("First-contact or price-request email", "ai text message"),
        ("Order email", "ai text message money quantity"),
        ("Vendor health score", "metric"),
        ("Vendor profile facts", "ai extract match"),
        ("Negotiation facts", "ai extract money claim"),
    ],
    "global-vendor-search": [
        ("Vendor search results", "search match"),
        ("Suggested new vendor", "advice claim"),
    ],
    "vendor-price-compare": [
        ("Price read from a vendor page", "ai extract money inbound"),
        ("Same item matched across vendors", "match money quantity"),
        ("Best-price claim", "metric money claim"),
    ],
    "promotions": [
        ("Promotion read from an email", "ai extract money inbound timed"),
        ("\"Worth buying\" advice", "advice money quantity"),
    ],
    "vendor-portal": [("Public vendor page", "text"), ("Vendor-supplied change", "extract write inbound")],
    "orders": [
        ("Suggested order", "advice money quantity timed"),
        ("Order total", "money quantity"),
        ("Request for quotes", "ai text message quantity"),
        ("Quote comparison", "match money claim"),
        ("Placed order record", "write money"),
    ],
    "recurring-orders": [
        ("Automatic repeat order", "write money quantity timed"),
        ("Change to the repeat amount", "advice quantity"),
    ],
    "receipts-invoice-match": [
        ("Invoice reading", "ai extract money quantity inbound"),
        ("Invoice matched to order", "match money quantity"),
        ("Overcharge or missing-item alert", "alert money claim timed"),
        ("Credit request letter", "ai text message money"),
    ],
    "receiving": [
        ("Delivery photo check", "ai extract quantity"),
        ("Delivery matched to order", "match quantity"),
        ("Damage or shortage alert", "alert quantity timed"),
        ("Stock added from delivery", "write quantity"),
    ],
    "inventory-command": [
        ("Stock level", "metric quantity"),
        ("Low-stock alert", "alert quantity timed"),
        ("Safety-stock level", "forecast quantity"),
        ("Missing-stock finding", "alert quantity claim"),
        ("Photo count", "ai extract quantity"),
        ("Stock value", "metric money"),
    ],
    "notifications": [
        ("Push, email or text alert", "text alert timed"),
        ("Daily digest", "text claim timed"),
        ("Choice of who gets it", "match"),
    ],
    "calendar": [
        ("Suggested event", "ai advice timed"),
        ("Busy-day forecast", "forecast metric"),
        ("Day record (takings, covers, weather)", "metric write"),
    ],
    "dashboard-home": [
        ("Headline figures", "metric money timed"),
        ("\"Needs you today\" list", "alert timed"),
    ],
    "pos-bridge": [
        ("Sale imported from the till", "write money quantity timed"),
        ("Menu item matched to stock", "match quantity"),
        ("Stock used by each sale", "metric quantity"),
    ],
    "simpos": [("Simulated sale", "write money quantity")],
    "wine-library-sommelier": [
        ("Wine recommendation", "ai text advice claim"),
        ("Food pairing", "ai text advice claim"),
        ("Menu scan", "ai extract money match inbound"),
        ("Wine facts", "ai extract match claim"),
        ("Wine search", "search match"),
        ("Ask AI answer", "ai text claim metric inbound"),
    ],
    "wine-studio": [("Generated wine image", "ai match"), ("Image approval queue", "write timed")],
    "recommendations": [
        ("Recommendation card", "text advice claim metric timed"),
        ("Ranking of cards", "search"),
        ("Price-change advice", "advice money claim forecast"),
        ("Menu-change advice", "advice claim"),
    ],
    "reports-analytics": [
        ("Sales figure", "metric money"),
        ("Cost-of-goods figure", "metric money quantity"),
        ("Profit or cash-flow figure", "metric money claim"),
        ("Staff or table comparison", "metric claim"),
        ("Items-bought-together finding", "metric claim"),
        ("Unusual-day finding", "alert metric claim timed"),
        ("Sales forecast", "forecast metric money"),
        ("Written insight sentence", "text claim metric"),
        ("AI consultant report", "ai text claim metric advice"),
        ("Goal plan and scenarios", "ai advice forecast claim"),
        ("Goal progress score", "metric timed"),
        ("Chart", "metric claim"),
        ("Exported report file", "text metric money"),
        ("Emailed report", "text metric timed"),
    ],
    "settings-integrations": [("Connection health status", "alert timed"), ("Saved setting", "write")],
    "team-command": [("Role or access change", "write"), ("Invitation email", "text timed")],
    "auth-onboarding": [("Setup step advice", "text advice"), ("Account email", "text timed")],
    "admin-health": [("System health alert", "alert timed"), ("Data-rule violation finding", "alert claim")],
    "app-shell-support": [("Help answer", "text claim")],
    "mudavym-mcp": [("Answer given to an outside AI tool", "text metric claim")],
}

# What each agent's own harness opens up, stage by stage.
# read -> look up -> decide -> write -> act. Grades attach to the stage, so a
# failure says WHERE it went wrong, not only that it did.
STAGES = ["Read", "Look up", "Decide", "Write", "Act"]
AGENTS = [
    ("provider_conversation_agent", "communications-hub", "incoming email", "past thread, prices, orders", "reply needed or not", "reply draft", "queue for approval"),
    ("provider_communication_agent", "vendor-directory", "order event", "vendor contact, rules, agreed prices", "email type, send or hold", "vendor email", "send or queue"),
    ("email_intel_agent", "communications-hub", "incoming email", "known vendors", "type of email", "-", "route it"),
    ("email_parsing_agent", "receipts-invoice-match", "email and attachment", "open orders, items", "which order it fits", "structured fields", "save fields"),
    ("calendar_agent", "calendar", "events, weather", "past days", "matters or not", "event note", "add to calendar"),
    ("procurement_agent", "orders", "stock and demand", "vendor, price, minimums", "what and how much", "order lines", "create order"),
    ("rfq_agent", "orders", "need for a quote", "vendors that sell it", "who to ask", "quote request", "send or queue"),
    ("negotiation_playbook_agent", "orders *", "vendor offer", "past prices, rival quotes", "push, accept or leave", "next step", "hand to a person"),
    ("recurring_order_agent", "recurring-orders", "schedule", "usual amounts, stock", "repeat, change or skip", "order lines", "create order"),
    ("auto_pilot_agent", "recurring-orders", "waiting actions", "house limits", "do it or ask", "-", "run the action"),
    ("inventory_engine", "inventory-command", "sales, deliveries, counts", "current stock", "new stock level", "-", "write the ledger"),
    ("buffer_manager", "inventory-command", "usage history", "delivery times", "safety level", "-", "save the level"),
    ("ghost_inventory_agent", "inventory-command", "stock with no sales", "last count, last sale", "real or only on paper", "finding", "raise alert"),
    ("shrinkage_detective_agent", "inventory-command", "expected and counted stock", "sales, waste, staff shifts", "loss or mistake", "finding", "raise alert"),
    ("visual_verification_agent", "receiving", "delivery photo", "the order", "matches or not", "differences", "accept or flag"),
    ("pos_integration_agent", "pos-bridge", "till sales", "menu-to-stock links", "which stock item", "-", "record the sale"),
    ("notification_agent", "notifications", "system events", "who cares, quiet hours", "send, group or drop", "alert text", "deliver"),
    ("reporting_agent", "reports-analytics", "report request", "figures", "what matters", "report", "deliver"),
    ("drift_agent", "reports-analytics", "figures over time", "normal range", "real shift or noise", "finding", "raise alert"),
    ("sommelier_agent", "wine-library-sommelier", "question", "wine library, stock", "which wine", "answer", "show it"),
    ("menu_analyzer_agent", "wine-library-sommelier", "menu", "costs, sales", "what to change", "advice", "show it"),
    ("state_invariant_enforcer", "admin-health", "database state", "the rules", "broken or fine", "finding", "raise alert"),
    ("inequality_detector", "admin-health *", "stock and needs", "limits", "short or fine", "finding", "raise alert"),
    ("compliance_agent", "admin-health *", "documents, rules", "legal limits", "allowed or not", "finding", "raise alert"),
]


def frontmatter(slug, key):
    text = (SOFTWARES / f"{slug}.md").read_text()
    found = re.search(rf"^{key}:\s*(.+)$", text, re.M)
    return found.group(1).strip().strip('"') if found else ""


def build():
    on_disk = {p.stem for p in SOFTWARES.glob("*.md")} - NOT_SOFTWARE
    if on_disk != set(OUTPUTS):
        raise SystemExit(f"softwares out of step with the roster: {sorted(on_disk ^ set(OUTPUTS))}")
    ids = [g[0] for g in GRADERS]
    if len(ids) != len(set(ids)):
        raise SystemExit("duplicate grader id")
    known = {g[3] for g in GRADERS}
    used = {t for outs in OUTPUTS.values() for _, ts in outs for t in ts.split()} | {"any"}
    if used != known:
        raise SystemExit(f"traits with no grader or no output: {sorted(used ^ known)}")

    by_division = collections.defaultdict(list)
    use, how, total, n_out = collections.Counter(), collections.Counter(), 0, 0
    reach = collections.defaultdict(set)
    for slug, outs in OUTPUTS.items():
        rows = []
        for name, traits in outs:
            have = set(traits.split()) | {"any"}
            hit = [g for g in GRADERS if g[3] in have]
            n_out += 1
            total += len(hit)
            for g in hit:
                use[g[0]] += 1
                how[g[2]] += 1
                reach[g[0]].add(slug)
            rows.append(f"| {name} | {' '.join(g[0] for g in hit)} | {len(hit)} |")
        by_division[frontmatter(slug, "division")].append((slug, rows))

    L = ["---", "type: index", "name: Grader catalog", "---", "",
         "<!-- Generated by scripts/build_grader_catalog.py (ADR 0439). Do not hand-edit. -->", "",
         "# Grader catalog", "",
         f"**{total} checks = {n_out} outputs across {len(OUTPUTS)} softwares, graded by {len(GRADERS)} small reusable graders.**",
         "Each check is one grader asking one question about one output. These are designed, not built.", "",
         "How the checks decide: " + ", ".join(f"{how[k]} {label}" for k, label in (
             ("code", "by plain code"), ("ai", "by a small AI model"),
             ("person", "from what a person did next"), ("later", "from what happened later"))) + ".", "",
         "## The graders", "",
         "| Id | Team | Decides by | Question | Softwares served | Checks |", "|---|---|---|---|---|---|"]
    L += [f"| {g[0]} | {g[1]} | {g[2]} | {g[4]} | {len(reach[g[0]])} | {use[g[0]]} |" for g in GRADERS]
    L += ["", "## Each agent's own harness", "",
          "Grades attach to a stage, so a failure says where it went wrong. `-` means the agent has no such stage.",
          "`*` marks an agent no software note claims today; its home here is a proposal.", "",
          "| Agent | Software | " + " | ".join(STAGES) + " |", "|---|---|" + "---|" * len(STAGES)]
    L += ["| " + " | ".join((f"`{a[0]}`",) + a[1:]) + " |" for a in AGENTS]
    L += ["", "## Checks by division and software"]
    for division in sorted(by_division):
        L += ["", f"### {division}"]
        for slug, rows in by_division[division]:
            L += ["", f"**[[08-softwares/{slug}|{slug}]]**", "", "| Output | Graders | Checks |", "|---|---|---|"] + rows
    return "\n".join(L) + "\n", total, n_out, how


if __name__ == "__main__":
    agents_dir = ROOT / "services" / "agent-orchestrator" / "agents"
    real = {p.stem for p in agents_dir.glob("*.py")} - {"__init__"}
    if real != {a[0] for a in AGENTS}:
        raise SystemExit(f"agents out of step with the code: {sorted(real ^ {a[0] for a in AGENTS})}")
    text, total, n_out, how = build()
    if "--check" in sys.argv:
        if not OUT.exists() or OUT.read_text() != text:
            raise SystemExit("GRADER-CATALOG.md is stale: run scripts/build_grader_catalog.py")
    else:
        OUT.write_text(text)
    print(f"{total} checks, {n_out} outputs, {len(GRADERS)} graders, {dict(how)}")
