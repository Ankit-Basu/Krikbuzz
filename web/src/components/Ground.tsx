import { useEffect, useRef } from 'react'
import { prefersReducedMotion } from '@/lib/device'
import { cn } from '@/lib/utils'
import type { Ball } from '@shared/cricket'

const VIEW = '-73 -66 146 132'

/** Colour for the rope when something big happens; null for an ordinary ball. */
function ropeColour(balls: Ball[]) {
  if (balls.some((b) => b.wicket)) return 'var(--wicket)'
  if (balls.some((b) => b.runsBat === 6)) return 'var(--six)'
  if (balls.some((b) => b.runsBat === 4)) return 'var(--four)'
  return null
}

/**
 * A cricket ground from above, drawn to scale (1 unit = 1 metre): mown outfield, rope, 30-yard circle and
 * pitch, in flat colours. The drawing is static. When the live match has a four, six or wicket the rope
 * lights up, like the boards around a real ground: that is one opacity animation on its own layer.
 */
export function Ground({ balls, className }: { balls: Ball[]; className?: string }) {
  const rope = useRef<SVGSVGElement>(null)
  const seen = useRef<number | null>(null)

  useEffect(() => {
    const latest = balls.at(-1)?.seq
    if (latest === undefined) return
    const before = seen.current
    seen.current = latest
    if (before === null) return // don't replay old balls when the page opens
    const colour = ropeColour(balls.filter((b) => b.seq > before))
    if (!colour || !rope.current || prefersReducedMotion()) return
    rope.current.style.color = colour
    rope.current.animate([{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], { duration: 2000 })
  }, [balls])

  return (
    <div aria-hidden className={cn('pointer-events-none aspect-[146/132]', className)}>
      <svg viewBox={VIEW} className="absolute inset-0 size-full">
        <defs>
          <pattern id="mown" width="18" height="132" x="-9" y="-66" patternUnits="userSpaceOnUse">
            <rect width="18" height="132" fill="var(--grass)" />
            <rect width="9" height="132" fill="var(--grass-light)" />
          </pattern>
        </defs>
        <ellipse rx="72" ry="65" fill="url(#mown)" stroke="oklch(1 0 0 / 0.28)" strokeWidth="0.25" />
        {/* 30-yard circle: two half circles around the stumps, joined by straights */}
        <path
          d="M-27.4-10.06A27.4 27.4 0 0 1 27.4-10.06V10.06A27.4 27.4 0 0 1-27.4 10.06Z"
          fill="none"
          stroke="oklch(1 0 0 / 0.13)"
          strokeWidth="0.2"
          className="max-lg:hidden"
        />
        {/* 22 yards, with popping creases and stumps */}
        <rect x="-1.52" y="-11.3" width="3.05" height="22.6" fill="var(--pitch)" />
        <path d="M-1.83-8.84H1.83M-1.83 8.84H1.83M-1.32-10.06H1.32M-1.32 10.06H1.32" stroke="oklch(1 0 0 / 0.6)" strokeWidth="0.14" />
        {[-10.06, 10.06].flatMap((y) => [-0.45, 0, 0.45].map((x) => <circle key={`${x},${y}`} cx={x} cy={y} r="0.17" fill="white" />))}
      </svg>
      <svg ref={rope} viewBox={VIEW} className="absolute inset-0 size-full opacity-0">
        <ellipse rx="72" ry="65" fill="none" stroke="currentColor" strokeWidth="0.5" />
      </svg>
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
