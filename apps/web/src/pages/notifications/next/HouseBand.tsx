/**
 * HouseBand — "what the house did on its own", in the `--calm` idiom.
 *
 * The calm contract (the same one ReceivingNext's credit drafts keep): a card
 * in this band is VISUALLY INCAPABLE of looking like something that was sent.
 * The edge is dashed, the chip names the author, and the line underneath says
 * what has NOT happened. The only forward control is a human one.
 *
 * WHAT QUALIFIES, structurally rather than by tone: a `draft_ready`
 * notification — the inbound responder understood a vendor's mail and drafted
 * a reply it deliberately did not send
 * (`common/orchestrator/inbound-responder.service.ts:1287`).
 *
 * WHAT USED TO QUALIFY AND NO LONGER LIVES HERE: a pending one-tap action the
 * house raised for itself. Those moved to the dashboard rail on 2026-09-03 by
 * the founder's decision (`pages/dashboard/next/OneTapPanel.tsx`), because an
 * action with a next step is work, not a line in a book, and the day-book is a
 * record. This band therefore holds only rows the inbox itself carries — which
 * is why it can never be more complete than the inbox read that fed it.
 */

import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Answer } from '@/components/house/Answer';
import type { Notification } from '@/services/api/notifications';
import { plainText, timeAgo } from './nt-format';

function DraftCard({ row, onRuleOff }: { row: Notification; onRuleOff: () => unknown }) {
  const to = row.actionUrl?.startsWith('/') ? row.actionUrl : '/communications';
  const title = plainText(row.title);
  const message = plainText(row.message);
  return (
    <li className="nt-draft" data-key={row.id}>
      <p className="nt-row__name">{title || 'A reply was drafted'}</p>
      <p className="nt-note">
        Drafted by the house · unsent · {timeAgo(row.timestamp ?? row.createdAt)}
      </p>
      <p className="nt-note mt-2">{message || 'The house read the vendor’s mail and wrote a reply.'}</p>
      <div className="nt-acts mt-2">
        <Link to={to} className="nt-btn nt-btn--soft mdv-press">
          Read the draft
          <ArrowRight size={16} strokeWidth={1.75} aria-hidden />
        </Link>
        <Answer run={onRuleOff} busy="Marking…" className="nt-btn mdv-press">
          <Check size={16} strokeWidth={1.75} aria-hidden />
          Mark done
        </Answer>
      </div>
    </li>
  );
}

export interface HouseBandProps {
  drafts: Notification[];
  /** The inbox itself could not be read — so "nothing" here is not a finding. */
  bookUnreadable: boolean;
  onRuleOff: (id: string) => unknown;
}

export function HouseBand({ drafts, bookUnreadable, onRuleOff }: HouseBandProps) {
  return (
    <section aria-labelledby="nt-house" className="nt-section">
      <h2 id="nt-house" className="nt-h2">
        What the house did on its own
      </h2>
      {drafts.length > 0 && (
        <p className="nt-note">Nothing has gone to the vendor — a person sends it, or nobody does.</p>
      )}
      <ul className="nt-list">
        {drafts.map((row) => (
          <DraftCard key={row.id} row={row} onRuleOff={() => onRuleOff(row.id)} />
        ))}
      </ul>
      {drafts.length === 0 && (
        <p role={bookUnreadable ? 'status' : undefined} className="nt-note">
          {bookUnreadable
            ? 'This band is empty because the inbox could not be read — not because the house has been idle.'
            : 'No drafted replies. They land here, unsent, until a person decides.'}
        </p>
      )}
      <Link to="/" className="nt-link">
        Tasks are on the dashboard
      </Link>
    </section>
  );
}

export default HouseBand;
