import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Arriving, Sheet, SkeletonRows } from '@/components/mudavym';
import { Watched } from '@/components/house/Watched';
import { PageHead } from '@/components/mudavym/PageHead';
import { FoldRow, ListGroup, StateMark } from '@/components/settings/HouseList';
import { useAuth } from '@/contexts/AuthContext';
import apiClient, { getErrorMessage } from '@/services/api/client';
import { ensureFraunces } from './fonts';
import './admin-desk.css';

type Agent = { agent_name: string; version: string | null; status: string; healthy: boolean | null };
type Agents = { agents: Agent[]; observedAt: string; scope: 'platform' };
type Provider = { id: string; name: string; desc: string; status: string; configured: boolean };
type Readiness = { status: string; checkedAt: string; commit: string; bootedAt: string; checks: { database: string } };
/** `GET /communications/webhooks/gmail/status` — GmailWatchService.isReady(): the gateway obtained a Gmail access token at boot. */
type MailWatch = { configured: boolean };
type RemoteCheck = 'settled' | 'running' | 'absent' | 'unreadable' | 'unchanged' | 'expired' | null;
type Receipt = { id: string; agent_name: string; action: string; status: string; requested_at: string; completed_at: string | null; remote: RemoteCheck };
type AgentDetail = {
  metrics: {
    messages: { received: number | null; processed: number | null; failed: number | null; skipped: number | null; success_rate: string | null };
    timing: { avg_ms: number | null; min_ms: number | null; max_ms: number | null; p95_ms: number | null };
    health: { errors: number | null; circuit_breaker_trips: number | null };
    activity: { uptime_seconds: number | null; pause_count: number | null; restart_count: number | null };
  };
  queue_size: number | null;
  active_tasks: number | null;
  circuit_breaker: { state: string; available: boolean | null } | null;
};

/** A reading that keeps the last good value in view when a re-read fails,
 * instead of replacing it with nothing. `asOf` is the time of the last
 * SUCCESSFUL read; it does not move when a re-read errors, so the caller can
 * label the kept value as stale and say how old it is. */
type Read<T> = { value: T | null; error: string | null; asOf: string | null };
const unread = <T,>(): Read<T> => ({ value: null, error: null, asOf: null });
/** Merge a fetch outcome onto the previous reading: success replaces both
 * value and asOf; failure keeps the previous value and asOf, and only sets
 * the error, so a stale-but-present reading is never wiped by a bad re-read. */
function settle<T>(previous: Read<T>, outcome: { value: T | null; error: string | null }): Read<T> {
  if (outcome.error) return { value: previous.value, error: outcome.error, asOf: previous.asOf };
  return { value: outcome.value, error: null, asOf: new Date().toISOString() };
}
/** No reading has landed yet and none has failed: this card's read is still out. */
const awaiting = (reading: Read<unknown>) => reading.value === null && reading.error === null;
const stamp = (value: string | null | undefined) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : 'Not recorded';
const POLL_MS = 30_000;

