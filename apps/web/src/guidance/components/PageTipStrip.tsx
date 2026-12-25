import { useEffect } from 'react'
import { usePageGuidance } from '../usePageGuidance'
import { useSetupNudgeRead, useSetupNudgeShowing } from '../useSetupNudge'
import { useThemeAsk } from '../themeAsk'
import { GuidanceStrip, GuidanceStripSlot } from './GuidanceStrip'

/**
 * The page tip ("Take tour"). It waits while the finish-setup nudge is up:
 * one strip at a time, and setup first, because a house with no current menu
 * has little for a tour to show (onboarding walk 2026-11-12: a new owner's
 * first desk stacked the terms sheet, the theme question, the setup banner
 * and this tip). The tip is still due; it shows once the nudge is done or
 * put away, and only then is it counted and announced.
 */
export function PageTipStrip({ className }: { className?: string }) {
  const { showTip, tipPending, tipDef, pageId, guidance } = usePageGuidance()
  const nudgeShowing = useSetupNudgeShowing()
  // Until the setup reminder is known to be out of the way, a tip would only
  // flash up and be replaced by it.
  const nudge = useSetupNudgeRead()
  const theme = useThemeAsk()
  const themeDue = theme.due && !theme.wanted && !nudgeShowing && nudge === 'read'
  const visible = !themeDue && showTip && !nudgeShowing && nudge === 'read' && !!tipDef && !!pageId && !!guidance
  const held = !visible && !nudgeShowing && (nudge === 'expected' || showTip || tipPending)

  useEffect(() => {
    if (visible && pageId) guidance?.offerTip(pageId)
    // Once per page the tip is shown on; offerTip itself is session-idempotent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, pageId])

  if (themeDue) {
    return (
      <GuidanceStrip
        data-guidance="theme-ask"
        ariaLabel="Your theme"
        title="How should Mudavym look for you?"
        line="Paper or charcoal?"
        body="Everyone starts on Paper. Later saves nothing and asks again next time."
        primaryLabel="Choose"
        onPrimary={theme.choose}
        onLater={theme.later}
        bodyId="theme-ask-body"
      />
    )
  }
  if (held) return <GuidanceStripSlot />
  if (!visible || !tipDef || !pageId || !guidance) return null

  const bodyId = `page-tip-body-${pageId}`

  return (
    <GuidanceStrip
      data-guidance="tip-strip"
      ariaLabel="Page tip"
      bodyId={bodyId}
      className={className}
      title={tipDef.title}
      line={tipDef.title}
      body={tipDef.body}
      primaryLabel="Take tour"
      onPrimary={() => guidance.completeTipViaTour(pageId)}
      onLater={() => guidance.snoozeTip(pageId)}
      onDismissForever={() => guidance.dismissTip(pageId)}
      dismissForeverLabel="Don't show again"
    />
  )
}
