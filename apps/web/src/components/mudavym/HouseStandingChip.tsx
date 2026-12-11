import { useContext } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { QueryClientContext } from '@tanstack/react-query'
import { AuthContext } from '../../contexts/AuthContext'
import { useSetupNudgeShowing } from '../../guidance/useSetupNudge'
import { useHouseStanding } from '../../hooks/useHouseStanding'
import { HOUSE_ROWS } from '../../lib/houseStanding'

/**
 * The house's setup follows the owner around the app (onboarding-r114-g3): "k of 4 set" and a hairline,
 * linking to /house, for an owner or a manager while the counted standing is below four. Hidden on /house,
 * while the finish-setup banner shows, and while reading or after a failed read (never "0 of 4", ADR 0020).
 * It shares /house's reads (held a minute), so it adds no request. The hairline tweens only on a change.
 */
function Gated() {
  const auth = useContext(AuthContext)
  const { pathname } = useLocation()
  const nudge = useSetupNudgeShowing()
  const role = auth?.user?.role
  const onHouse = pathname === '/house' || pathname.startsWith('/house/')
  if ((role !== 'owner' && role !== 'manager') || onHouse || nudge) return null
  return <Chip />
}

function Chip() {
  const { standing } = useHouseStanding()
  if (standing.kind !== 'counted' || standing.set >= HOUSE_ROWS) return null
  return (
    <Link to="/house" className="mdv-hdr__setup" data-testid="house-standing-chip">
      <span>{`${standing.set} of ${HOUSE_ROWS} set`}</span>
      <span className="mdv-hdr__setup-line" aria-hidden="true">
        <span
          className="mdv-hdr__setup-fill"
          data-testid="house-standing-chip-fill"
          style={{ transform: `scaleX(${standing.set / HOUSE_ROWS})` }}
        />
      </span>
    </Link>
  )
}

/** A mount with no query client (an isolated test or sandbox) draws nothing. */
export function HouseStandingChip() {
  return useContext(QueryClientContext) ? <Gated /> : null
}
