import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Hold-to-confirm button, adapted from ReactBits "HoldButton". For actions that can't be undone:
 * the fill grows while pressed (one CSS scaleX transition) and falls back if you let go early.
 */
export default function HoldButton({ children, holdMs = 1200, onHold, confirmText, disabled, className }: {
  children: ReactNode
  holdMs?: number
  onHold: () => void
  /** Asked instead of a hold when a screen reader or voice control "clicks" the button. */
  confirmText: string
  disabled?: boolean
  className?: string
}) {
  const [holding, setHolding] = useState(false)
  const timer = useRef(0)

  const start = () => {
    if (disabled || timer.current) return
    setHolding(true)
    timer.current = window.setTimeout(() => {
      stop()
      onHold()
    }, holdMs)
  }
  const stop = () => {
    window.clearTimeout(timer.current)
    timer.current = 0
    setHolding(false)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const isPressKey = (e: KeyboardEvent) => e.key === ' ' || e.key === 'Enter'
  return (
    <button
      type="button"
      disabled={disabled}
      title="Press and hold to confirm"
      onPointerDown={(e) => e.button === 0 && start()}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onBlur={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (!isPressKey(e)) return
        e.preventDefault() // no click event from the keyboard: it has to be held too
        if (!e.repeat) start()
      }}
      onKeyUp={(e) => {
        if (!isPressKey(e)) return
        e.preventDefault()
        stop()
      }}
      onClick={(e) => {
        // detail 0 = a click with no pointer behind it, i.e. assistive tech
        if (e.detail === 0 && window.confirm(confirmText)) onHold()
      }}
      className={cn('relative touch-manipulation overflow-hidden select-none disabled:pointer-events-none disabled:opacity-50', className)}
    >
      <span
        aria-hidden
        className={cn('absolute inset-0 origin-left bg-wicket/45 transition-transform', holding ? 'scale-x-100 ease-linear' : 'scale-x-0 ease-out')}
        style={{ transitionDuration: `${holding ? holdMs : 180}ms` }}
      />
      <span className="relative flex w-full items-center gap-2">{children}</span>
    </button>
  )
}
