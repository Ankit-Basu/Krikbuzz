import { Loader2, Mic, MicOff, SendHorizonal, Volume2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, ApiError, type AskResponse } from '@/lib/api'
import { prefersReducedMotion, speak, speechRecognition } from '@/lib/device'
import { useMatch } from '@/lib/store'
import { cn } from '@/lib/utils'
import { PanelTitle } from './PanelTitle'

const SUGGESTIONS = ['Who is the top scorer?', 'What is the required run rate?', 'Who is bowling?', 'How many sixes so far?', 'Best bowling figures?', 'Who will win?']

const SOURCE = {
  rules: { label: 'From the scorecard', tone: 'text-primary' },
  llm: { label: 'Worded by AI, numbers checked', tone: 'text-four' },
  refusal: { label: 'Not in the data', tone: 'text-six' },
} as const

export function AskPanel({ matchId, className }: { matchId: string; className?: string }) {
  const turns = useMatch((s) => s.asks)
  const [q, setQ] = useState('')
  const busy = useMatch((s) => s.asks.some((t) => !t.a && !t.error))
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
    const { addAsk, answerAsk } = useMatch.getState()
    addAsk(id, text)
    setQ('')
    try {
      const a = await api<AskResponse>(`/matches/${matchId}/ask`, { body: { question: text }, patient: true })
      answerAsk(id, { a })
      if (voice) speak(a.answer)
    } catch (e) {
      answerAsk(id, { error: (e as ApiError).message })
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
    <section aria-labelledby="ask-title" className={cn('panel flex min-h-0 flex-col rounded-3xl', className)}>
      <div className="px-5 pt-5 pb-3">
        <PanelTitle id="ask-title">Ask the match</PanelTitle>
      </div>

      <div ref={scroller} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-5" aria-live="polite">
        {turns.length === 0 ? (
          <div className="pt-1 pb-4">
            <p className="mb-4 text-sm text-muted-foreground">Answers come from the stored scorecard. If it isn't in there, you'll be told so instead of getting a guess.</p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" onClick={() => void ask(s)} className="rounded-full border border-white/14 bg-white/6 px-3 py-2 text-left text-xs transition-colors hover:border-primary/60 hover:bg-primary/12">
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
                    <span className="self-end rounded-2xl rounded-br-md bg-white/12 px-3 py-1.5 text-sm">{t.q}</span>
                    <div className="max-w-[95%] rounded-xl rounded-bl-sm bg-white/6 px-3 py-2.5 ring-1 ring-white/12">
                      {t.error ? (
                        <p className="text-sm text-wicket-soft" role="alert">
                          {t.error}{' '}
                          <button type="button" className="underline" onClick={() => void ask(t.q)}>
                            Ask again
                          </button>
                        </p>
                      ) : !t.a ? (
                        <span className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Loader2 className="size-3.5 animate-spin" aria-hidden /> Checking the scorecard…
                        </span>
                      ) : (
                        <>
                          <p className="text-sm leading-relaxed text-foreground">{t.a.answer}</p>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {src && (
                              <span className={cn('text-xs font-semibold', src.tone)}>{src.label}</span>
                            )}
                            {t.a.facts.slice(0, 3).map((f) => (
                              <span key={f} className="rounded-full bg-white/8 px-2 py-0.5 tabular text-[11px] text-muted-foreground">
                                {f}
                              </span>
                            ))}
                            <button type="button" onClick={() => speak(t.a!.answer)} className="ml-auto grid size-7 place-items-center rounded-full text-muted-foreground hover:text-foreground" aria-label="Read answer aloud">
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

      <div className="border-t border-white/10 p-3">
        {turns.length > 0 && (
          <div className="scrollbar-none -mx-3 mb-2.5 flex gap-1.5 overflow-x-auto px-3" role="group" aria-label="Suggested questions">
            {SUGGESTIONS.filter((s) => s !== turns.at(-1)!.q).map((s) => (
              <button key={s} type="button" onClick={() => void ask(s)} disabled={busy} className="shrink-0 rounded-full border border-white/14 bg-white/6 px-3 py-1.5 text-xs whitespace-nowrap transition-colors hover:border-primary/60 hover:bg-primary/12 disabled:opacity-50">
                {s}
              </button>
            ))}
          </div>
        )}
      <form onSubmit={onSubmit} className="flex items-center gap-2">
        <label htmlFor={inputId} className="sr-only">
          Ask a question about the match
        </label>
        <Input id={inputId} value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} autoComplete="off" enterKeyHint="send" placeholder={listening ? 'Listening…' : 'Ask about this match'} className="composer h-11 rounded-full bg-white/6 px-4" />
        {voiceOk && (
          <Button type="button" size="icon" variant={listening ? 'destructive' : 'secondary'} className="size-11 shrink-0 rounded-full" onClick={toggleVoice} aria-pressed={listening} aria-label={listening ? 'Stop listening' : 'Ask by voice'}>
            {listening ? <MicOff className="size-4" /> : <Mic className="size-4" />}
          </Button>
        )}
        <Button type="submit" size="icon" className="size-11 shrink-0 rounded-full" disabled={busy || q.trim().length < 2} aria-label="Ask">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <SendHorizonal className="size-4" />}
        </Button>
      </form>
      </div>
    </section>
  )
}
