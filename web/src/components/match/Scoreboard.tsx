import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ballChip, type Team } from '@shared/cricket'
import SplitFlap from '@/components/bits/SplitFlap'
import { Skeleton } from '@/components/ui/skeleton'
import { chipTone, ordinal, thisOver, useGameCard } from '@/lib/card'
import { prefersReducedMotion } from '@/lib/device'
import { useMatch, type Highlight } from '@/lib/store'
import { cn, inkOn } from '@/lib/utils'

function TeamBadge({ team, className }: { team: Team | undefined; className?: string }) {
  if (!team) return null
  return (
    <span className={cn('grid size-12 shrink-0 place-items-center rounded-xl font-display text-lg font-black tracking-wide', className)} style={{ background: team.color, color: inkOn(team.color) }} aria-hidden>
      {team.code}
    </span>
  )
}

const TONE: Partial<Record<Highlight['kind'], string>> = { FOUR: 'bg-four text-black', SIX: 'bg-six text-black', WICKET: 'bg-wicket text-white' }
const EVENT_COLOUR: Partial<Record<Highlight['kind'], string>> = { FOUR: 'var(--four)', SIX: 'var(--six)', WICKET: 'var(--wicket)' }

/** A crisp coloured outline that fades, like a broadcast graphic flashing (opacity only, so nothing repaints). */
function EventFlash() {
  const highlight = useMatch((s) => s.highlight)
  const ref = useRef<HTMLDivElement>(null)
  const seen = useRef(highlight?.id)
  useLayoutEffect(() => {
    if (!highlight || highlight.id === seen.current || !ref.current || prefersReducedMotion()) return
    seen.current = highlight.id
    ref.current.style.borderColor = EVENT_COLOUR[highlight.kind] ?? 'var(--pitch)'
    ref.current.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1400, easing: 'ease-out' })
  }, [highlight])
  return <div ref={ref} aria-hidden className="pointer-events-none absolute inset-0 z-10 rounded-[inherit] border-2 opacity-0" />
}

/** The latest four, six or wicket, unless it happened before this was on screen: then it isn't news. */
function useNews() {
  const highlight = useMatch((s) => s.highlight)
  const before = useRef(highlight?.id)
  return highlight && highlight.id !== before.current && TONE[highlight.kind] ? highlight : null
}

/** FOUR, SIX or WICKET next to the score for a couple of seconds, for when the full-screen graphic stays away. */
function EventTag({ className }: { className?: string }) {
  const highlight = useNews()
  if (!highlight) return null
  const tone = TONE[highlight.kind]
  return (
    <span key={highlight.id} aria-hidden className={cn('event-tag rounded-md px-2 py-1 font-display text-lg leading-none font-black tracking-wide', tone, className)}>
      {highlight.kind}
    </span>
  )
}

/** What this match is doing right now, plus how good the connection is on phones, where the header has no room for it. */
function StatusChip({ result }: { result: boolean }) {
  const conn = useMatch((s) => s.conn)
  const paused = useMatch((s) => s.simPaused)
  const [label, tone] = result
    ? ['RESULT', 'bg-primary/15 text-primary']
    : conn === 'offline'
      ? ['OFFLINE', 'bg-six/15 text-six']
      : conn === 'reconnecting'
        ? ['RECONNECTING', 'bg-six/15 text-six']
        : paused
          ? ['PAUSED', 'bg-white/10 text-foreground']
          : ['LIVE', 'bg-wicket/18 text-wicket-soft']
  return (
    <span className={cn('flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 font-bold', tone)}>
      <span className={cn('size-1.5 rounded-full bg-current', label === 'LIVE' && 'live-dot')} aria-hidden />
      {label}
    </span>
  )
}

/** Everything both scoreboards need from the card. */
function useScore() {
  const balls = useMatch((s) => s.balls)
  const game = useMatch((s) => s.game)
  const { card, teams } = useGameCard()
  if (!game || !card) return null
  const last = balls.at(-1)
  const inn = card.innings.find((i) => !i.complete) ?? card.innings.at(-1)!
  return { balls, game, card, teams, last, inn, batting: teams[inn.battingTeam], bowling: teams[inn.bowlingTeam], complete: game.status === 'complete' || !!last?.result }
}

