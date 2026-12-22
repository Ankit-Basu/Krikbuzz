import { useEffect, useRef } from 'react'
import { prefersReducedMotion } from '@/lib/device'
import type { Ball } from '@shared/cricket'

/** Colour of the wave when something big happens; null for an ordinary ball. */
function eventColour(balls: Ball[]) {
  if (balls.some((b) => b.wicket)) return 'var(--wicket)'
  if (balls.some((b) => b.runsBat === 6)) return 'var(--six)'
  if (balls.some((b) => b.runsBat === 4)) return 'var(--four)'
  return null
}

/**
 * Page background: a mown outfield at night, seen from the stands. The grass is two flat CSS gradients that are
 * painted once (see .outfield in index.css). When the live match has a four, six or wicket, one strip of light
 * goes round the ground like a Mexican wave: a single layer, moved with transform only.
 */
export function Outfield({ balls }: { balls: Ball[] }) {
  const wave = useRef<HTMLDivElement>(null)
  const seen = useRef<number | null>(null)

  useEffect(() => {
    const latest = balls.at(-1)?.seq
    if (latest === undefined) return
    const before = seen.current
    seen.current = latest
    if (before === null) return // don't replay old balls when the page opens
    const colour = eventColour(balls.filter((b) => b.seq > before))
    if (!colour || !wave.current || prefersReducedMotion()) return
    wave.current.style.background = colour
    wave.current.animate(
      [
        { transform: 'rotate(42deg)', opacity: 0.2 },
        { transform: 'rotate(-42deg)', opacity: 0.2 },
      ],
      { duration: 1600, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' },
    )
  }, [balls])

  return (
    <div aria-hidden className="outfield pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div ref={wave} className="outfield-wave" />
    </div>
  )
}

/** The full stop after "Every ball": a cricket ball that pitches once and settles. */
export function BallStop() {
  return (
    <>
      <span className="sr-only">.</span>
      <svg viewBox="-12 -12 24 24" aria-hidden className="ball-stop ml-[0.05em] inline-block size-[0.24em] align-baseline">
        <circle r="12" fill="var(--wicket)" />
        <g fill="none" stroke="white" strokeWidth="1.3" transform="rotate(24)">
          <path d="M-2.6-11.4Q0 0-2.6 11.4M2.6-11.4Q0 0 2.6 11.4" strokeDasharray="1.6 1.5" />
        </g>
      </svg>
    </>
  )
}
