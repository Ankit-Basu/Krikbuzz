import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { User } from './api'

interface AuthState {
  token: string | null
  user: User | null
  dialogOpen: boolean
  dialogReason: string | null
  setSession(token: string, user: User): void
  logout(): void
  openDialog(reason?: string): void
  closeDialog(): void
}

export const useAuth = create<AuthState>()(
  persist(
    (set) => ({
      token: null,
      user: null,
      dialogOpen: false,
      dialogReason: null,
      setSession: (token, user) => set({ token, user, dialogOpen: false, dialogReason: null }),
      logout: () => set({ token: null, user: null }),
      openDialog: (reason) => set({ dialogOpen: true, dialogReason: reason ?? null }),
      closeDialog: () => set({ dialogOpen: false, dialogReason: null }),
    }),
    { name: 'kb-auth', partialize: (s) => ({ token: s.token, user: s.user }) },
  ),
)
