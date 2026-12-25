import { FRAME_CAUSE_WORDS, type FrameFlag } from '../../lib/frame-quality'
import './scanner.css'

/**
 * The reserved 44 px row under a photo: it names the likely cause and offers
 * Retake or Send anyway. It never blocks, and it is a text swap with no
 * animation, so the row is always there and only its words change.
 */
export function FrameQualityRow({
  cause,
  onRetake,
  onSendAnyway,
}: {
  cause: FrameFlag | null
  onRetake: () => void
  onSendAnyway: () => void
}) {
  return (
    <div
      data-testid="frame-quality-row"
      role="status"
      className="flex h-11 items-center justify-between gap-2 px-4 text-left text-sm"
    >
      {cause ? (
        <>
          <span className="min-w-0 truncate text-amber-800">{FRAME_CAUSE_WORDS[cause]}</span>
          <span className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onRetake}
              className="scan-btn"
            >
              Retake
            </button>
            <button
              type="button"
              onClick={onSendAnyway}
              className="scan-btn scan-btn--quiet"
            >
              Send anyway
            </button>
          </span>
        </>
      ) : null}
    </div>
  )
}
