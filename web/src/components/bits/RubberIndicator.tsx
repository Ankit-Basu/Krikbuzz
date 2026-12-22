import { useLayoutEffect, useRef } from 'react'
import { prefersReducedMotion } from '@/lib/device'

/**
 * Active-tab bar, adapted from ReactBits "RubberSegment": the bar stretches across to the new tab, then
 * its tail catches up. Slots are equal width, so positions are plain percentages and nothing is measured.
 */
export default function RubberIndicator({ index, count }: { index: number; count: number }) {
  const bar = useRef<HTMLSpanElement>(null)
  const prev = useRef(index)

  useLayoutEffect(() => {
    const from = prev.current
    prev.current = index
    if (from === index || prefersReducedMotion()) return
    const at = (slot: number, span = 1) => `translateX(${slot * 100}%) scaleX(${span})`
    bar.current?.animate(
      [{ transform: at(from) }, { transform: at(Math.min(from, index), Math.abs(index - from) + 1), offset: 0.4 }, { transform: at(index) }],
      { duration: 300, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
    )
  }, [index])

  return (
    <span ref={bar} aria-hidden className="absolute top-0 left-0 h-0.5 origin-left" style={{ width: `${100 / count}%`, transform: `translateX(${index * 100}%)` }}>
      <span className="mx-auto block h-full w-1/2 bg-primary" />
    </span>
  )
}
