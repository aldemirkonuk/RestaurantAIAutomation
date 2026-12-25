/**
 * Documents and reports, the Sorting Office (06-pages/documents-reports.md §1b):
 * what waits for a person first, oldest debt first, then the house's reports,
 * then the other registers as countable lines.
 *
 * Every count comes from its own register: unknown is an em dash, a filled window
 * is a floor (≥), and no two registers are ever added together (ADR 0086: a
 * report, an invoice, a thread and an audit line share no unit). A report whose
 * file was never attached says so (OD-81).
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ActButton, SkeletonRows, useAct } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import { PageHead } from '@/components/mudavym/PageHead';
import { SlidingPill } from '@/components/mudavym/SlidingPill';
import { useAuth } from '../../../contexts/AuthContext';
import {
  REPORT_TYPES,
  getReportCrossFile,
  refileReport,
  type GeneratedReport,
  type ReportType,
} from '../../../services/api/reports';
import { EM, GE, SANS, fmtDate, labelize } from './so-format';
import { SO_SERVER_WINDOWS, settledError, useSortingOfficeData } from './useSortingOfficeData';
import { IncompleteOrders, useIncompleteOrdersSettled } from './IncompleteOrders';
import { BookRow } from '../../../components/documents/BookRow';
import '../../../components/documents/books.css';
import './sorting-office.css';

/** The registers land together; past this the page is drawn with what has answered. */
const HOLD_MS = 1200;
const WAITING_SHOWN = 3;
const REPORTS_SHOWN = 5;
const REPORTS_LISTED = 20;

const count = (value: number | null, capped = false) => (value === null ? EM : `${capped ? GE : ''}${value}`);

/** One of the other registers: its name, its own count, and the way in. */
function Register({ name, to, figure, sub, title }: { name: string; to: string; figure: string; sub: ReactNode; title?: string }) {
  return (
    <section aria-label={name}>
      <Link to={to} className="bk-row" title={title}>
        <span className="bk-main">
          <span className="bk-name">{name}</span>
          <span className="bk-sub">{sub}</span>
        </span>
        <span className="bk-end bk-sum">{figure}</span>
      </Link>
    </section>
  );
}

