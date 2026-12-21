import { Users, WifiOff } from 'lucide-react'
import { useMatch } from '@/lib/store'
import { cn } from '@/lib/utils'

/** Live / reconnecting / offline indicator with viewer count and delivery latency. */
export function ConnectionPill() {
  const conn = useMatch((s) => s.conn)
  const viewers = useMatch((s) => s.viewers)
  const latency = useMatch((s) => s.latencyMs)
  const label =
    conn === 'live' ? 'Live' : conn === 'reconnecting' ? 'Reconnecting' : conn === 'offline' ? 'Offline' : 'Connecting'
  return (
    <div className="flex items-center gap-1.5" role="status" aria-live="polite">
      {conn === 'live' && viewers > 0 && (
        <span className="hidden items-center gap-1 rounded-full bg-white/5 px-2 py-1 text-xs text-muted-foreground sm:flex" title="Fans watching now">
          <Users className="size-3.5" aria-hidden /> <span className="tabular">{viewers.toLocaleString('en-IN')}</span>
          <span className="sr-only">watching</span>
        </span>
      )}
      <span
        className={cn(
          'flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold',
          conn === 'live' && 'bg-primary/12 text-primary ring-1 ring-primary/30',
          (conn === 'reconnecting' || conn === 'connecting') && 'bg-six/12 text-six ring-1 ring-six/30',
          conn === 'offline' && 'bg-wicket/15 text-wicket ring-1 ring-wicket/30',
          conn === 'idle' && 'bg-white/5 text-muted-foreground',
        )}
        title={latency != null && conn === 'live' ? `Last ball arrived ${latency} ms after it was bowled` : undefined}
      >
        {conn === 'offline' ? <WifiOff className="size-3.5" aria-hidden /> : <span className={cn('size-2 rounded-full bg-current', conn === 'live' ? 'live-dot' : 'animate-pulse')} aria-hidden />}
        {label}
        {conn === 'live' && latency != null && <span className="hidden font-mono font-normal opacity-70 sm:inline">{latency}ms</span>}
      </span>
    </div>
  )
}
