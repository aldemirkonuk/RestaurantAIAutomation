import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { UserPlus, Users } from 'lucide-react'
import { StudioLayout } from './StudioLayout'
import { ContributorTable, Contributor } from './certify/ContributorTable'
import { InviteDialog } from './certify/InviteDialog'
import { EmptyState } from '../../components/ui/empty-state'
import { ActButton, useAct } from '../../components/mudavym'
import { Skeleton } from '../../components/ui/loading-skeleton'
import { studioRequest, studioJsonRequest, studioErrorMessage } from './studioApi'

// Orchestrator, not the gateway — see studioApi.ts.
function fetchContributors(): Promise<{ contributors: Contributor[] }> {
  return studioRequest<{ contributors: Contributor[] }>('/api/v1/studio/contributors')
}

export default function StudioCertify() {
  const [inviteOpen, setInviteOpen] = useState(false)
  const queryClient = useQueryClient()
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['studio-contributors'],
    queryFn: fetchContributors,
    refetchInterval: 60_000,
  })

  const contributors = data?.contributors ?? []
  const active = contributors.filter((c) => !c.revoked_at).length
  const again = useAct(async () => {
    const read = await refetch()
    if (read.isError) throw read.error
  })

  // These two previously ignored `resp.ok` entirely: the request 404'd at the gateway,
  // the promise still resolved, and ContributorTable toasted "Contributor revoked" for a
  // revoke that never happened. studioJsonRequest throws on any non-2xx, so the caller's
  // catch is now the only path a failure can take.
  const handleRevoke = async (userId: string) => {
    await studioJsonRequest(`/api/v1/studio/contributors/${encodeURIComponent(userId)}/revoke`, 'PATCH')
    queryClient.invalidateQueries({ queryKey: ['studio-contributors'] })
  }

  const handleToggleEnable = async (userId: string, enable: boolean) => {
    await studioJsonRequest(
      `/api/v1/studio/contributors/${encodeURIComponent(userId)}/${enable ? 'enable' : 'disable'}`,
      'PATCH',
    )
    queryClient.invalidateQueries({ queryKey: ['studio-contributors'] })
  }

  return (
    <StudioLayout>
      <div className="px-4 py-8 md:px-6">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Certified Contributors</h1>
            {/* "0 active contributors" is what a dead endpoint used to look like. */}
            <p className={`text-sm mt-1 ${isError ? 'text-red-700' : 'text-slate-600'}`}>
              {isError ? 'Contributor list unavailable' : isLoading ? 'Reading the contributors…' : `${active} active contributors`}
            </p>
          </div>
          <button
            onClick={() => setInviteOpen(true)}
            className="mdv-press flex min-h-11 items-center gap-2 bg-wine-600 text-white px-4 rounded-xl text-sm font-semibold hover:bg-wine-700 shadow-sm"
          >
            <UserPlus className="w-4 h-4" />
            Invite Contributor
          </button>
        </div>

        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => <Skeleton key={i} className="h-16 w-full rounded-xl" />)}
          </div>
        ) : isError ? (
          <div className="text-center py-16 text-sm text-red-700">
            Could not load contributors — {studioErrorMessage(error)}{' '}
            <ActButton
              tone="none"
              state={again.state}
              doneLabel="Read"
              failedLabel="Not read"
              onClick={() => void again.go()}
              className="studio-btn min-h-11 items-center px-3 underline hover:no-underline"
            >
              Refresh
            </ActButton>
          </div>
        ) : contributors.length === 0 ? (
          <div className="flex items-center justify-center py-24">
            <EmptyState
              size="md"
              icon={<Users className="w-full h-full" />}
              title="No certified contributors"
              description="Generate a single-use invite token with the button above. Redemption is not self-service yet — a developer or review admin still has to grant the role."
              action={{ label: 'Invite Contributor', onClick: () => setInviteOpen(true) }}
            />
          </div>
        ) : (
          <ContributorTable
            contributors={contributors}
            onRevoke={handleRevoke}
            onToggleEnable={handleToggleEnable}
          />
        )}

        <InviteDialog open={inviteOpen} onClose={() => setInviteOpen(false)} />
      </div>
    </StudioLayout>
  )
}
