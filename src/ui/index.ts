/**
 * The design system's front door.
 *
 * Anything in here knows nothing about Discogs or Spotify and must not import
 * from `lib/api`. That boundary is what stops a primitive quietly growing
 * domain knowledge and becoming un-reusable.
 */

export { Button, ConfirmButton } from './Button'
export type { ButtonProps, ButtonSize, ButtonVariant, ConfirmButtonProps } from './Button'

export { Table, THead, Th, Tr, Td, TdNum } from './Table'
export type { SortDirection, TableProps, ThProps } from './Table'

export {
  Badge,
  EmptyState,
  Field,
  LinkOut,
  Num,
  ProgressRow,
  QueryError,
  SectionHeader,
  Select,
  Skeleton,
  Stamp,
  StatusPill,
  TableSkeleton,
  TextInput,
  Toolbar,
} from './primitives'
export type { PillState, ProgressRowProps, Tone } from './primitives'

export {
  AnnouncerProvider,
  ErrorBoundary,
  SkipLink,
  useAnnounce,
  useEscape,
  useReturnFocus,
  useThrottledAnnounce,
} from './feedback'
export type { Politeness } from './feedback'
