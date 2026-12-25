/**
 * The drafted-order rail — the treatment the founder asked to keep ("it shows
 * you a lot of things with the receipt and the details"), under the prc-02
 * guardrail: an AI draft is VISUALLY INCAPABLE of reaching the Sent state
 * without a human hand.
 *
 * How the guarantee is built, not just styled:
 * - a draft's edge is dashed and it never carries a sent timestamp — "sent"
 *   markings are rendered exclusively from the server's `sentAt`, which only
 *   approve-draft (or the scheduled sender) can set;
 * - the only forward control is the hold-to-approve die (the same ceremony as
 *   an order approval — sending money-bearing mail to a vendor IS an
 *   approval);
 * - when the autonomous layer has scheduled a send, the countdown is shown
 *   draining DEAD LINEAR (an eased countdown lies about time) with Cancel
 *   live and getting stronger as the clock runs out — wired to the real
 *   cancel-scheduled-send endpoint.
 */

import { useEffect, useRef, useState } from "react";
import { getErrorMessage, getErrorStatus } from "@/services/api/client";
import { ActButton, Figure, HoldToApprove, useAct } from "@/components/mudavym";
import { Why } from "@/components/mudavym/Why";
import { settle, useReducedMotion } from "@/lib/mudavym/motion";
import { useReflow } from "@/lib/mudavym/pageMotion";
import { useQueryClient } from "@tanstack/react-query";
import { unfilledSlots } from "./unfilledSlots";
import {
  activeConversationKeys,
  draftKeys,
  useActiveConversations,
  useApproveDraft,
  issueDraftSendChallenge,
  requestDraftSend,
  useCancelScheduledSend,
  useDiscardDraft,
  useDraftStanding,
  useEditDraft,
  useOrderConversations,
  type ActiveConversationDto,
  type OrderConversationDto,
} from "@/hooks/queries/useDraftEmailQueries";
import { SendStandingNote, holdAct, requestWords } from "@/components/orders/SendStanding";
import { EM, fmtCountdown, fmtDate, fmtMoney, num } from "./format";
import "./orders.css";

/* ── the scheduled-send countdown ───────────────────────────────────────── */

function CountdownBar({
  until,
  onCancel,
}: {
  until: string;
  /** Rejects when the send was not called off. */
  onCancel: () => Promise<unknown>;
}) {
  const call = useAct(onCancel);
  const reduced = useReducedMotion();
  const barRef = useRef<HTMLDivElement | null>(null);
  const [remaining, setRemaining] = useState(
    () => new Date(until).getTime() - Date.now(),
  );

  useEffect(() => {
    const id = setInterval(
      () => setRemaining(new Date(until).getTime() - Date.now()),
      250,
    );
    return () => clearInterval(id);
  }, [until]);

  // The drain is un-eased on purpose: the operator is timing a decision
  // against it, and any easing curve would misreport how much time is left.
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const ms = new Date(until).getTime() - Date.now();
    if (ms <= 0) {
      el.style.transform = "scaleX(0)";
      return;
    }
    if (reduced) return; // stepped width below, no travel
    const anim = el.animate(
      [{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }],
      {
        duration: ms,
        easing: "linear",
        fill: "forwards",
      },
    );
    return () => anim.cancel();
  }, [until, reduced]);

  const closed = remaining <= 0;
  const urgent = !closed && remaining < 30_000;

  return (
    <div className="od-clock">
      <div className="od-clock__line">
        <span>
          {closed ? (
            "The window has closed — the house is sending it."
          ) : (
            <>
              Sends itself in <b className="od-num">{fmtCountdown(remaining)}</b>
            </>
          )}
        </span>
        {!closed && (
          // The cancel gets STRONGER as time runs out, never weaker.
          <ActButton
            tone="none"
            state={call.state}
            doneLabel="Cancelled"
            onClick={() => void call.go()}
            className="od-btn"
            data-main={urgent || undefined}
          >
            Cancel auto-send
          </ActButton>
        )}
      </div>
      <div aria-hidden className="od-clock__track">
        <div
          ref={barRef}
          style={{
            height: "100%",
            background: "var(--seal, #1A5E6B)",
            transformOrigin: "0 50%",
            // reduced motion: a stepped, honest width instead of travel
            transform: reduced
              ? `scaleX(${closed ? 0 : Math.min(1, remaining / Math.max(remaining, 1))})`
              : undefined,
          }}
        />
      </div>
    </div>
  );
}