/** One report, open to read. */
function ReadingPane({ report, onRefiled }: { report: GeneratedReport; onRefiled: () => void }) {
  const fileUrl = report.pdfUrl ?? report.excelUrl ?? report.csvUrl ?? null;
  const shareLink = `${window.location.origin}/documents-reports?doc=${report.id}`;
  const copy = useAct(async () => {
    if (!navigator.clipboard) throw new Error('no clipboard');
    await navigator.clipboard.writeText(shareLink);
  });
  const { state: copied, reset: copyAgain } = copy;
  useEffect(() => {
    if (copied !== 'failed') return;
    const t = setTimeout(copyAgain, 2000);
    return () => clearTimeout(t);
  }, [copied, copyAgain]);
  const [filingOpen, setFilingOpen] = useState(false);
  const [filing, setFiling] = useState<'idle' | 'busy' | 'failed'>('idle');
  const [filingAs, setFilingAs] = useState<ReportType | null>(null);
  const filingRef = useRef(false); // synchronous double-submit lock
  const { activeRestaurantId } = useAuth();
  // Opened from a row further down the page: the reader lands on its title.
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);

  // The other registers holding this report's period; an unknown one stays unknown.
  const rid = activeRestaurantId ?? '';
  const crossQ = useQuery({
    queryKey: ['sorting-office', 'cross-file', rid, report.id],
    queryFn: () => getReportCrossFile(report.id),
    staleTime: 60_000,
  });

  const refile = (t: ReportType) => {
    if (t === report.reportType || filingRef.current) return;
    filingRef.current = true;
    setFiling('busy');
    setFilingAs(t);
    refileReport(report.id, t).then(
      () => {
        filingRef.current = false;
        setFiling('idle');
        setFilingOpen(false);
        onRefiled(); // the drawers re-read their own registers
      },
      () => {
        filingRef.current = false;
        setFiling('failed');
      },
    );
  };

  return (
    <article className="so-paper mdv-arrive">
      <p className="so-meta">
        {`House report · ${labelize(report.reportType || 'report')}`}
        {report.createdAt ? ` · written ${fmtDate(report.createdAt)}` : ''}
        {report.periodStart && report.periodEnd
          ? ` · covers ${fmtDate(report.periodStart)} – ${fmtDate(report.periodEnd)}`
          : ''}
      </p>
      <h2 ref={title} tabIndex={-1} style={{ outline: 'none' }}>{report.title || 'Untitled report'}</h2>
      <div className="so-acts">
        {fileUrl ? (
          <a href={fileUrl} target="_blank" rel="noreferrer" className="bk-btn bk-btn--main">
            Open the file ↗
          </a>
        ) : (
          <span className="so-meta" style={{ paddingRight: 16 }}>No file was attached</span>
        )}
        <ActButton
          tone="none"
          className="bk-btn"
          state={copy.state}
          doneLabel="Link copied"
          failedLabel="The link was not copied"
          onClick={() => void copy.go()}
        >
          {copy.state === 'failed' ? 'Copy failed — use the address bar' : 'Copy share link'}
        </ActButton>
        <button
          type="button"
          className="bk-btn"
          onClick={() => {
            setFilingOpen((o) => !o);
            setFiling('idle'); // a past failure is not this session's state
          }}
          aria-expanded={filingOpen}
        >
          File to…
        </button>
      </div>
      <Collapse open={filingOpen} unmountWhenClosed>
        <div className="so-acts" role="group" aria-label="File under">
          {REPORT_TYPES.map((t) => (
            <ActButton
              key={t}
              tone="none"
              className="bk-btn"
              state={filingAs === t ? filing : 'idle'}
              busyLabel="Filing"
              failedLabel="Not filed"
              disabled={t === report.reportType || (filing === 'busy' && filingAs !== t)}
              onClick={() => refile(t)}
            >
              {`${labelize(t)}${t === report.reportType ? ' · current' : ''}`}
            </ActButton>
          ))}
          {filing === 'failed' && <span className="so-meta" role="alert">The re-file did not take — try again.</span>}
        </div>
      </Collapse>
      <div className="so-text">
        {report.summary ? (
          report.summary.split(/\n{2,}/).map((para, i) => <p key={i}>{para}</p>)
        ) : (
          <p>
            This report has no written summary
            {fileUrl ? '; what it says is in the file.' : ', and its file was never attached: it was not made, so nothing is missing from your downloads.'}
          </p>
        )}
      </div>
      <div className="so-cross">
        {/* settledError, not `crossQ.isError`: a fetch in flight is never a verdict. */}
        {settledError(crossQ) ? (
          <span>The cross-file could not be checked.</span>
        ) : crossQ.data === undefined ? (
          <span>{`Cross-filed under: ${EM}`}</span>
        ) : (
          <>
            <span>Same period:</span>
            <Link to="/receipts" className="bk-link">
              {/* A null register is unknown: the dash, never a measured zero. */}
              {crossQ.data.paper === null
                ? `Vendor paper (${EM})`
                : `Vendor paper (${crossQ.data.paper.count} document${
                    crossQ.data.paper.count === 1 ? '' : 's'
                  }${crossQ.data.paper.sample ? ` · ${crossQ.data.paper.sample}` : ''})`}
            </Link>
            <Link to="/communications" className="bk-link">
              {crossQ.data.conversations === null
                ? `Conversations (${EM})`
                : `Conversations (${crossQ.data.conversations.count} thread${
                    crossQ.data.conversations.count === 1 ? '' : 's'
                  })`}
            </Link>
          </>
        )}
      </div>
    </article>
  );
}