/** ADR 0143's one desk. It reports observations; house settings retain their own writers. */
export default function AdminDesk() {
  const { user, activeRole } = useAuth();
  useEffect(() => { ensureFraunces(); }, []);
  const [revision, setRevision] = useState(0);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [access, setAccess] = useState<Read<{ platformOperator: boolean }>>(unread);
  const [agents, setAgents] = useState<Read<Agents>>(unread);
  const [providers, setProviders] = useState<Read<{ providers: Provider[] }>>(unread);
  const [ready, setReady] = useState<Read<Readiness>>(unread);
  const [receipts, setReceipts] = useState<Read<{ operations: Receipt[] }>>(unread);
  // ADR 0083, amended 2026-09-25: the Gmail inbound-watch line left the house
  // /communications page for this desk. It is one deployment-wide credential,
  // not a fact about any one house, so it belongs beside the other services.
  const [mailWatch, setMailWatch] = useState<Read<MailWatch>>(unread);
  const [selection, setSelection] = useState<{ agent: Agent; action: 'restart' | 'stop' } | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ agent: Agent } & Read<AgentDetail> | null>(null);
  const actionInFlight = useRef(false);
  // Bumped on every openDetail call and on every manual close, so a read that lands
  // after the sheet was closed (or after a different agent was opened) is discarded
  // instead of reopening it with stale counters (measured: P1).
  const detailToken = useRef(0);
  const operator = access.value?.platformOperator === true;
  // ADR 0143 §2 / ADR 0149 row 10: owners and platform operators, not managers
  // or staff. The server enforces this independently on every read
  // (health-proxy.controller.ts's OwnerOrPlatformOperatorGuard) — this only
  // decides what the browser attempts and shows.
  // The role is the one in the house the session is in now (`activeRole`, read
  // per house from the membership), so the desk follows a house switch even
  // when `/auth/me` did not re-load after it and `user.role` still names the
  // last house's role. Only while that read is unknown does the session's own
  // role stand in, so an owner is not told "not yours" because a read failed.
  const houseRole = activeRole ?? user?.role ?? null;
  const canRead = houseRole === 'owner' || operator;

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    setRefreshing(true);
    async function read<T>(path: string): Promise<{ value: T | null; error: string | null }> {
      try { return { value: (await apiClient.get<T>(path, { signal })).data, error: null }; }
      catch (error) { return { value: null, error: getErrorMessage(error) }; }
    }
    void (async () => {
      // Each card settles the moment its own read lands. The desk used to wait
      // for one Promise.all, so the Database row (a bounded read) sat on
      // "Reading…" for as long as the slowest call — the orchestrator's agent
      // list, which may take its whole 15 s budget (QA round 4, I4).
      const pending: Promise<void>[] = [];
      function land<T>(outcome: Promise<{ value: T | null; error: string | null }>, set: (update: (previous: Read<T>) => Read<T>) => void) {
        pending.push(outcome.then(result => { if (!signal.aborted) set(previous => settle(previous, result)); }));
      }
      const readDesk = () => {
        land(read<Agents>('/health/agents'), setAgents);
        land(read<{ providers: Provider[] }>('/health/providers'), setProviders);
        // A 503 carries a measured not-ready result; keep that evidence visible.
        land(apiClient.get<Readiness>('/health/ready', { signal, validateStatus: status => status === 200 || status === 503 })
          .then(response => ({ value: response.data, error: null }), error => ({ value: null, error: getErrorMessage(error) })), setReady);
        land(read<MailWatch>('/communications/webhooks/gmail/status'), setMailWatch);
      };
      // An owner may read the shared rows without a platform grant (the server's
      // OwnerOrPlatformOperatorGuard), so those reads start alongside the grant
      // check instead of after it.
      const owner = houseRole === 'owner';
      if (owner) readDesk();
      // A re-read's own permission check can fail (a blip, not a real revocation) while
      // the server-enforced guards on every other route still stand. Falling back to the
      // last SUCCESSFUL grant — instead of the raw failed outcome — keeps this cycle from
      // silently skipping agents/providers/receipts and leaving them stale with no sign
      // that a re-read was even attempted (measured: P2).
      const priorOperator = access.value?.platformOperator === true;
      const permission = await read<{ platformOperator: boolean }>('/health/access');
      if (signal.aborted) return;
      setAccess(previous => settle(previous, permission));
      const knownOperator = permission.error ? priorOperator : permission.value?.platformOperator === true;
      setInitialLoading(false);
      if (!owner && !knownOperator) { setRefreshing(false); return; }
      if (!owner) readDesk();
      if (knownOperator) land(read<{ operations: Receipt[] }>('/health/agent-operations'), setReceipts);
      await Promise.all(pending);
      if (signal.aborted) return;
      setRefreshing(false);
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision, user?.userId, user?.restaurantId, houseRole]);

  // Poll every 30s while the tab is visible; a hidden tab neither fires a
  // request nor keeps a stale reading ticking toward staleness for no reason.
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') setRevision(value => value + 1); };
    const interval = window.setInterval(tick, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  // `r` reads again, matching legacy AdminHealth.tsx's shortcut. Escape is not
  // handled here: Sheet already closes on Escape for the topmost open overlay
  // (components/mudavym/Sheet.tsx), so a second handler here would only race it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (event.key === 'r' && !selection && !detail) { event.preventDefault(); setRevision(value => value + 1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, detail]);

  async function operate() {
    if (!selection || confirmation !== selection.agent.agent_name || !operator || actionInFlight.current) return;
    actionInFlight.current = true; setSending(true); setOutcome(null);
    try {
      const response = await apiClient.post<{ status: string; receiptRecorded: boolean }>(
        `/health/agent-operations/${encodeURIComponent(selection.agent.agent_name)}/${selection.action}`,
        { requestId: crypto.randomUUID() },
      );
      setOutcome(response.data.status === 'succeeded'
        ? `${selection.action === 'restart' ? 'Restart' : 'Stop'} completed.${response.data.receiptRecorded ? '' : ' The final receipt could not be saved.'}`
        : 'The operation did not report success. Read the receipt before acting again.');
    } catch (error) {
      setOutcome(`${getErrorMessage(error)} Check the operation receipts before trying again.`);
    } finally {
      actionInFlight.current = false; setSending(false); setSelection(null); setConfirmation(''); setRevision(value => value + 1);
    }
  }

  async function openDetail(agent: Agent) {
    const token = ++detailToken.current;
    setDetail({ agent, ...unread() });
    try {
      const response = await apiClient.get<AgentDetail>(`/health/agents/${encodeURIComponent(agent.agent_name)}`);
      if (detailToken.current !== token) return; // closed, or a different agent opened, before this landed
      setDetail({ agent, value: response.data, error: null, asOf: new Date().toISOString() });
    } catch (error) {
      if (detailToken.current !== token) return;
      setDetail({ agent, value: null, error: getErrorMessage(error), asOf: null });
    }
  }

  const all = agents.value?.agents ?? [];
  // An agent whose health could not be read is never counted as responding.
  const attention = all.filter(agent => agent.healthy !== true);
  const healthy = all.filter(agent => agent.healthy === true);
  const status = !canRead ? undefined
    : !agents.value ? (agents.error ? 'Agent health is unknown' : 'Reading the services…')
    : all.length === 0 ? 'No agent is running'
    : attention.length ? `${attention.length} of ${all.length} agents need attention`
    : `All ${all.length} agents responding`;
  const agentRow = (agent: Agent) => (
    <button key={agent.agent_name} type="button" className="hl-row" onClick={() => void openDetail(agent)}>
      <span className="hl-row__label">{agent.agent_name.replace(/_/g, ' ')}</span>
      <StateMark tone={agent.healthy === true ? 'good' : 'warn'}>
        {agent.status} · {agent.healthy === true ? 'responding' : agent.healthy === false ? 'needs attention' : 'health unknown'}
      </StateMark>
      <span className="hl-chev" aria-hidden />
    </button>
  );
  const receiptRow = (receipt: Receipt) => (
    <FoldRow key={receipt.id} label={`${receipt.action === 'restart' ? 'Restart' : 'Stop'} · ${receipt.agent_name}`}
      value={receipt.status === 'unknown' ? 'Outcome unknown, check agent health' : receipt.status}
      tone={receipt.status === 'succeeded' ? 'plain' : 'warn'}>
      <p className="ad-say">Asked for {stamp(receipt.requested_at)}.</p>
      {/* ADR 0149 row 42: once the orchestrator's own record is gone, read-repair says so plainly. */}
      {receipt.remote === 'absent' && <p className="ad-say">The orchestrator has no record of this request any more, most likely because it restarted since. This receipt will not settle further on its own.</p>}
    </FoldRow>
  );
  const operations = receipts.value?.operations ?? [];

  return <main className="mudavym hl-page" data-ground="charcoal">
    <div className="hl-page__in">
      <PageHead title="Operations desk" status={status}
        action={<Watched className="hl-btn" busy={refreshing} landed={![access, agents, providers, ready, mailWatch, receipts].some(read => read.error)} busyLabel="Reading again…" doneLabel="Read"
          onClick={() => setRevision(value => value + 1)} disabled={initialLoading || sending}>{awaiting(agents) && canRead ? 'Reading…' : 'Read again'}</Watched>} />
      {access.error && access.value && <p role="status" className="ad-notice">Platform permission could not be re-verified this time. Showing the last confirmed grant.</p>}
      {access.error && !access.value && <p role="alert" className="ad-notice">Platform permission could not be verified. Operator controls are unavailable.</p>}
      {outcome && <p role="status" className="ad-notice" data-tone="said">{outcome}</p>}
      {!canRead && !initialLoading ? (
        <div className="hl-empty"><p role="status">This desk is available to house owners and platform operators.</p><Link className="hl-btn" to="/">Back to your restaurant</Link></div>
      ) : canRead && <>
        <ListGroup title="Agents" aside={agents.value ? `Read ${stamp(agents.asOf)}` : undefined}
          aboutLabel="Who may restart one"
          about={<p>These services work across every house on Mudavym. {operator ? 'Your platform grant permits restart and stop: open an agent to use them.' : 'Platform operators handle restarts and stops.'}</p>}>
          {agents.error && agents.value && <p className="ad-stale" role="status">The re-read failed, showing the last reading.</p>}
          {agents.error && !agents.value && <p role="alert">Agent health is unavailable. {agents.error}</p>}
          {awaiting(agents) && <Arriving ready={false} label="Reading the agent register…" shape={<SkeletonRows rows={4} rowHeight={53} />}>{null}</Arriving>}
          {agents.value && all.length === 0 && <p role="status">The orchestrator answered. It reports no running agents.</p>}
          {attention.map(agentRow)}
          {healthy.length > 0 && (
            <FoldRow label={attention.length ? 'The rest' : 'Every agent'} value={`${healthy.length} responding`} tone="good">
              <div className="ad-nested" role="group" aria-label="Agents responding">{healthy.map(agentRow)}</div>
            </FoldRow>
          )}
        </ListGroup>

        <ListGroup title="Services" aboutLabel="What these readings prove"
          about={<p>A configured key is not a successful model call, and this reading does not spend model credits.</p>}>
          <FoldRow label="Database" value={awaiting(ready) ? 'Reading…' : ready.value?.checks?.database ?? 'Unavailable'}
            tone={awaiting(ready) ? 'quiet' : !ready.value ? 'bad' : ready.value.checks?.database === 'unreachable' ? 'bad' : ready.value.checks?.database === 'not-probed' ? 'warn' : 'good'}>
            <p className="ad-say">A bounded read from the gateway to the database.</p>
            {ready.value && <dl className="ad-facts">
              <dt>Read</dt><dd>{stamp(ready.value.checkedAt)}</dd>
              <dt>Gateway</dt><dd>{ready.value.commit === 'unknown' ? 'Revision not recorded' : ready.value.commit.slice(0, 12)}</dd>
              <dt>Started</dt><dd>{stamp(ready.value.bootedAt)}</dd>
            </dl>}
          </FoldRow>
          {ready.error && <p role="alert">{ready.value ? 'The database re-read failed, showing the last reading.' : `The database reading could not be fetched. ${ready.error}`}</p>}
          <FoldRow testId="desk-mail-watch" label="Gmail inbound watch"
            value={mailWatch.value ? (mailWatch.value.configured ? 'Configured' : 'Not configured') : awaiting(mailWatch) ? 'Reading…' : 'Unavailable'}
            tone={mailWatch.value ? (mailWatch.value.configured ? 'plain' : 'warn') : awaiting(mailWatch) ? 'quiet' : 'bad'}>
            <p className="ad-say">The deployment mailbox&rsquo;s Gmail credentials, which bring vendor replies in for every house.</p>
            <p className="ad-say">This checks the credential, not that the push subscription is live; it does not prove a reply has arrived.</p>
            {mailWatch.value && <p className="ad-say">Read {stamp(mailWatch.asOf)}.</p>}
          </FoldRow>
          {mailWatch.error && <p role="alert">{mailWatch.value ? 'Gmail watch re-read failed, showing the last reading.' : `The Gmail watch status could not be read. ${mailWatch.error}`}</p>}
          {awaiting(providers) && <Arriving ready={false} label="Reading provider configuration…" shape={<SkeletonRows rows={5} rowHeight={53} />}>{null}</Arriving>}
          {providers.error && <p role="alert">{providers.value ? 'Provider re-read failed, showing the last reading.' : `Provider configuration is unavailable. ${providers.error}`}</p>}
          {providers.value?.providers.filter(provider => provider.id !== 'supabase').map(provider => (
            <FoldRow key={provider.id} label={provider.name} value={provider.status} tone={provider.configured ? 'plain' : 'warn'}>
              <p className="ad-say">{provider.desc}</p>
            </FoldRow>
          ))}
        </ListGroup>

        {operator && <ListGroup title="Receipts" aside="Latest 25">
          {awaiting(receipts) && <p role="status">Reading receipts…</p>}
          {receipts.error && <p role="alert">{receipts.value ? 'Receipt re-read failed, showing the last reading.' : `Operation receipts are unavailable. ${receipts.error}`}</p>}
          {receipts.value && operations.length === 0 && <p role="status">No platform operation has been recorded.</p>}
          {operations.slice(0, 3).map(receiptRow)}
          {operations.length > 3 && <FoldRow label="Earlier" value={`${operations.length - 3} more`} tone="quiet"><div className="ad-nested">{operations.slice(3).map(receiptRow)}</div></FoldRow>}
        </ListGroup>}
        <nav className="hl-foot" aria-label="House registers"><Link to="/settings">House settings</Link><Link to="/connections">Connections</Link><Link to="/logs">Activity ledger</Link></nav>
      </>}
    </div>
    <Sheet open={selection !== null} onClose={() => { if (!sending) setSelection(null); }} label={selection?.action === 'restart' ? 'Restart this agent for every house once you type its name; leaving changes nothing' : 'Stop this agent for every house once you type its name; leaving changes nothing'} title={selection?.action === 'restart' ? 'Restart this agent?' : 'Stop this agent?'} ground="charcoal">
      {selection && <div className="ad-sheet"><p>This will {selection.action} <strong>{selection.agent.agent_name}</strong> for <strong>every house on Mudavym</strong>. Work handled by this agent may be interrupted.</p>
        {selection.action === 'stop' && <p>A stop lasts only until the next deploy or process restart.</p>}
        <p>Leaving before confirmation changes nothing.</p>
        <label htmlFor="agent-confirmation">Type {selection.agent.agent_name} to confirm</label><input id="agent-confirmation" autoComplete="off" value={confirmation} disabled={sending} onChange={event => setConfirmation(event.target.value)} />
        <button type="button" className="hl-btn" data-tone="main" aria-busy={sending || undefined} disabled={sending || confirmation !== selection.agent.agent_name} onClick={() => void operate()}>{sending ? 'Waiting for the result…' : `Confirm ${selection.action}`}</button>
      </div>}
    </Sheet>
    <Sheet open={detail !== null} onClose={() => { detailToken.current++; setDetail(null); }} label="This agent's counters, read once; closing changes nothing" title={detail?.agent.agent_name.replace(/_/g, ' ') ?? ''} ground="charcoal">
      {detail && <div className="ad-sheet">
        {!detail.value && !detail.error && <p role="status">Reading…</p>}
        {detail.error && !detail.value && <p role="alert">This agent's counters could not be read. {detail.error}</p>}
        {detail.value && <dl className="ad-facts">
          <dt>Messages processed</dt><dd>{detail.value.metrics.messages.processed ?? '—'}</dd>
          <dt>Messages failed</dt><dd>{detail.value.metrics.messages.failed ?? '—'}</dd>
          <dt>Success rate</dt><dd>{detail.value.metrics.messages.success_rate ?? '—'}</dd>
          <dt>Average time</dt><dd>{detail.value.metrics.timing.avg_ms != null ? `${detail.value.metrics.timing.avg_ms.toFixed(1)}ms` : '—'}</dd>
          <dt>p95 time</dt><dd>{detail.value.metrics.timing.p95_ms != null ? `${detail.value.metrics.timing.p95_ms.toFixed(1)}ms` : '—'}</dd>
          <dt>Circuit breaker</dt><dd>{detail.value.circuit_breaker?.state ?? '—'}</dd>
          <dt>Queue size</dt><dd>{detail.value.queue_size ?? '—'}</dd>
          <dt>Active tasks</dt><dd>{detail.value.active_tasks ?? '—'}</dd>
          <dt>Uptime</dt><dd>{detail.value.metrics.activity.uptime_seconds != null ? `${Math.round(detail.value.metrics.activity.uptime_seconds / 60)} min` : '—'}</dd>
          <dt>Restarts</dt><dd>{detail.value.metrics.activity.restart_count ?? '—'}</dd>
        </dl>}
        {detail.asOf && <p className="ad-stale">Read {stamp(detail.asOf)}. Error text is not shown here; the activity ledger has what a house saw.</p>}
        <p className="ad-stale">Version {detail.agent.version ?? 'not recorded'}</p>
        {operator && <div className="ad-acts">{(['restart', 'stop'] as const).map(action => <button key={action} type="button" className="hl-btn" data-tone={action === 'stop' ? 'grave' : undefined} disabled={sending} onClick={() => { const agent = detail.agent; detailToken.current++; setDetail(null); setSelection({ agent, action }); setConfirmation(''); }}>{action === 'restart' ? 'Restart' : 'Stop'}</button>)}</div>}
      </div>}
    </Sheet>
  </main>;
}
