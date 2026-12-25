import { X } from 'lucide-react'
import { useReducedMotion } from '../../lib/mudavym/motion'
import { cn } from '../../lib/utils'
import './guidance-strip.css'

export interface GuidanceStripProps {
  title: string
  body: string
  primaryLabel: string
  onPrimary: () => void
  onLater: () => void
  /** Leave both out for a question that only ever waits. */
  onDismissForever?: () => void
  dismissForeverLabel?: string
  ariaLabel: string
  'data-guidance': string
  bodyId?: string
  className?: string
  /**
   * One line instead of the full strip: this short title is what is seen, and
   * the whole title and body stay for a screen reader.
   */
  line?: string
}

const quiet = 'mdv-gs__act mdv-guidance-quiet text-gray-500 hover:text-gray-700'
const primary = 'mdv-gs__act mdv-guidance-primary text-wine-700 hover:text-wine-800'

export function GuidanceStrip({
  title,
  body,
  primaryLabel,
  onPrimary,
  onLater,
  onDismissForever,
  dismissForeverLabel,
  ariaLabel,
  'data-guidance': dataGuidance,
  bodyId,
  className,
  line,
}: GuidanceStripProps) {
  // ADR 0112: reduced motion is no animation at all, the opacity fade included.
  const reduced = useReducedMotion()
  const oneLine = line !== undefined
  const acts = (
    <div className="mdv-gs__acts">
      <button type="button" aria-describedby={bodyId} onClick={onPrimary} className={primary}>
        {primaryLabel}
      </button>
      <button type="button" aria-describedby={bodyId} onClick={onLater} className={quiet}>
        Later
      </button>
      {!onDismissForever ? null : oneLine ? (
        <button type="button" aria-label={dismissForeverLabel} title={dismissForeverLabel} onClick={onDismissForever} className={cn(quiet, 'mdv-gs__x')}>
          <X size={16} strokeWidth={1.75} aria-hidden />
        </button>
      ) : (
        <button type="button" aria-describedby={bodyId} onClick={onDismissForever} className={quiet}>
          {dismissForeverLabel}
        </button>
      )}
    </div>
  )
  return (
    <div
      role="region"
      aria-label={ariaLabel}
      aria-live="polite"
      data-guidance={dataGuidance}
      className={cn('mdv-guidance-strip mdv-gs', oneLine ? 'mdv-gs--line' : 'mdv-gs--full', !reduced && 'mdv-arrive', className)}
    >
      <div className="mdv-gs__row">
        <span className="mdv-gs__dot" aria-hidden />
        {oneLine ? (
          <>
            <span className="mdv-gs__text mdv-guidance-title font-semibold text-gray-900" aria-hidden={line !== title || undefined}>
              {line}
            </span>
            {line !== title && <span className="sr-only">{title}</span>}
            <span id={bodyId} className="sr-only">
              {body}
            </span>
            {acts}
          </>
        ) : (
          <div className="min-w-0 flex-1">
            <p className="mdv-gs__text text-gray-700">
              <span className="mdv-guidance-title font-semibold text-gray-900">{title}</span>
              <span id={bodyId} className="mdv-guidance-body text-gray-500">
                {' '}
                {body}
              </span>
            </p>
            {acts}
          </div>
        )}
      </div>
    </div>
  )
}

/** The strip's own place, held while what it will say is read, so the page under it does not move. */
export function GuidanceStripSlot() {
  return (
    <div className="mdv-gs mdv-gs--slot" aria-hidden="true">
      <div className="mdv-gs__row" />
    </div>
  )
}
