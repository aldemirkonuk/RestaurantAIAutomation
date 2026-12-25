/**
 * The one layout every room stands in, the home page included.
 *
 * The home page had a layout route of its own, so going from `/` to any other
 * room took the whole shell down and mounted it again: a blank first paint, the
 * rail's scroll lost, and no crossfade. Here a signed-in person gets the same
 * `ProtectedRoute` > `DashboardLayout`, at the same place in the tree, whatever
 * the address. Only at `/`, before there is a person, is there no shell: there
 * `RootDoor` answers with the landing page, or the loader while a stored
 * session is read (ADR 0320).
 */
import type { ReactNode } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { RootDoor as Threshold } from '../../pages/landing/RootDoor'
import { DashboardLayout } from '../layout/DashboardLayout'
import { ProtectedRoute } from '../ProtectedRoute'

const useNobody = () => {
  const { loading, isAuthenticated } = useAuth()
  return loading || !isAuthenticated
}

/** The root inside the shared shell: the dashboard for a person, the landing page for a stranger. */
export function RootDoor({ landing }: { landing: ReactNode }) {
  return useNobody() ? <Threshold landing={landing} /> : <Outlet />
}

export function RoomsDoor() {
  const { pathname } = useLocation()
  const nobody = useNobody()
  if (pathname === '/' && nobody) return <Outlet />
  return (
    <ProtectedRoute>
      <DashboardLayout />
    </ProtectedRoute>
  )
}

export default RoomsDoor
