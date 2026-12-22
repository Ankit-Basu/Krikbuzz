import { useQuery } from '@tanstack/react-query'
import { ArrowRight, BellRing, Bot, Loader2, MessageCircle, RefreshCcw, ShieldCheck, Target, Zap } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Link } from 'react-router'
import pitch from '@/assets/stadium/pitch.webp'
import SplitFlap from '@/components/bits/SplitFlap'
import { Header } from '@/components/layout/Header'
import { Stadium, type StadiumHandle } from '@/components/Stadium'
import { Button } from '@/components/ui/button'
import { api, type MatchListItem } from '@/lib/api'
import { chipTone } from '@/lib/card'
import { useTitle } from '@/lib/page'
import type { Moment } from '@/lib/stadium'
import { cn, inkOn } from '@/lib/utils'
import { ballChip, type Ball } from '@shared/cricket'

interface Shown {
  m: MatchListItem
  balls: Ball[] // the last six
}

/** The live match and its last six balls, asked for every three seconds. */
function useLiveMatch() {
  const q = useQuery({
    queryKey: ['matches'],
    queryFn: () => api<{ matches: MatchListItem[] }>('/matches'),
    refetchInterval: 3000,
  })
  const m = q.data?.matches.find((x) => x.id === 'demo') ?? q.data?.matches[0]
  const since = m ? Math.max(0, m.latestSeq - 6) : 0
  const recent = useQuery({
    queryKey: ['recent-balls', m?.id, since],
    queryFn: () => api<{ balls: Ball[] }>(`/matches/${m!.id}/balls?since=${since}`),
    enabled: !!m,
    placeholderData: (prev) => prev,
  })
  // a ball bowled between the two requests makes it seven
  const balls = useMemo(() => recent.data?.balls.slice(-6), [recent.data])
  return { m, balls, failing: q.isError }
}

/**
 * What the page shows, one step behind what it knows: a new ball is bowled in the stadium first, and the score
 * changes when the ball gets there.
 */
function useShow(stadium: RefObject<StadiumHandle | null>) {
  const { m, balls, failing } = useLiveMatch()
  const [shown, setShown] = useState<Shown | null>(null)
  const [moment, setMoment] = useState<Moment>(null)
  const lastSeq = useRef(0)

  useEffect(() => {
    const newest = balls?.at(-1)
    if (!m || !balls || (newest && newest.seq < m.latestSeq)) return // the two requests don't match up yet
    const before = lastSeq.current
    if (newest) lastSeq.current = newest.seq
    // opening the page, or coming back to it after a while: no replays, just the score
    const fresh = before ? balls.filter((b) => b.seq > before) : []
    const best = fresh.find((b) => b.wicket) ?? fresh.find((b) => b.runsBat >= 4) ?? fresh.at(-1)
    if (!best || !stadium.current) return setShown({ m, balls })
    void stadium.current.play(best).then((what) => {
      setShown({ m, balls })
      setMoment(what)
    })
  }, [m, balls, stadium])

  useEffect(() => {
    if (!moment) return
    const t = window.setTimeout(() => setMoment(null), 1900)
    return () => window.clearTimeout(t)
  }, [moment, shown])

  return { shown, moment, failing }
}

function situation({ m }: Shown) {
  if (m.result) return m.result
  const s = m.live?.score
  if (!s) return 'Starting soon'
  if (s.requiredRuns != null) return `${m.live!.battingTeam} need ${s.requiredRuns} off ${s.ballsLeft} balls`
  return `Run rate ${s.runRate.toFixed(2)} · ${m.live!.innings === 1 ? '1st' : '2nd'} innings`
}

const SHOUT = { four: 'FOUR', six: 'SIX', wicket: 'OUT' } as const

