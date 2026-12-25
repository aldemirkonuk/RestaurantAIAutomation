/**
 * The one layout every room stands in, the home page included.
 *
 * The home page had a layout route of its own, so going from `/` to any other
 * room took the whole shell down and mounted it again: a blank first paint, the
 * rail's scroll lost, and no crossfade. Here a signed-in person gets the same
 * `ProtectedRoute` > `DashboardLayout`, at the same place in the tree, whatever
 * the address. Only at `/`, before there is a person, does `RootDoor` answer
 * instead: the landing page, or the loader while a stored session is read
 * (ADR 0320).
 */
import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { RootDoor } from '../../pages/landing/RootDoor'
import { DashboardLayout } from '../layout/DashboardLayout'
import { ProtectedRoute } from '../ProtectedRoute'

export function RoomsDoor({ landing }: { landing: ReactNode }) {
  const { pathname } = useLocation()
  const { loading, isAuthenticated } = useAuth()
  if (pathname === '/' && (loading || !isAuthenticated)) return <RootDoor landing={landing} />
  return (
    <ProtectedRoute>
      <DashboardLayout />
    </ProtectedRoute>
  )
}

export default RoomsDoor
