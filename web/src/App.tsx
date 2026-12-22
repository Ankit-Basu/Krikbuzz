import { lazy, Suspense, useEffect } from 'react'
import { Route, Routes } from 'react-router'
import { AuthDialog } from '@/components/AuthDialog'
import { Backdrop } from '@/components/Backdrop'
import { Header } from '@/components/layout/Header'
import { Skeleton } from '@/components/ui/skeleton'
import { useScrollToTop } from '@/lib/page'
import { HomePage } from '@/pages/HomePage'
import { NotFoundPage } from '@/pages/NotFoundPage'

// The match centre brings GSAP and the live panels with it, so the home page doesn't have to download them first.
const loadMatchPage = () => import('@/pages/MatchPage')
const MatchPage = lazy(() => loadMatchPage().then((m) => ({ default: m.MatchPage })))

/** The match centre's outline, so nothing jumps when the real one takes its place. */
function PageLoading() {
  return (
    <div className="relative isolate">
      <Backdrop />
      <Header />
      <main id="main" className="px-3 pt-3 sm:px-5" aria-busy="true" aria-label="Loading the match centre">
        <div className="mx-auto grid max-w-2xl gap-4 lg:max-w-7xl lg:grid-cols-12">
          <div className="panel rounded-3xl p-6 lg:col-span-8">
            <Skeleton className="h-5 w-56 max-w-full" />
            <div className="mt-5 flex items-center gap-3">
              <Skeleton className="size-12 rounded-md" />
              <Skeleton className="h-16 w-44" />
            </div>
            <Skeleton className="mt-6 h-5 w-3/4" />
            <Skeleton className="mt-6 h-24 w-full" />
          </div>
          <div className="panel rounded-3xl p-6 max-lg:hidden lg:col-span-4">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="mt-6 h-20 w-full" />
          </div>
        </div>
      </main>
    </div>
  )
}

export default function App() {
  useScrollToTop()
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
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      <AuthDialog />
    </>
  )
}
