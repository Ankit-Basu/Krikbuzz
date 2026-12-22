import { Bot, ClipboardList, MessageCircle, Radio, Target, WifiOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import backdrop from '@/assets/stadium/soft.webp'
import RubberIndicator from '@/components/bits/RubberIndicator'
import { ConnectionPill } from '@/components/ConnectionPill'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Header } from '@/components/layout/Header'
import { AdminPanel } from '@/components/match/AdminPanel'
import { AskPanel } from '@/components/match/AskPanel'
import { ChatPanel } from '@/components/match/ChatPanel'
import { EventOverlay } from '@/components/match/EventOverlay'
import { Leaderboard } from '@/components/match/Leaderboard'
import { BallAnnouncer, LiveFeed } from '@/components/match/LiveFeed'
import { PredictPanel } from '@/components/match/PredictPanel'
import { Scoreboard } from '@/components/match/Scoreboard'
import { Scorecard } from '@/components/match/Scorecard'
import { PushToggle } from '@/components/PushToggle'
import { cachedAt } from '@/lib/offline'
import { useMatchSocket } from '@/lib/socket'
import { useMatch } from '@/lib/store'
import { cn } from '@/lib/utils'

const TABS = [
  { id: 'live', label: 'Live', icon: Radio },
  { id: 'predict', label: 'Predict', icon: Target },
  { id: 'chat', label: 'Chat', icon: MessageCircle },
  { id: 'ask', label: 'Ask AI', icon: Bot },
  { id: 'card', label: 'Scorecard', icon: ClipboardList },
] as const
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
  return (
    <div role="status" className="mx-auto mb-3 flex max-w-7xl items-center gap-2 rounded-2xl bg-six/12 px-4 py-2.5 text-sm text-six ring-1 ring-six/25">
      <WifiOff className="size-4 shrink-0" aria-hidden />
      {hasData
        ? `You're offline. Showing the last saved scorecard${at ? ` from ${new Date(at).toLocaleTimeString()}` : ''}; we'll catch up on every missed ball when you're back.`
        : "You're offline and there's no saved scorecard yet. We'll connect as soon as you're back online."}
    </div>
  )
}

export function MatchPage() {
  const { id = 'demo' } = useParams()
  useMatchSocket(id)
  const desktop = useIsDesktop()
  const [tab, setTab] = useState<Tab>('live')
  const title = useMatch((s) => s.game)
  useEffect(() => {
    document.title = title ? `${title.team1.code} vs ${title.team2.code} · Krikbuzz Live` : 'Krikbuzz Live'
  }, [title])

  return (
    <div className="relative isolate">
      <div className="match-backdrop" style={{ backgroundImage: `url(${backdrop})` }} aria-hidden />
      <Header>
        <AdminPanel matchId={id} />
        <PushToggle matchId={id} />
        <ConnectionPill />
      </Header>
      <EventOverlay />
      <BallAnnouncer />
      <main id="main" className="px-3 pt-3 pb-28 sm:px-5 lg:pb-10">
        <OfflineBanner matchId={id} />
        {desktop ? (
          <div className="mx-auto grid max-w-7xl grid-cols-12 gap-4">
            <div className="col-span-8 flex flex-col gap-4">
              <ErrorBoundary label="Scoreboard"><Scoreboard /></ErrorBoundary>
              <div className="grid h-[620px] grid-cols-5 gap-4">
                <ErrorBoundary label="Ball by ball" className="col-span-3"><LiveFeed className="col-span-3 h-full" /></ErrorBoundary>
                <ErrorBoundary label="Ask the match" className="col-span-2"><AskPanel matchId={id} className="col-span-2 h-full" /></ErrorBoundary>
              </div>
              <ErrorBoundary label="Scorecard"><Scorecard /></ErrorBoundary>
            </div>
            <div className="col-span-4 flex flex-col gap-4">
              <ErrorBoundary label="Predictions"><PredictPanel matchId={id} /></ErrorBoundary>
              <ErrorBoundary label="Leaderboard"><Leaderboard matchId={id} /></ErrorBoundary>
              <ErrorBoundary label="Fan chat"><ChatPanel matchId={id} className="sticky top-18 h-[560px]" /></ErrorBoundary>
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-2xl flex-col gap-3">
            <div className={cn('-mx-3 px-3 pt-1 pb-1', tab !== 'live' && 'sticky top-14 z-30 bg-background')}>
              <ErrorBoundary label="Scoreboard"><Scoreboard compact={tab !== 'live'} /></ErrorBoundary>
            </div>
            <ErrorBoundary key={tab} label="This tab">
            <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
              {tab === 'live' && <LiveFeed />}
              {tab === 'predict' && (
                <div className="flex flex-col gap-3">
                  <PredictPanel matchId={id} />
                  <Leaderboard matchId={id} />
                </div>
              )}
              {tab === 'chat' && <ChatPanel matchId={id} className="h-[calc(100dvh-18rem)] min-h-[420px]" />}
              {tab === 'ask' && <AskPanel matchId={id} className="h-[calc(100dvh-18rem)] min-h-[420px]" />}
              {tab === 'card' && <Scorecard />}
            </div>
            </ErrorBoundary>
          </div>
        )}
      </main>

      {!desktop && (
        <nav aria-label="Match sections" className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-background/85 backdrop-blur-md pb-[env(safe-area-inset-bottom)]">
          <div role="tablist" className="relative mx-auto grid max-w-2xl grid-cols-5">
            <RubberIndicator index={TABS.findIndex((t) => t.id === tab)} count={TABS.length} />
            {TABS.map((t) => (
              <button
                key={t.id}
                id={`tab-${t.id}`}
                role="tab"
                aria-selected={tab === t.id}
                aria-controls={`panel-${t.id}`}
                onClick={() => {
                  setTab(t.id)
                  window.scrollTo({ top: 0 })
                }}
                className={cn('relative flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors', tab === t.id ? 'text-primary' : 'text-muted-foreground hover:text-foreground')}
              >
                <t.icon className="size-5" aria-hidden />
                {t.label}
              </button>
            ))}
          </div>
        </nav>
      )}
    </div>
  )
}