/** One line under the header: on phones it stands in for the scoreboard on every other tab, and once that has scrolled away. */
export function ScoreStrip() {
  const s = useScore()
  const news = useNews()
  if (!s) return <div className="panel panel-over h-14 rounded-2xl" aria-busy="true" aria-label="Loading the score" />
  const { inn, batting, complete, game } = s
  return (
    <section aria-label="Score" className="panel panel-over relative flex h-14 items-center gap-2.5 overflow-hidden rounded-2xl px-2.5">
      <EventFlash />
      <TeamBadge team={batting} className="size-9 rounded-lg text-sm" />
      <span className="sr-only">
        {batting?.name} {inn.runs} for {inn.wickets} after {inn.overs} overs
      </span>
      <span aria-hidden className="flex items-center gap-[0.12em] font-display text-[1.75rem] leading-none font-black">
        <SplitFlap value={inn.runs} pad={2} />
        <span className="text-[0.75em] text-muted-foreground">/</span>
        <SplitFlap value={inn.wickets} className={inn.wickets ? 'text-wicket-soft' : undefined} />
      </span>
      <span aria-hidden className="tabular text-sm text-muted-foreground">({inn.overs})</span>
      <span className="relative ml-auto min-w-0 text-right text-xs leading-tight text-muted-foreground">
        {/* steps aside while the tag is there */}
        <span key={news?.id} className={cn('block', news && 'under-tag')}>
          {complete && game.result ? (
            <span className="line-clamp-2 font-semibold text-primary">{game.result}</span>
          ) : inn.target != null ? (
            <>
              <span className="block text-foreground">
                Need <strong className="text-primary tabular">{inn.requiredRuns}</strong> off <strong className="tabular">{inn.ballsLeft}</strong>
              </span>
              RRR <span className="tabular">{inn.requiredRate?.toFixed(2)}</span>
            </>
          ) : (
            <>
              <span className="block">
                CRR <strong className="tabular text-foreground">{inn.runRate.toFixed(2)}</strong>
              </span>
              {ordinal(inn.innings)} innings
            </>
          )}
        </span>
        <EventTag className="absolute top-1/2 right-0 -translate-y-1/2" />
      </span>
    </section>
  )
}

