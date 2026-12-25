/**
 * AskNext — the `/ask` page (ADR 0145), live in code for every house.
 *
 * WHAT IT IS. Sketch 114 direction A, the Reading Room — the founder, on
 * 2026-09-21: *"the reading room is the best by far"* — with direction B's
 * trail (what happened, why), as the layout decided that day and recorded in
 * ADR 0145's 2026-09-25 amendment puts it: "wide answers and old folios open
 * on /ask (A's Reading Room look + B's trail)".
 *
 *   - the SHELF: the house readings the asking role may be given, from
 *     `GET /ask/catalogue` (the gateway filters it by role), grouped by
 *     register. Picking a reading reads it — with a subject or a period when
 *     the reading needs one. Typing asks in plain words instead.
 *   - the FOLIO: one ask, read in the order it was computed — the question,
 *     which reading answered, the figures (each a cell of the Finding, with
 *     its provenance), the rows behind them, and what was read. An old folio
 *     opens at `/ask/f/:id`.
 *   - the BOOK: this person's asks in this house, newest first, by day.
 *
 * WHAT IT NEVER DOES. Write. Ask reads and, at most, answers; anything that
 * would change the house goes through the seal elsewhere ("Never without the
 * seal", ADR 0160 round 6k). And it never decides who may see what: a
 * refusal prints the gateway's own line ("Rules in code, label rows").
 *
 * WHAT IT SAYS WHEN IT CANNOT (ADR 0051): the launch gate, the rate limits,
 * the 60 s budget running out, a pending folio, a shelf or book that could
 * not be read — each in words, none as an empty page.
 */

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { askApi, type AskFolio, type AskReading, type AskSubmit } from '@/services/api/ask';
import { ActButton, Arriving, SkeletonRows, type ActState } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import { PageHead } from '@/components/mudavym/PageHead';
import { scrollBehavior } from '@/lib/mudavym/motion';
import { useArrive } from '@/lib/mudavym/pageMotion';
import {
  BOOK_WINDOW,
  EM,
  askFailure,
  composerProblem,
  fmtClock,
  fmtValue,
  folioChip,
  folioView,
  groupBook,
  groupShelf,
  newRequestId,
  provenanceMark,
  readFailure,
  readingNeeds,
  traceLine,
  STAFF_LINE,
  type AskFailure,
} from './ask-format';
import { useAskNextData } from './useAskNextData';
import { openAskAi } from '@/components/askai/events';
import { offerOf, type AskDecision } from '@/components/askai/ask-route';
import { RoutedAnswer } from '@/components/askai/RoutedAnswer';
import { useAskRoute } from '@/components/askai/useAskRoute';
import './ask.css';

export interface AskNextProps {
  /** Force a ground regardless of the person's choice (ADR 0042). */
  ground?: 'charcoal';
}

/** Kept exported from here too: the page's tests and older imports read it from the page. */
export { STAFF_LINE };

/** The control that was pressed, and how its act stands: the answer shows there. */
interface Act {
  key: string;
  state: ActState;
}

