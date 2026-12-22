import { useQuery } from '@tanstack/react-query'
import { ArrowRight, BellRing, Bot, MessageCircle, RefreshCcw, ShieldCheck, Target, Zap } from 'lucide-react'
import { Link } from 'react-router'
import CountUp from '@/components/bits/CountUp'
import SplitFlap from '@/components/bits/SplitFlap'
import { BallStop, Ground } from '@/components/Ground'
import { Header } from '@/components/layout/Header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { api, type MatchListItem } from '@/lib/api'
import { chipTone } from '@/lib/card'
import { cn, inkOn } from '@/lib/utils'
import { ballChip, type Ball } from '@shared/cricket'

/** The live match and its last six balls. React Query shares one request between everything that uses this. */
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
  return { q, m, balls: recent.data?.balls ?? NO_BALLS }
}
const NO_BALLS: Ball[] = []

function LiveGround() {
  const { balls } = useLiveMatch()
  // on phones the pitch sits beside the headline; on wide screens, between the headline and the score card
  return (
    <Ground
      balls={balls}
      className="absolute top-28 left-[84%] -z-10 w-[60rem] max-w-none -translate-1/2 sm:top-56 sm:w-[190vw] lg:top-1/2 lg:left-1/2 lg:w-[94rem]"
    />
  )
}

