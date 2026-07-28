import { useEffect, useRef, useState, type ReactNode, type TdHTMLAttributes } from 'react'

/**
 * The one table shell.
 *
 * Two accessibility failures are fixed structurally rather than by remembering:
 * `Th` is the only way to render a header cell, so `scope="col"` cannot be
 * omitted; and every table takes a caption, because none of these tables has a
 * heading of its own anywhere near it.
 *
 * Desktop-only, so wide tables still scroll sideways inside their own box. What
 * they gain is an edge fade, since previously nothing indicated there was more
 * table off to the right.
 */

export interface TableProps {
  /** Announced to screen readers; never shown. Say what the rows are. */
  caption: string
  /** The width below which the columns stop making sense. */
  minWidth?: number
  children: ReactNode
}

export function Table({ caption, minWidth, children }: TableProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const [atEnd, setAtEnd] = useState(true)

  useEffect(() => {
    const el = scroller.current
    if (!el) return

    const update = (): void => {
      // A 1px tolerance: fractional scroll widths never land exactly.
      const remaining = el.scrollWidth - el.clientWidth - el.scrollLeft
      setAtEnd(remaining <= 1)
    }

    update()
    el.addEventListener('scroll', update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      observer.disconnect()
    }
  }, [])

  return (
    <div ref={scroller} className={`table-scroll ${atEnd ? 'is-scrolled-end' : ''}`}>
      <table
        className="w-full text-left text-sm"
        style={minWidth ? { minWidth: `${minWidth}px` } : undefined}
      >
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  )
}

export function THead({ children }: { children: ReactNode }) {
  return (
    <thead className="text-micro text-chalk-faint tracking-wide uppercase">
      <tr className="border-ink-600 border-b">{children}</tr>
    </thead>
  )
}

export type SortDirection = 'asc' | 'desc'

export interface ThProps {
  children?: ReactNode
  /** Right-align a column of numbers so the digits line up. */
  align?: 'left' | 'right'
  /** Present only on sortable columns. */
  sort?: {
    active: boolean
    direction: SortDirection
    onSort: () => void
  }
}

export function Th({ children, align = 'left', sort }: ThProps) {
  const alignment = align === 'right' ? 'text-right' : 'text-left'

  // An empty action column still needs a cell, but naming it "actions" out loud
  // is noise; it stays silent and simply has no label.
  if (!children) return <th scope="col" className="py-1.5 pr-3" />

  if (!sort) {
    return (
      <th scope="col" className={`py-1.5 pr-3 font-medium ${alignment}`}>
        {children}
      </th>
    )
  }

  return (
    <th
      scope="col"
      className={`py-1.5 pr-3 font-medium ${alignment}`}
      aria-sort={sort.active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={sort.onSort}
        className="hover:text-chalk inline-flex items-center gap-1 rounded-sm"
      >
        {children}
        <span aria-hidden="true" className={sort.active ? 'text-sticker' : 'text-ink-500'}>
          {sort.active && sort.direction === 'desc' ? '▾' : '▴'}
        </span>
      </button>
    </th>
  )
}

export function Tr({
  children,
  selected = false,
  className = '',
}: {
  children: ReactNode
  selected?: boolean
  className?: string
}) {
  return (
    <tr className={`border-ink-600 border-t ${selected ? 'bg-ink-700' : ''} ${className}`}>
      {children}
    </tr>
  )
}

export function Td({ className = '', children, ...rest }: TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td className={`text-chalk-muted py-1.5 pr-3 ${className}`} {...rest}>
      {children}
    </td>
  )
}

/**
 * A numeric cell: right-aligned, tabular, so a column of prices can be compared
 * by eye without reading every digit.
 */
export function TdNum({
  className = '',
  children,
  ...rest
}: TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td className={`tnum text-chalk py-1.5 pr-3 text-right font-mono ${className}`} {...rest}>
      {children}
    </td>
  )
}
