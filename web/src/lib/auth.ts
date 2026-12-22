import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { User } from './api'

export type AuthMode = 'login' | 'signup'

interface AuthState {
  token: string | null
  user: User | null
  returning: boolean // someone has signed in on this browser before
  dialogOpen: boolean
  dialogMode: AuthMode
  dialogReason: string | null
  afterSignIn: (() => void) | null
  setSession(token: string, user: User): void
  logout(): void
  /** With a reason the dialog was opened by something the fan tried to do; `then` finishes that once they're in. */
  openDialog(reason?: string, then?: () => void): void
  closeDialog(): void
}

const CLOSED = { dialogOpen: false, dialogReason: null, afterSignIn: null }

export const useAuth = create<AuthState>()(
  persist(
    (set, get) => ({
      token: null,
      user: null,
      returning: false,
      ...CLOSED,
      dialogMode: 'login',
      setSession: (token, user) => {
        const then = get().afterSignIn
        set({ token, user, returning: true, ...CLOSED })
        then?.()
      },
      logout: () => set({ token: null, user: null }),
      openDialog: (reason, then) =>
        set((s) => ({ dialogOpen: true, dialogReason: reason ?? null, afterSignIn: then ?? null, dialogMode: reason && !s.returning ? 'signup' : 'login' })),
      closeDialog: () => set(CLOSED),
    }),
    { name: 'kb-auth', partialize: (s) => ({ token: s.token, user: s.user, returning: s.returning }) },
  ),
)
