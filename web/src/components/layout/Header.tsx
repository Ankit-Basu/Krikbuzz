import { LogOut, Radio, Shield, UserRound } from 'lucide-react'
import { Link } from 'react-router'
import GradientText from '@/components/bits/GradientText'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAuth } from '@/lib/auth'
import { cn } from '@/lib/utils'
import type { ReactNode } from 'react'

export function Logo({ className }: { className?: string }) {
  return (
    <Link to="/" className={cn('group flex items-center gap-2 rounded-lg', className)} aria-label="Krikbuzz Live home">
      <span className="relative grid size-8 place-items-center rounded-full bg-[radial-gradient(circle_at_35%_30%,oklch(0.75_0.2_25),oklch(0.45_0.2_25))] shadow-[0_0_20px_-2px_oklch(0.64_0.22_25/0.7)] transition-transform group-hover:rotate-45">
        <span className="absolute inset-x-1 top-1/2 h-px -translate-y-1/2 rotate-[-25deg] border-t border-dashed border-white/70" />
      </span>
      <span className="font-display text-2xl leading-none font-extrabold tracking-wide uppercase max-[360px]:hidden">
        <GradientText colors={['#f4f7ee', '#d7ff5e', '#f4f7ee']} animationSpeed={6} className="!m-0 font-display">
          Krikbuzz
        </GradientText>
      </span>
      <span className="rounded-md bg-primary px-1.5 py-0.5 font-display text-sm leading-none font-black tracking-wider text-primary-foreground uppercase">Live</span>
    </Link>
  )
}

export function Header({ children }: { children?: ReactNode }) {
  const { user, logout, openDialog } = useAuth()
  return (
    <header className="sticky top-0 z-40 border-b border-white/5 bg-background/55 backdrop-blur-xl supports-[backdrop-filter]:bg-background/40">
      <a href="#main" className="sr-only-focusable absolute left-2 top-2 z-50 rounded bg-primary px-3 py-2 text-primary-foreground">
        Skip to content
      </a>
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-3 sm:gap-3 sm:px-5">
        <Logo />
        <div className="ml-auto flex min-w-0 items-center gap-1 sm:gap-2">
          {children}
          {user ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="rounded-full" aria-label={`Account menu for ${user.name}`}>
                  <Avatar className="size-8 ring-1 ring-white/15">
                    <AvatarFallback className="bg-secondary text-xs font-bold">{initials(user.name)}</AvatarFallback>
                  </Avatar>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="flex flex-col gap-1">
                  <span className="truncate">{user.name}</span>
                  <span className="truncate text-xs font-normal text-muted-foreground">{user.email}</span>
                  <Badge variant={user.role === 'admin' ? 'default' : 'secondary'} className="w-fit gap-1 capitalize">
                    {user.role === 'admin' ? <Shield className="size-3" /> : <UserRound className="size-3" />} {user.role}
                  </Badge>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => logout()}>
                  <LogOut className="size-4" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button size="sm" onClick={() => openDialog()} className="rounded-full font-semibold" aria-label="Join the crowd: sign in or get a guest pass">
              <Radio className="size-4" /> <span className="hidden sm:inline">Join the crowd</span>
              <span className="sm:hidden">Join</span>
            </Button>
          )}
        </div>
      </div>
    </header>
  )
}

export function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .map((p) => p[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || '?'
  )
}
