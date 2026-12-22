import { FastForward, Gauge, Pause, Play, RotateCcw, Shield, Zap } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import HoldButton from '@/components/bits/HoldButton'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { api, ApiError } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useMatch } from '@/lib/store'

/** Admin-only simulator controls. The server enforces the role; this just hides the button for fans. */
export function AdminPanel({ matchId }: { matchId: string }) {
  const user = useAuth((s) => s.user)
  const paused = useMatch((s) => s.simPaused)
  const [busy, setBusy] = useState<string | null>(null)
  if (user?.role !== 'admin') return null

  async function run(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action)
    try {
      await api(`/matches/${matchId}/simulate`, { body: { action, ...extra } })
      toast.success(`Simulator: ${action.replace('_', ' ')}`)
    } catch (e) {
      toast.error((e as ApiError).message)
    } finally {
      setBusy(null)
    }
  }

  const actions = [
    { id: 'ball', label: 'Bowl 1 ball now', icon: Zap, body: {} },
    { id: 'ball6', label: 'Bowl 6 balls', icon: FastForward, body: { count: 6 }, action: 'ball' },
    paused ? { id: 'resume', label: 'Resume feed', icon: Play, body: {} } : { id: 'pause', label: 'Pause 60s', icon: Pause, body: { durationSec: 60 } },
    { id: 'fast', label: 'Speed: 1 ball / 1s', icon: Gauge, body: { intervalMs: 1000 }, action: 'speed' },
    { id: 'normal', label: 'Speed: 1 ball / 2.5s', icon: Gauge, body: { intervalMs: 2500 }, action: 'speed' },
  ]

  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5 rounded-full border-primary/40 text-primary" aria-label="Admin match controls">
          <Shield className="size-3.5" /> <span className="hidden sm:inline">Admin</span>
        </Button>
      </SheetTrigger>
      <SheetContent className="panel panel-over border-white/10">
        <SheetHeader>
          <SheetTitle className="text-lg font-semibold">Match control</SheetTitle>
          <SheetDescription>POST /api/matches/{matchId}/simulate · admin only, checked on the server.</SheetDescription>
        </SheetHeader>
        <div className="grid gap-2 px-4">
          {actions.map((a) => (
            <Button key={a.id} variant="secondary" className="h-11 justify-start gap-2" disabled={busy !== null} onClick={() => run(a.action ?? a.id, a.body)}>
              <a.icon className="size-4" /> {a.label}
            </Button>
          ))}
          {/* ends the live match for everyone watching, so a stray tap must not do it */}
          <HoldButton
            className="mt-3 h-11 rounded-md border border-wicket/40 px-4 text-sm font-medium"
            disabled={busy !== null}
            onHold={() => run('new_game')}
            confirmText="End the current match for everyone and start a new game?"
          >
            <RotateCcw className="size-4" aria-hidden /> Start a new game
            <span className="ml-auto text-xs font-normal text-muted-foreground">Hold</span>
          </HoldButton>
        </div>
      </SheetContent>
    </Sheet>
  )
}
