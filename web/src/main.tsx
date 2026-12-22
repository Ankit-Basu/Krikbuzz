import '@fontsource-variable/inter'
import '@fontsource-variable/big-shoulders-display'
import '@fontsource-variable/jetbrains-mono'
import './index.css'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import App from './App'

document.documentElement.classList.add('dark')
// No reload when a new worker takes over: pages already come fresh from the network (see public/push-sw.js).
if (import.meta.env.PROD) void navigator.serviceWorker?.register('/sw.js').catch(() => {})

// A tab left open across a deploy can ask for a code chunk that no longer exists: reload once to get the new build.
window.addEventListener('vite:preloadError', (e) => {
  const last = Number(sessionStorage.getItem('kb-reload') ?? 0)
  if (!navigator.onLine || Date.now() - last < 60_000) return
  e.preventDefault()
  sessionStorage.setItem('kb-reload', String(Date.now()))
  window.location.reload()
})

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false /* api() already tries again */, refetchOnWindowFocus: false } } })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <TooltipProvider delayDuration={300}>
          <App />
          <Toaster position="top-center" richColors closeButton theme="dark" />
        </TooltipProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
