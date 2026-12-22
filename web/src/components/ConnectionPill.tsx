import { Users, WifiOff } from 'lucide-react'
import { useMatch } from '@/lib/store'
import { cn } from '@/lib/utils'

const LABEL = { idle: 'Connecting', connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting', offline: 'Offline' } as const

/** Live / reconnecting / offline indicator with viewer count and delivery latency. */
export function ConnectionPill() {
  const conn = useMatch((s) => s.conn)
  const viewers = useMatch((s) => s.viewers)
  const latency = useMatch((s) => s.latencyMs)
  const live = conn === 'live'
  return (
    <div className="flex items-center gap-1.5">
      {/* announced when it changes; the delay and the viewer count change all the time, so they stay out of it */}
      <span className="sr-only" role="status">{LABEL[conn]}</span>
      {live && viewers > 0 && (
        <span className="hidden items-center gap-1 rounded-full bg-white/5 px-2 py-1 text-xs text-muted-foreground sm:flex" title="Fans watching now">
          <Users className="size-3.5" aria-hidden /> <span className="tabular">{viewers.toLocaleString('en-IN')}</span>
          <span className="sr-only">watching</span>
        </span>
      )}
      <span
        aria-hidden
        className={cn(
          'flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold ring-1',
          // on a phone the scoreboard already says LIVE, so this only shows up when something is wrong
          live ? 'bg-primary/12 text-primary ring-primary/30 max-sm:hidden' : conn === 'offline' ? 'bg-wicket/15 text-wicket-soft ring-wicket/30' : 'bg-six/12 text-six ring-six/30',
        )}
        title={latency != null && live ? `Last ball arrived ${latency} ms after it was bowled` : LABEL[conn]}
      >
        {conn === 'offline' ? <WifiOff className="size-3.5" /> : <span className={cn('size-2 rounded-full bg-current', live ? 'live-dot' : 'animate-pulse')} />}
        <span className="max-sm:hidden">{LABEL[conn]}</span>
        {live && latency != null && <span className="font-mono font-normal opacity-70">{latency}ms</span>}
      </span>
    </div>
  )
}
