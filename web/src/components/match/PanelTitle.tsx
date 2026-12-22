import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Every panel in the match centre is headed the same way, in the lettering of the scoreboard. */
export function PanelTitle({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  return (
    <h2 id={id} className={cn('font-display text-2xl leading-none font-extrabold tracking-wide whitespace-nowrap', className)}>
      {children}
    </h2>
  )
}