/** Drawn on the big screen in the stand. Decoration: the score bar below says the same to screen readers. */
function BigScreen({ shown, moment }: { shown: Shown | null; moment: Moment }) {
  if (moment) return <div className={cn('shout', moment)}>{SHOUT[moment]}</div>
  const live = shown?.m.live
  if (!shown || !live) return <div className="text-[11cqw] font-black tracking-wide text-primary uppercase">Krikbuzz Live</div>
  const team = shown.m.teams.find((t) => t.code === live.battingTeam)
  return (
    <div className="grid h-full w-full grid-rows-[auto_1fr_auto] p-[4cqw]">
      <div className="flex items-center gap-[2.5cqw] text-[7cqw] leading-none font-bold uppercase">
        <span className="size-[5cqw] rounded-[1cqw]" style={{ background: team?.color }} />
        {team?.name}
      </div>
      <div className="flex items-center gap-[3cqw] text-[27cqw] leading-none font-black">
        {live.score.runs}
        <span className="text-[0.72em] text-white/40">/</span>
        <span className="text-wicket">{live.score.wickets}</span>
        <span className="ml-auto text-[13cqw] text-white/70">{live.score.overs}</span>
      </div>
      <div className="truncate text-[6.5cqw] leading-none font-bold text-primary uppercase">{situation(shown)}</div>
    </div>
  )
}

/** The strip along the bottom of a cricket broadcast. */
function ScoreBar({ shown, failing }: { shown: Shown | null; failing: boolean }) {
  if (!shown)
    return (
      <div className="glass flex min-h-20 items-center gap-3 rounded-2xl px-5 text-sm" role="status">
        <Loader2 className="size-4 animate-spin text-primary" aria-hidden />
        {failing ? 'Still trying to reach the ground. The score will appear here on its own.' : 'Getting the live score…'}
      </div>
    )
  const { m, balls } = shown
  const live = m.live
  const batting = m.teams.find((t) => t.code === live?.battingTeam) ?? m.teams[0]
  const other = m.teams.find((t) => t !== batting)
  return (
    <section aria-label="Live score" className="glass flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl p-3 sm:px-4 lg:flex-nowrap">
      <div className="flex min-w-0 flex-1 items-center gap-3 lg:flex-none">
        {batting && (
          <span className="grid size-10 shrink-0 place-items-center rounded-xl font-display text-base font-black sm:size-12 sm:text-lg" style={{ background: batting.color, color: inkOn(batting.color) }} aria-hidden>
            {batting.code}
          </span>
        )}
        <div className="min-w-0">
          <p className="truncate text-sm leading-tight font-semibold sm:text-base">
            {/* no room for "Bengaluru Blasters" on a phone, and the badge already says BLR */}
            <span className="sm:hidden">{batting?.name.split(' ').at(-1)}</span>
            <span className="max-sm:hidden">{batting?.name}</span>
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-white/70">
            <span className={cn('live-dot size-1.5 shrink-0 rounded-full', failing ? 'bg-six' : 'bg-wicket')} aria-hidden />
            <span className={cn('font-bold', failing ? 'text-six' : 'text-wicket-soft')}>{failing ? 'RECONNECTING' : m.result ? 'RESULT' : 'LIVE'}</span>
            <span className="truncate">
              vs <span className="sm:hidden">{other?.code}</span>
              <span className="max-sm:hidden">{other?.name}</span>
            </span>
          </p>
        </div>
      </div>

      {live && (
        <p className="flex items-center gap-1.5 font-display text-3xl leading-none font-black sm:text-4xl">
          <SplitFlap value={live.score.runs} pad={2} />
          <span className="text-white/45" aria-label="for">/</span>
          <SplitFlap value={live.score.wickets} className="text-wicket-soft" />
          <span className="ml-1 font-mono text-sm font-medium text-white/75 tabular">({live.score.overs})</span>
        </p>
      )}

      <div className="hidden h-10 w-px bg-white/15 lg:block" aria-hidden />

      <div className="flex min-w-0 flex-1 basis-full items-center justify-between gap-4 lg:basis-auto">
        <p className="min-w-0 text-sm leading-snug font-medium">{situation(shown)}</p>
        <ol className="flex shrink-0 gap-1.5" aria-label="Most recent deliveries">
          {balls.map((b) => (
            <li key={b.seq} className={cn('grid size-7 place-items-center rounded-full font-mono text-xs font-bold max-[380px]:size-6', chipTone(b))} aria-label={`${b.label}: ${ballChip(b)}`}>
              {ballChip(b)}
            </li>
          ))}
        </ol>
      </div>

      <Button asChild className="hidden h-11 px-5 font-semibold lg:flex">
        <Link to={`/match/${m.id}`}>
          Open match centre <ArrowRight className="size-4" />
        </Link>
      </Button>
    </section>
  )
}

