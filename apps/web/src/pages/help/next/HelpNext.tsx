/**
 * HelpNext — the Mudavym redesign of `/help`, built to the bar ADR 0160
 * §111 delegates to the builder (the founder picked no base direction for
 * this page — "direction A" in an earlier draft of that record was the
 * sketch README's own recommendation, corrected away in §111 correction 2):
 * "the house's own state above the answers," drawn the way the industry's
 * best do it. Founder, quoted in full in that record: *"just mimic how the
 * big companies are doing. Such as Anthropic, and other fintech startup
 * companies."*
 *
 * WHAT COMES FIRST. Search and the few answers people look for, with the
 * house's own state one tap below them: this is a page a person opens while
 * something is in their way. "What to do next" (ADR 0160 §111) stays its own
 * section above the answers, always drawn, and it is one line when everything
 * reads clear. Every state row is one gateway read, independently
 * loading/ok/error/refused (`hp-readiness.ts`), and "This deployment" stays
 * apart from the house's facts because it answers for every house at once.
 *
 * ADR 0144 §2 still binds: no ticketing, no status page, no invented
 * apparatus. One email address, and `SupportPanel` shows the exact message
 * before any mail app opens. The mail-reading row is this page's only cue for
 * a lost mail grant; the durable fix is the banner on `/connections`.
 */

import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Arriving, SkeletonRows } from '../../../components/mudavym';
import { useSettled } from '../../../components/house/useSettled';
import { PageHead } from '../../../components/mudavym/PageHead';
import { FoldRow, LinkRow, ListGroup, NoMatch, SearchField, matches, type RowTone } from '../../../components/settings/HouseList';
import { useArrive } from '../../../lib/mudavym/pageMotion';
import { SupportPanel } from './SupportPanel';
import { fmtLatency, shortCommit } from './hp-format';
import { FAQ_ENTRIES, findFaq } from './hp-faq';
import { GUIDE_ENTRIES } from './hp-guide';
import { nextUpEntries, serviceNeedsAttention } from './hp-nextup';
import { connectionItems, failedItems, waitingItems, type ReadinessItem } from './hp-readiness';
import { databaseWord, serviceNextStep, serviceSentence, type ServiceState } from './hp-service';
import { buildSupportMailto, diagnosticsBlock, readSupportChannel } from './hp-support';
import { useHelpNextData } from './useHelpNextData';
import './help-next.css';

export interface HelpNextProps {
  /** Force the Warm Charcoal ground regardless of app theme (ADR 0042). */
  ground?: 'charcoal';
}

/** The questions shown before anyone searches or asks for the rest. */
const TOP = ['invite-team', 'password-or-login', 'is-it-down', 'services-permissions', 'reach-the-team'];

const WAYS = [
  { to: '/ask', label: 'Ask', say: 'Answers from your own books' },
  { to: '/get-started?tab=use', label: 'The app guide', say: 'Tours and getting started' },
  { to: '/profile', label: 'Your profile', say: 'Password and linked accounts' },
];

function Go({ to, label }: { to: string; label: string }) {
  return <p className="hp-go"><a className="hl-btn" href={to}>{label}</a></p>;
}

const ITEM_TONE: Record<ReadinessItem['tone'], RowTone> = { ok: 'good', attention: 'warn', unknown: 'bad', refused: 'quiet' };

/** One word for a group of readings: what needs a person, then what could not be read, then clear. */
function standing(items: ReadinessItem[], clear: string): { value: string; tone: RowTone } {
  const need = items.filter((i) => i.tone === 'attention').length;
  if (need) return { value: `${need} need${need === 1 ? 's' : ''} you`, tone: 'warn' };
  const unread = items.filter((i) => i.tone === 'unknown').length;
  if (unread) return { value: `${unread} not read`, tone: 'quiet' };
  return { value: clear, tone: 'good' };
}

function Readings({ items }: { items: ReadinessItem[] }) {
  return (
    <ul className="hp-readings">
      {items.map((it) => (
        <li key={it.id} data-tone={ITEM_TONE[it.tone]}>
          <strong>{it.label}</strong>
          <p>{it.detail}</p>
          {it.actionUrl ? <Go to={it.actionUrl} label={it.actionLabel ?? 'Open'} /> : null}
        </li>
      ))}
    </ul>
  );
}

