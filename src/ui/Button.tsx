import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'

/**
 * Every button in the app.
 *
 * There used to be fourteen hand-written class strings for four actual kinds of
 * button, which is why "collect offers" and "Refresh wantlist" looked and read
 * like different species. The variants below are the whole vocabulary.
 */

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger'
export type ButtonSize = 'sm' | 'md'

const VARIANTS: Record<ButtonVariant, string> = {
  // Sticker yellow carries ink text: 10.9:1, and the only accent in the app.
  primary: 'bg-sticker text-ink-900 font-medium hover:brightness-110',
  secondary: 'bg-ink-700 text-chalk border border-ink-600 hover:bg-ink-600',
  quiet: 'text-chalk-muted hover:bg-ink-700 hover:text-chalk',
  // Outlined rather than filled: stamp red is a mark, and it fails contrast as
  // a text colour, so the words use stamp-text instead.
  danger: 'border border-stamp text-stamp-text hover:bg-ink-700',
}

const SIZES: Record<ButtonSize, string> = {
  sm: 'px-2 py-1 text-xs',
  md: 'px-3 py-1.5 text-sm',
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  /** Marks the button busy without changing its accessible name. */
  loading?: boolean
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      disabled={disabled}
      aria-busy={loading || undefined}
      className={`rounded-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}

const DISARM_MS = 3000

export interface ConfirmButtonProps extends Omit<ButtonProps, 'onClick' | 'children'> {
  /** Resting label. */
  children: ReactNode
  /**
   * Armed label. Say what will be destroyed, with the count where there is one —
   * "Delete 4,812 cached listings?" tells the user what they are agreeing to.
   */
  armedLabel: ReactNode
  onConfirm: () => void
}

/**
 * Click once to arm, again to confirm, and it disarms itself after a moment.
 *
 * Chosen over a dialog because the app has no other modal need, and a dialog
 * would drag in focus trapping and restoration for two destructive actions.
 */
export function ConfirmButton({
  children,
  armedLabel,
  onConfirm,
  variant = 'quiet',
  ...rest
}: ConfirmButtonProps) {
  const [armed, setArmed] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!armed) return
    timer.current = setTimeout(() => setArmed(false), DISARM_MS)
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [armed])

  return (
    <Button
      variant={armed ? 'danger' : variant}
      onClick={() => {
        if (!armed) {
          setArmed(true)
          return
        }
        setArmed(false)
        onConfirm()
      }}
      {...rest}
    >
      {armed ? armedLabel : children}
    </Button>
  )
}
