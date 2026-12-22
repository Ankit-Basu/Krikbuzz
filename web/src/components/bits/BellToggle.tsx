import { Bell, BellRing } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { prefersReducedMotion } from '@/lib/device'
import { cn } from '@/lib/utils'

const SWING = [0, 16, -13, 9, -6, 3, 0].map((deg) => ({ transform: `rotate(${deg}deg)` }))

/**
 * Notification toggle, adapted from ReactBits "BellToggle". The bell swings from its crown when alerts are
 * switched on, and again each time `ringKey` changes (a wicket) while they are on.
 */
export default function BellToggle({ on, onToggle, busy, ringKey, offLabel, onLabel, actionLabel }: {
  on: boolean
  onToggle: () => void
  busy?: boolean
  ringKey?: number
  offLabel: string
  onLabel: string
  actionLabel: string
}) {
  const bell = useRef<HTMLSpanElement>(null)
  const pressed = useRef(false) // so it swings when *you* turn it on, not when a saved setting loads

  const swing = () => {
    if (on && !prefersReducedMotion()) bell.current?.animate(SWING, { duration: 760, easing: 'ease-in-out' })
  }
  useEffect(() => {
    if (pressed.current) swing()
    pressed.current = false
  }, [on]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (ringKey !== undefined) swing()
  }, [ringKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const Icon = on ? BellRing : Bell
  return (
    <button
      type="button"
      onClick={() => {
        pressed.current = true
        onToggle()
      }}
      disabled={busy}
      aria-pressed={on}
      aria-label={actionLabel}
      title={actionLabel}
      className={cn(
        'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold transition-[color,background-color,transform] active:scale-[0.97] disabled:opacity-60',
        on ? 'bg-primary/12 text-primary' : 'text-muted-foreground hover:bg-white/6 hover:text-foreground',
      )}
    >
      <span ref={bell} className="origin-[50%_12%]" aria-hidden>
        <Icon className="size-[18px]" />
      </span>
      <span className="hidden lg:inline" aria-hidden>{on ? onLabel : offLabel}</span>
    </button>
  )
}