function serviceWord(s: ServiceState): { value: string; tone: RowTone } {
  if (s.kind === 'checking') return { value: 'Checking', tone: 'quiet' };
  if (serviceNeedsAttention(s)) return { value: s.kind === 'unreachable' ? 'Did not answer' : 'Not ready', tone: 'bad' };
  return { value: 'Up', tone: 'good' };
}

export default function HelpNext({ ground }: HelpNextProps) {
  const data = useHelpNextData();
  const location = useLocation();
  // Deliberately keyed on the four reads a staleness comparison uses, not on
  // anything read inside the callback itself: each one landing recomputes
  // "now" so `mailItem`'s "last read N ago" and similar comparisons in
  // hp-readiness.ts stay current with the data they judge.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => new Date(), [data.mcp, data.oauth, data.pos, data.mail]);

  const [openFaq, setOpenFaq] = useState<string | null>(() => findFaq(location.hash)?.slug ?? null);
  useEffect(() => {
    const e = findFaq(location.hash);
    if (!e) return;
    setOpenFaq(e.slug);
    document.getElementById(`hp-faq-${e.slug}`)?.scrollIntoView({ block: 'start' });
  }, [location.hash]);

  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(t);
  }, [copied]);

  // The write-to-support panel (ADR 0112 Panel shape) — one piece of state,
  // opened from either "Write to support" trigger on the page (the rail's
  // and "Reach a person"'s); see the header comment's "B'S TWO GRAFTS".
  const [supportPanelOpen, setSupportPanelOpen] = useState(false);

  const connections = useMemo(
    () => connectionItems({ mcp: data.mcp, oauth: data.oauth, pos: data.pos, mail: data.mail }, now),
    [data.mcp, data.oauth, data.pos, data.mail, now],
  );
  const waiting = useMemo(
    () => waitingItems({ oneTap: data.oneTap, ordersPending: data.ordersPending, askAi: data.askAi }),
    [data.oneTap, data.ordersPending, data.askAi],
  );
  const { items: failed, allChecked } = useMemo(
    () => failedItems({ producers: data.producers, reminders: data.reminders, mail: data.mail, mcp: data.mcp }, now),
    [data.producers, data.reminders, data.mail, data.mcp, now],
  );

  const pendingActs = data.oneTap.status === 'ok' ? data.oneTap.data : [];

  // "What to do next" (hp-nextup.ts) — composed from the SAME reads Section I
  // already turned into ReadinessItems above; no second network read, no
  // second notion of "not clear".
  const nextUp = useMemo(
    () => nextUpEntries({ service: data.service, connections, failed, waiting }),
    [data.service, connections, failed, waiting],
  );

  const support = readSupportChannel({ VITE_SUPPORT_EMAIL: import.meta.env.VITE_SUPPORT_EMAIL as string | undefined });
  const cameFrom = useMemo(() => {
    try {
      if (!document.referrer) return null;
      const r = new URL(document.referrer);
      return r.origin === window.location.origin ? r.pathname : null;
    } catch {
      return null;
    }
  }, []);

  const gatewayForDiagnostics =
    data.service.kind === 'checking'
      ? { state: 'checking' as const }
      : data.service.kind === 'unreachable'
        ? { state: 'unreachable' as const, detail: data.service.error }
        : {
            state: (data.service.ready ? 'ready' : 'not_ready') as 'ready' | 'not_ready',
            commit: data.service.commit,
            latencyMs: data.service.latencyMs,
          };

  const diagCtx = {
    houseName: data.houseName,
    houseId: data.restaurantId,
    role: data.role,
    cameFrom,
    gateway: gatewayForDiagnostics,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
    href: typeof window !== 'undefined' ? window.location.href : null,
  };
  const block = diagnosticsBlock(diagCtx);
  const mailto = support.state === 'configured' ? buildSupportMailto(support.address, diagCtx) : null;

  const copyDiagnostics = async () => {
    try {
      await navigator.clipboard.writeText(block);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const arrive = useArrive<HTMLDivElement>();
  const settled = useSettled(
    data.service.kind !== 'checking' &&
      ![data.mcp, data.oauth, data.pos, data.mail, data.oneTap, data.ordersPending, data.askAi, data.producers, data.reminders]
        .some((r) => r.status === 'loading'),
  );
  const [query, setQuery] = useState('');
  const [allFaq, setAllFaq] = useState(false);
  const [allNext, setAllNext] = useState(false);
  const searching = query.trim() !== '';

  const faq = searching
    ? FAQ_ENTRIES.filter((e) => matches(query, e.question, e.answer))
    : allFaq
      ? FAQ_ENTRIES
      : FAQ_ENTRIES.filter((e) => TOP.includes(e.slug) || e.slug === openFaq);
  const guides = GUIDE_ENTRIES.filter((g) => matches(query, g.title, g.dek, ...g.steps.map((x) => x.text)));
  const ways = WAYS.filter((w) => matches(query, w.label, w.say));
  const nothing = searching && faq.length + guides.length + ways.length === 0;
  const service = serviceWord(data.service);

  return (
    <div className="mudavym hl-page" data-ground={ground}>
      <div className="hl-page__in">
        <PageHead
          title="Help"
          action={<button type="button" className="hl-btn" data-tone={support.state === 'configured' ? 'main' : undefined} onClick={() => setSupportPanelOpen(true)}>Write to support</button>}
        >
          <SearchField value={query} onChange={setQuery} label="Search help" />
        </PageHead>

        <div ref={arrive}>
          {!searching && (
            <section className="hl-group hp-nextup" aria-labelledby="hp-nextup-h">
              <div className="hl-group__head">
                <h2 id="hp-nextup-h">What to do next</h2>
                <span>
                  {!settled
                    ? null
                    : nextUp.length === 0
                    ? 'Everything reads clear right now.'
                    : `${nextUp.length} thing${nextUp.length === 1 ? '' : 's'} worth a look.`}
                </span>
              </div>
              {!settled ? (
                <div className="hl-panel">
                  <Arriving ready={false} label="Reading what needs you…" shape={<SkeletonRows rows={3} rowHeight={53} />}>{null}</Arriving>
                </div>
              ) : nextUp.length > 0 && (
                <div className="hl-panel mdv-handed">
                  {(allNext ? nextUp : nextUp.slice(0, 2)).map((e) => (
                    <FoldRow key={e.id} label={e.title}>
                      <p className="hp-say">{e.body}</p>
                      {e.actionUrl ? <Go to={e.actionUrl} label={e.actionLabel ?? 'Open'} /> : null}
                    </FoldRow>
                  ))}
                  {!allNext && nextUp.length > 2 && (
                    <button type="button" className="hl-row hp-more" onClick={() => setAllNext(true)}>Show all {nextUp.length}</button>
                  )}
                </div>
              )}
            </section>
          )}

          {nothing && <NoMatch query={query} what="answer" onClear={() => setQuery('')} />}

          {faq.length > 0 && (
            <ListGroup id="hp-faq" title={searching || allFaq ? 'Questions people ask' : 'Top questions'}>
              {faq.map((e) => (
                <FoldRow key={e.slug} id={`hp-faq-${e.slug}`} label={e.question} open={openFaq === e.slug}
                  onToggle={(next) => setOpenFaq(next ? e.slug : null)}>
                  <p className="hp-say">{e.answer}</p>
                  {e.goes ? <Go to={e.goes.to} label={e.goes.label} /> : null}
                </FoldRow>
              ))}
              {!searching && !allFaq && (
                <button type="button" className="hl-row hp-more" onClick={() => setAllFaq(true)}>
                  Show all {FAQ_ENTRIES.length} questions
                </button>
              )}
            </ListGroup>
          )}

          {guides.length > 0 && (
            <ListGroup id="hp-guides" title="Guides">
              {guides.map((g) => (
                <FoldRow key={g.slug} id={g.slug} label={g.title}>
                  <p className="hp-say">{g.dek}</p>
                  <ul className="hp-steps">{g.steps.map((x, i) => <li key={i}>{x.text}</li>)}</ul>
                  {g.goes ? <Go to={g.goes.to} label={g.goes.label} /> : null}
                </FoldRow>
              ))}
            </ListGroup>
          )}

          {!searching && (
            <ListGroup id="hp-state" title="How things stand">
              <FoldRow label="Connections" {...standing(connections, 'All answering')}><Readings items={connections} /></FoldRow>
              <FoldRow label="Waiting on you" {...standing(waiting, 'Nothing')}>
                <Readings items={waiting} />
                {pendingActs.length > 0 && (
                  <>
                    <p className="hp-say">One-tap actions waiting ({pendingActs.length})</p>
                    <ul className="hp-steps">{pendingActs.slice(0, 6).map((a) => <li key={a.id}>{a.title} · {a.priority}</li>)}</ul>
                    <Go to="/" label="Act on these from the Dashboard" />
                  </>
                )}
              </FoldRow>
              <FoldRow label="Last failed" {...standing(failed, allChecked ? 'Nothing recorded' : 'Some not checked')}>
                {failed.length === 0 ? (
                  <p className="hp-say">
                    {allChecked
                      ? 'Nothing recorded as failed right now.'
                      : 'Nothing recorded as failed among the sources that could be read — some could not be checked, above.'}
                  </p>
                ) : <Readings items={failed} />}
              </FoldRow>
              <FoldRow label="The Mudavym service" value={service.value} tone={service.tone}>
                <p className="hp-say" role="status" aria-live="polite">{serviceSentence(data.service)}</p>
                <p className="hp-say">{serviceNextStep(data.service)}</p>
                {data.service.kind === 'unreachable' && (
                  <p className="hp-fine">Client said: {data.service.error}. Gave up after {fmtLatency(data.service.latencyMs)}.</p>
                )}
                {data.service.kind === 'answered' && (
                  <p className="hp-fine">
                    Answered {data.service.httpStatus} in {fmtLatency(data.service.latencyMs)} · database {databaseWord(data.service)} ·
                    build {shortCommit(data.service.commit)}
                  </p>
                )}
                <p className="hp-fine">The whole service, not only this house. GET /api/v1/health/ready, kept 5 seconds.</p>
              </FoldRow>
            </ListGroup>
          )}

          {!searching && (
            <ListGroup id="hp-contact" title="Reach a person">
              <FoldRow label="Email" value={support.state === 'configured' ? support.address : 'No address set'}
                tone={support.state === 'configured' ? 'plain' : 'bad'}>
                {support.state === 'configured' && (
                  <p className="hp-say">Email is the only channel. The message opens with this page&rsquo;s readings in it, and you send it.</p>
                )}
                {support.state === 'unconfigured' && <p className="hp-say">No support address was configured for this build. There is no default one.</p>}
                {support.state === 'unusable' && <p className="hp-say">The configured address is not usable ({support.why}): {support.raw}</p>}
                <h3 className="hp-sub">What it sends</h3>
                <pre className="hp-block">{block}</pre>
                <div className="hp-acts">
                  <button type="button" className="hl-btn" onClick={() => setSupportPanelOpen(true)}>Write to support</button>
                  <button type="button" className="hl-btn" data-tone="quiet" onClick={copyDiagnostics} aria-live="polite">
                    {copied ? 'Copied' : 'Copy the diagnostics block'}
                  </button>
                </div>
              </FoldRow>
            </ListGroup>
          )}

          {ways.length > 0 && (
            <ListGroup id="hp-ways-back" title="Elsewhere">
              {ways.map((w) => <LinkRow key={w.to} to={w.to} label={w.label} value={w.say} tone="quiet" />)}
            </ListGroup>
          )}
        </div>

        <footer className="hl-foot">
          <p>Read at {now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</p>
        </footer>
      </div>

      <SupportPanel
        open={supportPanelOpen}
        onClose={() => setSupportPanelOpen(false)}
        support={support}
        houseName={data.houseName}
        block={block}
        mailto={mailto}
        copied={copied}
        onCopy={copyDiagnostics}
      />
    </div>
  );
}