function Fold({ title, count, start = false, children }: { title: string; count?: number; start?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(start);
  const [started, setStarted] = useState(start);
  if (start !== started) {
    setStarted(start);
    if (start) setOpen(true);
  }
  const id = useId();
  return (
    <div className="ak-fold">
      <button type="button" className="ak-fold__btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        <span>
          {title}
          {count === undefined ? null : <small>{count}</small>}
        </span>
        <span className="ak-chev" aria-hidden="true" />
      </button>
      <div id={id}>
        <Collapse open={open}>{children}</Collapse>
      </div>
    </div>
  );
}

/* ───────────────────────────────────────────── the folio ──── */

/** The question is out: said in words, in the place and at the height of its answer. */
function Waiting({ said, question }: { said: string; question: string }) {
  return (
    <div className="ak-folio" aria-busy="true" data-testid="ak-waiting">
      <p className="ak-when" role="status">
        {said}
      </p>
      <p className="ak-q">{question}</p>
      <div className="ak-waiting" aria-hidden="true">
        <div className="mdv-skel__line mdv-skel__line--narrow" />
        <div className="mdv-skel__line mdv-skel__line--wide" />
        <div className="mdv-skel__line mdv-skel__line--mid" />
      </div>
    </div>
  );
}

function FolioDocument({
  folio,
  readingTitle,
  onChoose,
  onCheckAgain,
  onOffer,
  busy,
  stateOf,
}: {
  folio: AskFolio;
  readingTitle: string | null;
  onChoose: (choiceId: string) => void;
  onCheckAgain: () => void;
  onOffer: (offer: AskDecision) => void;
  busy: boolean;
  stateOf: (key: string) => ActState;
}) {
  const parts = useArrive<HTMLElement>();
  const v = folioView(folio);
  const offer = offerOf(folio.answer);
  const finding = v.finding;
  const rows = v.tone === 'answer' ? finding?.rows ?? [] : [];
  const trace = finding?.trace ?? [];
  const pickedBy =
    folio.reading_chosen_by === 'page'
      ? 'Reading chosen on the page'
      : folio.reading_chosen_by === 'model'
        ? `Reading picked by ${folio.pick_model ?? 'the model'}`
        : '';
  const madeBy = [pickedBy, folio.compose_model ? `figures chosen by ${folio.compose_model}` : ''].filter(Boolean).join(' · ');
  /** A press waiting elsewhere stops this one; the pressed one stays itself. */
  const held = (key: string) => busy && stateOf(key) !== 'busy';
  return (
    <article ref={parts} className={`ak-folio${v.tone === 'knowledge' ? ' is-knowledge' : ''}`} aria-label="The open folio" data-tone={v.tone}>
      <p className="ak-when">
        {finding?.asOf ? `As of ${fmtClock(finding.asOf)}` : fmtClock(folio.created_at)}
        {folio.reading_id ? ` · ${readingTitle ?? folio.reading_id}` : ''}
      </p>
      <p className="ak-q">{folio.utterance}</p>
      <p className="ak-title">{v.title}</p>
      {v.line && <p className="ak-line" data-testid="ak-line">{v.line}</p>}
      {v.knowledge !== null && (
        <p className="ak-line" style={{ whiteSpace: 'pre-wrap' }}>
          {v.knowledge}
        </p>
      )}
      {v.figures.length > 0 && (
        <div className="ak-figs">
          {v.figures.map((c) => {
            const mark = provenanceMark(c.provenance);
            return (
              <div className="ak-fig" key={c.id} data-provenance={c.provenance}>
                <b>{fmtValue(c)}</b>
                <span>{c.label}</span>
                {mark && <i>{mark}</i>}
              </div>
            );
          })}
        </div>
      )}
      {offer && (
        <div className="ak-chips">
          <ActButton className="ak-act" state={stateOf('offer')} disabled={held('offer')} onClick={() => onOffer(offer)}>
            {offer.kind === 'open' ? `Open ${offer.title}` : offer.title}
          </ActButton>
        </div>
      )}
      {v.choices.length > 0 && (
        <div className="ak-chips" role="group" aria-label="The matching records">
          {v.choices.map((ch) => (
            <ActButton key={ch.id} className="ak-act" state={stateOf(`pick:${ch.id}`)} disabled={held(`pick:${ch.id}`)} onClick={() => onChoose(ch.id)}>
              {ch.label || `record ${ch.id.slice(0, 8)}`}
            </ActButton>
          ))}
        </div>
      )}
      {v.tone === 'pending' && (
        <div className="ak-chips">
          <ActButton className="ak-act" state={stateOf('check')} doneLabel="Checked" disabled={held('check')} onClick={onCheckAgain}>
            Check again
          </ActButton>
        </div>
      )}
      {(rows.length > 0 || trace.length > 0 || madeBy) && (
        // A source that did not answer is not an explanation: the fold starts open on it.
        <Fold title="Where this comes from" start={trace.some((t) => t.outcome === 'failed' || t.outcome === 'withheld')}>
          {rows.length > 0 && (
            <table className="ak-rows">
              <tbody>
                {rows.flatMap((r) =>
                  r.cells.map((c) => (
                    <tr key={`${r.key}:${c.id}`}>
                      <td>{c.label}</td>
                      <td>{fmtValue(c)}</td>
                      <td>{provenanceMark(c.provenance) ?? 'stated'}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          )}
          {trace.map((t, i) => (
            <p className="ak-read" key={`${t.relation}:${i}`}>
              {traceLine(t)}
            </p>
          ))}
          {finding?.asOf && <p className="ak-read">Asked {fmtClock(folio.created_at)}</p>}
          <p className="ak-read">
            {folio.reading_id && folio.reading_version ? `Reading version ${folio.reading_version}` : ''}
            {folio.reading_id && folio.reading_version && madeBy ? ' · ' : ''}
            {madeBy}
          </p>
        </Fold>
      )}
    </article>
  );
}

/* ───────────────────────────────────────────── the page ──── */

/** Past asks listed before the reader asks for the rest. */
const BOOK_FIRST = 5;

/** Keyed by the house: an answer read in one house never stays on screen in the next. */
export default function AskNext(props: AskNextProps) {
  const { activeRestaurantId } = useAuth();
  return <AskPage key={activeRestaurantId ?? ''} {...props} />;
}

function AskPage({ ground }: AskNextProps) {
  const { folioId } = useParams<{ folioId?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeRole } = useAuth();
  const { keys, shelf, book, folio: folioQ } = useAskNextData(folioId ?? null);

  const [text, setText] = useState('');
  const [open, setOpen] = useState<AskReading | null>(null);
  const [subjectText, setSubjectText] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [composerNote, setComposerNote] = useState<string | null>(null);
  const [act, setAct] = useState<Act | null>(null);
  const [asking, setAsking] = useState('');
  const [failure, setFailure] = useState<AskFailure | null>(null);
  /** The last request, kept so "Check again" re-sends the SAME id (the gateway returns the saved folio). */
  const [lastRequest, setLastRequest] = useState<AskSubmit | null>(null);
  /** The act in hand began at the folio's offer, not at the field. */
  const [offered, setOffered] = useState(false);
  const [answered, setAnswered] = useState<AskFolio | null>(null);

  const place = useRef<HTMLDivElement>(null);

  const fromSommelier = (location.state as { from?: string } | null)?.from === 'sommelier';
  const readings = shelf.data ?? [];
  const titleOf = useMemo(() => new Map(readings.map((r) => [r.id, r.title])), [readings]);
  const groups = useMemo(() => groupShelf(readings), [readings]);
  const shown: AskFolio | null = folioId ? (answered?.id === folioId ? answered : folioQ.data ?? null) : null;

  useEffect(() => {
    if (act?.state !== 'done') return;
    const t = setTimeout(() => setAct(null), 1600);
    return () => clearTimeout(t);
  }, [act]);

  // The wait ends when the folio is on the page, not a frame before: the shelf would jump up and away.
  useEffect(() => {
    if (answered && answered.id === folioId) setAct((a) => (a?.state === 'busy' && a.key !== 'check' ? null : a));
  }, [answered, folioId]);

  // An answer that lands after a switch of house belongs to the page that asked.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  async function send(key: string, req: AskSubmit) {
    setAct({ key, state: 'busy' });
    setAsking(req.utterance);
    if (key === 'ask') setOffered(false);
    setFailure(null);
    setLastRequest(req);
    try {
      const saved = await askApi.submit(req);
      if (!here.current) return;
      setAnswered(saved);
      queryClient.setQueryData(keys.folio(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: keys.book });
      setLastRequest(null);
      // The shelf the reading was picked from may lie far below its answer.
      if (key.startsWith('read:')) requestAnimationFrame(() => place.current?.scrollIntoView?.({ block: 'nearest', behavior: scrollBehavior() }));
      if (saved.id !== folioId) navigate(`/ask/f/${saved.id}`);
    } catch (e) {
      setFailure(askFailure(e));
      setAct({ key, state: 'failed' });
    }
  }

  // A plain request for a page or a figure is answered at once, by code; the rest goes to the books.
  const routed = useAskRoute({
    onRead: (utterance, d) => void send('ask', { requestId: newRequestId(), utterance, readingId: d.readingId, readingVersion: d.version, args: d.args }),
    // An action is drafted, and sealed, in the one Ask panel.
    onPropose: (words) => openAskAi({ ask: words }),
    onUnknown: (utterance) => void send('ask', { requestId: newRequestId(), utterance }),
  });
  const sending = act?.state === 'busy';
  const busy = sending || routed.routing;
  const routedFailed = routed.result?.kind === 'failed';

  /** How the act of one control stands. The ask and the offer are first weighed by the gateway's code. */
  function stateOf(key: string): ActState {
    if (act?.key === key) return act.state;
    if (key !== (offered ? 'offer' : 'ask')) return 'idle';
    return routed.routing ? 'busy' : routedFailed ? 'failed' : 'idle';
  }

  function ask(words: string) {
    if (!words || busy) return;
    setText(words);
    setAsking(words);
    setOffered(false);
    setAct(null);
    setFailure(null);
    void routed.ask(words);
  }

  function onAsk(e: FormEvent) {
    e.preventDefault();
    ask(text.trim());
  }

  function onRead(r: AskReading) {
    const problem = composerProblem(r, { subjectText, from, to });
    setComposerNote(problem);
    if (problem || busy) return;
    const needs = readingNeeds(r);
    const args = {
      ...(needs.subject ? { subjectText: subjectText.trim() } : {}),
      ...(needs.window ? { from, to } : {}),
    };
    const utterance = needs.subject ? `${r.question} — ${subjectText.trim()}` : r.question;
    void send(`read:${r.id}`, { requestId: newRequestId(), utterance, readingId: r.id, readingVersion: r.version, args });
  }

  function onChoose(choiceId: string) {
    if (!shown || !shown.reading_id) return;
    // The pick replaces the typed name: the id is the subject now.
    const args = { ...(shown.reading_args ?? {}), subjectId: choiceId };
    delete args.subjectText;
    void send(`pick:${choiceId}`, {
      requestId: newRequestId(),
      utterance: shown.utterance,
      readingId: shown.reading_id,
      readingVersion: shown.reading_version ?? 1,
      args,
      previousFolioId: shown.id,
    });
  }

  async function onCheckFolio() {
    if (!shown || busy) return;
    setAct({ key: 'check', state: 'busy' });
    setFailure(null);
    try {
      const fresh = await askApi.folio(shown.id);
      setAnswered(fresh);
      queryClient.setQueryData(keys.folio(fresh.id), fresh);
      void queryClient.invalidateQueries({ queryKey: keys.book });
      setAct({ key: 'check', state: 'done' });
    } catch (e) {
      setFailure(askFailure(e));
      setAct({ key: 'check', state: 'failed' });
    }
  }

  function toggle(r: AskReading) {
    setComposerNote(null);
    setSubjectText('');
    setFrom('');
    setTo('');
    setOpen((cur) => (cur?.id === r.id ? null : r));
  }

  const bookFolios = book.data ?? [];
  const [wholeBook, setWholeBook] = useState(false);
  // The newest few; the open folio always stays in sight.
  const shownFolios = useMemo(
    () => (wholeBook ? bookFolios : bookFolios.filter((f, i) => i < BOOK_FIRST || f.id === folioId)),
    [bookFolios, wholeBook, folioId],
  );
  const days = useMemo(() => groupBook(shownFolios), [shownFolios]);

  // Said beside the control that was pressed: in the composer for a reading, under the field for the rest.
  const failed = failure && (
    <div className="ak-band" role="alert">
      <p data-testid="ak-failure" data-kind={failure.kind}>
        {failure.message}
      </p>
      {failure.checkAgain && lastRequest && act && (
        <div className="ak-chips">
          <button type="button" className="mdv-btn ak-act" disabled={busy} onClick={() => void send(act.key, lastRequest)}>
            Check again
          </button>
        </div>
      )}
    </div>
  );
  const failedAt = failure ? act?.key ?? '' : '';
  const routedAnswer = routed.result && (
    <div className="ak-routed mdv-arrive">
      <RoutedAnswer
        result={routed.result}
        busy={busy}
        onPick={ask}
        onAnyway={(utterance) => {
          routed.clear();
          void send('ask', { requestId: newRequestId(), utterance });
        }}
        onDraft={(words) => openAskAi({ ask: words, draft: true })}
      />
    </div>
  );
  const waiting = stateOf('ask') === 'busy';
  const opening = Boolean(folioId) && !shown && folioQ.isLoading;

  return (
    <div className="mudavym ak-page" data-ground={ground}>
      <div className="ak-root">
        <main>
          <PageHead title="Ask the house" status="Figures come from the house’s own books." />
          {fromSommelier && <p className="ak-note">The Sommelier now opens here. Old links and bookmarks still work.</p>}

          <form className="ak-form" onSubmit={onAsk} role="search" aria-label="Ask a question">
            <input
              className="ak-input"
              aria-label="Your question"
              placeholder="How much of the house red do we have?"
              value={text}
              maxLength={2000}
              onChange={(e) => setText(e.target.value)}
            />
            <ActButton
              type="submit"
              tone="seal"
              className="ak-act"
              state={stateOf('ask')}
              disabled={!waiting && (busy || !text.trim())}
            >
              Ask
            </ActButton>
          </form>
          {activeRole === 'staff' && <p className="ak-note" data-testid="ak-staff-line">{STAFF_LINE}</p>}
          <p className="ak-note">
            Questions are kept with their answers. Whether they may help improve Mudavym is the owner’s choice, in Settings; no training has
            started. <Link className="ak-link" to="/privacy">Privacy</Link>
          </p>

          {failedAt === 'ask' && failed}

          <div ref={place}>
            {waiting || opening ? <Waiting said={opening ? 'Opening the folio' : 'Reading the house’s books'} question={opening ? bookFolios.find((f) => f.id === folioId)?.utterance ?? '' : asking} /> : !offered && routedAnswer}
            {folioId && !shown && folioQ.isError && (
              <div className="ak-band" role="alert">
                <p>This folio could not be opened: {readFailure(folioQ.error)}</p>
              </div>
            )}
            {shown && !waiting && (
              <>
                <FolioDocument
                  key={shown.id}
                  folio={shown}
                  readingTitle={shown.reading_id ? titleOf.get(shown.reading_id) ?? null : null}
                  onChoose={onChoose}
                  onCheckAgain={() => void onCheckFolio()}
                  onOffer={(offer) => {
                    setOffered(true);
                    void routed.take(shown.utterance, offer);
                  }}
                  busy={busy}
                  stateOf={stateOf}
                />
                {(failedAt === 'check' || failedAt.startsWith('pick:')) && failed}
                {offered && routedAnswer}
                <p className="ak-foot">
                  {/* "Keep asking" opens the one Ask panel (ADR 0145, "One panel,
                      two modes", 2026-09-26) carrying this folio, so the next
                      question is sent as its re-ask and the page stays open. */}
                  <button type="button" className="ak-link" onClick={() => openAskAi({ followUp: { folioId: shown.id, utterance: shown.utterance } })}>
                    Keep asking
                  </button>
                  <Link className="ak-link" to="/ask">
                    Back to the shelf
                  </Link>
                </p>
              </>
            )}
          </div>

          {/* An open folio has the page to itself; "Back to the shelf" brings this back. */}
          {!folioId && !shown && (
            <section className="ak-shelf" aria-label="The shelf of house readings">
              <h2 className="ak-h2">Readings</h2>
              {shelf.isError ? (
                <div className="ak-band" role="alert" style={{ marginTop: 0 }}>
                  <p data-testid="ak-shelf-failure">The shelf could not be read: {readFailure(shelf.error)} Typing a question still works.</p>
                </div>
              ) : (
                <Arriving ready={shelf.isSuccess} label="Reading the shelf…" shape={<SkeletonRows rows={8} rowHeight={49} />}>
                  {readings.length === 0 && (
                    <div className="ak-band" style={{ marginTop: 0 }}>
                      <p>No house reading is open to your role. You can still ask a general question; its answer is marked as not from the books.</p>
                    </div>
                  )}
                  {groups.map((g, i) => (
                    <Fold key={g.key} title={g.title} count={g.readings.length} start={i === 0}>
                      {g.readings.map((r) => {
                        const isOpen = open?.id === r.id;
                        const needs = readingNeeds(r);
                        const key = `read:${r.id}`;
                        return (
                          <div key={r.id}>
                            <button type="button" className="ak-row" aria-expanded={isOpen} onClick={() => toggle(r)}>
                              {r.question}
                              <span className="ak-chev" aria-hidden="true" />
                            </button>
                            <Collapse open={isOpen} unmountWhenClosed>
                              <div className="ak-composer" role="group" aria-label={`Read: ${r.title}`}>
                                <p className="ak-line">{r.meaning}</p>
                                {needs.subject && (
                                  <label>
                                    {r.subject === 'order' ? 'Which order' : 'Which item'}
                                    <input className="ak-input" value={subjectText} onChange={(e) => setSubjectText(e.target.value)} maxLength={200} />
                                  </label>
                                )}
                                {needs.window && (
                                  <div className="ak-period">
                                    <label>
                                      From
                                      <input className="ak-input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                                    </label>
                                    <label>
                                      To
                                      <input className="ak-input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                                    </label>
                                  </div>
                                )}
                                {composerNote && isOpen && (
                                  <p className="ak-line" role="alert">
                                    {composerNote}
                                  </p>
                                )}
                                {failedAt === key && isOpen && failed}
                                <div>
                                  <ActButton className="ak-act" state={stateOf(key)} disabled={busy && stateOf(key) !== 'busy'} onClick={() => onRead(r)}>
                                    Read it
                                  </ActButton>
                                </div>
                              </div>
                            </Collapse>
                            {failedAt === key && !isOpen && failed}
                          </div>
                        );
                      })}
                    </Fold>
                  ))}
                </Arriving>
              )}
              <div className="ak-other">
                <h2 className="ak-h2">Not from the house’s books</h2>
                <p>Pairing, service, the wine itself: type the question.</p>
                <p>The answer comes from the model’s own knowledge, is marked as not from the books, and never carries a figure.</p>
              </div>
            </section>
          )}
        </main>

        <aside aria-labelledby="ak-book-h">
          <h2 className="ak-h2" id="ak-book-h">
            Your asks in this house
          </h2>
          {book.isError ? (
            <p className="ak-note" role="alert" data-testid="ak-book-failure">
              The book could not be read: {readFailure(book.error)} Nothing here says you have asked nothing.
            </p>
          ) : (
            <Arriving ready={book.isSuccess} label="Reading the book…" shape={<SkeletonRows rows={3} rowHeight={77} />}>
              {bookFolios.length === 0 && <p className="ak-note">No asks yet in this house.</p>}
              {(wholeBook || shownFolios.length === bookFolios.length) && bookFolios.length >= BOOK_WINDOW && (
                <p className="ak-note" data-testid="ak-book-floor">
                  Your newest {BOOK_WINDOW} asks. Older ones are kept, not listed here.
                </p>
              )}
              {days.map((d) => (
                <div key={d.key}>
                  <p className="ak-day">{d.heading}</p>
                  {d.folios.map((f) => (
                    <Link key={f.id} className="ak-entry" to={`/ask/f/${f.id}`} aria-current={f.id === folioId ? 'page' : undefined}>
                      <p>{f.utterance || EM}</p>
                      <small>
                        {fmtClock(f.created_at)} · {folioChip(f)}
                      </small>
                    </Link>
                  ))}
                </div>
              ))}
              {shownFolios.length < bookFolios.length && (
                <button type="button" className="ak-link" onClick={() => setWholeBook(true)}>
                  {bookFolios.length >= BOOK_WINDOW ? `Show the newest ${bookFolios.length}` : `Show all ${bookFolios.length}`}
                </button>
              )}
            </Arriving>
          )}
        </aside>
      </div>
    </div>
  );
}
