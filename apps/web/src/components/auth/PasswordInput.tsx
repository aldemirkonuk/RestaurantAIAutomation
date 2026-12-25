import { forwardRef, useState, type InputHTMLAttributes } from 'react'
import { Eye, EyeOff } from 'lucide-react'

/**
 * A password box whose words can be shown. The eye keeps its name ("Show
 * password") and says its state with aria-pressed, and pressing it leaves
 * focus and the phone keyboard where they were.
 */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>>(
  function PasswordInput(props, ref) {
    const [shown, setShown] = useState(false)
    const Glyph = shown ? EyeOff : Eye
    return (
      <div className="door-pass">
        <input ref={ref} autoCapitalize="none" autoCorrect="off" spellCheck={false} {...props} type={shown ? 'text' : 'password'} />
        <button
          type="button"
          className="door-pass__eye"
          aria-label="Show password"
          aria-pressed={shown}
          aria-controls={props.id}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setShown((s) => !s)}
        >
          <Glyph aria-hidden size={18} strokeWidth={1.75} />
        </button>
      </div>
    )
  },
)