// y: how far from the batter's stumps the ball lands, in metres; x: metres off the middle of the pitch
const FEATURES = [
  { y: 1.7, x: 0.05, icon: Zap, title: 'Ball by ball, live', body: 'Every delivery is saved with a sequence number and pushed to every open screen over WebSockets, usually in under 100 ms.' },
  { y: 7.4, x: -0.42, icon: RefreshCcw, title: 'Reconnect without gaps', body: 'Lose signal and come back: the app asks for everything after the last ball it saw and fills the gap, in order, before going live again.' },
  { y: 4.6, x: 0.5, icon: Target, title: 'Predict the over', body: 'Pick 0-5, 6-10 or 11+ runs before the over starts. 10 points for the right range, 3 for the one next to it, on a live leaderboard.' },
  { y: 9.8, x: 0.12, icon: Bot, title: 'Ask the match', body: 'Questions like "who is the top scorer?" are answered from the stored scorecard. If the data can\'t answer it, it says so.' },
  { y: 6.0, x: -0.05, icon: MessageCircle, title: 'Moderated fan chat', body: 'Five messages per ten seconds per fan. Abuse, including Hinglish and disguised spellings, is blocked before anyone sees it.' },
  { y: 3.1, x: -0.6, icon: ShieldCheck, title: 'Commentary that checks itself', body: "One line per ball, written only from that ball's data. Lines that mention a number or player not in the data are thrown out." },
]

/** Metres to picture pixels for pitch.webp: 25 m wide, 7 m tall, batter's stumps on the left. */
const onPitch = (y: number, x: number) => ({ cx: (y - 10.06 + 12.5) * 80, cy: (x + 3.5) * 80 })

