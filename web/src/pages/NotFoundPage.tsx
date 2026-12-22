import { Link } from 'react-router'
import { Backdrop } from '@/components/Backdrop'
import { Footer } from '@/components/Credit'
import { Header } from '@/components/layout/Header'
import { Button } from '@/components/ui/button'
import { useTitle } from '@/lib/page'

export function NotFoundPage({ match }: { match?: string }) {
  useTitle(`${match ? 'No such match' : 'Page not found'} | Krikbuzz Live`)
  return (
    <div className="relative isolate">
      <Backdrop />
      <Header />
      <main id="main" className="grid min-h-[calc(100dvh-7rem)] place-items-center px-4">
        <div className="panel w-full max-w-md rounded-3xl px-6 py-10 text-center">
          <p className="font-display text-8xl leading-none font-black text-primary">404</p>
          <h1 className="mt-3 font-display text-3xl font-extrabold uppercase">{match ? 'No such match' : 'Out of the ground'}</h1>
          <p className="mt-2 break-words text-muted-foreground">
            {match ? `There is no match called "${match.slice(0, 40)}".` : 'That page went for six.'} The live match is this way.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button asChild className="h-11 px-5 font-semibold">
              <Link to="/match/demo">Go to the live match</Link>
            </Button>
            <Button asChild variant="ghost" className="h-11 px-5">
              <Link to="/">Home</Link>
            </Button>
          </div>
        </div>
      </main>
      <Footer className="px-4 pb-5 sm:px-5" />
    </div>
  )
}
