import { Bot, ChevronDown, Radio } from 'lucide-react'
import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ballChip, type Ball } from '@shared/cricket'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { chipTone, describeBall } from '@/lib/card'
import { prefersReducedMotion } from '@/lib/device'
import { useMatch } from '@/lib/store'
import { cn } from '@/lib/utils'
import { SummaryCards } from './SummaryCards'

/** New lines fade in; an upgraded (AI) line swaps in place the same way. */
function LineText({ text, animate }: { text: string; animate: boolean }) {
  return (
    <span key={text} className={animate ? 'animate-in fade-in duration-500' : undefined}>
      {text}
    </span>
  )
}

/** Memoised: a new ball renders one new row, not all sixty. */
const BallRow = memo(function BallRow({ b, fresh, older }: { b: Ball; fresh: boolean; older: boolean }) {
  const c = useMatch((s) => s.commentary[b.seq])
  const big = b.wicket || b.runsBat >= 4
  return (
    <li
      data-seq={b.seq}
      className={cn(
        'grid grid-cols-[auto_1fr] gap-3 rounded-2xl px-3 py-2.5',
        older && 'feed-row',
        fresh && 'animate-in fade-in duration-300',
        b.wicket ? 'bg-wicket/10 ring-1 ring-wicket/25' : b.runsBat === 6 ? 'bg-six/8 ring-1 ring-six/20' : b.runsBat === 4 ? 'bg-four/8 ring-1 ring-four/20' : 'bg-white/5',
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
            <span className="hidden sm:inline">{b.battingTeam} </span>
            {b.score.runs}/{b.score.wickets}
          </span>
        </div>
        <p className="mt-0.5 text-sm leading-relaxed text-foreground/85">
          {c ? (
            <>
              {c.source === 'ai' && (
                <span className="mr-1.5 rounded bg-white/8 px-1 py-px align-[1px] font-mono text-[10px] text-muted-foreground" title="Written by AI from this ball's data, then checked">
                  AI
                </span>
              )}
              <LineText text={c.text} animate={fresh} />
            </>
          ) : (
            <span className="flex items-center gap-2 text-muted-foreground">
              <Bot className="size-3.5" aria-hidden />
              <span className="typing-placeholder h-3 w-40 rounded-full" aria-hidden />
              <span className="sr-only">Commentary loading</span>
            </span>
          )}
        </p>
      </div>
    </li>
  )
})

function OverDivider({ b, runs }: { b: Ball; runs: number }) {
  return (
    <li className="flex items-center gap-3 px-1 py-1 text-xs text-muted-foreground" aria-label={`End of over ${b.over + 1}, ${runs} runs`}>
      <span className="h-px flex-1 bg-white/10" />
      <span className="rounded-full bg-white/8 px-2.5 py-1 font-semibold">
        End of over {b.over + 1} · <span className="text-foreground">{runs} run{runs === 1 ? '' : 's'}</span> · {b.battingTeam} {b.score.runs}/{b.score.wickets}
      </span>
      <span className="h-px flex-1 bg-white/10" />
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

/**
 * Slides the list down to make room for a new ball. The whole list moves as one layer, instead of
 * measuring and animating every row, so the cost is the same with 6 balls on screen or 240.
 */
function useSlideIn(newestSeq: number | undefined) {
  const list = useRef<HTMLOListElement>(null)
  const prev = useRef(newestSeq)
  useLayoutEffect(() => {
    const before = prev.current
    prev.current = newestSeq
    const ol = list.current
    if (!ol || before === undefined || newestSeq === undefined || newestSeq <= before || prefersReducedMotion()) return
    const oldTop = ol.querySelector<HTMLElement>(`[data-seq="${before}"]`)
    const pushed = oldTop?.offsetTop ?? 0 // how far the previous newest ball moved
    // only when the top of the list is in view: someone reading older balls shouldn't see them jump
    const view = ol.parentElement!.getBoundingClientRect()
    if (pushed <= 0 || pushed > 400 || ol.getBoundingClientRect().top < Math.max(0, view.top) - 8) return
    ol.animate([{ transform: `translateY(${-pushed}px)` }, { transform: 'none' }], { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
  }, [newestSeq])
  return list
}

export function LiveFeed({ className }: { className?: string }) {
  const balls = useMatch((s) => s.balls)
  const game = useMatch((s) => s.game)
  const [limit, setLimit] = useState(36) // six overs or so; older ones load on request
  const mountSeq = useRef<number | null>(null)
  if (mountSeq.current === null && balls.length) mountSeq.current = balls.at(-1)!.seq
  const list = useSlideIn(balls.at(-1)?.seq)

  const items = useMemo(() => {
    const overRuns = new Map<string, number>()
    for (const b of balls) overRuns.set(`${b.innings}:${b.over}`, (overRuns.get(`${b.innings}:${b.over}`) ?? 0) + b.totalRuns)
    return balls
      .slice(-limit)
      .reverse()
      .map((b) => ({ b, overRuns: overRuns.get(`${b.innings}:${b.over}`) ?? 0 }))
  }, [balls, limit])

  return (
    <section aria-labelledby="feed-title" className={cn('panel flex min-h-0 flex-col rounded-3xl', className)}>
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <h2 id="feed-title" className="flex items-center gap-2 text-base font-semibold tracking-tight whitespace-nowrap">
          <Radio className="size-4 text-primary" aria-hidden /> Ball by ball
        </h2>
        <span className="flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground">
          <Bot className="size-3.5" aria-hidden />
          <span>
            AI<span className="max-[389px]:hidden"> commentary</span>, fact-checked
          </span>
        </span>
      </div>
      {/* on desktop the feed has a fixed height, so it can be its own layout root: a new ball never re-lays-out the page */}
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-3 pb-3 lg:[contain:strict]">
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
          <ol ref={list} className="relative space-y-2" aria-label="Deliveries, newest first">
            {items.map(({ b, overRuns }, i) => (
              <Fragment key={b.seq}>
                {b.events.includes('OVER_END') && <OverDivider b={b} runs={overRuns} />}
                <BallRow b={b} fresh={mountSeq.current != null && b.seq > mountSeq.current} older={i >= 14} />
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
