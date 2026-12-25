import { useState } from 'react'
import { Check, X, ExternalLink, ArrowRight } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { Badge } from '../../../components/ui/badge'
import { ActButton, useAct } from '../../../components/mudavym'
import { Collapse } from '../../../components/mudavym/Collapse'
import { TrustProgress } from './TrustProgress'

export interface QueueItem {
  id: string
  submission_id: string
  actor_id: string
  field_name: string
  old_value: string | null
  new_value: string
  old_confidence: number | null
  reason: string | null
  citation_url: string | null
  promotion_status: string
  created_at: string
  actor_email?: string
  actor_role?: string
  trust_count?: number
  wine_name?: string
  vintage?: string
}

interface QueueRowProps {
  item: QueueItem
  /** Rejects when the server refused: the button then says so instead of ticking. */
  onDecide: (id: string, decision: 'approved' | 'rejected', note?: string) => Promise<unknown>
}

export function QueueRow({ item, onDecide }: QueueRowProps) {
  const [isRejecting, setIsRejecting] = useState(false)
  const [rejectNote, setRejectNote] = useState('')
  const approve = useAct(() => onDecide(item.id, 'approved'))
  const reject = useAct(() => onDecide(item.id, 'rejected', rejectNote))
  // One decision a row: once an answer is out, or in, the other is not offered.
  const settled = (s: string) => s === 'busy' || s === 'done'

  const isCertifiedContributor = item.actor_role === 'certified_contributor'

  return (
    <tr
      data-key={item.id}
      className="border-b border-slate-100 last:border-0"
    >
      <td className="px-4 py-3 min-w-[200px]">
        <div className="text-sm font-medium text-slate-900">
          {item.wine_name ?? '(unknown)'}
        </div>
        {item.vintage && <div className="text-xs text-slate-600">{item.vintage}</div>}
      </td>
      <td className="px-4 py-3 min-w-[120px]">
        <Badge variant="secondary" size="sm">{item.field_name}</Badge>
      </td>
      <td className="px-4 py-3 min-w-[280px]">
        <div className="flex items-center gap-1 flex-wrap">
          {item.old_value ? (
            <span className="text-sm text-slate-600 line-through">{item.old_value}</span>
          ) : (
            <span className="text-xs italic text-slate-600">empty</span>
          )}
          <ArrowRight className="w-3 h-3 text-slate-400 flex-shrink-0" />
          <span className="text-sm text-slate-900 font-medium">{item.new_value}</span>
        </div>
      </td>
      <td className="px-4 py-3 min-w-[140px]">
        <div className="flex items-center gap-1.5">
          <div className="w-7 h-7 rounded-full bg-wine-100 text-wine-600 text-xs font-semibold flex items-center justify-center flex-shrink-0">
            {(item.actor_email ?? 'U').slice(0, 2).toUpperCase()}
          </div>
          <div>
            <div className="text-xs text-slate-600 truncate max-w-[100px]">{item.actor_email ?? item.actor_id.slice(0, 8)}</div>
            {isCertifiedContributor && (
              <Badge variant="secondary" size="sm">Contributor</Badge>
            )}
          </div>
        </div>
      </td>
      <td className="px-4 py-3 min-w-[220px]">
        {item.reason ? (
          <span className="text-xs text-slate-600 line-clamp-2" title={item.reason}>{item.reason}</span>
        ) : (
          <span className="text-xs text-slate-600 italic">no reason</span>
        )}
      </td>
      <td className="px-4 py-3 w-[60px]">
        {item.citation_url && (
          <a href={item.citation_url} target="_blank" rel="noopener noreferrer"
             aria-label={`Citation for ${item.wine_name ?? 'this wine'}, ${item.field_name}`}
             className="-m-3 inline-flex h-11 w-11 items-center justify-center text-blue-600 hover:text-blue-700">
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
      </td>
      <td className="px-4 py-3 min-w-[100px]">
        <span className="text-xs text-slate-600">
          {formatDistanceToNow(new Date(item.created_at), { addSuffix: true })}
        </span>
      </td>
      <td className="px-4 py-3 min-w-[160px]">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1">
            <ActButton
              tone="none"
              state={approve.state}
              doneLabel="Approved"
              failedLabel="Not approved"
              onClick={() => void approve.go()}
              disabled={isRejecting || settled(reject.state)}
              className="studio-btn mdv-press items-center px-3 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 min-h-[44px] disabled:opacity-50"
            >
              <span className="inline-flex items-center gap-1"><Check className="w-3.5 h-3.5" /> Approve</span>
            </ActButton>
            {!isRejecting && (
              <button
                onClick={() => setIsRejecting(true)}
                disabled={settled(approve.state)}
                className="mdv-press flex items-center gap-1 px-3 py-2 text-xs font-semibold border border-red-300 text-red-700 rounded-lg hover:bg-red-50 min-h-[44px] disabled:opacity-50"
              >
                <X className="w-3.5 h-3.5" /> Reject
              </button>
            )}
          </div>

          {/* Inline rejection note — D-05 spirit: no modal */}
          <Collapse open={isRejecting} unmountWhenClosed>
                <textarea
                  value={rejectNote}
                  onChange={(e) => setRejectNote(e.target.value)}
                  placeholder="Optional: reason for rejection (sent to contributor)"
                  aria-label="Reason for rejection"
                  className="w-full text-xs border border-slate-200 rounded px-2 py-1 resize-none mt-1"
                  rows={2}
                />
                <div className="flex items-center gap-1 mt-1">
                  <ActButton
                    tone="none"
                    state={reject.state}
                    doneLabel="Rejected"
                    failedLabel="Not rejected"
                    onClick={() => void reject.go()}
                    className="studio-btn mdv-press min-h-11 items-center text-xs bg-red-600 text-white px-3 rounded-lg hover:bg-red-700"
                  >
                    Confirm Rejection
                  </ActButton>
                  <button
                    onClick={() => setIsRejecting(false)}
                    disabled={settled(reject.state)}
                    className="min-h-11 px-3 text-xs text-slate-600 hover:underline"
                  >
                    Cancel
                  </button>
                </div>
          </Collapse>

          {/* D-12 trust progress — only for certified_contributors */}
          {isCertifiedContributor && typeof item.trust_count === 'number' && (
            <TrustProgress approved={item.trust_count} threshold={5} />
          )}
        </div>
      </td>
    </tr>
  )
}
