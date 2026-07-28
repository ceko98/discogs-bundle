import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react'

/**
 * The small shared parts: labelled controls, marks, numbers, and the states a
 * screen can be in other than "here is your data".
 */

// ------------------------------------------------------------------ controls

interface FieldProps {
  label: string
  /** Hide the label visually where the surrounding context already says it. */
  hideLabel?: boolean
  hint?: string
  children: (id: string) => ReactNode
}

/**
 * A control with a real label.
 *
 * Every input in this app used to be placeholder-only. A placeholder is not a
 * label: it disappears the moment anyone types, and screen readers are not
 * required to announce it.
 */
export function Field({ label, hideLabel = false, hint, children }: FieldProps) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1">
      <label
        htmlFor={id}
        className={hideLabel ? 'sr-only' : 'text-micro text-chalk-faint tracking-wide uppercase'}
      >
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-micro text-chalk-faint">{hint}</p>}
    </div>
  )
}

const CONTROL_CLASS =
  'rounded-sm border border-ink-500 bg-ink-800 px-2 py-1.5 text-sm text-chalk placeholder:text-chalk-faint focus:border-sticker'

export function TextInput({ className = '', ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  // No `outline-none` here on purpose — the global focus ring is the only
  // affordance a keyboard user gets, and stripping it was the previous bug.
  return <input className={`${CONTROL_CLASS} ${className}`} {...rest} />
}

export function Select({ className = '', ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`${CONTROL_CLASS} ${className}`} {...rest} />
}

// --------------------------------------------------------------------- marks

export type Tone = 'neutral' | 'ok' | 'warn' | 'danger' | 'accent'

const BADGE_TONES: Record<Tone, string> = {
  neutral: 'bg-ink-700 text-chalk-muted',
  ok: 'bg-ink-700 text-ok',
  warn: 'bg-ink-700 text-sticker',
  danger: 'bg-ink-700 text-stamp-text',
  accent: 'bg-sticker text-ink-900',
}

/** A quiet inline label: "also wanted", "on wantlist", "blocked". */
export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`text-micro inline-block rounded-sm px-1.5 py-0.5 whitespace-nowrap ${BADGE_TONES[tone]}`}
    >
      {children}
    </span>
  )
}

const STAMP_TONES: Record<Tone, string> = {
  neutral: 'border-chalk-faint text-chalk-faint',
  ok: 'border-ok text-ok',
  warn: 'border-sticker text-sticker',
  danger: 'border-stamp text-stamp-text',
  accent: 'border-sticker text-sticker',
}

/**
 * A rubber stamp. Louder than a badge and deliberately rare — it is for a fact
 * that changes what the reader should do: OWNED, EXAMPLE, SNAPSHOT 9d OLD.
 */
export function Stamp({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`font-display text-micro inline-block -rotate-2 border-2 px-1.5 py-0.5 font-semibold tracking-widest uppercase ${STAMP_TONES[tone]}`}
    >
      {children}
    </span>
  )
}

export type PillState = 'pending' | 'ok' | 'attention'

/**
 * Connection status, with `pending` as a first-class state.
 *
 * The bar used to render its failure copy on first paint, because an in-flight
 * query is `undefined` and `undefined` fell through to "not configured". Making
 * the caller pass a state means that class of bug cannot be written again.
 */
export function StatusPill({ state, children }: { state: PillState; children?: ReactNode }) {
  if (state === 'pending') {
    return (
      <span
        className="bg-ink-700 inline-block h-5 w-28 animate-pulse rounded-sm"
        aria-hidden="true"
      />
    )
  }

  return (
    <span
      className={`inline-block rounded-sm px-2 py-1 text-xs ${
        state === 'ok' ? 'bg-ink-700 text-ok' : 'bg-ink-700 text-sticker'
      }`}
    >
      {children}
    </span>
  )
}

// ------------------------------------------------------------------- numbers

/** Any figure the reader might compare against another figure. */
export function Num({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`tnum font-mono ${className}`}>{children}</span>
}

// --------------------------------------------------------------------- links

/**
 * An outbound link with a name a screen reader can use.
 *
 * The app is full of bare "↗" glyphs, which announce as nothing at all.
 */
