import { CircleHelp, ClipboardList, MessageCircle, Radio, Target, WifiOff, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useParams } from 'react-router'
import { Backdrop } from '@/components/Backdrop'
import RubberIndicator from '@/components/bits/RubberIndicator'
import { ConnectionPill } from '@/components/ConnectionPill'
import { Footer } from '@/components/Credit'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Header } from '@/components/layout/Header'
import { AdminPanel } from '@/components/match/AdminPanel'
import { AskPanel } from '@/components/match/AskPanel'
import { ChatPanel } from '@/components/match/ChatPanel'
import { EventOverlay } from '@/components/match/EventOverlay'
import { Leaderboard } from '@/components/match/Leaderboard'
import { BallAnnouncer, LiveFeed } from '@/components/match/LiveFeed'
import { PredictPanel } from '@/components/match/PredictPanel'
import { Scoreboard, ScoreStrip } from '@/components/match/Scoreboard'
import { Scorecard } from '@/components/match/Scorecard'
import { PushToggle } from '@/components/PushToggle'
import { useAuth } from '@/lib/auth'
import { cachedAt } from '@/lib/offline'
import { useTitle } from '@/lib/page'
import { overKey, useMyPredictions, usePredictions } from '@/lib/predictions'
import { useMatchSocket } from '@/lib/socket'
import { nextPredictable, useMatch } from '@/lib/store'
import { cn } from '@/lib/utils'
import { NotFoundPage } from './NotFoundPage'

const TABS = [
  { id: 'live', label: 'Live', icon: Radio },
  { id: 'predict', label: 'Predict', icon: Target },
  { id: 'chat', label: 'Chat', icon: MessageCircle },
  { id: 'ask', label: 'Ask', icon: CircleHelp },
  { id: 'card', label: 'Scorecard', icon: ClipboardList },
] as const satisfies readonly { id: string; label: string; icon: LucideIcon }[]
type Tab = (typeof TABS)[number]['id']

function useIsDesktop() {
  const q = '(min-width: 1024px)'
  const [d, setD] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const on = () => setD(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return d
}

function OfflineBanner({ matchId }: { matchId: string }) {
  const conn = useMatch((s) => s.conn)
  const fromCache = useMatch((s) => s.fromCache)
  const hasData = useMatch((s) => s.balls.length > 0)
  if (conn !== 'offline' && !fromCache) return null
  const at = cachedAt(matchId)
  const saved = at ? ` from ${new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : ''
  return (
    <div role="status" className="mx-auto mb-3 flex max-w-2xl items-center gap-2.5 rounded-2xl bg-six/15 px-4 py-2.5 text-sm text-six ring-1 ring-six/30 lg:max-w-7xl">
      <WifiOff className="size-4 shrink-0" aria-hidden />
      {hasData ? `No connection. This is the scorecard${saved}. Every ball you miss is filled in when you're back.` : 'No connection, and no scorecard saved yet. It will load as soon as you are back online.'}
    </div>
  )
}

/** The score in the browser tab, so it can be followed from another one. */
function LiveTitle() {
  const title = useMatch((s) => {
    const b = s.balls.at(-1)
    if (!s.game) return 'Krikbuzz Live'
    return b ? `${b.battingTeam} ${b.score.runs}/${b.score.wickets} (${b.score.overs}) | Krikbuzz Live` : `${s.game.team1.code} vs ${s.game.team2.code} | Krikbuzz Live`
  })
  useTitle(title)
  return null
}

/** Messages from other fans since the chat was last on screen. */
function ChatBadge({ open }: { open: boolean }) {
  const [since, setSince] = useState(Date.now)
  useEffect(() => setSince(Date.now()), [open])
  const count = useMatch((s) => (open ? 0 : s.chat.filter((m) => Date.parse(m.createdAt) > since).length))
  if (!count) return null
  return (
    <span className="absolute -top-1.5 left-3 min-w-4 rounded-full bg-four px-1 text-center tabular text-[10px] leading-4 font-bold text-black">
      {count > 9 ? '9+' : count}
      <span className="sr-only"> new messages</span>
    </span>
  )
}

/** A dot while the next over is still open and this fan hasn't called it. */
function PredictBadge() {
  const signedIn = useAuth((s) => !!s.user)
  const key = useMatch((s) => {
    const next = s.game && nextPredictable(s.balls)
    return next ? overKey(s.game!.game, next.innings, next.over) : null
  })
  const picked = usePredictions((s) => !!key && !!s.mine[key])
  if (!signedIn || !key || picked) return null
  return (
    <span className="absolute -top-0.5 -right-1 size-2 rounded-full bg-primary">
      <span className="sr-only"> (over open)</span>
    </span>
  )
}

