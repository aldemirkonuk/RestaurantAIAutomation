import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle } from 'lucide-react'
import { toast } from 'sonner'
import { StudioLayout } from './StudioLayout'
import { QueueTable } from './queue/QueueTable'
import { QueueItem } from './queue/QueueRow'
import { Badge } from '../../components/ui/badge'
import { EmptyState } from '../../components/ui/empty-state'
import { ActButton, useAct } from '../../components/mudavym'
import { Skeleton } from '../../components/ui/loading-skeleton'
import { studioRequest, studioJsonRequest, studioErrorMessage, libraryNotice, type LibraryReport } from './studioApi'

// Orchestrator, not the gateway — a relative /api/v1/studio/* path resolves to the
// NestJS gateway, which has no studio module, so both of these 404'd. See studioApi.ts.
function fetchQueue(): Promise<{ queue: QueueItem[]; total: number }> {
  return studioRequest<{ queue: QueueItem[]; total: number }>('/api/v1/studio/queue')
}

function decideOverride(id: string, decision: 'approved' | 'rejected', note?: string) {
  return studioJsonRequest<LibraryReport>(`/api/v1/studio/queue/${encodeURIComponent(id)}`, 'PATCH', {
    decision,
    note,
  })
}

export default function StudioApprovalQueue() {
  const queryClient = useQueryClient()
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['studio-queue'],
    queryFn: fetchQueue,
    refetchInterval: 30_000,
  })

  const mutation = useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: 'approved' | 'rejected'; note?: string }) =>
      decideOverride(id, decision, note),
    onSuccess: (data, { decision }) => {
      queryClient.invalidateQueries({ queryKey: ['studio-queue'] })
      toast.success(decision === 'approved' ? 'Override approved' : 'Override rejected')
      // An approval can complete a wine; whether it reached the library is said
      // separately, and a failure is never folded into "approved".
      const notice = libraryNotice(data)
      if (notice) toast[notice.tone](notice.title, { description: notice.description })
    },
    // studioJsonRequest throws on any non-2xx, so this is the only path a failed
    // decision can take — the success toast above cannot fire for a 404/403.
    onError: (err) => toast.error('Decision failed', { description: studioErrorMessage(err).slice(0, 160) }),
  })

  // It rejects on a refusal: the row's button answers it, onError says why.
  const handleDecide = (id: string, decision: 'approved' | 'rejected', note?: string) =>
    mutation.mutateAsync({ id, decision, note })

  const again = useAct(async () => {
    const read = await refetch()
    if (read.isError) throw read.error
  })

  const pending = data?.total ?? 0

  return (
    <StudioLayout>
      <div className="px-4 py-8 md:px-6">
        <div className="mb-6">
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-semibold text-slate-900">Override Approval Queue</h1>
            {/* A green "All clear" was rendered whenever `total` was absent — including
                when the fetch had failed. A dead endpoint must never read as an empty
                queue, so the success badge requires a loaded, non-erroring response. */}
            {isError ? (
              <Badge variant="destructive">Queue unavailable</Badge>
            ) : isLoading ? (
              <Badge variant="secondary">Loading…</Badge>
            ) : pending > 0 ? (
              <Badge variant="warning">{pending} pending</Badge>
            ) : (
              <Badge variant="success">All clear</Badge>
            )}
          </div>
          <p className="text-sm text-slate-600 mt-1">
            Review and approve field overrides submitted by certified contributors.
          </p>
        </div>

        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => <Skeleton key={i} className="h-16 w-full rounded-xl" />)}
          </div>
        ) : isError ? (
          <div className="text-center py-16 text-sm text-red-700">
            Could not load the approval queue — {studioErrorMessage(error)}{' '}
            <ActButton tone="none" state={again.state} doneLabel="Read" failedLabel="Not read" onClick={() => void again.go()}
                    className="studio-btn min-h-11 items-center px-3 underline hover:no-underline">Refresh</ActButton>
          </div>
        ) : (data?.queue ?? []).length === 0 ? (
          <div className="flex items-center justify-center py-24">
            <EmptyState
              size="md"
              icon={<CheckCircle className="w-full h-full" />}
              title="All caught up"
              description="No overrides are waiting for approval. The queue is clear."
            />
          </div>
        ) : (
          <QueueTable items={data!.queue} onDecide={handleDecide} />
        )}
      </div>
    </StudioLayout>
  )
}