export function Scoreboard() {
  const fromCache = useMatch((s) => s.fromCache)
  const narrow = useNarrow()
  const s = useScore()

  if (!s) {
    return (
      <div className="panel rounded-3xl p-5 sm:p-6" aria-busy="true" aria-label="Loading scoreboard">
        <Skeleton className="h-5 w-56 max-w-full" />
        <div className="mt-5 flex items-center gap-3">
          <Skeleton className="size-12 rounded-xl" />
          <Skeleton className="h-16 w-44" />
        </div>
        <Skeleton className="mt-6 h-5 w-3/4" />
        <Skeleton className="mt-6 h-24 w-full" />
      </div>
    )
  }

  const { balls, game, card, last, inn, batting, bowling, complete } = s
  const first = card.innings[0]!
  const striker = inn.batting.find((b) => b.onStrike)
  const nonStriker = inn.batting.find((b) => b.status === 'batting' && !b.onStrike)
  const bowler = inn.bowling.find((b) => b.id === (last?.bowlerId ?? '')) ?? null
  const over = thisOver(balls)
  const overRuns = over.reduce((n, b) => n + b.totalRuns, 0)
  const chasing = inn.target != null
  const rates = (
    <dl className={cn('flex shrink-0 items-baseline gap-x-2 text-sm', !narrow && 'text-base')}>
      <dt className="text-xs text-muted-foreground" title="Current run rate">CRR</dt>
      <dd className="tabular font-semibold">{inn.runRate.toFixed(2)}</dd>
      {inn.requiredRate != null && !complete && (
        <>
          <dt className="ml-2 text-xs text-muted-foreground" title="Required run rate">RRR</dt>
          <dd className={cn('tabular font-semibold', inn.requiredRate > inn.runRate ? 'text-wicket-soft' : 'text-primary')}>{inn.requiredRate.toFixed(2)}</dd>
        </>
      )}
    </dl>
  )

  return (
    <section aria-label="Scoreboard" className="panel relative overflow-hidden rounded-3xl">
      <EventFlash />
      <div aria-hidden className="h-1 w-full" style={{ background: batting?.color }} />
      <div className="relative flex flex-col gap-4 p-5 sm:p-6">
        {/* match line */}
        <div className="flex items-center gap-x-2.5 text-xs text-muted-foreground max-[389px]:text-[11px]">
          <StatusChip result={complete} />
          <span className="truncate font-medium text-foreground/80">
            {game.team1.name} <span className="text-muted-foreground">vs</span> {game.team2.name}
          </span>
          <span className="ml-auto hidden truncate sm:inline">Game {game.game}, {game.venue}</span>
          {fromCache && <span className="shrink-0 rounded-full bg-six/15 px-2 py-0.5 font-semibold text-six">Saved copy</span>}
        </div>

        {/* the score */}
        <div className="flex items-end justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <TeamBadge team={batting} />
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-muted-foreground">
                {batting?.name ?? inn.battingTeam}, {ordinal(inn.innings)} innings
              </p>
              <div className="mt-1 flex items-end gap-1 font-display leading-none font-black" aria-live="off">
                <span className="sr-only">
                  {inn.runs} for {inn.wickets} after {inn.overs} overs
                </span>
                <span aria-hidden className="flex items-center gap-[0.12em]" style={{ fontSize: narrow ? 48 : 64 }}>
                  <SplitFlap value={inn.runs} pad={2} />
                  <span className="text-[0.75em] text-muted-foreground">/</span>
                  <SplitFlap value={inn.wickets} className={inn.wickets ? 'text-wicket-soft' : undefined} />
                </span>
                <span className={cn('ml-2 font-sans font-semibold text-muted-foreground tabular', narrow ? 'text-lg' : 'text-xl')} aria-hidden>
                  ({inn.overs})
                </span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-4 self-end pb-1">
            <EventTag className="max-sm:hidden" />
            {!narrow && rates}
          </div>
        </div>

        {/* chase line / result */}
        <AnimatePresence mode="wait" initial={false}>
          {complete && game.result ? (
            <motion.p key="result" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl bg-primary/12 px-3 py-2 text-sm font-semibold text-primary">
              {game.result}
            </motion.p>
          ) : chasing ? (
            <motion.div key="chase" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl bg-white/6 px-3 py-2 text-sm">
              <p className="flex flex-wrap items-baseline gap-x-3">
                <span>
                {!narrow && <strong className="text-foreground">{batting?.name} need </strong>}
                {narrow && 'Need '}
                <strong className="text-primary tabular">{inn.requiredRuns}</strong> off <strong className="tabular">{inn.ballsLeft}</strong> balls
                </span>
                <span className="ml-auto text-muted-foreground tabular">{first.battingTeam} {!narrow && 'made '}{first.runs}/{first.wickets}</span>
              </p>
              {narrow && <div className="mt-1">{rates}</div>}
            </motion.div>
          ) : (
            <motion.div key="first" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-baseline justify-between gap-3 text-sm text-muted-foreground">
              {!narrow && <p className="truncate">{bowling?.name} bowling</p>}
              <p className="shrink-0 tabular">
                Partnership <span className="font-semibold text-foreground">{inn.partnership.runs}</span> ({inn.partnership.balls})
              </p>
              {narrow && rates}
            </motion.div>
          )}
        </AnimatePresence>

        <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
          {/* batters + bowler */}
          <div className="grid grid-cols-2 gap-2 text-sm">
            {[striker, nonStriker].map((b, i) =>
              b ? (
                <div key={b.id} className={cn('rounded-xl px-3 py-2', b.onStrike ? 'bg-primary/12 ring-1 ring-primary/35' : 'bg-white/6')}>
                  <div className="h-5 truncate leading-5 font-semibold">
                    {b.name}
                    {b.onStrike && <span className="text-primary" aria-label="on strike"> *</span>}
                  </div>
                  <div className="flex h-6 items-baseline justify-between gap-x-2 overflow-hidden tabular leading-6 whitespace-nowrap text-muted-foreground">
                    <span>
                      <span className="text-base font-bold text-foreground">{b.runs}</span> ({b.balls})
                    </span>
                    <span className="text-xs max-[389px]:hidden">
                      {b.fours}×4 {b.sixes}×6
                    </span>
                  </div>
                </div>
              ) : (
                <div key={i} className="grid h-15 items-center rounded-xl bg-white/6 px-3 text-xs text-muted-foreground">{complete ? 'Innings over' : inn.overs === '0.0' ? 'Opener coming in' : 'Next batter coming in'}</div>
              ),
            )}
            <div className="col-span-2 flex h-9 items-center justify-between gap-3 rounded-xl bg-white/6 px-3">
              {bowler ? (
                <>
                  <span className="truncate">
                    <span className="text-muted-foreground">Bowling </span>
                    <span className="font-semibold">{bowler.name}</span>
                  </span>
                  <span className="shrink-0 tabular">
                    {bowler.wickets}-{bowler.runs} <span className="text-muted-foreground">({bowler.overs})</span>
                  </span>
                </>
              ) : (
                <span className="text-xs text-muted-foreground">Waiting for the first ball</span>
              )}
            </div>
          </div>
          {/* this over */}
          <div className="flex flex-col justify-center gap-2 sm:items-end">
            <span className="text-xs font-semibold text-muted-foreground">
              {last ? `Over ${last.over + 1}` : 'This over'}
              {over.length > 0 && `: ${overRuns} run${overRuns === 1 ? '' : 's'}`}
            </span>
            {/* one line, always the same height: wides and no-balls shrink the chips instead of pushing the page down */}
            <ol className="flex h-9 items-center gap-1.5" aria-label="Balls in this over">
              {over.map((b) => (
                <li
                  key={b.seq}
                  className={cn('grid aspect-square w-9 min-w-0 animate-in place-items-center rounded-full tabular font-bold duration-200 zoom-in-50 fade-in', over.length > 8 ? 'text-[11px]' : 'text-sm', chipTone(b))}
                  aria-label={`${b.label}: ${ballChip(b)}`}
                >
                  {ballChip(b)}
                </li>
              ))}
              {Array.from({ length: Math.max(0, 6 - over.filter((b) => b.isLegal).length) }, (_, i) => (
                <li key={`empty-${i}`} className="aspect-square w-9 min-w-0 rounded-full border border-dashed border-white/20" aria-hidden />
              ))}
            </ol>
          </div>
        </div>
      </div>
    </section>
  )
}

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 479px)').matches)
  useEffect(() => {
    const m = window.matchMedia('(max-width: 479px)')
    const on = () => setNarrow(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return narrow
}
