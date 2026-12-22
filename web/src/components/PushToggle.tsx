import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import BellToggle from '@/components/bits/BellToggle'
import { currentPushSubscription, disableWicketAlerts, enableWicketAlerts, pushSupported } from '@/lib/device'
import { useMatch } from '@/lib/store'

/** Bonus: Web Push wicket alerts, delivered even when the tab is closed. */
export function PushToggle({ matchId }: { matchId: string }) {
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const supported = pushSupported()
  const lastWicket = useMatch((s) => (s.highlight?.kind === 'WICKET' ? s.highlight.id : undefined))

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
    <BellToggle
      on={on}
      onToggle={toggle}
      busy={busy}
      ringKey={lastWicket}
      offLabel="Wicket alerts"
      onLabel="Alerts on"
      actionLabel={on ? 'Turn off wicket alerts' : 'Get an alert when a wicket falls'}
    />
  )
}
