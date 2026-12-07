import { Fragment, useEffect, useState, type ContextType, type ReactNode } from 'react'
import { PresenceContext } from 'framer-motion'
import { errorTracking } from './error-tracking'
import { reloadOnceForStaleChunk } from './lazyWithRefresh'

/**
 * The shell's `m` components draw their `initial` state (often opacity 0) and
 * wait for LazyMotion's features to animate them in. Those features load from
 * their own chunk (lib/motionFeatures.ts). When that chunk fails — a stale one
 * after a deploy, a dropped connection — `LazyMotion` has no catch: the
 * rejection went unhandled and the sign-in card and the shell stayed invisible
 * for good.
 *
 * A failed load is answered here, so `LazyMotion` never sees a rejection:
 *   - a stale chunk reloads the page once (the lazy routes' rule,
 *     lazyWithRefresh.ts), and nothing renders until it does;
 *   - anything else, or a stale chunk after that reload, is reported and the
 *     page is drawn STILL: every `m` component starts where its animation
 *     would end (PresenceContext `initial: false`, the rule behind
 *     `<AnimatePresence initial={false}>`), so nothing waits on features that
 *     will never come.
 */
export interface MotionLoad<F> {
  /** For `<LazyMotion features>`. Never rejects. */
  features: () => Promise<F>
  /** True once the features are known not to be coming; false once they came. */
  stopped: Promise<boolean>
}

export function recoverMotionFeatures<F>(loading: Promise<F>): MotionLoad<F> {
  let settle: (still: boolean) => void = () => {}
  const stopped = new Promise<boolean>((resolve) => {
    settle = resolve
  })
  // Attached now, as the module runs: the rejection is handled even before
  // LazyMotion asks for the features.
  const answered = loading.then(
    (features) => {
      settle(false)
      return features
    },
    (err: unknown) => {
      if (!reloadOnceForStaleChunk(err)) {
        errorTracking.captureException(err instanceof Error ? err : new Error(String(err)), {
          type: 'motion_features_unavailable',
        })
        settle(true)
      }
      return new Promise<F>(() => {})
    },
  )
  return { features: () => answered, stopped }
}

/** What `<AnimatePresence initial={false}>` gives its children, for the whole page. */
const STILL: NonNullable<ContextType<typeof PresenceContext>> = {
  id: 'motion-still',
  isPresent: true,
  initial: false,
  register: () => () => {},
}

/**
 * Draws its children still once the features are known not to be coming. An
 * `m` component fixes its first values when it mounts, so the children are
 * mounted again (once) under the still context.
 */
export function StillWhenMotionFails({ stopped, children }: { stopped: Promise<boolean>; children: ReactNode }) {
  const [still, setStill] = useState(false)
  useEffect(() => {
    let live = true
    void stopped.then((s) => {
      if (live && s) setStill(true)
    })
    return () => {
      live = false
    }
  }, [stopped])
  return (
    <PresenceContext.Provider value={still ? STILL : null}>
      <Fragment key={still ? 'still' : 'moving'}>{children}</Fragment>
    </PresenceContext.Provider>
  )
}
