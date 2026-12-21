import { BadgeCheck, Ban, Bot, Loader2, Mic, MicOff, SendHorizonal, Sparkles, Volume2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import DecryptedText from '@/components/bits/DecryptedText'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, ApiError, type AskResponse } from '@/lib/api'
import { prefersReducedMotion, speak, speechRecognition } from '@/lib/device'
import { cn } from '@/lib/utils'

const SUGGESTIONS = ['Who is the top scorer?', 'What is the required run rate?', 'Who is bowling?', 'How many sixes so far?', 'Best bowling figures?', 'Who will win?']

interface Turn {
  id: number
  q: string
  a?: AskResponse
  error?: string
}

const SOURCE = {
  rules: { icon: BadgeCheck, label: 'From match data', tone: 'text-primary bg-primary/12' },
  llm: { icon: Sparkles, label: 'AI answer · numbers verified', tone: 'text-four bg-four/12' },
  refusal: { icon: Ban, label: 'Not in the data', tone: 'text-six bg-six/12' },
} as const

export function AskPanel({ matchId, className }: { matchId: string; className?: string }) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [listening, setListening] = useState(false)
  const [voiceOk, setVoiceOk] = useState(false)
  const rec = useRef<ReturnType<typeof speechRecognition>>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const inputId = useId()

  useEffect(() => {
    setVoiceOk(!!speechRecognition())
  }, [])
  useEffect(() => {
    // scroll the thread itself (scrollIntoView would also scroll the page, and returns a Promise in new Chromium)
    const el = scroller.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }, [turns])

  async function ask(question: string, voice = false) {
    const text = question.trim()
    if (text.length < 2 || busy) return
    const id = Date.now()
    setTurns((t) => [...t.slice(-7), { id, q: text }])
    setQ('')
    setBusy(true)
    try {
      const a = await api<AskResponse>(`/matches/${matchId}/ask`, { body: { question: text } })
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, a } : x)))
      if (voice) speak(a.answer)
    } catch (e) {
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, error: (e as ApiError).message } : x)))
    } finally {
      setBusy(false)
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    void ask(q)
  }

  function toggleVoice() {
    if (listening) {
      rec.current?.stop()
      return
    }
    const r = speechRecognition()
    if (!r) return
    rec.current = r
    r.onresult = (ev) => {
      const said = ev.results[0]?.[0]?.transcript ?? ''
      setQ(said)
      void ask(said, true)
    }
    r.onerror = (ev) => {
      if (ev.error !== 'aborted' && ev.error !== 'no-speech') toast.error(`Voice input failed: ${ev.error}`)
    }
    r.onend = () => setListening(false)
    setListening(true)
    r.start()
  }

  return (
    <section aria-labelledby="ask-title" className={cn('glass flex min-h-0 flex-col rounded-3xl', className)}>
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <h2 id="ask-title" className="flex items-center gap-2 font-display text-xl font-extrabold tracking-wide uppercase">
          <Bot className="size-4 text-primary" aria-hidden /> Ask the match
        </h2>
        <span className="text-[11px] text-muted-foreground">Answers only from live data</span>
      </div>

      <div ref={scroller} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-4" aria-live="polite">
        {turns.length === 0 ? (
          <div className="py-4">
            <p className="mb-3 text-sm text-muted-foreground">Ask anything about this match. If the data can't answer it, I'll say so instead of guessing.</p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" onClick={() => void ask(s)} className="rounded-full border border-white/10 bg-white/4 px-3 py-1.5 text-xs transition-colors hover:border-primary/50 hover:bg-primary/10">
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ol className="flex flex-col gap-3 py-2">
            <AnimatePresence initial={false}>
              {turns.map((t) => {
                const src = t.a ? SOURCE[t.a.source] : null
                return (
                  <motion.li key={t.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-1.5">
                    <span className="self-end rounded-2xl rounded-br-md bg-white/8 px-3 py-1.5 text-sm">{t.q}</span>
                    <div className="max-w-[95%] rounded-2xl rounded-bl-md bg-gradient-to-br from-primary/10 to-white/3 px-3 py-2.5 ring-1 ring-white/8">
                      {t.error ? (
                        <p className="text-sm text-wicket" role="alert">
                          {t.error}{' '}
                          <button type="button" className="underline" onClick={() => void ask(t.q)}>
                            Retry
                          </button>
                        </p>
                      ) : !t.a ? (
                        <span className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Loader2 className="size-3.5 animate-spin" aria-hidden /> Checking the scorecard…
                        </span>
                      ) : (
                        <>
                          <p className="text-sm leading-relaxed">
                            {prefersReducedMotion() ? (
                              t.a.answer
                            ) : (
                              <DecryptedText text={t.a.answer} speed={18} maxIterations={6} sequential revealDirection="start" animateOn="view" className="text-foreground" encryptedClassName="text-primary/60" />
                            )}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {src && (
                              <span className={cn('flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold', src.tone)}>
                                <src.icon className="size-3" aria-hidden /> {src.label}
                              </span>
                            )}
                            {t.a.facts.slice(0, 3).map((f) => (
                              <span key={f} className="rounded-full bg-white/6 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                                {f}
                              </span>
                            ))}
                            <button type="button" onClick={() => speak(t.a!.answer)} className="ml-auto rounded-full p-1 text-muted-foreground hover:text-foreground" aria-label="Read answer aloud">
                              <Volume2 className="size-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </motion.li>
                )
              })}
            </AnimatePresence>
          </ol>
        )}
      </div>

      <form onSubmit={onSubmit} className="flex items-center gap-2 border-t border-white/6 p-3">
        <label htmlFor={inputId} className="sr-only">
          Ask a question about the match
        </label>
        <Input id={inputId} value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} placeholder={listening ? 'Listening…' : 'Who is the top scorer?'} className="h-11 rounded-full bg-white/5 px-4" />
        {voiceOk && (
          <Button type="button" size="icon" variant={listening ? 'destructive' : 'secondary'} className="size-11 shrink-0 rounded-full" onClick={toggleVoice} aria-pressed={listening} aria-label={listening ? 'Stop listening' : 'Ask by voice'}>
            {listening ? <MicOff className="size-4" /> : <Mic className="size-4" />}
          </Button>
        )}
        <Button type="submit" size="icon" className="size-11 shrink-0 rounded-full" disabled={busy || q.trim().length < 2} aria-label="Ask">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <SendHorizonal className="size-4" />}
        </Button>
      </form>
    </section>
  )
}