/* ── one thread line inside an expanded draft ───────────────────────────── */

function ThreadLine({ row }: { row: OrderConversationDto }) {
  const isDraft = row.direction === "OUTBOUND" && !row.sentAt;
  return (
    <li>
      <b>
        {row.direction === "INBOUND" ? "From the vendor" : "From the house"} ·{" "}
        {row.emailType?.toLowerCase().replace(/_/g, " ") ?? EM}
      </b>
      <span>
        {isDraft
          ? row.requestedByName || row.requestedBy
            ? `draft — asked by ${row.requestedByName ?? "a colleague"}, not sent`
            : "draft — not sent"
          : row.sentAt
            ? `sent ${fmtDate(row.sentAt)}${
                // Who sent it (founder, 2026-09-21: "the staffer sees who
                // sent it"). Only said when the gateway recorded it; rows
                // sent before that day carry no sender and say nothing.
                row.sentBy ? ` by ${row.sentByName ?? "someone whose name could not be read"}` : ""
              }${row.sentBy && row.requestedBy ? `, asked by ${row.requestedByName ?? "a colleague"}` : ""}`
            : fmtDate(row.createdAt)}
      </span>
    </li>
  );
}

/* ── the expanded body of one draft card ────────────────────────────────── */

/** What a card holds that would be lost, or missed, if it left the screen. */
type Held = "words" | "busy" | "said" | null;

const HELD_WORDS: Record<Exclude<Held, null>, string> = {
  words: "Your new words are not saved",
  busy: "Waiting for an answer…",
  said: "Not confirmed. Open to read why",
};