/** The six features as one over on a TV pitch map. Pointing at a feature shows its ball, and the other way round. */
function OverMap() {
  const [active, setActive] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => e!.isIntersecting && setSeen(true), { threshold: 0.35 })
    io.observe(box.current!)
    return () => io.disconnect()
  }, [])
  return (
    <>
      <div ref={box} className={cn('pitch-map panel mt-8 overflow-hidden rounded-2xl p-1.5', seen && 'bowled')}>
        <svg viewBox="0 60 2000 440" className="block w-full rounded-xl" role="img" aria-label="Pitch map: six balls, one for each feature below">
          <image href={pitch} width="2000" height="560" />
          {FEATURES.map((f, i) => {
            const p = onPitch(f.y, f.x)
            const hand = onPitch(18.7, -0.6)
            const bat = onPitch(0, f.x * 0.3)
            const on = i === active
            return (
              <g key={f.title} className="ball" style={{ animationDelay: `${i * 160}ms` }} onPointerEnter={() => setActive(i)}>
                <path d={`M${hand.cx} ${hand.cy}L${p.cx} ${p.cy}L${bat.cx} ${bat.cy}`} fill="none" stroke="var(--primary)" strokeWidth="7" strokeLinejoin="round" className={cn('transition-opacity duration-200', on ? 'opacity-90' : 'opacity-0')} />
                <circle {...p} r={on ? 40 : 30} fill={on ? 'var(--primary)' : 'var(--wicket)'} stroke="#fff" strokeWidth="5" />
                <text x={p.cx} y={p.cy} dy="0.36em" textAnchor="middle" fontSize={on ? 36 : 28} fontWeight="800" fill={on ? '#10180a' : '#fff'}>
                  {i + 1}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
      <ol className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((f, i) => (
          <li key={f.title} onPointerEnter={() => setActive(i)} className={cn('panel rounded-2xl p-5 transition-[border-color] duration-200', i === active && 'border-primary/60')}>
            <div className="mb-3 flex items-center justify-between" aria-hidden>
              <f.icon className={cn('size-5 transition-colors', i === active ? 'text-primary' : 'text-white/70')} />
              <span className="font-mono text-xs text-white/60">0.{i + 1}</span>
            </div>
            <h3 className="font-semibold">{f.title}</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-white/75">{f.body}</p>
          </li>
        ))}
      </ol>
    </>
  )
}

export function HomePage() {
  useTitle('Krikbuzz Live · Every ball. Every fan.')
  const stadium = useRef<StadiumHandle>(null)
  const { shown, moment, failing } = useShow(stadium)
  const features = useRef<HTMLElement>(null)
  const [reading, setReading] = useState(false)
  useEffect(() => {
    // true from the moment the second section reaches the middle of the screen
    const io = new IntersectionObserver(([e]) => setReading(e!.isIntersecting), { rootMargin: '0px 0px -45% 0px' })
    io.observe(features.current!)
    return () => io.disconnect()
  }, [])
  return (
    <div className="home relative isolate">
      <Stadium ref={stadium} reading={reading} screen={<BigScreen shown={shown} moment={moment} />} />
      <Header />
      <main id="main">
        <section className="mx-auto flex min-h-[calc(100svh-3.5rem)] max-w-7xl flex-col justify-between gap-10 px-3 pt-8 pb-4 sm:px-5 sm:pt-12 sm:pb-6 lg:pt-11">
          <div className="max-w-xl">
            <p className="glass mb-5 inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs">
              <span className="live-dot size-1.5 rounded-full bg-wicket" aria-hidden /> Demo league · live around the clock
            </p>
            <h1 className="font-display text-[clamp(3.4rem,7.4vw,6.75rem)] leading-[0.86] font-black tracking-tight uppercase">
              Every ball.
              <br />
              <span className="text-primary">Every fan.</span>
            </h1>
            {/* on a short phone it would cover the big screen */}
            <p className="mt-5 max-w-md text-base max-sm:[@media(max-height:839px)]:hidden text-white/90 text-shadow-lg sm:text-lg">
              Take your place behind the stumps. Live scores within a second of each ball, over predictions, fan chat, and answers straight from the scorecard.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button asChild size="lg" className="h-11 px-5 font-semibold">
                <Link to="/match/demo">
                  Watch live <ArrowRight className="size-4" />
                </Link>
              </Button>
              <Button asChild size="lg" variant="ghost" className="glass h-11 px-5 hover:bg-white/15">
                <a href="#features">What's inside</a>
              </Button>
            </div>
          </div>
          <ScoreBar shown={shown} failing={failing} />
        </section>

        <section ref={features} id="features" aria-labelledby="features-title" className="mx-auto max-w-7xl scroll-mt-14 px-3 pt-20 pb-16 sm:px-5">
          <h2 id="features-title" className="font-display text-4xl font-black tracking-tight uppercase sm:text-5xl">
            What's inside, in one over
          </h2>
          <p className="mt-2 max-w-xl text-white/80">Six balls, six things the match centre does.</p>
          <OverMap />
          <p className="mt-6 flex items-center gap-2 text-sm text-white/80">
            <BellRing className="size-4 shrink-0" aria-hidden /> End of the over. Also: push alerts when a wicket falls, and an installable app that keeps the scorecard offline.
          </p>
        </section>
      </main>
      <footer className="border-t border-white/10 px-4 py-8 text-center text-xs text-white/70">
        Krikbuzz Live · fictional teams, simulated play ·{' '}
        <a href="https://github.com/Ankit-Basu/Krikbuzz" className="underline underline-offset-2 hover:text-foreground">
          Source on GitHub
        </a>
      </footer>
    </div>
  )
}
