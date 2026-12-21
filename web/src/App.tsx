import { Link, Route, Routes } from 'react-router'
import { AuthDialog } from '@/components/AuthDialog'
import { Background } from '@/components/layout/Background'
import { Header } from '@/components/layout/Header'
import { Button } from '@/components/ui/button'
import { HomePage } from '@/pages/HomePage'
import { MatchPage } from '@/pages/MatchPage'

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
  return (
    <>
      <Background />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/match/:id" element={<MatchPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      <AuthDialog />
    </>
  )
}