function DraftDetail({
  draft,
  onHeld,
  onOpenResponses,
}: {
  draft: ActiveConversationDto;
  onHeld: (held: Held) => void;
  onOpenResponses?: () => void;
}) {
  const conversations = useOrderConversations(draft.orderId);
  // WHO (founder, 2026-09-21): does this viewer's hold send, or ask a manager?
  const standing = useDraftStanding(draft.orderId);
  const act = holdAct(standing.data?.sendOrAsk);
  const request = standing.data?.draft?.send_request ?? draft.sendRequest ?? null;
  // The card's head already says who asked and that it waits. A request whose
  // words have changed since is a warning, and is never folded.
  const settledRequest = request !== null && request.current && act === "send";
  const queryClient = useQueryClient();
  const [asked, setAsked] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const approveDraft = useApproveDraft();
  const discardDraft = useDiscardDraft();
  const cancelSend = useCancelScheduledSend();
  const [attempt, setAttempt] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  // ORD-W7, reworked (founder, 2026-10-01: "Only unfillable"): the gateway
  // says which blanks its send fills and which it cannot. Until it has said so
  // over THESE words, every blank counts, so the card never opens a hold the
  // gateway would refuse.
  const standingDraft = standing.data?.draft;
  const atSend =
    standingDraft?.id === draft.id && (standingDraft.content ?? "") === (draft.draftContent ?? "")
      ? standingDraft.at_send ?? null
      : null;
  const slots = atSend ? atSend.unfillable : unfilledSlots(draft.draftContent);
  const fills = atSend?.fills ?? [];
  // ORD-W10: the words can be changed on the card (PATCH …/draft). While the
  // box is open both holds stay shut, so a hold is always over saved words.
  const editDraft = useEditDraft();
  const [editing, setEditing] = useState(false);
  const [words, setWords] = useState("");
  const saveShut = editDraft.isPending || !words.trim() || words === (draft.draftContent ?? "");
  const save = useAct(async () => {
    setActionError(null);
    try {
      await editDraft.mutateAsync({ orderId: draft.orderId, content: words });
    } catch (err) {
      setActionError(`The words were not saved (${getErrorMessage(err)}). The letter is as it was.`);
      throw err;
    }
    setEditing(false);
    await queryClient.invalidateQueries({ queryKey: activeConversationKeys.all });
  });
  const discard = useAct(async () => {
    setActionError(null);
    try {
      await discardDraft.mutateAsync(draft.orderId);
    } catch (err) {
      fail("discarded")(err);
      throw err;
    }
  });
  const contentRef = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();

  const busy =
    asking || approveDraft.isPending || discardDraft.isPending || cancelSend.isPending || editDraft.isPending;
  const held: Held = busy ? "busy" : actionError ? "said" : editing ? "words" : null;
  const tellRef = useRef(onHeld);
  tellRef.current = onHeld;
  useEffect(() => {
    tellRef.current(held);
    return () => tellRef.current(null);
  }, [held]);

  useEffect(() => {
    const el = contentRef.current;
    if (!el || reduced) return;
    const anim = el.animate(
      [
        { opacity: 0, transform: "translateY(4px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: settle.ms, easing: settle.easing, fill: "both" },
    );
    return () => anim.cancel();
  }, [reduced]);

  const rows = conversations.data ?? [];
  const scheduled = rows.find(
    (r) =>
      r.direction === "OUTBOUND" &&
      !r.sentAt &&
      r.scheduledSendAt &&
      new Date(r.scheduledSendAt).getTime() > Date.now(),
  );

  const fail = (verb: string) => (err: unknown) => {
    // A 403 is the seal refusing — a definite "nothing was sent", not an
    // unconfirmed one — and the gateway's own sentence (getErrorMessage reads
    // the response body) is what says why, not axios's generic "Request
    // failed with status code 403" (lane E audit D9).
    if (getErrorStatus(err) === 403) {
      setActionError(`The hold was refused, so nothing was sent: ${getErrorMessage(err)}`);
      setAttempt((a) => a + 1);
      return;
    }
    const msg = getErrorMessage(err);
    setActionError(
      verb === "sent"
        ? `Send not confirmed (${msg}). Check the conversation before trying again.`
        : `The action was not confirmed (${msg}).`,
    );
    setAttempt((a) => a + 1);
  };

  return (
    <div ref={contentRef} className="od-card__body">
      {scheduled?.scheduledSendAt && (
        <CountdownBar
          until={scheduled.scheduledSendAt}
          onCancel={async () => {
            setActionError(null);
            try {
              await cancelSend.mutateAsync(draft.orderId);
            } catch (error) {
              fail("cancelled")(error);
              throw error;
            }
          }}
        />
      )}

      {/* the draft itself — dashed edge, no timestamp, incapable of "sent" */}
      <div className="od-letter">
        <div className="od-letter__top">
          <b>Draft · not sent</b>
          <span className="od-num">
            round {draft.roundCount ?? EM}
          </span>
        </div>
        {editing ? (
          <textarea
            aria-label="The letter's words"
            value={words}
            onChange={(e) => setWords(e.target.value)}
            rows={9}
            className="od-input"
          />
        ) : (
          <p className="od-letter__words">
            {draft.draftContent ?? "The draft body has not arrived yet."}
          </p>
        )}
      </div>
      {editing && (
        <div className="od-act">
          <div className="od-acts">
            <ActButton
              tone="none"
              state={save.state}
              doneLabel="Saved"
              disabled={saveShut}
              className="od-btn"
              data-main
              onClick={() => void save.go()}
            >
              Save the words
            </ActButton>
            <button
              type="button"
              disabled={editDraft.isPending}
              className="od-btn"
              onClick={() => {
                setActionError(null);
                setEditing(false);
              }}
            >
              Keep the old words
            </button>
          </div>
          <p className="od-quiet">
            Saving keeps the letter a draft; nothing is sent.
            {draft.sendRequest?.current ? " The waiting request will read “since changed”." : ""}
          </p>
        </div>
      )}

      {slots.length > 0 && (
        <p data-testid="draft-unfilled" role="status" className="od-said-line">
          This draft still has {slots.length === 1 ? "a blank" : "blanks"} the house did not fill:{" "}
          {slots.join(", ")}. It cannot be sent until {slots.length === 1 ? "it is" : "they are"} written in.
        </p>
      )}
      {fills.length > 0 && (
        <p data-testid="draft-fills">
          When it sends, Mudavym fills{" "}
          {fills.map((f, i) => (
            <span key={f.slot}>
              {i > 0 && (i === fills.length - 1 ? " and " : ", ")}
              {f.slot} with “{f.value}”
            </span>
          ))}
          .
        </p>
      )}
      <div>
        {act === "ask" ? (
          <HoldToApprove
            key={`ask-${draft.orderId}-${attempt}`}
            label="Hold to ask a manager to send it"
            approvedLabel="Asked — waiting for a manager"
            disabled={discardDraft.isPending || !!asked || !(draft.draftContent ?? "").trim() || slots.length > 0 || editing}
            onApprove={async () => {
              setActionError(null);
              setAsking(true);
              try {
                const out = await requestDraftSend({
                  orderId: draft.orderId,
                  content: draft.draftContent ?? "",
                  ccEmails: [],
                });
                setAsked(out?.says ?? "Asked. Nothing has been sent.");
                await queryClient.invalidateQueries({ queryKey: draftKeys.all });
                await queryClient.invalidateQueries({ queryKey: activeConversationKeys.all });
              } catch (error) {
                setActionError(`Nobody was asked (${getErrorMessage(error)}). Nothing was sent.`);
                setAttempt((a) => a + 1);
                throw error;
              } finally {
                setAsking(false);
              }
            }}
          />
        ) : (
          <HoldToApprove
            key={`send-${draft.orderId}-${attempt}`}
            label={`Hold to approve & send to ${draft.providerName ?? "the vendor"}`}
            approvedLabel="Approved — leaving the house"
            disabled={approveDraft.isPending || discardDraft.isPending || act !== "send" || slots.length > 0 || editing}
            onChallenge={() =>
              issueDraftSendChallenge({
                orderId: draft.orderId,
                body: draft.draftContent ?? "",
                to: draft.providerEmail,
                // A staff member's request carries their copies, and the seal
                // binds copies: release it over the same ones.
                ccEmails: draft.sendRequest?.current ? draft.sendRequest.ccEmails : [],
              })
            }
            onApprove={async (challenge) => {
              setActionError(null);
              if (!challenge) throw new Error("No draft seal was issued.");
              try {
                await approveDraft.mutateAsync({
                  orderId: draft.orderId,
                  modifiedContent: draft.draftContent ?? "",
                  ccEmails: draft.sendRequest?.current ? draft.sendRequest.ccEmails : undefined,
                  challenge,
                });
              } catch (error) {
                fail("sent")(error);
                throw error;
              }
            }}
          />
        )}
        <SendStandingNote
          standing={standing.data?.sendOrAsk}
          request={settledRequest ? null : request}
          loading={standing.isPending}
          error={standing.isError ? getErrorMessage(standing.error) : null}
          testId="rail-standing"
        />
        {settledRequest && request && <Why label={`Asked by ${request.requestedByName ?? "a colleague"}`}>{requestWords(request, act)}</Why>}
        {asked && <p role="status">{asked}</p>}
        {actionError && (
          <div className="od-refusal">
            <p role="alert" className="od-said-line">{actionError}</p>
            {/* What went wrong stays until a person says they have read it: it
                pins the card, and nothing else would ever let it go. */}
            <button
              type="button"
              className="od-btn"
              data-bare
              onClick={(e) => {
                e.currentTarget.closest(".od-card")?.querySelector<HTMLElement>(".od-row__btn")?.focus();
                setActionError(null);
              }}
            >
              I have read this
            </button>
          </div>
        )}
      </div>

      <div className="od-acts">
        {!editing && (
          /* The save's own tick lands here: its button left with the box. */
          <ActButton
            tone="none"
            state={save.state === "failed" ? "idle" : save.state}
            doneLabel="Saved"
            className="od-btn"
            onClick={() => {
              setActionError(null);
              save.reset();
              setWords(draft.draftContent ?? "");
              setEditing(true);
            }}
            disabled={approveDraft.isPending || discardDraft.isPending}
          >
            Edit the words
          </ActButton>
        )}
        {!editing && onOpenResponses && (
          <button type="button" data-testid="draft-open-responses" onClick={onOpenResponses} className="od-btn">
            Vendor&rsquo;s answers
          </button>
        )}
        <ActButton
          tone="none"
          state={discard.state}
          doneLabel="Discarded"
          disabled={approveDraft.isPending || editing}
          onClick={() => void discard.go()}
          data-testid="draft-discard"
          className="od-btn"
          data-bare
        >
          Discard the draft
        </ActButton>
      </div>

      {/* the thread it belongs to — sent rows carry their proof, drafts do not */}
      {rows.length > 0 && (
        <Why label={`The thread so far (${rows.length})`}>
          <ul className="od-thread">
            {rows.slice(0, 4).map((r) => (
              <ThreadLine key={r.id} row={r} />
            ))}
            {rows.length > 4 && <li>+ {rows.length - 4} earlier in the thread</li>}
          </ul>
        </Why>
      )}
      {conversations.isError && (
        <p className="od-quiet">
          The thread could not be fetched — what is shown above is the draft
          alone.
        </p>
      )}
    </div>
  );
}

/* ── one draft card ─────────────────────────────────────────────────────── */

function DraftCard({
  draft,
  focused,
  currency,
  onHeld,
  onOpenResponses,
}: {
  draft: ActiveConversationDto;
  focused: boolean;
  currency: string | null;
  onHeld: (held: boolean) => void;
  onOpenResponses?: () => void;
}) {
  const [expanded, setExpanded] = useState(focused);
  // Once opened, the letter stays drawn while shut: its words, its hold and
  // what the gateway last said live in it.
  const [opened, setOpened] = useState(expanded);
  if (expanded && !opened) setOpened(true);
  const [held, setHeld] = useState<Held>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  // ORD-W8: opening an order on the ledger opens its letter here and brings it
  // into view — only where the two stand side by side. On a phone the letters
  // are below, and the scroll would take the reader off the order they opened.
  useEffect(() => {
    if (!focused) return;
    setExpanded(true);
    if (window.matchMedia?.("(max-width: 1023px)")?.matches) return;
    cardRef.current?.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [focused, reduced]);
  const qty = num(draft.quantity);
  const price = num(draft.quotedPrice);

  return (
    <div
      ref={cardRef}
      data-testid={`draft-card-${draft.orderId}`}
      data-focused={focused || undefined}
      className="od-card"
    >
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        aria-expanded={expanded}
        className="od-row__btn"
      >
        <span className="od-row__who">
          <span className="od-row__name">{draft.wineName ?? draft.orderNumber ?? EM}</span>
          {/* Beside its own open order the letter does not say the order again. */}
          <span className="od-row__meta" data-again={(focused && expanded) || undefined}>{draft.providerName ?? EM}</span>
          {draft.sendRequest && (
            <span className="od-row__meta od-warn" data-again={(focused && expanded && draft.sendRequest.current) || undefined}>
              {draft.sendRequest.current
                ? `asked by ${draft.sendRequest.requestedByName ?? "a colleague"}, waiting for a manager`
                : "asked for, since changed"}
            </span>
          )}
          {held && !expanded && <span className="od-row__meta od-warn">{HELD_WORDS[held]}</span>}
          {focused && <span className="od-row__meta od-mark">This order&rsquo;s letter</span>}
        </span>
        <span className="od-row__sum">
          {/* Never multiplied: the letter does not say what unit its price is
              in, and per bottle × cases is wrong by the pack (ADR 0119). */}
          <b>{qty !== null ? `${qty} × ${fmtMoney(price, currency)}` : EM}</b>
          <small data-again={(focused && expanded) || undefined}>{fmtDate(draft.createdAt)}</small>
        </span>
        <span aria-hidden className="od-row__chev" data-open={expanded} />
      </button>
      <div className="od-fold" data-open={expanded} {...(expanded ? {} : { inert: "" })}>
        <div>
          {opened && (
            <DraftDetail
              draft={draft}
              onHeld={(h) => {
                setHeld(h);
                onHeld(h !== null);
              }}
              onOpenResponses={onOpenResponses}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/* ── the rail ───────────────────────────────────────────────────────────── */

/** Letters shown before "Show all": the rest are one press away. */
const FIRST = 2;

export function DraftRail({
  focusOrderId = null,
  hideWhenEmpty = false,
  away = false,
  alone = false,
  currencyOf,
  onOpenResponses,
}: {
  /** An empty book has no use for an empty rail; a failed read is still said. */
  hideWhenEmpty?: boolean;
  /** The page shows another list: only a letter that still holds something stays in view. */
  away?: boolean;
  /** The page shows one order: its own letter, and any that still holds something. */
  alone?: boolean;
  /** The order opened on the ledger; its letter is opened and marked (ORD-W8). */
  focusOrderId?: string | null;
  /** The currency an order is in; the letter itself carries none. */
  currencyOf?: (orderId: string) => string | null | undefined;
  /** Opens the vendor's answers for an order, when the page can (ORD-W11). */
  onOpenResponses?: (orderId: string) => (() => void) | undefined;
} = {}) {
  const drafts = useActiveConversations();
  const again = useAct(async () => {
    const read = await drafts.refetch();
    if (read.isError) throw read.error;
  });
  const list = drafts.data ?? [];
  const [all, setAll] = useState(false);
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  const hold = (id: string, on: boolean) =>
    setHeld((prev) => {
      if (prev.has(id) === on) return prev;
      const n = new Set(prev);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const isFocus = (d: ActiveConversationDto) => focusOrderId !== null && d.orderId === focusOrderId;
  // An opened order brings its own letter forward, wherever it stands in the list.
  const anyFocus = list.some(isFocus);
  const shown = list.filter(
    (d, i) => held.has(d.id) || (alone ? isFocus(d) : !away && (all || (anyFocus ? isFocus(d) : i < FIRST))),
  );
  const cards = useReflow<HTMLDivElement>(shown.map((d) => d.id).join());
  // Data absent means UNKNOWN (fetching, retrying, or no restaurant context
  // yet) — "no drafts waiting" may only be said once the list has arrived.
  const known = Array.isArray(drafts.data);

  if (hideWhenEmpty && !drafts.isError && list.length === 0) return null;

  return (
    <section
      aria-label="Drafted orders awaiting approval"
      className="od-part od-letters"
      hidden={(away || (alone && known)) && shown.length === 0 && !drafts.isError}
    >
      <div className="od-part__head">
        <h2>
          Letters to send{" "}
          <span className="od-num">
            <Figure value={known ? list.length : null} empty={EM} /> waiting
          </span>
        </h2>
      </div>
      {drafts.isError && (
        <div className="od-refusal">
          <p role="alert" className="od-said-line">
            {!known
              ? "The gateway could not be reached — whether drafts exist is unknown, not zero."
              : shown.length === 0
                ? "The letters could not be read again, so this count is from the last read."
                : "The letters could not be read again. These are from the last read and may be out of date."}
          </p>
          <ActButton
            tone="none"
            className="od-btn"
            state={again.state}
            doneLabel="Read"
            failedLabel="Still not readable"
            onClick={() => void again.go()}
          >
            Read the letters again
          </ActButton>
        </div>
      )}
      {drafts.isError && !known ? null : !known ? (
        <div aria-busy="true">
          <span className="sr-only" role="status">Reading the house’s drafts…</span>
          <div className="od-cards mdv-sk" aria-hidden="true">
            <div className="od-wait--letter" />
            <div className="od-wait--letter" />
          </div>
        </div>
      ) : list.length === 0 ? (
        <p className="od-quiet">No drafts waiting.</p>
      ) : (
        <>
          <div ref={cards} className="od-cards">
            {/* Hidden, never dropped: a card can hold unsaved words or a send
                still being answered. */}
            {list.map((d) => {
              const on = shown.includes(d);
              return (
                <div key={d.id} data-key={on ? d.id : undefined} hidden={!on}>
                  <DraftCard
                    draft={d}
                    focused={isFocus(d)}
                    currency={currencyOf?.(d.orderId) ?? null}
                    onHeld={(h) => hold(d.id, h)}
                    onOpenResponses={onOpenResponses?.(d.orderId)}
                  />
                </div>
              );
            })}
          </div>
          {!away && !alone && shown.length < list.length && (
            <button type="button" className="od-btn od-more" onClick={() => setAll(true)}>
              Show all {list.length} letters
            </button>
          )}
        </>
      )}
      {/* One sentence true for every role (ORD-W16): staff cannot approve a
          send — their hold asks a manager. Each card's SendStandingNote says
          what THIS reader may do. */}
      {(known || drafts.isError) && (
        <Why label="Who sends these?">
          When the house writes to a vendor, it stages the letter here first.
          Nothing here reaches a vendor until someone who may send it approves it.
        </Why>
      )}
    </section>
  );
}

export default DraftRail;
