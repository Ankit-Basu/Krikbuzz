import { useEffect, useLayoutEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router'

export function useTitle(title: string) {
  useEffect(() => {
    document.title = title
  }, [title])
}

/** A new page starts at the top. Going back is left alone: the browser returns to where you were. */
export function useScrollToTop() {
  const { pathname } = useLocation()
  const how = useNavigationType()
  useLayoutEffect(() => {
    if (how !== 'POP') window.scrollTo(0, 0)
  }, [pathname]) // eslint-disable-line react-hooks/exhaustive-deps
}
