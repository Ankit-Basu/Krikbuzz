import { Bot, ChevronDown, Radio, Sparkles } from 'lucide-react'
import { motion } from 'motion/react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ballChip, type Ball } from '@shared/cricket'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { chipTone, describeBall } from '@/lib/card'
import { prefersReducedMotion } from '@/lib/device'
import { useMatch } from '@/lib/store'
import { cn } from '@/lib/utils'
import { SummaryCards } from './SummaryCards'

function Typewriter({ text, animate }: { text: string; animate: boolean }) {
  const [n, setN] = useState(animate ? 0 : text.length)
  useEffect(() => {
    if (!animate || prefersReducedMotion()) return setN(text.length)
    setN(0)
    let raf = 0
    const start = performance.now()
    const tick = (t: number) => {
      const next = Math.min(text.length, Math.floor((t - start) / 14))
      setN(next)
      if (next < text.length) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [text, animate])
  return (
    <>
      <span aria-hidden>{text.slice(0, n)}</span>
      {n < text.length && <span aria-hidden className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse bg-primary" />}
      <span className="sr-only">{text}</span>
    </>
  )
}

function BallRow({ b, fresh }: { b: Ball; fresh: boolean }) {
  const c = useMatch((s) => s.commentary[b.seq])
  const big = b.wicket || b.runsBat >= 4
  return (
    <motion.li
      layout="position"
      initial={fresh ? { opacity: 0, y: -14, scale: 0.98 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
      className={cn(
        'grid grid-cols-[auto_1fr] gap-3 rounded-2xl px-3 py-2.5',
        b.wicket ? 'bg-wicket/10 ring-1 ring-wicket/25' : b.runsBat === 6 ? 'bg-six/8 ring-1 ring-six/20' : b.runsBat === 4 ? 'bg-four/8 ring-1 ring-four/20' : 'bg-white/3',
      )}
    >
      <div className="flex flex-col items-center gap-1">
        <span className="font-mono text-xs text-muted-foreground tabular">{b.label}</span>
        <span className={cn('grid place-items-center rounded-full font-mono font-bold', big ? 'size-9 text-sm' : 'size-8 text-xs', chipTone(b))}>{ballChip(b)}</span>
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 text-sm">
          <span className="font-semibold">
            {b.bowler} <span className="font-normal text-muted-foreground">to</span> {b.batter}
          </span>
          {b.freeHit && <span className="rounded bg-six/15 px-1.5 text-[10px] font-bold text-six uppercase">Free hit</span>}
          <span className="ml-auto font-mono text-xs text-muted-foreground tabular">
            {b.battingTeam} {b.score.runs}/{b.score.wickets}
          </span>
        </div>
        <p className="mt-0.5 text-sm leading-relaxed text-foreground/85">
          {c ? (
            <>
              {c.source === 'ai' && <Sparkles className="mr-1 inline size-3.5 -translate-y-0.5 text-primary" aria-label="AI commentary" />}
              <Typewriter text={c.text} animate={fresh} />
            </>
          ) : (
            <span className="flex items-center gap-2 text-muted-foreground">
              <Bot className="size-3.5" aria-hidden />
              <span className="typing-shimmer h-3 w-40 rounded-full" aria-hidden />
              <span className="sr-only">Commentary loading</span>
            </span>
          )}
        </p>
      </div>
    </motion.li>
  )
}

function OverDivider({ b, runs }: { b: Ball; runs: number }) {
  return (
    <li className="flex items-center gap-3 px-1 py-1 text-xs text-muted-foreground" aria-label={`End of over ${b.over + 1}, ${runs} runs`}>
      <span className="h-px flex-1 bg-gradient-to-r from-transparent to-white/15" />
      <span className="rounded-full bg-white/6 px-2.5 py-1 font-semibold">
        End of over {b.over + 1} · <span className="text-foreground">{runs} run{runs === 1 ? '' : 's'}</span> · {b.battingTeam} {b.score.runs}/{b.score.wickets}
      </span>
      <span className="h-px flex-1 bg-gradient-to-l from-transparent to-white/15" />
    </li>
  )
}

/** Screen-reader announcer for each new ball (wickets are assertive). */
export function BallAnnouncer() {
  const last = useMatch((s) => s.balls.at(-1))
  const [polite, setPolite] = useState('')
  const [assertive, setAssertive] = useState('')
  useEffect(() => {
    if (!last) return
    const text = describeBall(last)
    if (last.wicket) setAssertive(text)
    else setPolite(text)
  }, [last?.seq]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {polite}
      </div>
      <div className="sr-only" aria-live="assertive" aria-atomic="true">
        {assertive}
      </div>
    </>
  )
}

export function LiveFeed({ className }: { className?: string }) {
  const balls = useMatch((s) => s.balls)
  const game = useMatch((s) => s.game)
  const [limit, setLimit] = useState(60)
  const mountSeq = useRef<number | null>(null)
  if (mountSeq.current === null && balls.length) mountSeq.current = balls.at(-1)!.seq

  const items = useMemo(() => {
    const overRuns = new Map<string, number>()
    for (const b of balls) overRuns.set(`${b.innings}:${b.over}`, (overRuns.get(`${b.innings}:${b.over}`) ?? 0) + b.totalRuns)
    return balls
      .slice(-limit)
      .reverse()
      .map((b) => ({ b, overRuns: overRuns.get(`${b.innings}:${b.over}`) ?? 0 }))
  }, [balls, limit])

  return (
    <section aria-labelledby="feed-title" className={cn('glass flex min-h-0 flex-col rounded-3xl', className)}>
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <h2 id="feed-title" className="flex items-center gap-2 font-display text-xl font-extrabold tracking-wide uppercase">
          <Radio className="size-4 text-primary" aria-hidden /> Ball by ball
        </h2>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Sparkles className="size-3 text-primary" aria-hidden /> AI commentary
        </span>
      </div>
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        <SummaryCards />
        {!game ? (
          <div className="space-y-2 p-2" aria-busy="true">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-16 w-full rounded-2xl" />
            ))}
          </div>
        ) : balls.length === 0 ? (
          <div className="grid place-items-center gap-2 px-4 py-14 text-center text-muted-foreground">
            <span className="live-dot size-3 rounded-full bg-primary" aria-hidden />
            <p className="font-semibold text-foreground">Players are walking out</p>
            <p className="text-sm">The first ball of game {game.game} is moments away.</p>
          </div>
        ) : (
          <ol className="flex flex-col gap-2" aria-label="Deliveries, newest first">
            {items.map(({ b, overRuns }) => (
              <Fragment key={b.seq}>
                {b.events.includes('OVER_END') && <OverDivider b={b} runs={overRuns} />}
                <BallRow b={b} fresh={mountSeq.current != null && b.seq > mountSeq.current} />
              </Fragment>
            ))}
          </ol>
        )}
        {balls.length > limit && (
          <Button variant="ghost" size="sm" className="mx-auto mt-2 flex" onClick={() => setLimit((l) => l + 60)}>
            <ChevronDown className="size-4" /> Earlier deliveries
          </Button>
        )}
      </div>
    </section>
  )
}
