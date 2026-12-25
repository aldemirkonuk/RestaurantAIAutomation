import { Database } from 'lucide-react'
import { Badge } from '../../components/ui/badge'
import { useStudioSessionStore } from '../../stores/useStudioSessionStore'

export function SessionSummary() {
  const { sessionId, records, isExtracting, clearSession } = useStudioSessionStore()
  if (!sessionId) return null

  return (
    <div className="flex items-center gap-3 py-2 text-sm text-slate-600">
      <Database className="w-4 h-4 text-slate-400 flex-shrink-0" />
      <span className="text-xs font-mono text-slate-600">{sessionId.slice(0, 12)}</span>
      <Badge variant="secondary">{records.length} records</Badge>
      {isExtracting ? (
        <Badge variant="warning" className="flex items-center gap-1">
          Extracting
        </Badge>
      ) : (
        <Badge variant="success">Complete</Badge>
      )}
      <button
        onClick={() => clearSession()}
        className="min-h-11 text-xs text-slate-600 hover:text-red-700 underline cursor-pointer ml-auto"
      >
        Clear session
      </button>
    </div>
  )
}
