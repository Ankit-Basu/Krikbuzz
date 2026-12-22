import { CircleCheckIcon, InfoIcon, Loader2Icon, OctagonXIcon, TriangleAlertIcon } from 'lucide-react'
import { Toaster as Sonner, type ToasterProps } from 'sonner'

/** Glass like the rest of the app (see .toast in index.css), and below the header instead of over it. */
export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="dark"
      position="top-center"
      offset={68}
      mobileOffset={{ top: 64, left: 12, right: 12 }}
      duration={3500}
      icons={{
        success: <CircleCheckIcon className="size-4 text-primary" />,
        info: <InfoIcon className="size-4 text-four" />,
        warning: <TriangleAlertIcon className="size-4 text-six" />,
        error: <OctagonXIcon className="size-4 text-wicket-soft" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      toastOptions={{ className: 'toast' }}
      {...props}
    />
  )
}
