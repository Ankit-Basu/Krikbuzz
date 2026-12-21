import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { ballChip, type Team } from '@shared/cricket'
import Counter from '@/components/bits/Counter'
import ShinyText from '@/components/bits/ShinyText'
import { Skeleton } from '@/components/ui/skeleton'
import { chipTone, ordinal, thisOver, useGameCard } from '@/lib/card'
import { prefersReducedMotion } from '@/lib/device'
import { useMatch } from '@/lib/store'
import { cn } from '@/lib/utils'

function TeamBadge({ team, size = 'md' }: { team: Team | undefined; size?: 'sm' | 'md' }) {
  if (!team) return null
  return (
    <span
      className={cn('grid place-items-center rounded-xl font-display font-black tracking-wide text-white', size === 'md' ? 'size-12 text-lg' : 'size-8 text-xs')}
      style={{ background: `linear-gradient(145deg, ${team.color}, color-mix(in oklch, ${team.color} 45%, black))`, boxShadow: `0 0 24px -6px ${team.color}` }}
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
  const root = useRef<HTMLDivElement>(null)
  const narrow = useNarrow()
  const digit = compact ? 40 : narrow ? 54 : 68

  // broadcast-style reactions on the board itself
  useGSAP(
    () => {
      if (!highlight || !root.current || prefersReducedMotion()) return
      const color = highlight.kind === 'WICKET' ? 'var(--wicket)' : highlight.kind === 'SIX' ? 'var(--six)' : highlight.kind === 'FOUR' ? 'var(--four)' : 'var(--pitch)'
      gsap.fromTo(root.current, { boxShadow: `0 0 0 2px ${color}, 0 0 60px -10px ${color}` }, { boxShadow: '0 0 0 1px transparent, 0 0 0 0 transparent', duration: 1.6, ease: 'power2.out' })
      if (highlight.kind === 'SIX' || highlight.kind === 'WICKET') {
        gsap.fromTo(root.current, { x: -6 }, { x: 0, duration: 0.5, ease: 'elastic.out(1.2, 0.3)' })
      }
    },
    { dependencies: [highlight?.id], scope: root },
  )

  if (!game || !card) {
    return (
      <div className="glass rounded-3xl p-5" aria-busy="true" aria-label="Loading scoreboard">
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
    <section ref={root} aria-label="Scoreboard" className="glass relative overflow-hidden rounded-3xl">
      <div
        aria-hidden
        className="pointer-events-none absolute -top-24 -right-16 size-64 rounded-full opacity-40 blur-3xl"
        style={{ background: batting?.color }}
      />
      <div className={cn('relative flex flex-col gap-4', compact ? 'p-4' : 'p-5 sm:p-6')}>
        {/* match line */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5 rounded-full bg-wicket/15 px-2 py-0.5 font-bold text-wicket">
            <span className="live-dot size-1.5 rounded-full bg-wicket" aria-hidden />
            <ShinyText text={complete ? 'RESULT' : 'LIVE'} color="#ff6b6b" shineColor="#ffffff" speed={2.4} className="font-bold" />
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
              <div className="flex items-baseline gap-1 font-display leading-none font-black" aria-live="off">
                <span className="sr-only">
                  {inn.runs} for {inn.wickets} after {inn.overs} overs
                </span>
                <span aria-hidden className="flex items-baseline">
                  <Counter value={inn.runs} fontSize={digit} fontWeight={900} textColor="var(--foreground)" gap={0} padding={0} tabular duration={0.5} />
                  <span className={cn('px-1 text-muted-foreground', compact ? 'text-3xl' : narrow ? 'text-4xl' : 'text-5xl')}>/</span>
                  <Counter value={inn.wickets} fontSize={digit} fontWeight={900} textColor={inn.wickets ? 'var(--wicket)' : 'var(--foreground)'} gap={0} padding={0} tabular duration={0.5} />
                </span>
                <span className={cn('ml-2 font-mono font-semibold text-muted-foreground', compact ? 'text-base' : 'text-xl')} aria-hidden>
                  ({inn.overs})
                </span>
              </div>
            </div>
          </div>
          <dl className={cn('grid shrink-0 gap-x-4 gap-y-1 text-sm', narrow ? 'grid-flow-col grid-rows-2 text-left' : 'grid-cols-2 text-right')}>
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
            <motion.p key="first" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-sm text-muted-foreground">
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
                    <div className="flex items-center gap-1 truncate font-semibold">
                      {b.name}
                      {b.onStrike && <span className="text-primary" aria-label="on strike">*</span>}
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-2 font-mono text-muted-foreground tabular">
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
              <ol className="flex flex-wrap gap-1.5" aria-label="Balls in this over">
                <AnimatePresence initial={false}>
                  {over.map((b) => (
                    <motion.li
                      key={b.seq}
                      layout
                      initial={{ scale: 0.3, opacity: 0, rotate: -40 }}
                      animate={{ scale: 1, opacity: 1, rotate: 0 }}
                      transition={{ type: 'spring', stiffness: 520, damping: 22 }}
                      className={cn('grid size-9 place-items-center rounded-full font-mono text-sm font-bold', chipTone(b))}
                      aria-label={`${b.label}: ${ballChip(b)}`}
                    >
                      {ballChip(b)}
                    </motion.li>
                  ))}
                </AnimatePresence>
                {Array.from({ length: Math.max(0, 6 - over.filter((b) => b.isLegal).length) }, (_, i) => (
                  <li key={`empty-${i}`} className="size-9 rounded-full border border-dashed border-white/12" aria-hidden />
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
