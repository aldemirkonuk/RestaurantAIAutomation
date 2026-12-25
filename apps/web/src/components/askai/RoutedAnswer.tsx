import { Link } from 'react-router-dom'
import type { FigureCell } from './ask-route'
import type { RoutedResult } from './useAskRoute'
import './ask-panel.css'

/** Money keeps its own currency; without one the number is printed bare and says so. */
export function figureText(c: FigureCell): string {
  if (typeof c.value === 'string') return c.value
  if (c.unit === 'money') {
    if (!c.currency) return `${c.value.toLocaleString(undefined, { maximumFractionDigits: 2 })} (no currency set)`
    try {
      return c.value.toLocaleString(undefined, { style: 'currency', currency: c.currency })
    } catch {
      return `${c.value.toLocaleString()} ${c.currency}`
    }
  }
  return `${c.value.toLocaleString()}${c.unit ? ` ${c.unit}` : ''}`
}

export function RoutedAnswer({
  result,
  busy,
  onPick,
  onAnyway,
  onDraft,
  proposing = false,
}: {
  result: RoutedResult
  busy: boolean
  onPick: (words: string) => void
  /** Sends the same words to the books after all. */
  onAnyway: (words: string) => void
  /** Sends the same words to be drafted after all; only a seal applies what comes back. */
  onDraft: (words: string) => void
  /** The person had chosen to propose, so drafting is always offered. */
  proposing?: boolean
}) {
  const failed = result.kind === 'failed' || (result.kind === 'figures' && result.answer.status === 'could_not_read')
  // Words read as a command may have been a question; a refusal by role or house has no way round it.
  const missed = result.kind === 'refused' && result.decision.reason === 'no_such_act'
  return (
    <article className="mdv-askp__folio" data-testid="ask-routed" data-kind={result.kind} role={failed ? 'alert' : 'status'}>
      <p className="mdv-askp__q">{result.words}</p>
      {result.kind === 'failed' && <p className="mdv-askp__line">{result.line}</p>}
      {result.kind === 'refused' && (
        <>
          <p className="mdv-askp__line">{result.decision.line}</p>
          {(result.decision.href || missed) && (
            <p className="mdv-askp__acts">
              {result.decision.href && (
                <Link className="mdv-link" to={result.decision.href}>
                  Open {result.decision.hrefTitle}
                </Link>
              )}
              {missed && (result.decision.draft || proposing) && (
                <button type="button" className="mdv-link" disabled={busy} onClick={() => onDraft(result.words)}>
                  Draft it for a seal
                </button>
              )}
              {missed && (
                <button type="button" className="mdv-link" disabled={busy} onClick={() => onAnyway(result.words)}>
                  Ask the books
                </button>
              )}
            </p>
          )}
        </>
      )}
      {result.kind === 'ask_back' && (
        <>
          <p className="mdv-askp__title">{result.decision.question}</p>
          <p className="mdv-askp__acts">
            {result.decision.options.map((o) => (
              <button key={o.text} type="button" className="mdv-chip" disabled={busy} onClick={() => onPick(o.text)}>
                {o.title}
              </button>
            ))}
            <button type="button" className="mdv-link" disabled={busy} onClick={() => onAnyway(result.words)}>
              Ask the books
            </button>
          </p>
        </>
      )}
      {result.kind === 'figures' && (
        <>
          <p className="mdv-askp__title">
            {result.answer.title}
            {result.answer.headline && `: ${figureText(result.answer.headline)}`}
          </p>
          <p className="mdv-askp__line">{result.answer.line}</p>
          {result.answer.rows.length > 0 && (
            <dl className="mdv-askp__rows">
              {result.answer.rows.map((r, i) => (
                <div key={`${r.label}:${i}`}>
                  <dt>{r.label}</dt>
                  <dd>
                    {figureText(r)}
                    {r.note && <small>{r.note}</small>}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <p className="mdv-askp__acts">
            {result.answer.covers && <span className="mdv-askp__quiet">{result.answer.covers}</span>}
            {result.answer.href && (
              <Link className="mdv-link" to={result.answer.href}>
                Open {result.answer.hrefTitle}
              </Link>
            )}
          </p>
        </>
      )}
    </article>
  )
}
