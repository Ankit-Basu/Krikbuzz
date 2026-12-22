import { Eye, EyeOff, Loader2, Ticket } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Credit } from '@/components/Credit'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, ApiError, type User } from '@/lib/api'
import { useAuth, type AuthMode } from '@/lib/auth'

export function AuthDialog() {
  const { dialogOpen, dialogMode, dialogReason, closeDialog, setSession } = useAuth()
  const [mode, setMode] = useState<AuthMode>(dialogMode)
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState<'form' | 'guest' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const ids = { name: useId(), email: useId(), password: useId(), err: useId() }

  useEffect(() => {
    if (!dialogOpen) return
    setMode(dialogMode)
    setError(null)
    setVisible(false)
  }, [dialogOpen, dialogMode])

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

  const signup = mode === 'signup'
  return (
    <Dialog open={dialogOpen} onOpenChange={(o) => !o && closeDialog()}>
      <DialogContent className="panel panel-over max-h-[calc(100dvh-1.5rem)] overflow-y-auto border-white/10 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-3xl leading-none font-extrabold tracking-wide">Join the match</DialogTitle>
          <DialogDescription>{dialogReason ?? 'Predict overs, climb the leaderboard and chat with other fans.'}</DialogDescription>
        </DialogHeader>

        <Button type="button" variant="secondary" className="h-11 w-full gap-2 font-semibold" onClick={guest} disabled={busy !== null}>
          {busy === 'guest' ? <Loader2 className="size-4 animate-spin" /> : <Ticket className="size-4" />} Quick guest pass, no form
        </Button>
        <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden>
          <span className="h-px flex-1 bg-white/10" /> or with email <span className="h-px flex-1 bg-white/10" />
        </div>

        <Tabs value={mode} onValueChange={(v) => (setMode(v as AuthMode), setError(null))}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="login">Sign in</TabsTrigger>
            <TabsTrigger value="signup">Create account</TabsTrigger>
          </TabsList>
          {/* one form for both, so an email typed under the wrong tab isn't lost */}
          <form onSubmit={submit} className="mt-2 grid gap-3" aria-describedby={error ? ids.err : undefined}>
            {signup && (
              <div className="grid gap-1.5">
                <Label htmlFor={ids.name}>Display name</Label>
                <Input id={ids.name} name="name" required maxLength={40} autoComplete="nickname" placeholder="Rohit from Pune" className="h-10" />
              </div>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor={ids.email}>Email</Label>
              <Input id={ids.email} name="email" type="email" required autoComplete="email" placeholder="you@example.com" className="h-10" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={ids.password}>Password</Label>
              <div className="relative">
                <Input
                  id={ids.password}
                  name="password"
                  type={visible ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete={signup ? 'new-password' : 'current-password'}
                  placeholder={signup ? 'At least 6 characters' : 'Your password'}
                  className="h-10 pr-11"
                />
                <button
                  type="button"
                  onClick={() => setVisible((v) => !v)}
                  aria-label={visible ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-md text-muted-foreground hover:text-foreground"
                >
                  {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
            {error && (
              <p id={ids.err} role="alert" className="rounded-md bg-wicket/15 px-3 py-2 text-sm text-wicket-soft">
                {error}
              </p>
            )}
            <Button type="submit" className="h-11 gap-2 font-semibold" disabled={busy !== null}>
              {busy === 'form' && <Loader2 className="size-4 animate-spin" />}
              {signup ? 'Create account' : 'Sign in'}
            </Button>
          </form>
        </Tabs>
        <Credit className="text-center" />
      </DialogContent>
    </Dialog>
  )
}