function TabBar({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  const index = TABS.findIndex((t) => t.id === tab)
  const bar = useRef<HTMLDivElement>(null)
  function onKeyDown(e: KeyboardEvent) {
    const to = { ArrowRight: index + 1, ArrowLeft: index - 1 + TABS.length, Home: 0, End: TABS.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    onChange(TABS[to % TABS.length]!.id)
    bar.current?.querySelectorAll<HTMLElement>('[role=tab]')[to % TABS.length]?.focus()
  }
  return (
    <nav aria-label="Match sections" className="tab-bar fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-background/75 pb-[env(safe-area-inset-bottom)] backdrop-blur-md backdrop-saturate-150">
      <div ref={bar} role="tablist" onKeyDown={onKeyDown} className="relative mx-auto grid max-w-2xl grid-cols-5">
        <RubberIndicator index={index} count={TABS.length} />
        {TABS.map((t) => (
          <button
            key={t.id}
            id={`tab-${t.id}`}
            role="tab"
            tabIndex={tab === t.id ? 0 : -1}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            onClick={() => onChange(t.id)}
            className={cn('flex h-[3.75rem] flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors focus-visible:-outline-offset-2', tab === t.id ? 'text-primary' : 'text-muted-foreground hover:text-foreground')}
          >
            <span className="relative">
              <t.icon className="size-5" aria-hidden />
              {t.id === 'chat' && <ChatBadge open={tab === 'chat'} />}
              {t.id === 'predict' && <PredictBadge />}
            </span>
            {t.label}
          </button>
        ))}
      </div>
    </nav>
  )
}

/** Phones and tablets: one section at a time, with the score always in sight. */
function TabbedMatch({ id, tab, onTab }: { id: string; tab: Tab; onTab: (t: Tab) => void }) {
  const board = useRef<HTMLDivElement>(null)
  const [scrolledPast, setScrolledPast] = useState(false)
  useEffect(() => {
    if (tab !== 'live') return
    const io = new IntersectionObserver(([e]) => setScrolledPast(!e!.isIntersecting), { rootMargin: '-72px 0px 0px 0px' })
    io.observe(board.current!)
    return () => (io.disconnect(), setScrolledPast(false))
  }, [tab])
  const fill = 'h-[calc(100dvh-var(--around))] min-h-64' // from under the score to just above the tab bar

  return (
    <>
      <div className="mx-auto flex max-w-2xl flex-col gap-3">
        {tab === 'live' ? (
          <div ref={board}>
            <ErrorBoundary label="Scoreboard"><Scoreboard /></ErrorBoundary>
          </div>
        ) : (
          <div className="sticky top-16 z-30">
            <ErrorBoundary label="Score"><ScoreStrip /></ErrorBoundary>
          </div>
        )}
        {tab === 'live' && scrolledPast && (
          <div className="fixed inset-x-0 top-16 z-30 animate-in px-3 duration-200 fade-in slide-in-from-top-2 sm:px-5">
            <div className="mx-auto max-w-2xl"><ScoreStrip /></div>
          </div>
        )}
        <ErrorBoundary key={tab} label="This tab">
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="animate-in duration-200 fade-in">
            {tab === 'live' && <LiveFeed />}
            {tab === 'predict' && (
              <div className="flex flex-col gap-3">
                <PredictPanel matchId={id} />
                <Leaderboard matchId={id} />
              </div>
            )}
            {tab === 'chat' && <ChatPanel matchId={id} className={fill} />}
            {tab === 'ask' && <AskPanel matchId={id} className={fill} />}
            {tab === 'card' && <Scorecard />}
          </div>
        </ErrorBoundary>
      </div>
      <TabBar
        tab={tab}
        onChange={(t) => {
          onTab(t)
          window.scrollTo({ top: 0 })
        }}
      />
    </>
  )
}

function DesktopMatch({ id }: { id: string }) {
  return (
    <div className="mx-auto grid max-w-7xl grid-cols-12 gap-4">
      <div className="col-span-8 flex min-w-0 flex-col gap-4">
        <ErrorBoundary label="Scoreboard"><Scoreboard /></ErrorBoundary>
        <div className="grid h-[620px] grid-cols-5 gap-4">
          <ErrorBoundary label="Ball by ball" className="col-span-3"><LiveFeed className="col-span-3 h-full" /></ErrorBoundary>
          <ErrorBoundary label="Ask the match" className="col-span-2"><AskPanel matchId={id} className="col-span-2 h-full" /></ErrorBoundary>
        </div>
        <ErrorBoundary label="Scorecard"><Scorecard /></ErrorBoundary>
      </div>
      <div className="col-span-4 flex min-w-0 flex-col gap-4">
        <ErrorBoundary label="Predictions"><PredictPanel matchId={id} /></ErrorBoundary>
        <ErrorBoundary label="Leaderboard"><Leaderboard matchId={id} /></ErrorBoundary>
        <ErrorBoundary label="Fan chat"><ChatPanel matchId={id} className="sticky top-18 h-[min(560px,calc(100dvh-5.5rem))]" /></ErrorBoundary>
      </div>
    </div>
  )
}

export function MatchPage() {
  const { id = 'demo' } = useParams()
  useMatchSocket(id)
  useMyPredictions(id)
  const desktop = useIsDesktop()
  const [tab, setTab] = useState<Tab>('live')
  const missing = useMatch((s) => s.missing && s.matchId === id)
  if (missing) return <NotFoundPage match={id} />

  return (
    <div className="match relative isolate">
      <Backdrop />
      <LiveTitle />
      <Header>
        <AdminPanel matchId={id} />
        <PushToggle matchId={id} />
        <ConnectionPill />
      </Header>
      <EventOverlay quiet={!desktop && tab !== 'live'} />
      <BallAnnouncer />
      <main id="main" className="px-3 pt-3 pb-[calc(var(--tabs)+0.75rem)] sm:px-5 lg:pb-10">
        <OfflineBanner matchId={id} />
        {desktop ? <DesktopMatch id={id} /> : <TabbedMatch id={id} tab={tab} onTab={setTab} />}
        {/* chat and Ask fill the screen on a phone, so there is no end of the page to put it at */}
        {(desktop || (tab !== 'chat' && tab !== 'ask')) && <Footer className="mt-6 px-1 max-lg:max-w-2xl" />}
      </main>
    </div>
  )
}
