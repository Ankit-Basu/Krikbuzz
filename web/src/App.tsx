import { lazy, Suspense, useEffect } from 'react'
import { Link, Route, Routes } from 'react-router'
import { AuthDialog } from '@/components/AuthDialog'
import { Header } from '@/components/layout/Header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { HomePage } from '@/pages/HomePage'

// The match centre brings GSAP and the live panels with it, so the home page doesn't have to download them first.
const loadMatchPage = () => import('@/pages/MatchPage')
const MatchPage = lazy(() => loadMatchPage().then((m) => ({ default: m.MatchPage })))

function PageLoading() {
  return (
    <>
      <Header />
      <main id="main" className="mx-auto max-w-7xl px-3 pt-3 sm:px-5" aria-busy="true" aria-label="Loading the match centre">
        <Skeleton className="h-72 w-full rounded-3xl" />
      </main>
    </>
  )
}

function NotFound() {
  return (
    <>
      <Header />
      <main id="main" className="grid min-h-[70dvh] place-items-center px-4 text-center">
        <div>
          <p className="font-display text-8xl font-black text-primary">404</p>
          <h1 className="mt-2 font-display text-3xl font-extrabold uppercase">Out of the ground</h1>
          <p className="mt-2 text-muted-foreground">That page went for six. Let's get you back to the action.</p>
          <Button asChild className="mt-6 rounded-full">
            <Link to="/match/demo">Go to the live match</Link>
          </Button>
        </div>
      </main>
    </>
  )
}

export default function App() {
  // fetch it quietly once the first page has settled, so "Watch live" opens at once
  useEffect(() => {
    const t = window.setTimeout(() => void loadMatchPage().catch(() => {}), 1500)
    return () => window.clearTimeout(t)
  }, [])
  return (
    <>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/match/:id" element={<Suspense fallback={<PageLoading />}><MatchPage /></Suspense>} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      <AuthDialog />
    </>
  )
}
