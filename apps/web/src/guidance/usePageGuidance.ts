import { useLocation } from 'react-router-dom'
import { useGuidanceOptional } from './GuidanceProvider'
import { TIP_REGISTRY } from './tours/registry'
import type { PageTourId } from './types'

export function usePageGuidance() {
  const location = useLocation()
  const guidance = useGuidanceOptional()
  const pageId =
    guidance?.resolvePageId(location.pathname, location.search) ??
    (null as PageTourId | null)

  const tipDef = pageId ? TIP_REGISTRY[pageId] : null
  const showTip =
    !!guidance &&
    !!pageId &&
    guidance.tipVisibleFor === pageId &&
    !!tipDef

  return {
    /** The account has not said yet whether this page's tip was seen. */
    tipPending: !!guidance && !!pageId && guidance.tipPendingFor === pageId,
    pageId,
    tipDef,
    showTip,
    guidance,
  }
}