export default function DocumentsReportsNext() {
  const data = useSortingOfficeData();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [allWaiting, setAllWaiting] = useState(false);
  const [allReports, setAllReports] = useState(false);
  const [rollOpen, setRollOpen] = useState(false);

  // Honour the page's own share links: ?doc=<id> preselects that report.
  const docParam = searchParams.get('doc');
  useEffect(() => {
    if (docParam) setSelectedId(docParam);
  }, [docParam]);

  const selected = data.reports.find((r) => r.id === selectedId) ?? null;

  // What needs a person is one place; what is only kept is the other.
  const filed = searchParams.get('view') === 'filed';
  const setView = (v: 'waiting' | 'filed') =>
    setSearchParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete('doc');
        if (v === 'filed') next.set('view', v);
        else next.delete('view');
        return next;
      },
      { replace: true },
    );
  const waiting = data.waiting;
  const listed = data.reports.slice(0, allReports ? REPORTS_LISTED : REPORTS_SHOWN);
  const back = (
    <button type="button" className="bk-link" onClick={() => { setSelectedId(null); setView('filed'); }}>
      ← All reports
    </button>
  );
  /** Nothing filed anywhere yet: one thing to do, said once. */
  const firstDay = !data.anyError && waiting?.length === 0 && data.reportsTotal === 0 && data.paperCount === 0;
  const roll = data.todayRoutine;
  const again = useAct(data.refetch);
  const neverArrivedSettled = useIncompleteOrdersSettled();
  const settled = data.settled && neverArrivedSettled;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (shown) return;
    if (settled) return setShown(true);
    const t = setTimeout(() => setShown(true), HOLD_MS);
    return () => clearTimeout(t);
  }, [settled, shown]);
  const holding = !shown && !settled;
  const reading = !!selectedId && (!!selected || data.reportsKnown);

  return (
    <div
      className="mudavym min-h-screen"
      style={{ background: 'var(--paper-0, #FAF7F1)', color: 'var(--ink-1, #211C16)', fontFamily: SANS }}
    >
      <div className="so-page">
        <PageHead
          title="Documents & Reports"
          status={holding || (!filed && !reading && !firstDay) ? undefined : waiting === null ? `${EM} waiting for you` : waiting.length === 0 ? 'Nothing waiting for you' : `${count(waiting.length, data.paperNeedsReviewCapped)} waiting for you`}
        >
          {!reading && (
            <SlidingPill<'waiting' | 'filed'>
              role="tablist"
              ariaLabel="Documents and reports"
              value={filed ? 'filed' : 'waiting'}
              onChange={setView}
              options={[
                { value: 'waiting', label: 'Waiting' },
                { value: 'filed', label: 'Filed' },
              ]}
            />
          )}
        </PageHead>

        {holding && (
          <div className="mdv-sk so-wait" aria-busy="true">
            <span className="sr-only" role="status">Reading the registers…</span>
            <SkeletonRows rows={10} rowHeight={72} />
          </div>
        )}

        {!holding && data.anyError && (
          <div role={data.hasData ? 'status' : 'alert'} aria-label="Registers not read" className="so-note">
            <span>
              {data.hasData
                ? `It could not be refreshed: ${data.errorMessage}.${filed ? ` Its last answer is below, or ${EM}.` : ''}`
                : `The registers could not be reached (${data.errorMessage}) — every count shows ${EM}; nothing below is claimed.`}
            </span>
            <ActButton tone="none" className="bk-btn" state={again.state} doneLabel="Read" failedLabel="Still not read" onClick={() => void again.go()}>
              Try again
            </ActButton>
          </div>
        )}

        {!holding && (
        <div className={`mdv-arrive ${filed && !reading ? 'so-grid so-grid--filed' : 'so-grid'}`}>
          {reading ? (
            <section aria-label="Reading pane">
              {back}
              {selected ? (
                <ReadingPane key={selected.id} report={selected} onRefiled={() => void data.refetch().catch(() => undefined)} />
              ) : (
                <p className="so-quiet">
                  That report is no longer here. It may have been deleted, or it belongs to another restaurant.
                </p>
              )}
            </section>
          ) : (
            <div className="so-main">
              {filed ? (
                <section aria-label="House reports">
                  <h2 className="bk-head">
                    Reports <span className="bk-count">{count(data.reportsTotal)}</span>
                  </h2>
                  {data.reportsKnown && data.reports.length === 0 ? (
                    <p className="so-quiet">The house has written no reports yet.</p>
                  ) : (
                    <div className="bk-list">
                      {listed.map((r) => (
                        <button key={r.id} type="button" onClick={() => setSelectedId(r.id)} className="bk-row">
                          <span className="bk-main">
                            <span className="bk-name" title={r.title || undefined}>{r.title || 'Untitled report'}</span>
                            <span className="bk-sub">{labelize(r.reportType || 'report')}</span>
                          </span>
                          <span className="bk-end bk-sub">{fmtDate(r.createdAt)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {(data.reports.length > REPORTS_SHOWN || (data.reportsTotal ?? 0) > data.reports.length) && (
                    <div className="so-more">
                      {data.reports.length > REPORTS_SHOWN && (
                        <button type="button" className="bk-link" aria-expanded={allReports} onClick={() => setAllReports((v) => !v)}>
                          {allReports ? 'Show the newest only' : `Show ${Math.min(data.reports.length, REPORTS_LISTED) - REPORTS_SHOWN} more`}
                        </button>
                      )}
                      {data.reportsTotal !== null && data.reportsTotal > Math.min(data.reports.length, REPORTS_LISTED) && (
                        <p className="bk-sub" style={{ margin: 0 }}>
                          {data.reportsTotal - Math.min(data.reports.length, REPORTS_LISTED)} more filed, older than these
                        </p>
                      )}
                    </div>
                  )}
                </section>
              ) : (
                <>
                  {firstDay ? (
                    <div className="so-first">
                      <h2>Nothing is filed yet</h2>
                      <p>Add your first invoice or delivery note and it is filed here, with what needs you on top.</p>
                      <Link to="/receipts" className="bk-btn bk-btn--main">
                        Add a paper
                      </Link>
                    </div>
                  ) : (
                    <section aria-label="Waiting on you">
                      <h2 className="bk-head">
                        Waiting for you{' '}
                        <span className="bk-count">{count(waiting === null ? null : waiting.length, data.paperNeedsReviewCapped)}</span>
                      </h2>
                      {waiting === null ? (
                        <p className="so-quiet">Its registers haven’t all answered, so the oldest cannot be named yet.</p>
                      ) : waiting.length === 0 ? (
                        <p className="so-quiet">Nothing needs you.</p>
                      ) : (
                        <>
                          <div className="bk-list">
                            {waiting.slice(0, allWaiting ? undefined : WAITING_SHOWN).map((w) => (
                              <Link key={w.key} to={w.href} className="bk-row">
                                <span className="bk-main">
                                  <span className="bk-name" title={w.title}>{w.title}</span>
                                  <span className="bk-sub">{w.detail}</span>
                                </span>
                                <span className="bk-end bk-sub">{fmtDate(w.since)}</span>
                              </Link>
                            ))}
                          </div>
                          {waiting.length > WAITING_SHOWN && (
                            <div className="so-more">
                              <button type="button" className="bk-link" aria-expanded={allWaiting} onClick={() => setAllWaiting((v) => !v)}>
                                {allWaiting ? 'Show the oldest only' : `Show ${waiting.length - WAITING_SHOWN} more`}
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </section>
                  )}

                  <IncompleteOrders />
                </>
              )}
            </div>
          )}

          {filed && !reading && (
          <aside aria-label="Other registers" className="so-side">
            <Register
              name="Vendor paper"
              to="/receipts"
              figure={count(data.paperCount, data.paperCapped)}
              sub={
                /* A floored count is never singular: "≥1" means one or more. */
                `${count(data.paperNeedsReviewCount, data.paperNeedsReviewCapped)} ${
                  data.paperNeedsReviewCount === 1 && !data.paperNeedsReviewCapped ? 'needs' : 'need'
                } review`
              }
            />
            <Register
              name="Conversations"
              to="/communications"
              figure={count(data.threadsTotal)}
              sub={data.draftsPending === null ? `${EM} drafts waiting` : `${data.draftsPending} draft${data.draftsPending === 1 ? '' : 's'} waiting`}
            />
            <Register
              name="System log"
              to="/logs"
              figure={count(data.timelineCount, data.timelineCapped)}
              sub={data.timelineCapped ? 'latest window' : 'recent entries'}
              title={`the gateway returns at most ${SO_SERVER_WINDOWS.TIMELINE} events per read`}
            />
            <section aria-label="Filed itself today">
              <BookRow
                name="Filed itself today"
                figure={roll === null ? EM : roll.count === 0 ? '0' : `${count(roll.count, roll.countCapped)} ${roll.count === 1 && !roll.countCapped ? 'entry' : 'entries'}`}
                open={rollOpen}
                onToggle={roll && roll.count > 0 ? () => setRollOpen((v) => !v) : undefined}
              >
                {roll && (
                  <p>
                    {Array.from(roll.bySource.entries())
                      .map(([src, n]) => `${n} ${src.replace(/_/g, ' ')}`)
                      .join(' · ')}
                  </p>
                )}
                <Link to="/logs" className="bk-link">
                  Open the log
                </Link>
              </BookRow>
            </section>
          </aside>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
