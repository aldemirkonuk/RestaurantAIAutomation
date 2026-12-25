import * as React from 'react'
import { cn } from '../../lib/utils'
import { ActGlyph, type ActState } from '../mudavym/ActGlyph'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link'
  size?: 'default' | 'sm' | 'lg' | 'icon'
  /** How the button's own act stands (`useAct`): busy, done or refused is shown on the button. */
  state?: ActState
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'default', size = 'default', state, children, onClick, ...props }, ref) => {
    const baseStyles =
      'inline-flex items-center justify-center whitespace-nowrap mdv-press rounded-xl text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-wine-600/40 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50'

    const variants = {
      default:
        'mdv-press--lift bg-wine-600 text-white hover:bg-wine-700',
      destructive: 'bg-rose-600 text-white hover:bg-rose-700',
      outline: 'border border-gray-200 bg-white hover:bg-gray-50 hover:border-gray-300',
      secondary: 'bg-gray-100 text-gray-900 hover:bg-gray-200',
      ghost: 'hover:bg-gray-100 hover:text-gray-900',
      link: 'text-wine-600 underline-offset-4 hover:underline',
    }

    const sizes = {
      default: 'h-10 px-4 py-2',
      sm: 'h-9 rounded-lg px-3',
      lg: 'h-11 rounded-xl px-8',
      icon: 'h-10 w-10',
    }

    return (
      <button
        className={cn(baseStyles, state && 'mdv-act', variants[variant], sizes[size], className)}
        ref={ref}
        {...props}
        {...(state && { 'data-state': state, 'aria-busy': state === 'busy' || undefined })}
        onClick={state === 'busy' ? (e) => e.preventDefault() : onClick}
      >
        {state ? (
          <>
            <span className="mdv-act__label">{children}</span>
            <span className="mdv-act__said" style={{ opacity: state === 'busy' || state === 'done' ? 1 : 0 }}>
              {state === 'busy' || state === 'done' ? <ActGlyph state={state} /> : null}
            </span>
          </>
        ) : (
          children
        )}
      </button>
    )
  }
)
Button.displayName = 'Button'

export { Button }

