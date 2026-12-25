/**
 * Credit requests the house drafted and nobody has sent (`state: open`).
 *
 * A draft must never look sent: the list is dashed, the heading says not sent,
 * and the only way forward is the hold, a person's own gesture that runs the
 * real open → requested transition. A refusal is stated where it happened and
 * the hold resets.
 */

import { useState } from 'react';
import { HoldToApprove } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import type { ProcurementCredit } from '@/services/api/credits';
import { STATE_WORDS, reasonWords } from '@/services/api/credit-words';
import { fmtMoney } from '@/lib/mudavym/format';
import { useReflow } from '@/lib/mudavym/pageMotion';
import { PressAct } from './PressAct';
import { fmtDate, num } from './rc-format';
import { useApproveCreditDraft, type CreditDraftsData } from './useReceivingNextData';

function DraftCard({ draft }: { draft: ProcurementCredit }) {
  const approve = useApproveCreditDraft();
  const [expanded, setExpanded] = useState(false);
  // In the claim's own currency (procurement_credits.currency), never a
  // hardcoded dollar: a lira claim read "$120.00" on a TRY house.
  const claimed = fmtMoney(num(draft.claimed_amount), draft.currency ?? null);
  // Bumped after a refusal so the die remounts at rest instead of staying sealed.
  const [attempt, setAttempt] = useState(0);
  const [refusal, setRefusal] = useState<string | null>(null);

  const onApprove = () => {
    setRefusal(null);
    approve.mutate(draft.id, {
      onError: (err) => {
        const msg = (err as { message?: string })?.message ?? 'request failed';
        setRefusal(`The gateway refused (${msg}) — still drafted, nothing sent.`);
        setAttempt((a) => a + 1);
      },
    });
  };

  return (
    <li className="rcv-item" data-key={draft.id}>
      <button type="button" className="rcv-row" aria-expanded={expanded} onClick={() => setExpanded((e) => !e)}>
        <span>
          <span className="rcv-strong">{reasonWords(draft.reason)}</span>
          {draft.summary && <span>{draft.summary}</span>}
          <span className="rcv__cap">
            Opened {fmtDate(draft.opened_at)}
            {draft.self_evidenced && (
              <span className="rcv-tag" title="Provable from the vendor's own paperwork">
                {' '}
                · Provable
              </span>
            )}
          </span>
        </span>
        <span className="rcv-strong rcv__num">{claimed}</span>
        <span className="rcv-row__turn" aria-hidden="true" />
      </button>
      <Collapse open={expanded}>
        <div className="rcv-open">
          {draft.notes && draft.notes !== draft.summary && <p>{draft.notes}</p>}
          <p>
            {STATE_WORDS[draft.state] ?? draft.state}
            {draft.document_id ? ' · document attached' : ' · no document attached'}
            {draft.order_id ? ` · order ${draft.order_id.slice(0, 8)}` : ''}
          </p>
          <div>
            <HoldToApprove
              key={`credit-${draft.id}-${attempt}`}
              label={`Hold to send the request — ${claimed}`}
              approvedLabel="Requested — it is with the vendor now"
              disabled={approve.isPending}
              onApprove={onApprove}
            />
            {refusal && (
              <p role="alert" style={{ marginTop: 4, color: 'var(--alarm)' }}>
                {refusal}
              </p>
            )}
          </div>
        </div>
      </Collapse>
    </li>
  );
}

export function RcCreditDrafts({ data }: { data: CreditDraftsData }) {
  const { drafts, hasData, isError, refetch } = data;
  const reflow = useReflow<HTMLUListElement>(drafts.map((d) => d.id).join('|'));

  return (
    <section aria-label="Drafted credit requests">
      <div className="rcv__top">
        <h2>Drafted, not sent</h2>
      </div>

      {isError && (
        <div role="alert" className="rcv-note rcv-note--warn">
          <p>Drafts could not be loaded — how many exist is unknown.</p>
          <div className="rcv-acts">
            <PressAct className="rcv-btn" onAct={refetch} doneLabel="Read">
              Try again
            </PressAct>
          </div>
        </div>
      )}

      {!hasData && !isError && <div className="rcv-ghost" role="status" aria-busy="true" aria-label="Reading the drafts" />}

      {hasData && drafts.length === 0 && (
        <div className="rcv-empty">
          <h3>No credit request is waiting on a person</h3>
          <p>When a count comes up short, the claim is drafted here for you.</p>
        </div>
      )}

      {drafts.length > 0 && (
        <ul ref={reflow} className="rcv-list rcv-list--unsent">
          {drafts.map((d) => (
            <DraftCard key={d.id} draft={d} />
          ))}
        </ul>
      )}
    </section>
  );
}

export default RcCreditDrafts;
