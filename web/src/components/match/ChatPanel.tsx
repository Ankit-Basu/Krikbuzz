import { ArrowDown, Loader2, MessageCircle, Send, ShieldAlert } from 'lucide-react'
import { AnimatePresence, motion, useAnimationControls } from 'motion/react'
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

export function ChatPanel({ matchId, className }: { matchId: string; className?: string }) {
  const messages = useMatch((s) => s.chat)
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
  const shake = useAnimationControls()
  const inputId = useId()
  const errId = useId()

  // tick for the rate meter / cooldown
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(t)
  }, [])
  const recent = sent.filter((t) => t > now - WINDOW)
  const remaining = Math.max(0, MAX - recent.length)
  const cooling = cooldownUntil > now

  // auto-scroll unless the fan scrolled up to read
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    if (stuckToBottom) el.scrollTop = el.scrollHeight
    else setUnread((u) => u + 1)
  }, [messages.length]) // eslint-disable-line react-hooks/exhaustive-deps

  function onScroll() {
    const el = list.current!
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    setStuck(atBottom)
    if (atBottom) setUnread(0)
  }

  async function send(e: FormEvent) {
    e.preventDefault()
    const body = text.trim()
    if (!body) return
    if (!user) return openDialog('Sign in to chat with other fans.')
    setSending(true)
    setError(null)
    setSent((s) => [...s.filter((t) => t > Date.now() - WINDOW), Date.now()])
    try {
      const r = await api<{ message: ChatMessage }>(`/matches/${matchId}/chat`, { body: { text: body } })
      useMatch.getState().addChat([r.message])
      setText('')
      setStuck(true)
    } catch (err) {
      const ae = err as ApiError
      if (ae.status === 422) {
        setError({ kind: 'blocked', msg: ae.message })
        void shake.start({ x: [0, -10, 10, -8, 8, -4, 0], transition: { duration: 0.45 } })
      } else if (ae.status === 429) {
        const wait = Number(ae.data.retryAfterMs ?? 3000)
        setCooldownUntil(Date.now() + wait)
        setError({ kind: 'limit', msg: ae.message })
      } else setError({ kind: 'other', msg: ae.message })
    } finally {
      setSending(false)
    }
  }

  return (
    <section aria-labelledby="chat-title" className={cn('glass flex min-h-0 flex-col rounded-3xl', className)}>
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <h2 id="chat-title" className="flex items-center gap-2 font-display text-xl font-extrabold tracking-wide uppercase">
          <MessageCircle className="size-4 text-four" aria-hidden /> Fan chat
        </h2>
        <span className="flex items-center gap-1 text-[11px] text-muted-foreground" title="Messages are checked by AI moderation">
          <ShieldAlert className="size-3" aria-hidden /> AI moderated
        </span>
      </div>

      <div className="relative min-h-0 flex-1">
        <div ref={list} onScroll={onScroll} className="scrollbar-thin h-full overflow-y-auto px-4" role="log" aria-live="polite" aria-label="Chat messages">
          {messages.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Quiet in the stands. Say something!</p>
          ) : (
            <ul className="flex flex-col gap-2 py-2">
              <AnimatePresence initial={false}>
                {messages.map((m) => {
                  const own = m.userId === user?.id
                  return (
                    <motion.li key={m.id} initial={{ opacity: 0, y: 8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} className={cn('flex flex-col', own ? 'items-end' : 'items-start')}>
                      <span className="mb-0.5 px-1 text-[11px] font-semibold" style={{ color: own ? 'var(--pitch)' : `oklch(0.8 0.12 ${hue(m.name)})` }}>
                        {own ? 'You' : m.name}
                      </span>
                      <span className={cn('max-w-[85%] rounded-2xl px-3 py-1.5 text-sm break-words', own ? 'rounded-br-md bg-primary text-primary-foreground' : 'rounded-bl-md bg-white/7')}>{m.text}</span>
                    </motion.li>
                  )
                })}
              </AnimatePresence>
            </ul>
          )}
        </div>
        {!stuckToBottom && unread > 0 && (
          <Button size="sm" variant="secondary" className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full shadow-lg" onClick={() => (list.current!.scrollTop = list.current!.scrollHeight)}>
            <ArrowDown className="size-3.5" /> {unread} new
          </Button>
        )}
      </div>

      <form onSubmit={send} className="border-t border-white/6 p-3">
        <motion.div animate={shake} className="flex items-center gap-2">
          <label htmlFor={inputId} className="sr-only">
            Message
          </label>
          <Input
            id={inputId}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              if (error?.kind === 'blocked') setError(null)
            }}
            maxLength={280}
            placeholder={user ? (cooling ? 'Slow down a second…' : 'Cheer, groan, banter…') : 'Sign in to chat'}
            onFocus={() => !user && openDialog('Sign in to chat with other fans.')}
            disabled={cooling}
            aria-invalid={error?.kind === 'blocked'}
            aria-describedby={error ? errId : undefined}
            className={cn('h-11 rounded-full bg-white/5 px-4', error?.kind === 'blocked' && 'border-wicket ring-wicket/30')}
          />
          <Button type="submit" size="icon" className="size-11 shrink-0 rounded-full" disabled={sending || cooling || !text.trim()} aria-label="Send message">
            {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          </Button>
        </motion.div>
        <div className="mt-2 flex items-center justify-between px-1">
          <div className="flex items-center gap-1" aria-label={`${remaining} of ${MAX} messages left in the next ${WINDOW / 1000} seconds`} role="meter" aria-valuenow={remaining} aria-valuemin={0} aria-valuemax={MAX}>
            {Array.from({ length: MAX }, (_, i) => (
              <span key={i} className={cn('h-1.5 w-4 rounded-full transition-colors', i < remaining && !cooling ? 'bg-four' : 'bg-white/10')} />
            ))}
            <span className="ml-1.5 text-[11px] text-muted-foreground">{cooling ? `wait ${Math.ceil((cooldownUntil - now) / 1000)}s` : '5 per 10s'}</span>
          </div>
          <span className="text-[11px] text-muted-foreground tabular">{text.length}/280</span>
        </div>
        {error && (
          <p id={errId} role="alert" className={cn('mt-2 rounded-lg px-3 py-2 text-xs', error.kind === 'blocked' ? 'bg-wicket/12 text-wicket' : 'bg-six/12 text-six')}>
            {error.kind === 'blocked' ? 'Not sent: ' : ''}
            {error.msg}
          </p>
        )}
      </form>
    </section>
  )
}
