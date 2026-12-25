import type { KeyboardEvent, ReactNode } from 'react'

/**
 * The line under a field. Its room is there before it has anything to say, so
 * a refusal moves nothing; the hint, when there is one, stands in the same
 * place until then. Pair with `sayProps` on the input.
 */
export function FieldSay({
  id,
  error,
  hint,
  lines = 1,
  className,
}: {
  id: string
  error?: ReactNode
  hint?: ReactNode
  /** How many lines of room to hold. */
  lines?: 0 | 1 | 2
  className?: string
}) {
  return (
    <div className={`door-say${className ? ` ${className}` : ''}`} style={lines ? { minHeight: 4 + lines * 20 } : undefined} data-say={id}>
      {error ? (
        <div id={id} role="alert" className="door-say__bad mdv-arrive">
          {error}
        </div>
      ) : hint ? (
        <p id={id} className="door-say__hint">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

/** What the input says about its line: which one it is, and that it was refused. */
export const sayProps = (id: string, error: unknown, hint = false) => ({
  'aria-invalid': error ? (true as const) : undefined,
  'aria-describedby': error || hint ? id : undefined,
})

/** Put the person on the field that was refused, with what they typed selected. */
export function goToField(id: string) {
  const field = document.getElementById(id)
  if (!field) return
  field.focus({ preventScroll: false })
  if (field instanceof HTMLInputElement && field.type !== 'email') field.select()
}

/** Enter in a field whose key says "next" goes to the next field; it sends nothing. */
export function nextOnEnter(e: KeyboardEvent<HTMLFormElement>) {
  const field = e.target
  if (e.key !== 'Enter' || !(field instanceof HTMLInputElement) || field.getAttribute('enterkeyhint') !== 'next') return
  const fields = [...e.currentTarget.querySelectorAll<HTMLInputElement>('input:not([hidden])')]
  const next = fields[fields.indexOf(field) + 1]
  if (!next) return
  e.preventDefault()
  next.focus()
}