function LiveMatchCard() {
  const { q, m, balls } = useLiveMatch()

  if (q.isPending) return <Skeleton className="h-[22rem] w-full rounded-2xl" />
  if (q.isError)
    return (
      <div role="alert" className="panel rounded-2xl p-6 text-center">
        <p className="font-semibold">Can't reach the match server right now.</p>
        <p className="mt-1 text-sm text-muted-foreground">{q.error.message}</p>
        <Button className="mt-4" variant="secondary" onClick={() => q.refetch()}>
          <RefreshCcw className="size-4" /> Try again
        </Button>
      </div>
    )
  if (!m) return <p className="text-muted-foreground">No matches scheduled.</p>

  const live = m.live
  const latest = balls.at(-1)
  const status = m.result
    ? m.result
    : live?.score.requiredRuns != null
      ? `${live.battingTeam} need ${live.score.requiredRuns} off ${live.score.ballsLeft} balls`
      : live
        ? `Run rate ${live.score.runRate.toFixed(2)} · ${live.innings === 1 ? '1st' : '2nd'} innings`
        : 'Starting soon'

  return (
    <div className="panel panel-raised overflow-hidden rounded-2xl">
      <div className="flex items-center justify-between border-b border-border px-5 py-3 text-xs">
        <span className="flex items-center gap-1.5 font-bold tracking-wide text-wicket">
          <span className="live-dot size-1.5 rounded-full bg-wicket" aria-hidden /> LIVE
        </span>
        <span className="truncate pl-3 text-muted-foreground">
          Game {m.game} · {m.venue}
        </span>
      </div>

      <div className="divide-y divide-border px-5">
        {m.teams.map((t) => {
          const batting = live?.battingTeam === t.code
          const setTarget = live?.score.target != null && !batting
          return (
            <div key={t.code} className="flex items-center gap-3 py-3.5">
              <span className="grid size-10 shrink-0 place-items-center rounded-md font-display text-base font-black" style={{ background: t.color, color: inkOn(t.color) }} aria-hidden>
                {t.code}
              </span>
              <span className={cn('min-w-0 flex-1 leading-tight font-semibold', !batting && 'text-muted-foreground')}>{t.name}</span>
              {batting && live ? (
                <span className="flex shrink-0 items-center gap-1 font-display text-2xl leading-none font-black sm:gap-2 sm:text-3xl">
                  <SplitFlap value={live.score.runs} pad={2} />
                  <span className="text-muted-foreground" aria-label="for">/</span>
                  <SplitFlap value={live.score.wickets} className="text-wicket" />
                  <span className="font-mono text-sm font-normal text-muted-foreground tabular">({live.score.overs})</span>
                </span>
              ) : setTarget ? (
                <span className="font-display text-2xl leading-none font-black text-muted-foreground tabular">{live!.score.target! - 1}</span>
              ) : (
                <span className="text-sm text-muted-foreground">Yet to bat</span>
              )}
            </div>
          )
        })}
      </div>

      <div className="border-t border-border bg-muted/40 px-5 py-4">
        <p className="text-sm font-medium">{status}</p>
        {balls.length > 0 && (
          <div className="mt-3 flex items-center gap-3">
            <span className="text-xs text-muted-foreground">Last {balls.length}</span>
            <ol className="flex gap-1.5" aria-label="Most recent deliveries">
              {balls.map((b) => (
                <li key={b.seq} className={cn('grid size-7 place-items-center rounded-full font-mono text-xs font-bold', chipTone(b))} aria-label={`${b.label}: ${ballChip(b)}`}>
                  {ballChip(b)}
                </li>
              ))}
            </ol>
          </div>
        )}
        {latest?.commentary && (
          <p className="mt-3 line-clamp-2 text-sm text-muted-foreground">
            <span className="mr-1.5 font-mono text-xs text-foreground/70">{latest.label}</span>
            {latest.commentary}
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-3">
        <span className="text-xs text-muted-foreground">
          <CountUp to={m.latestSeq} duration={1} separator="," className="font-mono text-foreground" /> balls bowled since launch
        </span>
        <Button asChild size="sm" className="font-semibold">
          <Link to={`/match/${m.id}`}>
            Open match centre <ArrowRight className="size-4" />
          </Link>
        </Button>
      </div>
    </div>
  )
}

const FEATURES = [
  { icon: Zap, title: 'Ball by ball, live', body: 'Every delivery is saved with a sequence number and pushed to every open screen over WebSockets, usually in under 100 ms.' },
  { icon: RefreshCcw, title: 'Reconnect without gaps', body: 'Lose signal and come back: the app asks for everything after the last ball it saw and fills the gap, in order, before going live again.' },
  { icon: Target, title: 'Predict the over', body: 'Pick 0-5, 6-10 or 11+ runs before the over starts. 10 points for the right range, 3 for the one next to it, on a live leaderboard.' },
  { icon: Bot, title: 'Ask the match', body: 'Questions like "who is the top scorer?" are answered from the stored scorecard. If the data can\'t answer it, it says so.' },
  { icon: MessageCircle, title: 'Moderated fan chat', body: 'Five messages per ten seconds per fan. Abuse, including Hinglish and disguised spellings, is blocked before anyone sees it.' },
  { icon: ShieldCheck, title: 'Commentary that checks itself', body: "One line per ball, written only from that ball's data. Lines that mention a number or player not in the data are thrown out." },
]

export function HomePage() {
  return (
    <>
      <Header />
      <main id="main">
        <section className="relative isolate overflow-hidden">
          <LiveGround />
          <div className="mx-auto grid max-w-7xl items-center gap-10 px-3 pt-10 pb-16 sm:px-5 sm:pt-14 lg:grid-cols-[1.1fr_1fr] lg:gap-14 lg:pt-20 lg:pb-24">
            <div>
              <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
                <span className="live-dot size-1.5 rounded-full bg-wicket" aria-hidden /> Demo league · live around the clock
              </p>
              <h1 className="font-display text-[clamp(3.2rem,8vw,6.25rem)] leading-[0.86] font-black tracking-tight uppercase">
                Every ball
                <BallStop /> <br />
                <span className="text-primary">Every fan.</span>
              </h1>
              <p className="mt-5 max-w-md text-lg text-muted-foreground">
                Live scores within a second of each ball, over predictions with a leaderboard, fan chat, and answers about the match taken straight from the scorecard.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Button asChild size="lg" className="h-11 px-5 font-semibold">
                  <Link to="/match/demo">
                    Watch live <ArrowRight className="size-4" />
                  </Link>
                </Button>
                <Button asChild size="lg" variant="outline" className="h-11 px-5">
                  <a href="#features">What's inside</a>
                </Button>
              </div>
            </div>
            <LiveMatchCard />
          </div>
        </section>

        <section id="features" aria-labelledby="features-title" className="border-t border-border">
          <div className="mx-auto max-w-7xl px-3 py-16 sm:px-5">
            <h2 id="features-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
              What's inside, in one over
            </h2>
            <p className="mt-2 max-w-xl text-muted-foreground">Six balls, six things the match centre does.</p>
            <div className="mt-8 grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((f, i) => (
                <div key={f.title} className="bg-card p-6">
                  <div className="mb-4 flex items-center justify-between text-muted-foreground" aria-hidden>
                    <f.icon className="size-5" />
                    <span className="font-mono text-xs">0.{i + 1}</span>
                  </div>
                  <h3 className="font-semibold">{f.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{f.body}</p>
                </div>
              ))}
            </div>
            <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
              <BellRing className="size-4 shrink-0" aria-hidden /> End of the over. Also: push alerts when a wicket falls, and an installable app that keeps the scorecard offline.
            </p>
          </div>
        </section>
      </main>
      <footer className="border-t border-border px-4 py-8 text-center text-xs text-muted-foreground">
        Krikbuzz Live · fictional teams, simulated play ·{' '}
        <a href="https://github.com/Ankit-Basu/Krikbuzz" className="underline underline-offset-2 hover:text-foreground">
          Source on GitHub
        </a>
      </footer>
    </>
  )
}
