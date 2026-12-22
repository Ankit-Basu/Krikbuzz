import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ballChip, type Team } from '@shared/cricket'
import SplitFlap from '@/components/bits/SplitFlap'
import { Skeleton } from '@/components/ui/skeleton'
import { chipTone, ordinal, thisOver, useGameCard } from '@/lib/card'
import { prefersReducedMotion } from '@/lib/device'
import { useMatch } from '@/lib/store'
import { cn, inkOn } from '@/lib/utils'

function TeamBadge({ team, size = 'md' }: { team: Team | undefined; size?: 'sm' | 'md' }) {
  if (!team) return null
  return (
    <span
      className={cn('grid place-items-center rounded-md font-display font-black tracking-wide', size === 'md' ? 'size-12 text-lg' : 'size-8 text-xs')}
      style={{ background: team.color, color: inkOn(team.color) }}
      aria-hidden
    >
      {team.code}
    </span>
  )
}

export function Scoreboard({ compact = false }: { compact?: boolean }) {
  const balls = useMatch((s) => s.balls)
  const game = useMatch((s) => s.game)
  const highlight = useMatch((s) => s.highlight)
  const fromCache = useMatch((s) => s.fromCache)
  const { card, teams } = useGameCard()
  const flash = useRef<HTMLDivElement>(null)
  const narrow = useNarrow()
  const digit = compact ? 36 : narrow ? 48 : 64

  // a crisp coloured outline that fades, like a broadcast graphic flashing (opacity only, so nothing repaints)
  useLayoutEffect(() => {
    if (!highlight || !flash.current || prefersReducedMotion()) return
    const { kind } = highlight
    flash.current.style.borderColor = kind === 'WICKET' ? 'var(--wicket)' : kind === 'SIX' ? 'var(--six)' : kind === 'FOUR' ? 'var(--four)' : 'var(--pitch)'
    flash.current.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1400, easing: 'ease-out' })
  }, [highlight])

  if (!game || !card) {
    return (
      <div className="panel rounded-3xl p-5" aria-busy="true" aria-label="Loading scoreboard">
        <Skeleton className="mb-4 h-6 w-48" />
        <Skeleton className="mb-3 h-16 w-64" />
        <Skeleton className="h-5 w-full" />
      </div>
    )
  }

  const last = balls.at(-1)
  const inn = card.innings.find((i) => !i.complete) ?? card.innings.at(-1)!
  const batting = teams[inn.battingTeam]
  const bowling = teams[inn.bowlingTeam]
  const first = card.innings[0]!
  const striker = inn.batting.find((b) => b.onStrike)
  const nonStriker = inn.batting.find((b) => b.status === 'batting' && !b.onStrike)
  const bowler = inn.bowling.find((b) => b.id === (last?.bowlerId ?? '')) ?? null
  const over = thisOver(balls)
  const complete = game.status === 'complete' || !!last?.result

  return (
    <section aria-label="Scoreboard" className="panel relative overflow-hidden rounded-3xl">
      <div ref={flash} aria-hidden className="pointer-events-none absolute inset-0 z-10 rounded-[inherit] border-2 opacity-0" />
      <div aria-hidden className="h-1 w-full" style={{ background: batting?.color }} />
      <div className={cn('relative flex flex-col gap-4', compact ? 'p-4' : 'p-5 sm:p-6')}>
        {/* match line */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5 rounded-full bg-wicket/15 px-2 py-0.5 font-bold text-wicket">
            <span className="live-dot size-1.5 rounded-full bg-wicket" aria-hidden />
            {complete ? 'RESULT' : 'LIVE'}
          </span>
          <span className="font-medium text-foreground/80">
            {game.team1.name} <span className="text-muted-foreground">vs</span> {game.team2.name}
          </span>
          <span className="hidden sm:inline">· Game {game.game} · {game.venue}</span>
          {fromCache && <span className="rounded-full bg-six/15 px-2 py-0.5 font-semibold text-six">Offline copy</span>}
        </div>

        {/* the score */}
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <div className="flex items-center gap-3">
            <TeamBadge team={batting} />
            <div>
              <div className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                {batting?.name ?? inn.battingTeam} · {ordinal(inn.innings)} innings
              </div>
              <div className="mt-1 flex items-end gap-1 font-display leading-none font-black" aria-live="off">
                <span className="sr-only">
                  {inn.runs} for {inn.wickets} after {inn.overs} overs
                </span>
                <span aria-hidden className="flex items-center gap-[0.12em]" style={{ fontSize: digit }}>
                  <SplitFlap value={inn.runs} pad={2} />
                  <span className="text-[0.75em] text-muted-foreground">/</span>
                  <SplitFlap value={inn.wickets} className={inn.wickets ? 'text-wicket' : undefined} />
                </span>
                <span className={cn('ml-2 font-mono font-semibold text-muted-foreground', compact ? 'text-base' : 'text-xl')} aria-hidden>
                  ({inn.overs})
                </span>
              </div>
            </div>
          </div>
          <dl className={cn('shrink-0 text-sm', narrow ? 'flex items-baseline gap-x-2 [&>dd:not(:last-child)]:mr-3' : 'grid grid-cols-2 gap-x-4 gap-y-1 text-right')}>
            <dt className="text-xs text-muted-foreground">CRR</dt>
            <dd className="font-mono font-semibold tabular">{inn.runRate.toFixed(2)}</dd>
            {inn.requiredRate != null && (
              <>
                <dt className="text-xs text-muted-foreground">RRR</dt>
                <dd className={cn('font-mono font-semibold tabular', inn.requiredRate > inn.runRate ? 'text-wicket' : 'text-primary')}>{inn.requiredRate.toFixed(2)}</dd>
              </>
            )}
          </dl>
        </div>

        {/* chase line / result */}
        <AnimatePresence mode="wait">
          {complete && game.result ? (
            <motion.p key="result" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl bg-primary/12 px-3 py-2 text-sm font-semibold text-primary">
              {game.result}
            </motion.p>
          ) : inn.target != null ? (
            <motion.p key="chase" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl bg-white/5 px-3 py-2 text-sm">
              <strong className="text-foreground">{batting?.name}</strong> need <strong className="tabular text-primary">{inn.requiredRuns}</strong> off{' '}
              <strong className="tabular">{inn.ballsLeft}</strong> balls · target {inn.target}
              <span className="text-muted-foreground"> · {first.battingTeam} {first.runs}/{first.wickets}</span>
            </motion.p>
          ) : (
            <motion.p key="first" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="py-2 text-sm text-muted-foreground">
              {bowling?.name} bowling · partnership <span className="font-mono text-foreground">{inn.partnership.runs}</span> ({inn.partnership.balls})
            </motion.p>
          )}
        </AnimatePresence>

        {!compact && (
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            {/* batters + bowler */}
            <div className="grid grid-cols-2 gap-2 text-sm">
              {[striker, nonStriker].map((b, i) =>
                b ? (
                  <div key={b.id} className={cn('rounded-xl px-3 py-2', b.onStrike ? 'bg-primary/10 ring-1 ring-primary/30' : 'bg-white/4')}>
                    <div className="h-5 truncate leading-5 font-semibold">
                      {b.name}
                      {b.onStrike && <span className="text-primary" aria-label="on strike"> *</span>}
                    </div>
                    <div className="flex h-6 items-baseline gap-x-2 overflow-hidden font-mono leading-6 whitespace-nowrap text-muted-foreground tabular">
                      <span>
                        <span className="text-base font-bold text-foreground">{b.runs}</span> ({b.balls})
                      </span>
                      <span className="text-xs">
                        {b.fours}×4 {b.sixes}×6
                      </span>
                    </div>
                  </div>
                ) : (
                  <div key={i} className="rounded-xl bg-white/4 px-3 py-2 text-muted-foreground">-</div>
                ),
              )}
              {bowler && (
                <div className="col-span-2 flex items-center justify-between rounded-xl bg-white/4 px-3 py-2">
                  <span className="truncate">
                    <span className="text-muted-foreground">Bowling </span>
                    <span className="font-semibold">{bowler.name}</span>
                  </span>
                  <span className="font-mono tabular">
                    {bowler.wickets}-{bowler.runs} <span className="text-muted-foreground">({bowler.overs})</span>
                  </span>
                </div>
              )}
            </div>
            {/* this over */}
            <div className="flex flex-col justify-center gap-2 sm:items-end">
              <span className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                This over {last ? `· ${last.over + 1}${last.events.includes('OVER_END') ? ' done' : ''}` : ''}
              </span>
              {/* one line, always the same height: wides and no-balls shrink the chips instead of pushing the page down */}
              <ol className="flex h-9 items-center gap-1.5" aria-label="Balls in this over">
                {over.map((b) => (
                  <li
                    key={b.seq}
                    className={cn('grid aspect-square w-9 min-w-0 animate-in place-items-center rounded-full font-mono font-bold duration-200 zoom-in-50 fade-in', over.length > 8 ? 'text-[11px]' : 'text-sm', chipTone(b))}
                    aria-label={`${b.label}: ${ballChip(b)}`}
                  >
                    {ballChip(b)}
                  </li>
                ))}
                {Array.from({ length: Math.max(0, 6 - over.filter((b) => b.isLegal).length) }, (_, i) => (
                  <li key={`empty-${i}`} className="aspect-square w-9 min-w-0 rounded-full border border-dashed border-white/12" aria-hidden />
                ))}
              </ol>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 420px)').matches)
  useEffect(() => {
    const m = window.matchMedia('(max-width: 420px)')
    const on = () => setNarrow(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return narrow
}

export { TeamBadge }
