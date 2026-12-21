import { Bell, BellOff, BellRing } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { currentPushSubscription, disableWicketAlerts, enableWicketAlerts, pushSupported } from '@/lib/device'

/** Bonus: Web Push wicket alerts, delivered even when the tab is closed. */
export function PushToggle({ matchId }: { matchId: string }) {
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const supported = pushSupported()

  useEffect(() => {
    void currentPushSubscription().then((s) => setOn(!!s))
  }, [])

  if (!supported) return null

  async function toggle() {
    setBusy(true)
    try {
      if (on) {
        await disableWicketAlerts()
        setOn(false)
        toast('Wicket alerts off')
      } else {
        await enableWicketAlerts(matchId)
        setOn(true)
        toast.success('Wicket alerts on', { description: 'We will ping you the moment a wicket falls, even with the tab closed.' })
      }
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" className="rounded-full" onClick={toggle} disabled={busy} aria-pressed={on} aria-label={on ? 'Turn off wicket alerts' : 'Turn on wicket alerts'}>
          {on ? <BellRing className="size-5 text-primary" /> : busy ? <Bell className="size-5 animate-pulse" /> : <BellOff className="size-5" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{on ? 'Wicket alerts on' : 'Get a push alert for every wicket'}</TooltipContent>
    </Tooltip>
  )
}
