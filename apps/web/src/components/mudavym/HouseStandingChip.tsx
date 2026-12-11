import { useContext } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { QueryClientContext } from '@tanstack/react-query'
import { AuthContext } from '../../contexts/AuthContext'
import { useSetupNudgeShowing } from '../../guidance/useSetupNudge'
import { useHouseStanding } from '../../hooks/useHouseStanding'
import { HOUSE_ROWS } from '../../lib/houseStanding'

/**
 * The house's setup, following the owner around the app (onboarding-r114-g3).
 *
 * "k of 4 set", a hairline filled k/4, linking to /house, while the standing is counted and below
 * four. Owner or manager only. Not on /house (it is the page), not while the finish-setup banner shows,
 * and not while the four are being read or a read failed: a failed read never says "0 of 4" (ADR 0020).
 * It reads what /house reads (the same hook), held for a minute, so it adds no request of its own.
 * Motion: nothing moves on a route change; the hairline tweens scaleX only when the number changes
 * while the chip is on screen (240 ms; reduced motion: none).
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