export function LinkOut({
  href,
  children,
  label,
  className = '',
}: {
  href: string
  children: ReactNode
  /** Spoken name, when the visible text is a glyph or is not self-explanatory. */
  label?: string
  className?: string
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={label ? `${label} (opens in a new tab)` : undefined}
      className={`hover:text-chalk underline decoration-dotted underline-offset-2 ${className}`}
    >
      {children}
    </a>
  )
}

// -------------------------------------------------------------------- layout

export function Toolbar({ left, right }: { left?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-wrap items-end gap-3">{left}</div>
      <div className="flex flex-wrap items-center gap-2">{right}</div>
    </div>
  )
}

export function SectionHeader({
  title,
  count,
  children,
}: {
  title: string
  /** The "214 wants" figure that belongs with the heading, not floating near it. */
  count?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-3">
      <h1 className="font-display text-display-sm font-semibold tracking-wide uppercase">
        {title}
      </h1>
      {count !== undefined && <Num className="text-chalk-muted text-sm">{count}</Num>}
      {children}
    </div>
  )
}

// -------------------------------------------------------------------- states

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string
  body?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="border-ink-600 rounded-sm border border-dashed p-6 text-center">
      <p className="font-display text-chalk text-lg tracking-wide uppercase">{title}</p>
      {body && <div className="text-chalk-muted mx-auto mt-2 max-w-prose text-sm">{body}</div>}
      {action && <div className="mt-4 flex justify-center gap-2">{action}</div>}
    </div>
  )
}

/**
 * Rendered in place of the data when a query failed.
 *
 * The rule it exists to enforce: never show a zero or an empty table for a
 * query that errored. "0 wants" and "no shops known" are claims about the
 * world, and a failed fetch has not earned the right to make them.
 */
export function QueryError({
  error,
  what,
  onRetry,
}: {
  error: unknown
  /** What failed to load, in the user's words: "your wantlist". */
  what: string
  onRetry?: () => void
}) {
  const message = error instanceof Error ? error.message : String(error)

  return (
    <div role="alert" className="border-stamp bg-ink-800 rounded-sm border p-4">
      <p className="text-stamp-text text-sm">Could not load {what}.</p>
      <p className="text-micro text-chalk-faint mt-1 font-mono break-words">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="bg-ink-700 text-chalk hover:bg-ink-600 mt-3 rounded-sm px-3 py-1.5 text-sm"
        >
          Try again
        </button>
      )}
    </div>
  )
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`bg-ink-700 animate-pulse rounded-sm ${className}`} aria-hidden="true" />
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-6 w-full" />
      ))}
    </div>
  )
}

export interface ProgressRowProps {
  label: string
  /** Null total means the size is not known yet, which is common on page one. */
  loaded: number
  total: number | null
  /** "page 3 of 12", or why the bar has stopped moving. */
  detail?: string
  onCancel?: () => void
}

/**
 * A determinate bar when the size is known, an indeterminate sweep when it is
 * not. It never shows a bar frozen at 0% pretending to be determinate, and it
 * emits no `aria-valuenow` while the total is unknown.
 */
export function ProgressRow({ label, loaded, total, detail, onCancel }: ProgressRowProps) {
  const determinate = total !== null && total > 0
  const percent = determinate ? Math.min(100, Math.round((loaded / total) * 100)) : 0
  const valueText = determinate ? `${loaded} of ${total}` : `${loaded} so far`

  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2 text-xs">
          <span className="text-chalk-muted truncate">{label}</span>
          <Num className="text-chalk-faint">{valueText}</Num>
        </div>

        <div
          className="bg-ink-700 mt-1 h-1 overflow-hidden rounded-sm"
          role={determinate ? 'progressbar' : 'status'}
          aria-busy={determinate ? undefined : true}
          aria-label={label}
          {...(determinate
            ? { 'aria-valuenow': percent, 'aria-valuemin': 0, 'aria-valuemax': 100 }
            : {})}
          aria-valuetext={valueText}
        >
          <div
            className={`bg-sticker h-full ${determinate ? '' : 'w-1/3 animate-pulse'}`}
            style={determinate ? { width: `${percent}%` } : undefined}
          />
        </div>

        {detail && <p className="text-micro text-chalk-faint mt-1">{detail}</p>}
      </div>

      {onCancel && (
        <button
          type="button"
          onClick={onCancel}
          className="text-chalk-muted hover:bg-ink-700 hover:text-chalk rounded-sm px-2 py-1 text-xs"
        >
          Stop
        </button>
      )}
    </div>
  )
}
