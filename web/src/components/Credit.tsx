import { cn } from '@/lib/utils'

export function Credit({ className }: { className?: string }) {
  return <p className={cn('text-xs text-muted-foreground', className)}>Made by Ankit Basu</p>
}

/** The end of every page. */
export function Footer({ className }: { className?: string }) {
  return (
    <footer className={cn('mx-auto flex max-w-7xl flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-xs text-muted-foreground', className)}>
      <p className="font-semibold text-foreground">Made by Ankit Basu</p>
      <p>The teams are fictional and the matches are simulated.</p>
    </footer>
  )
}
