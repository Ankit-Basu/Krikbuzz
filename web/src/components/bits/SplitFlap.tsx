import { useState } from 'react'
import { cn } from '@/lib/utils'

/**
 * Split-flap number board, adapted from ReactBits "SplitFlapText".
 * Like the tin number plates on an old cricket scoreboard: a plate turns only when its digit changes.
 * Runs as CSS transforms (see .flap in index.css), so there is no timer or animation loop.
 */
function Tile({ char }: { char: string }) {
  // `landed` is the digit still showing on the lower half until the new plate has dropped
  const [landed, setLanded] = useState(char)
  return (
    <span className="flap">
      <span className="flap-half flap-top"><b>{char}</b></span>
      <span className="flap-half flap-bottom"><b>{landed}</b></span>
      {landed !== char && (
        <>
          <span key={`out-${char}`} className="flap-half flap-top flap-out"><b>{landed}</b></span>
          <span key={`in-${char}`} className="flap-half flap-bottom flap-in" onAnimationEnd={() => setLanded(char)}><b>{char}</b></span>
        </>
      )}
    </span>
  )
}

export default function SplitFlap({ value, pad = 1, className }: { value: number; pad?: number; className?: string }) {
  const chars = String(value).padStart(pad, ' ').split('')
  return (
    <span className={cn('inline-flex gap-[0.06em]', className)}>
      <span className="sr-only">{value}</span>
      <span aria-hidden className="contents">
        {/* keyed from the right, so the units plate stays the units plate when 99 becomes 100 */}
        {chars.map((c, i) => (
          <Tile key={chars.length - i} char={c} />
        ))}
      </span>
    </span>
  )
}
