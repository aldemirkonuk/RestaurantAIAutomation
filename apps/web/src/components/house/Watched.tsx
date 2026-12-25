/**
 * The page's own button for an act whose request the page already keeps
 * (`busy`, and what came of it in `landed`). Several buttons may share one
 * request: only the one that was pressed answers, the others wait.
 *
 * `landed`: true, it happened; false, it did not; null, it asks for something
 * more first and claims neither.
 */
import { useEffect, useRef, useState, type ButtonHTMLAttributes } from 'react'
import { ActButton, type ActState } from '@/components/mudavym'
import './answer.css'

export interface WatchedProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  busy: boolean
  landed: boolean | null | undefined
  busyLabel?: string
  doneLabel?: string
}

/** A press that sent nothing (a field still empty) is forgotten after this. */
const FORGET_MS = 150
const SAID_MS = 1400

export function Watched({ busy, landed, busyLabel = 'Working…', doneLabel = 'Done', disabled, onClick, className, children, ...rest }: WatchedProps) {
  const [state, setState] = useState<ActState>('idle')
  const pressed = useRef(false)
  const forget = useRef<ReturnType<typeof setTimeout>>()

  useEffect(() => {
    if (busy) {
      clearTimeout(forget.current)
      if (pressed.current) setState('busy')
      return
    }
    if (state !== 'busy') return
    pressed.current = false
    setState(landed === null ? 'idle' : landed ? 'done' : 'failed')
    // Only a change of `busy` is an answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, state])

  useEffect(() => {
    if (state !== 'done' && state !== 'failed') return
    const t = setTimeout(() => setState('idle'), SAID_MS)
    return () => clearTimeout(t)
  }, [state])

  useEffect(() => () => clearTimeout(forget.current), [])

  return (
    <ActButton
      tone="none"
      {...rest}
      state={state}
      busyLabel={busyLabel}
      doneLabel={doneLabel}
      disabled={disabled || busy}
      className={className ? `ans ${className}` : 'ans'}
      onClick={(e) => {
        pressed.current = true
        clearTimeout(forget.current)
        forget.current = setTimeout(() => { pressed.current = false }, FORGET_MS)
        onClick?.(e)
      }}
    >
      <span className="ans__in">{children}</span>
    </ActButton>
  )
}

export default Watched
