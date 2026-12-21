import { useQuery } from '@tanstack/react-query'
import { ArrowRight, BellRing, Bot, MessageCircle, RefreshCcw, ShieldCheck, Target, WifiOff, Zap } from 'lucide-react'
import { motion } from 'motion/react'
import { Link, useNavigate } from 'react-router'
import CountUp from '@/components/bits/CountUp'
import RotatingText from '@/components/bits/RotatingText'
import ShinyText from '@/components/bits/ShinyText'
import SplitText from '@/components/bits/SplitText'
import SpotlightCard from '@/components/bits/SpotlightCard'
import StarBorder from '@/components/bits/StarBorder'
import { Header } from '@/components/layout/Header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { api, type MatchListItem } from '@/lib/api'
import { cn } from '@/lib/utils'

function LiveMatchCard() {
  const navigate = useNavigate()
  const q = useQuery({
    queryKey: ['matches'],
    queryFn: () => api<{ matches: MatchListItem[] }>('/matches'),
    refetchInterval: 3000,
  })
  if (q.isPending) return <Skeleton className="mx-auto h-44 w-full max-w-xl rounded-3xl" />
  if (q.isError)
    return (
      <div role="alert" className="glass mx-auto max-w-xl rounded-3xl p-6 text-center">
        <p className="font-semibold">Can't reach the stadium right now.</p>
        <p className="mt-1 text-sm text-muted-foreground">{q.error.message}</p>
        <Button className="mt-4" variant="secondary" onClick={() => q.refetch()}>
          <RefreshCcw className="size-4" /> Try again
        </Button>
      </div>
    )
  const m = q.data.matches.find((x) => x.id === 'demo') ?? q.data.matches[0]
  if (!m) return <p className="text-muted-foreground">No matches scheduled.</p>
  const [t1, t2] = m.teams
  const live = m.live
  return (
    <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5, type: 'spring', stiffness: 120, damping: 18 }} className="mx-auto w-full max-w-xl">
      <SpotlightCard className="glass rounded-3xl p-5 text-left sm:p-6" spotlightColor="rgba(215,255,94,0.18)">
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 rounded-full bg-wicket/15 px-2 py-0.5 font-bold text-wicket">
            <span className="live-dot size-1.5 rounded-full bg-wicket" aria-hidden /> LIVE
          </span>
          <span className="text-muted-foreground">
            Game {m.game} · {m.venue}
          </span>
        </div>
        <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          {[t1, t2].map((t, i) =>
            t ? (
              <div key={t.code} className={cn('flex items-center gap-3', i === 1 && 'order-3 flex-row-reverse text-right')}>
                <span className="grid size-12 place-items-center rounded-xl font-display text-lg font-black text-white" style={{ background: t.color, boxShadow: `0 0 26px -6px ${t.color}` }} aria-hidden>
                  {t.code}
                </span>
                <div>
                  <div className="text-sm font-semibold">{t.name}</div>
                  {live?.battingTeam === t.code ? (
                    <div className="font-display text-3xl leading-none font-black tabular">
                      {live.score.runs}/{live.score.wickets}
                      <span className="ml-1 font-mono text-sm font-normal text-muted-foreground">({live.score.overs})</span>
                    </div>
                  ) : (
                    <div className="text-xs text-muted-foreground">{live?.score.target && live.battingTeam !== t.code ? `set ${live.score.target - 1}` : 'yet to bat'}</div>
                  )}
                </div>
              </div>
            ) : null,
          )}
          <span className="order-2 font-display text-sm font-bold text-muted-foreground">VS</span>
        </div>
        {live?.score.requiredRuns != null && (
          <p className="mt-3 text-sm text-muted-foreground">
            Need <strong className="text-foreground">{live.score.requiredRuns}</strong> off {live.score.ballsLeft} balls
          </p>
        )}
        <StarBorder as="button" onClick={() => navigate(`/match/${m.id}`)} color="#d7ff5e" duration={5} className="mt-5 w-full" aria-label="Enter the live match centre">
          <span className="flex items-center justify-center gap-2 font-semibold">
            Enter the match centre <ArrowRight className="size-4" />
          </span>
        </StarBorder>
      </SpotlightCard>
      <p className="mt-3 text-center text-xs text-muted-foreground">
        <CountUp to={m.latestSeq} duration={1.2} separator="," className="font-mono text-foreground" /> balls bowled live since launch
      </p>
    </motion.div>
  )
}

