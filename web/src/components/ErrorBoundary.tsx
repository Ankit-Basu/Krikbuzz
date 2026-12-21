import { RotateCcw, TriangleAlert } from 'lucide-react'
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Keeps one broken panel from blanking the whole match centre. */
export class ErrorBoundary extends Component<{ children: ReactNode; label?: string; className?: string }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.props.label ?? 'panel'}]`, error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div role="alert" className={cn('panel flex flex-col items-center justify-center gap-3 rounded-3xl p-6 text-center', this.props.className)}>
        <TriangleAlert className="size-6 text-six" aria-hidden />
        <p className="font-semibold">{this.props.label ?? 'This section'} hit a snag.</p>
        <p className="text-sm text-muted-foreground">The rest of the match centre is still live.</p>
        <Button variant="secondary" size="sm" onClick={() => this.setState({ error: null })}>
          <RotateCcw className="size-4" /> Try again
        </Button>
      </div>
    )
  }
}
