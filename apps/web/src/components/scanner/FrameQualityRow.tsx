import { FRAME_CAUSE_WORDS, type FrameFlag } from '../../lib/frame-quality'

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
      className="flex h-11 items-center justify-between gap-2 px-4 text-sm"
    >
      {cause ? (
        <>
          <span className="min-w-0 truncate text-amber-800">{FRAME_CAUSE_WORDS[cause]}</span>
          <span className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onRetake}
              className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 font-medium text-gray-700 hover:bg-gray-50"
            >
              Retake
            </button>
            <button
              type="button"
              onClick={onSendAnyway}
              className="rounded-lg px-3 py-1.5 font-medium text-indigo-700 hover:bg-indigo-50"
            >
              Send anyway
            </button>
          </span>
        </>
      ) : null}
    </div>
  )
}
