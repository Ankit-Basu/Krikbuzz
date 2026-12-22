import { ArrowDown, Loader2, MessageCircle, Send, ShieldCheck } from 'lucide-react'
import { motion, useAnimationControls } from 'motion/react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, ApiError, type ChatMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useMatch } from '@/lib/store'
import { cn } from '@/lib/utils'

const MAX = 5
const WINDOW = 10_000
const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })

export function ChatPanel({ matchId, className }: { matchId: string; className?: string }) {
  const messages = useMatch((s) => s.chat)
  const batting = useMatch((s) => {
    const code = s.balls.at(-1)?.battingTeam
    return [s.game?.team1, s.game?.team2].find((t) => t?.code === code)?.name.split(' ')[0]
  })
  const { user, openDialog } = useAuth()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<{ kind: 'blocked' | 'limit' | 'other'; msg: string } | null>(null)
  const [sent, setSent] = useState<number[]>([])
  const [cooldownUntil, setCooldownUntil] = useState(0)
  const [now, setNow] = useState(Date.now())
  const [stuckToBottom, setStuck] = useState(true)
  const [unread, setUnread] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const shake = useAnimationControls()
  const inputId = useId()
  const errId = useId()

  const remaining = Math.max(0, MAX - sent.filter((t) => t > now - WINDOW).length)
  const cooling = cooldownUntil > now
  // the clock behind the meter and the cooldown only runs while one of them is counting
  const counting = cooling || remaining < MAX
  useEffect(() => {
    if (!counting) return
    const t = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(t)
  }, [counting])
  useEffect(() => {
    if (!cooling) setError((e) => (e?.kind === 'limit' ? null : e))
  }, [cooling])

  // follow the newest message unless the fan scrolled up to read
  const newest = messages.at(-1)?.id
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    if (stuckToBottom) el.scrollTop = el.scrollHeight
    else setUnread((u) => u + 1)
  }, [newest]) // eslint-disable-line react-hooks/exhaustive-deps

  function onScroll() {
    const el = list.current!
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    setStuck(atBottom)
    if (atBottom) setUnread(0)
  }

  async function send(body: string, typed: boolean) {
    if (!body || sending || cooling) return
    setSending(true)
    setError(null)
    setNow(Date.now())
    setSent((s) => [...s.filter((t) => t > Date.now() - WINDOW), Date.now()])
    try {
      const r = await api<{ message: ChatMessage }>(`/matches/${matchId}/chat`, { body: { text: body } })
      setStuck(true)
      useMatch.getState().addChat([r.message])
      if (typed) setText('')
    } catch (err) {
      const ae = err as ApiError
      if (ae.status === 422) {
        setError({ kind: 'blocked', msg: ae.message })
        void shake.start({ x: [0, -10, 10, -8, 8, -4, 0], transition: { duration: 0.45 } })
      } else if (ae.status === 429) {
        setNow(Date.now())
        setCooldownUntil(Date.now() + Number(ae.data.retryAfterMs ?? 3000))
        setError({ kind: 'limit', msg: ae.message })
      } else setError({ kind: 'other', msg: ae.message })
    } finally {
      setSending(false)
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    void send(text.trim(), true)
  }

  const cheers = ['What a shot!', 'Howzat!', 'Well bowled!', ...(batting ? [`Come on ${batting}!`] : [])]

  return (
    <section aria-labelledby="chat-title" className={cn('panel flex min-h-0 flex-col rounded-3xl', className)}>
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <h2 id="chat-title" className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <MessageCircle className="size-4 text-four" aria-hidden /> Fan chat
        </h2>
        <span className="flex items-center gap-1 text-[11px] text-muted-foreground" title="Every message is checked before anyone sees it">
          <ShieldCheck className="size-3" aria-hidden /> Moderated
        </span>
      </div>

      <div className="relative min-h-0 flex-1">
        <div ref={list} onScroll={onScroll} className="scrollbar-thin h-full overflow-y-auto px-4" role="log" aria-live="polite" aria-label="Chat messages">
          {messages.length === 0 ? (
            <div className="grid h-full place-content-center justify-items-center gap-1 px-4 text-center">
              <MessageCircle className="mb-2 size-9 text-white/25" strokeWidth={1.5} aria-hidden />
              <p className="font-semibold">Quiet in the stands</p>
              <p className="text-sm text-muted-foreground">Start the noise.</p>
            </div>
          ) : (
            <ul className="flex flex-col py-2">
              {messages.map((m, i) => {
                const own = m.userId === user?.id
                const before = messages[i - 1]
                const follows = before?.userId === m.userId && Date.parse(m.createdAt) - Date.parse(before.createdAt) < 120_000
                return (
                  <li key={m.id} className={cn('flex animate-in flex-col duration-200 fade-in slide-in-from-bottom-1', own ? 'items-end' : 'items-start', follows ? 'mt-1' : 'mt-3 first:mt-0')}>
                    {!follows && (
                      <span className="mb-1 flex items-baseline gap-1.5 px-1 text-[11px]">
                        <span className="font-semibold" style={{ color: own ? 'var(--pitch)' : `oklch(0.82 0.12 ${hue(m.name)})` }}>{own ? 'You' : m.name}</span>
                        <time className="text-muted-foreground" dateTime={m.createdAt}>{clock(m.createdAt)}</time>
                      </span>
                    )}
                    <span className={cn('max-w-[85%] rounded-2xl px-3 py-1.5 text-sm break-words', own ? 'rounded-br-md bg-primary text-primary-foreground' : 'rounded-bl-md bg-white/10')}>{m.text}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        {!stuckToBottom && unread > 0 && (
          <Button size="sm" variant="secondary" className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full shadow-lg" onClick={() => (list.current!.scrollTop = list.current!.scrollHeight)}>
            <ArrowDown className="size-3.5" /> {unread} new
          </Button>
        )}
      </div>

      <div className="border-t border-white/10 p-3">
        {user ? (
          <form onSubmit={onSubmit}>
            <div className="scrollbar-none -mx-3 mb-2.5 flex gap-1.5 overflow-x-auto px-3" role="group" aria-label="Quick cheers">
              {cheers.map((c) => (
                <button key={c} type="button" onClick={() => void send(c, false)} disabled={sending || cooling} className="shrink-0 rounded-full border border-white/14 bg-white/6 px-3 py-1.5 text-xs whitespace-nowrap transition-colors hover:border-primary/60 hover:bg-primary/12 disabled:opacity-50">
                  {c}
                </button>
              ))}
            </div>
            <motion.div animate={shake} className="flex items-center gap-2">
              <label htmlFor={inputId} className="sr-only">
                Message
              </label>
              <Input
                ref={input}
                id={inputId}
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  if (error && error.kind !== 'limit') setError(null)
                }}
                maxLength={280}
                autoComplete="off"
                enterKeyHint="send"
                placeholder={`Say something, ${user.name.split(' ')[0]}`}
                aria-invalid={error?.kind === 'blocked'}
                aria-describedby={error ? errId : undefined}
                className={cn('composer h-11 rounded-full bg-white/6 px-4', error?.kind === 'blocked' && 'border-wicket ring-wicket/30')}
              />
              <Button type="submit" size="icon" className="size-11 shrink-0 rounded-full" disabled={sending || cooling || !text.trim()} aria-label="Send message">
                {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              </Button>
            </motion.div>
            <div className="mt-2 flex h-4 items-center justify-between px-1 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1" title={`${MAX} messages every ${WINDOW / 1000} seconds`}>
                <span className="contents" role="meter" aria-label="Messages left right now" aria-valuenow={cooling ? 0 : remaining} aria-valuemin={0} aria-valuemax={MAX}>
                  {Array.from({ length: MAX }, (_, i) => (
                    <span key={i} className={cn('h-1.5 w-4 rounded-full transition-colors', i < remaining && !cooling ? 'bg-four' : 'bg-white/12')} />
                  ))}
                </span>
                <span className="ml-1.5 tabular">{cooling ? `wait ${Math.ceil((cooldownUntil - now) / 1000)}s` : `${remaining} of ${MAX} left`}</span>
              </span>
              {text.length > 200 && <span className="tabular">{text.length}/280</span>}
            </div>
            {error && (
              <p id={errId} role="alert" className={cn('mt-2 rounded-lg px-3 py-2 text-xs', error.kind === 'limit' ? 'bg-six/12 text-six' : 'bg-wicket/15 text-wicket-soft')}>
                {error.kind === 'blocked' ? 'Not sent: ' : ''}
                {error.msg}
              </p>
            )}
          </form>
        ) : (
          <Button variant="secondary" className="h-11 w-full rounded-full font-semibold" onClick={() => openDialog('Sign in to chat with other fans.', () => window.setTimeout(() => input.current?.focus(), 250))}>
            Sign in to join the chat
          </Button>
        )}
      </div>
    </section>
  )
}
