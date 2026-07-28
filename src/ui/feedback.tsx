import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'

/**
 * Recovering from a crash, saying things out loud, and not losing the keyboard.
 */

// ------------------------------------------------------------- error boundary

interface ErrorBoundaryProps {
  children: ReactNode
  /** Shown instead of the default panel. */
  fallback?: (error: Error, reset: () => void) => ReactNode
  title?: string
}

interface ErrorBoundaryState {
  error: Error | null
}

/**
 * Catches a render-time throw so one broken screen does not blank the window.
 *
 * The stack is shown rather than hidden: this app runs on the user's own
 * machine, next to the terminal that started it, and the person reading the
 * error is the person who can act on it.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  // No componentDidCatch: nothing here collects logs, React already reports an
  // uncaught render error to the console on its own, and the stack is shown in
  // the panel below where the person who can act on it will actually see it.

  reset = (): void => this.setState({ error: null })

  override render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children

    if (this.props.fallback) return this.props.fallback(error, this.reset)

    return (
      <div role="alert" className="border-stamp bg-ink-800 m-4 rounded-sm border p-4">
        <p className="font-display text-stamp-text text-lg tracking-wide uppercase">
          {this.props.title ?? 'Crate hit an error'}
        </p>
        <p className="text-chalk-muted mt-2 text-sm">
          The rest of the app is still running — you can switch tabs, or try this screen again.
        </p>
        <button
          type="button"
          onClick={this.reset}
          className="bg-ink-700 text-chalk hover:bg-ink-600 mt-3 rounded-sm px-3 py-1.5 text-sm"
        >
          Try again
        </button>
        <details className="mt-3">
          <summary className="text-chalk-faint cursor-pointer text-xs">Show the details</summary>
          <pre className="bg-ink-900 text-micro text-chalk-muted mt-2 overflow-x-auto rounded-sm p-2">
            {error.stack ?? error.message}
          </pre>
        </details>
      </div>
    )
  }
}

// ----------------------------------------------------------------- announcing

export type Politeness = 'polite' | 'assertive'

type AnnounceFn = (message: string, politeness?: Politeness) => void

const AnnouncerContext = createContext<AnnounceFn>(() => {})

/**
 * Speaks progress and failures to a screen reader.
 *
 * Two regions, not one: `polite` waits for a gap in speech, which is right for
 * "140 of 214 loaded", while `assertive` interrupts, which is only right for
 * something that blocks the user's next action.
 *
 * The visible counter and the announced text are deliberately different nodes.
 * A counter that updates sixty times a second is fine to look at and unusable
 * to listen to, so callers throttle what they send here.
 */
export function AnnouncerProvider({ children }: { children: ReactNode }) {
  const [polite, setPolite] = useState('')
  const [assertive, setAssertive] = useState('')

  const announce = useCallback<AnnounceFn>((message, politeness = 'polite') => {
    if (politeness === 'assertive') setAssertive(message)
    else setPolite(message)
  }, [])

  return (
    <AnnouncerContext.Provider value={announce}>
      {children}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {polite}
      </div>
      <div className="sr-only" role="alert" aria-live="assertive" aria-atomic="true">
        {assertive}
      </div>
    </AnnouncerContext.Provider>
  )
}

export function useAnnounce(): AnnounceFn {
  return useContext(AnnouncerContext)
}

/**
 * Announce at most once every `everyMs`, plus anything assertive immediately.
 *
 * A forty-page walk that announces every page is noise a screen-reader user
 * cannot talk over.
 */
export function useThrottledAnnounce(everyMs = 5000): AnnounceFn {
  const announce = useAnnounce()
  const last = useRef(0)

  return useCallback<AnnounceFn>(
    (message, politeness) => {
      const now = Date.now()
      if (politeness === 'assertive' || now - last.current >= everyMs) {
        last.current = now
        announce(message, politeness)
      }
    },
    [announce, everyMs],
  )
}

// ---------------------------------------------------------------------- focus

/**
 * Put focus back where it came from when a panel closes.
 *
 * Closing the match panel used to leave focus on a button that no longer
 * existed, which drops a keyboard user back at the top of the document.
 */
export function useReturnFocus(open: boolean): void {
  const previous = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (open) {
      previous.current = document.activeElement as HTMLElement | null
      return
    }

    const target = previous.current
    previous.current = null
    // The trigger may have been unmounted along with the row it lived in.
    if (target?.isConnected) target.focus()
  }, [open])
}

/** Escape closes the thing that is open. */
export function useEscape(active: boolean, onEscape: () => void): void {
  useEffect(() => {
    if (!active) return

    const handler = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onEscape()
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [active, onEscape])
}

/** A link that lets a keyboard user jump the five nav items on every page. */
export function SkipLink({ targetId }: { targetId: string }) {
  return (
    <a
      href={`#${targetId}`}
      className="bg-sticker text-ink-900 sr-only rounded-sm px-3 py-1.5 text-sm font-medium focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50"
    >
      Skip to content
    </a>
  )
}