const FEATURES = [
  { icon: Zap, title: 'Under a second, for everyone', body: 'Every delivery is stored with a sequence number and fanned out over WebSockets to every fan, every instance (Redis pub/sub).', span: 'md:col-span-2', glow: 'rgba(215,255,94,0.16)' },
  { icon: RefreshCcw, title: 'Lose signal, miss nothing', body: 'Reconnect with your last seq and the hub replays every missed ball in order, before live ones.', span: '', glow: 'rgba(91,216,245,0.16)' },
  { icon: Target, title: 'Predict the over', body: '0-5, 6-10 or 11+. Locked at the first ball, 10 points for a bullseye, 3 for a close call.', span: '', glow: 'rgba(255,197,61,0.16)' },
  { icon: Bot, title: 'Ask the match', body: '"Who is the top scorer?" Answers come only from stored data. Every number is verified; no data, no guess.', span: '', glow: 'rgba(215,255,94,0.16)' },
  { icon: MessageCircle, title: 'Fan chat, AI moderated', body: 'Real-time banter with a 5-per-10-second limit. Abuse in English or Hinglish never reaches the stands.', span: '', glow: 'rgba(91,216,245,0.16)' },
  { icon: BellRing, title: 'Wicket alerts', body: 'Web Push the moment a wicket falls, even with the tab closed.', span: '', glow: 'rgba(255,92,92,0.16)' },
  { icon: WifiOff, title: 'Works offline', body: 'Installable PWA that keeps the last scorecard on your phone for the metro ride.', span: '', glow: 'rgba(255,197,61,0.16)' },
  { icon: ShieldCheck, title: 'Grounded AI commentary', body: 'One line per ball, written only from that ball\'s data, and never allowed to hold up the live feed.', span: 'md:col-span-4', glow: 'rgba(215,255,94,0.16)' },
]

export function HomePage() {
  return (
    <>
      <Header />
      <main id="main">
        <section className="relative overflow-hidden px-4 pt-12 pb-14 text-center sm:pt-20">
          <div className="mx-auto mb-6 w-fit rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs backdrop-blur">
            <ShinyText text="● Always-live demo match · one ball every 2.5s" color="#a9b2c3" shineColor="#ffffff" speed={3} />
          </div>
          <h1 className="font-display text-[clamp(3.4rem,12vw,9rem)] leading-[0.82] font-black tracking-tight uppercase">
            <SplitText text="Every ball." tag="span" className="block" effect="rise" splitType="chars" delay={30} duration={0.7} trigger="load" />
            <SplitText text="Every fan." tag="span" className="block text-primary drop-shadow-[0_0_40px_oklch(0.91_0.2_126/0.45)]" effect="rise" splitType="chars" delay={30} duration={0.7} trigger="load" />
          </h1>
          <div className="mx-auto mt-6 flex max-w-xl flex-wrap items-center justify-center gap-x-2 gap-y-1 text-lg text-muted-foreground sm:text-xl">
            <span>India's match centre for</span>
            <RotatingText
              texts={['ball-by-ball in <1s', 'AI commentary', 'over predictions', 'Ask the match', 'live fan chat']}
              mainClassName="overflow-hidden rounded-lg bg-primary px-2 py-0.5 font-semibold text-primary-foreground"
              staggerFrom="last"
              staggerDuration={0.02}
              rotationInterval={2400}
              splitLevelClassName="overflow-hidden"
            />
          </div>
          <div className="mt-10">
            <LiveMatchCard />
          </div>
        </section>

        <section aria-labelledby="features" className="mx-auto max-w-6xl px-4 pb-20">
          <h2 id="features" className="mb-6 text-center font-display text-4xl font-black tracking-wide uppercase sm:text-5xl">
            Built for the <span className="text-primary">last-over</span> crush
          </h2>
          <div className="grid gap-3 md:grid-cols-4">
            {FEATURES.map((f, i) => (
              <motion.div key={f.title} initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-60px' }} transition={{ delay: (i % 4) * 0.06 }} className={f.span}>
                <SpotlightCard className="glass h-full rounded-3xl p-5" spotlightColor={f.glow}>
                  <f.icon className="mb-3 size-6 text-primary" aria-hidden />
                  <h3 className="font-display text-2xl leading-tight font-extrabold tracking-wide uppercase">{f.title}</h3>
                  <p className="mt-2 text-sm text-muted-foreground">{f.body}</p>
                </SpotlightCard>
              </motion.div>
            ))}
          </div>
          <div className="mt-10 text-center">
            <Button asChild size="lg" className="h-12 rounded-full px-6 font-semibold">
              <Link to="/match/demo">
                Watch the live match <ArrowRight className="size-4" />
              </Link>
            </Button>
          </div>
        </section>
      </main>
      <footer className="border-t border-white/6 px-4 py-8 text-center text-xs text-muted-foreground">
        Krikbuzz Live · simulated fictional league for demo purposes · React, GSAP, Motion, ReactBits, shadcn/ui + tweakcn, Node, WebSockets, Postgres, Redis, Groq
      </footer>
    </>
  )
}
