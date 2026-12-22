import confetti from 'canvas-confetti'
import { Check, Loader2, Lock, Target } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { BUCKETS, pointsFor, type Ball, type Bucket } from '@shared/cricket'
import ClickSpark from '@/components/bits/ClickSpark'
import StatusMark from '@/components/bits/StatusMark'
import { Button } from '@/components/ui/button'
import { api, ApiError, type OverResult, type Prediction } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { thisOver } from '@/lib/card'
import { matchEvents } from '@/lib/socket'
import { nextPredictable, useMatch } from '@/lib/store'
import { cn } from '@/lib/utils'

const key = (game: number, innings: number, over: number) => `${game}:${innings}:${over}`
const BUCKET_COPY: Record<Bucket, { label: string; hint: string }> = {
  '0-5': { label: '0–5', hint: 'Tight over' },
  '6-10': { label: '6–10', hint: 'Par over' },
  '11+': { label: '11+', hint: 'Big over' },
}

export function PredictPanel({ matchId, className }: { matchId: string; className?: string }) {
  const balls = useMatch((s) => s.balls)
  const game = useMatch((s) => s.game)
  const overResults = useMatch((s) => s.overResults)
  const { user, openDialog } = useAuth()
  const [mine, setMine] = useState<Record<string, Prediction>>({})
  const mineRef = useRef(mine)
  mineRef.current = mine
  const [busy, setBusy] = useState<Bucket | null>(null)
  const target = nextPredictable(balls)
  const gameNo = game?.game ?? 1
  const current = target ? mine[key(gameNo, target.innings, target.over)] : undefined

  const loadMine = useCallback(async () => {
    if (!useAuth.getState().token) return setMine({})
    try {
      const r = await api<{ predictions: Prediction[] }>(`/matches/${matchId}/predictions/me`)
      setMine(Object.fromEntries(r.predictions.map((p) => [key(p.game, p.innings, p.over), p])))
    } catch {
      /* non-critical */
    }
  }, [matchId])

  useEffect(() => {
    void loadMine()
  }, [loadMine, user?.id])

  // score my prediction the instant the over result arrives (same 10/3/0 rule the server applies)
  useEffect(() => {
    const onResult = (e: Event) => {
      const r = (e as CustomEvent<OverResult>).detail
      const k = key(r.game, r.innings, r.over)
      const p = mineRef.current[k]
      if (!p || p.status !== 'pending') return
      const pts = pointsFor(p.bucket, r.bucket)
      if (pts === 10) {
        toast.success('Bullseye! +10 points', { description: `Over ${r.over + 1} went for ${r.runs}. You called ${p.bucket}.` })
        void confetti({ particleCount: 140, spread: 75, origin: { y: 0.75 }, colors: ['#d7ff5e', '#ffffff', '#5bd8f5', '#ffc53d'], disableForReducedMotion: true })
      } else if (pts === 3) toast('Close call: +3 points', { description: `Over ${r.over + 1} went for ${r.runs} (${r.bucket}).` })
      else toast('No points this time', { description: `Over ${r.over + 1} went for ${r.runs} (${r.bucket}).` })
      setMine((m) => ({ ...m, [k]: { ...p, status: pts === 10 ? 'won' : pts === 3 ? 'close' : 'miss', points: pts } }))
    }
    matchEvents.addEventListener('over_result', onResult)
    return () => matchEvents.removeEventListener('over_result', onResult)
  }, [])

  async function predict(bucket: Bucket) {
    if (!target) return
    if (!user) return openDialog('Sign in to predict the next over and climb the leaderboard.')
    setBusy(bucket)
    try {
      const r = await api<{ prediction: Prediction }>(`/matches/${matchId}/predictions`, { body: { innings: target.innings, over: target.over, bucket } })
      setMine((m) => ({ ...m, [key(r.prediction.game, r.prediction.innings, r.prediction.over)]: r.prediction }))
      toast.success(`Locked in: ${BUCKET_COPY[bucket].label} runs in over ${target.over + 1}`)
    } catch (e) {
      const err = e as ApiError
      toast.error(err.code === 'PREDICTION_LOCKED' ? 'Too late, that over has started.' : err.message)
      if (err.code === 'ALREADY_PREDICTED') void loadMine()
    } finally {
      setBusy(null)
    }
  }

  // the over being bowled right now, and what this fan called for it
  const over = thisOver(balls)
  const call = over.length ? mine[key(gameNo, over[0]!.innings, over[0]!.over)] : undefined
  const latest = overResults.at(-1)
  const lastResult = latest && call && latest.innings === call.innings && latest.over === call.over ? undefined : latest
  const history = Object.values(mine)
    .filter((p) => p.game === gameNo && p !== call) // the tracker already shows this one
    .sort((a, b) => b.innings - a.innings || b.over - a.over)
    .slice(0, 6)
  const lockPct = target ? Math.max(0.04, target.ballsToLock / 6) : 0

  return (
    <section aria-labelledby="predict-title" className={cn('panel relative overflow-hidden rounded-3xl p-5', className)}>
      <div className="relative">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="predict-title" className="flex items-center gap-2 text-base font-semibold tracking-tight">
              <Target className="size-4 text-primary" aria-hidden /> Predict the over
            </h2>
            <p className="text-sm text-muted-foreground">
              {target ? (
                <>
                  How many runs in <strong className="text-foreground">over {target.over + 1}</strong>
                  {target.innings === 2 ? ' of the chase' : ''}?
                </>
              ) : (
                'Next game is about to begin.'
              )}
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-white/6 px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">10 exact · 3 next</span>
        </div>

        {target && (
          <div className="mt-3" aria-live="polite">
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className={cn('flex items-center gap-1 font-semibold', target.ballsToLock <= 1 ? 'text-wicket' : 'text-muted-foreground')}>
                <Lock className="size-3" aria-hidden />
                {target.ballsToLock === 0 ? 'Locks on the next ball!' : `Locks in ${target.ballsToLock} ball${target.ballsToLock === 1 ? '' : 's'}`}
              </span>
              <span className="text-muted-foreground">innings {target.innings}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/8" role="progressbar" aria-label="Time left to predict" aria-valuemin={0} aria-valuemax={6} aria-valuenow={target.ballsToLock}>
              <div
                className={cn('h-full rounded-full transition-[transform,background-color] duration-300 ease-out', target.ballsToLock <= 1 ? 'bg-wicket' : 'bg-primary')}
                style={{ transform: `translateX(${(lockPct - 1) * 100}%)` }}
              />
            </div>
          </div>
        )}

        <ClickSpark sparkColor={['#d7ff5e', '#ffffff']} sparkCount={10} sparkRadius={28} className="mt-4">
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Runs bucket">
            {BUCKETS.map((b) => {
              const picked = current?.bucket === b
              const disabled = !target || !!current || busy !== null
              return (
                  <button
                    key={b}
                    type="button"
                    onClick={() => predict(b)}
                    disabled={disabled}
                    aria-pressed={picked}
                    className={cn(
                      'group relative flex w-full flex-col items-center gap-0.5 rounded-xl border px-2 py-3.5 transition-colors focus-visible:outline-2',
                      picked
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-white/10 bg-white/4 hover:border-primary/50 hover:bg-primary/10 disabled:opacity-45 disabled:hover:border-white/10 disabled:hover:bg-white/4',
                    )}
                  >
                    {busy === b ? <Loader2 className="size-6 animate-spin" /> : <span className="font-display text-3xl leading-none font-black">{BUCKET_COPY[b].label}</span>}
                    <span className={cn('text-[11px] font-medium', picked ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
                      {picked ? (
                        <span className="flex items-center gap-1">
                          <Check className="size-3" /> Locked in
                        </span>
                      ) : (
                        BUCKET_COPY[b].hint
                      )}
                    </span>
                  </button>
              )
            })}
          </div>
        </ClickSpark>
        {!user && (
          <Button variant="link" className="mt-1 h-auto px-0 text-xs" onClick={() => openDialog('Sign in to predict the next over and climb the leaderboard.')}>
            Sign in to play, it takes one tap
          </Button>
        )}

        {call && call.status !== 'void' && <CallTracker call={call} over={over} />}

        <AnimatePresence>
          {lastResult && (
            <motion.div key={`${lastResult.innings}-${lastResult.over}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-4 flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-sm">
              <span className="text-muted-foreground">
                Over {lastResult.over + 1}: <strong className="text-foreground">{lastResult.runs} runs</strong>
              </span>
              <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-xs font-bold text-primary">{lastResult.bucket}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {history.length > 0 && (
          <ol className="mt-3 flex flex-wrap gap-1.5" aria-label="Your recent predictions">
            {history.map((p) => (
              <li
                key={p.id}
                className={cn(
                  'rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold',
                  p.status === 'won' && 'bg-primary/20 text-primary',
                  p.status === 'close' && 'bg-four/15 text-four',
                  p.status === 'miss' && 'bg-white/6 text-muted-foreground line-through',
                  p.status === 'void' && 'bg-white/6 text-muted-foreground',
                  p.status === 'pending' && 'bg-six/15 text-six',
                )}
                title={`Innings ${p.innings}, over ${p.over + 1}: ${p.bucket} (${p.status})`}
              >
                O{p.over + 1} {p.bucket} {p.points != null && p.status !== 'void' ? `+${p.points}` : p.status === 'pending' ? '…' : ''}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  )
}

/** Follows this fan's pick through the over it was made for: the ring fills ball by ball, then shows the outcome. */
function CallTracker({ call, over }: { call: Prediction; over: Ball[] }) {
  const runs = over.reduce((n, b) => n + b.totalRuns, 0)
  const legal = over.filter((b) => b.isLegal).length
  const pending = call.status === 'pending'
  return (
    <div className="mt-4 flex items-center gap-3 rounded-xl border border-border px-3 py-2.5 text-sm">
      <StatusMark status={call.status === 'pending' || call.status === 'void' ? 'running' : call.status} progress={legal / 6} />
      <p className="min-w-0 flex-1">
        <span className="block font-semibold">
          You called {BUCKET_COPY[call.bucket].label} for over {call.over + 1}
        </span>
        <span className="block text-xs text-muted-foreground">
          {runs} run{runs === 1 ? '' : 's'} {pending ? `after ${legal} of 6 balls` : 'in the over'}
        </span>
      </p>
      {!pending && <span className="font-mono font-bold tabular">+{call.points ?? 0}</span>}
    </div>
  )
}
