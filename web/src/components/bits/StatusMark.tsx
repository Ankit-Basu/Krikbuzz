import { cn } from '@/lib/utils'

export type MarkStatus = 'running' | 'won' | 'close' | 'miss'

const TONE: Record<MarkStatus, string> = { running: 'text-six', won: 'text-primary', close: 'text-four', miss: 'text-muted-foreground' }
const GLYPH: Record<MarkStatus, string> = {
  running: '',
  won: 'M7.5 12.25 10.5 15.25 16.75 8.75',
  close: 'M7.5 10.5q2.25-2 4.5 0t4.5 0M7.5 14.5q2.25-2 4.5 0t4.5 0',
  miss: 'M8.5 8.5 15.5 15.5M15.5 8.5 8.5 15.5',
}

/**
 * Status ring, adapted from ReactBits "StatusMark": fills with progress, then closes and draws the outcome.
 * pathLength={1} lets the dash offset be a plain 0..1 fraction, so a CSS transition does all the work.
 */
export default function StatusMark({ status, progress = 1, className }: { status: MarkStatus; progress?: number; className?: string }) {
  const filled = status === 'running' ? Math.min(1, Math.max(0, progress)) : 1
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" className={cn('size-6 shrink-0 transition-colors', TONE[status], className)} aria-hidden>
      <circle cx="12" cy="12" r="10" className="opacity-20" />
      {filled > 0 && <circle cx="12" cy="12" r="10" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - filled} transform="rotate(-90 12 12)" className="transition-[stroke-dashoffset] duration-500 ease-out" />}
      {status !== 'running' && <path key={status} d={GLYPH[status]} pathLength={1} className="mark-draw" />}
    </svg>
  )
}
