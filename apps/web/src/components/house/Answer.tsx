/**
 * The page's own button, answering where it was pressed: `ActButton` and
 * `useAct` in one, in the page's own classes. `run` must reject when the act
 * did not happen, and what the refusal said stands beside the button (`why`)
 * unless the page says it itself (`why={null}`).
 *
 * `leaves` is for a control that goes away when its act lands ("Try again" in
 * the line that says a read failed): still being here after the answer is the
 * refusal.
 */
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { ActButton, useAct } from '@/components/mudavym'
import './answer.css'

export interface AnswerProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> {
  run: () => unknown
  children: ReactNode
  done?: string
  busy?: string
  failed?: string
  leaves?: boolean
  why?: ((error: unknown) => ReactNode) | null
}

const reason = (e: unknown): ReactNode => (e instanceof Error && e.message ? e.message : null)

export function Answer({ run, children, done = 'Done', busy = 'Working…', failed, leaves = false, why = reason, className, ...rest }: AnswerProps) {
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const act = useAct(async () => {
    const went = await run()
    if (!leaves) return went
    // The page draws the answer on the next turn; only then is "still here" true.
    await new Promise((r) => setTimeout(r, 0))
    if (alive.current) throw new Error('')
    return went
  })
  const said = act.state === 'failed' && why ? why(act.error) : null
  return (
    <>
      <ActButton
        tone="none"
        {...rest}
        state={act.state}
        doneLabel={done}
        busyLabel={busy}
        failedLabel={failed}
        className={className ? `ans ${className}` : 'ans'}
        onClick={() => void act.go()}
      >
        <span className="ans__in">{children}</span>
      </ActButton>
      {said ? (
        <span className="ans__why" aria-hidden={failed === undefined ? undefined : true}>
          {said}
        </span>
      ) : null}
    </>
  )
}

export default Answer
