import { Loader2, Sparkles, Ticket } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, ApiError, type User } from '@/lib/api'
import { useAuth } from '@/lib/auth'

type Mode = 'login' | 'signup'

export function AuthDialog() {
  const { dialogOpen, dialogReason, closeDialog, setSession } = useAuth()
  const [mode, setMode] = useState<Mode>('signup')
  const [busy, setBusy] = useState<'form' | 'guest' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const ids = { name: useId(), email: useId(), password: useId(), err: useId() }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy('form')
    setError(null)
    try {
      const body =
        mode === 'signup'
          ? { name: String(f.get('name') ?? '').trim(), email: String(f.get('email') ?? ''), password: String(f.get('password') ?? '') }
          : { email: String(f.get('email') ?? ''), password: String(f.get('password') ?? '') }
      const r = await api<{ token: string; user: User }>(`/auth/${mode}`, { body })
      setSession(r.token, r.user)
      toast.success(mode === 'signup' ? `Welcome to the stands, ${r.user.name}!` : `Welcome back, ${r.user.name}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong')
    } finally {
      setBusy(null)
    }
  }

  // one tap, no form: perfect for trying the app in an incognito window
  async function guest() {
    setBusy('guest')
    setError(null)
    try {
      const tag = Math.random().toString(36).slice(2, 8)
      const pass = crypto.getRandomValues(new Uint32Array(4)).join('-')
      const r = await api<{ token: string; user: User }>('/auth/signup', {
        body: { email: `guest-${tag}@krikbuzz.live`, password: pass, name: `Fan ${tag.toUpperCase().slice(0, 4)}` },
      })
      setSession(r.token, r.user)
      toast.success(`You're in as ${r.user.name}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create a guest pass')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog open={dialogOpen} onOpenChange={(o) => !o && closeDialog()}>
      <DialogContent className="glass border-white/10 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-3xl font-extrabold tracking-wide uppercase">Join the crowd</DialogTitle>
          <DialogDescription>{dialogReason ?? 'Predict overs, climb the leaderboard and chat with fans in real time.'}</DialogDescription>
        </DialogHeader>

        <Button type="button" variant="secondary" className="h-11 w-full gap-2 font-semibold" onClick={guest} disabled={busy !== null}>
          {busy === 'guest' ? <Loader2 className="size-4 animate-spin" /> : <Ticket className="size-4" />} Quick guest pass
        </Button>
        <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden>
          <span className="h-px flex-1 bg-white/10" /> or with email <span className="h-px flex-1 bg-white/10" />
        </div>

        <Tabs value={mode} onValueChange={(v) => (setMode(v as Mode), setError(null))}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="signup">Create account</TabsTrigger>
            <TabsTrigger value="login">Sign in</TabsTrigger>
          </TabsList>
          {(['signup', 'login'] as const).map((m) => (
            <TabsContent key={m} value={m}>
              <form onSubmit={submit} className="mt-2 grid gap-3" aria-describedby={error ? ids.err : undefined} noValidate={false}>
                {m === 'signup' && (
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${ids.name}-${m}`}>Display name</Label>
                    <Input id={`${ids.name}-${m}`} name="name" required maxLength={40} autoComplete="nickname" placeholder="Rohit from Pune" />
                  </div>
                )}
                <div className="grid gap-1.5">
                  <Label htmlFor={`${ids.email}-${m}`}>Email</Label>
                  <Input id={`${ids.email}-${m}`} name="email" type="email" required autoComplete="email" placeholder="you@example.com" />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`${ids.password}-${m}`}>Password</Label>
                  <Input
                    id={`${ids.password}-${m}`}
                    name="password"
                    type="password"
                    required
                    minLength={6}
                    autoComplete={m === 'signup' ? 'new-password' : 'current-password'}
                    placeholder={m === 'signup' ? 'At least 6 characters' : '••••••••'}
                  />
                </div>
                {error && (
                  <p id={ids.err} role="alert" className="rounded-md bg-wicket/12 px-3 py-2 text-sm text-wicket">
                    {error}
                  </p>
                )}
                <Button type="submit" className="h-11 gap-2 font-semibold" disabled={busy !== null}>
                  {busy === 'form' ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                  {m === 'signup' ? 'Create account' : 'Sign in'}
                </Button>
              </form>
            </TabsContent>
          ))}
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
