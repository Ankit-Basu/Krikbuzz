import { useMemo } from 'react'
import { buildGameCard, type Ball, type GameCard, type Team } from '@shared/cricket'
import { useMatch } from './store'

/** Full scorecard computed client-side with the SAME shared code the server uses. */
export function useGameCard(): { card: GameCard | null; teams: Record<string, Team> } {
  const game = useMatch((s) => s.game)
  const balls = useMatch((s) => s.balls)
  return useMemo(() => {
    if (!game) return { card: null, teams: {} }
    const card = buildGameCard(
      { game: game.game, team1: game.team1, team2: game.team2, venue: game.venue, result: game.result, status: game.status },
      balls,
    )
    return { card, teams: { [game.team1.code]: game.team1, [game.team2.code]: game.team2 } }
  }, [game, balls])
}

export function thisOver(balls: Ball[]): Ball[] {
  const last = balls.at(-1)
  if (!last) return []
  // after an over ends keep showing it until the next delivery
  return balls.filter((b) => b.innings === last.innings && b.over === last.over)
}

export const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0]}`

export function chipTone(b: Pick<Ball, 'runsBat' | 'extraType' | 'wicket'>) {
  if (b.wicket) return 'bg-wicket text-white shadow-[0_0_16px_-2px_var(--wicket)]'
  if (b.runsBat === 6) return 'bg-six text-black shadow-[0_0_16px_-2px_var(--six)]'
  if (b.runsBat === 4) return 'bg-four text-black shadow-[0_0_16px_-2px_var(--four)]'
  if (b.extraType) return 'bg-transparent text-six ring-1 ring-six/60'
  if (b.runsBat === 0) return 'bg-white/8 text-muted-foreground'
  return 'bg-white/90 text-black'
}

export function describeBall(b: Ball): string {
  const who = `${b.bowler} to ${b.batter}`
  const what = b.wicket
    ? `WICKET! ${b.wicket.playerOut} ${b.wicket.kind === 'run out' ? 'run out' : `out ${b.wicket.kind}`}`
    : b.extraType === 'wide'
      ? `${b.extras} wide`
      : b.extraType === 'noball'
        ? `no-ball${b.runsBat ? ` and ${b.runsBat} off the bat` : ''}`
        : b.extraType
          ? `${b.extras} ${b.extraType === 'bye' ? 'bye' : 'leg bye'}${b.extras > 1 ? 's' : ''}`
          : b.runsBat === 4
            ? 'FOUR'
            : b.runsBat === 6
              ? 'SIX'
              : b.runsBat === 0
                ? 'no run'
                : `${b.runsBat} run${b.runsBat > 1 ? 's' : ''}`
  return `Over ${b.label}, ${who}, ${what}. ${b.battingTeam} ${b.score.runs} for ${b.score.wickets}.`
}
