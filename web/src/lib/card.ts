import { buildGameCard, type Ball, type GameCard, type Team } from '@shared/cricket'
import type { GameInfo } from './api'
import { useMatch } from './store'

type Derived = { card: GameCard | null; teams: Record<string, Team> }
const EMPTY: Derived = { card: null, teams: {} }
let cached: { game: GameInfo; balls: Ball[]; value: Derived } | null = null

/** The card for the latest ball is built once and shared by every panel that shows it. */
function gameCard(game: GameInfo | null, balls: Ball[]): Derived {
  if (!game) return EMPTY
  if (cached?.game === game && cached.balls === balls) return cached.value
  const card = buildGameCard(
    { game: game.game, team1: game.team1, team2: game.team2, venue: game.venue, result: game.result, status: game.status },
    balls,
  )
  const value = { card, teams: { [game.team1.code]: game.team1, [game.team2.code]: game.team2 } }
  cached = { game, balls, value }
  return value
}

/** Full scorecard computed client-side with the SAME shared code the server uses. */
export function useGameCard(): Derived {
  return gameCard(
    useMatch((s) => s.game),
    useMatch((s) => s.balls),
  )
}

export function thisOver(balls: Ball[]): Ball[] {
  const last = balls.at(-1)
  if (!last) return []
  // after an over ends keep showing it until the next delivery
  return balls.filter((b) => b.innings === last.innings && b.over === last.over)
}

export const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0]}`

export function chipTone(b: Pick<Ball, 'runsBat' | 'extraType' | 'wicket'>) {
  if (b.wicket) return 'bg-wicket text-white'
  if (b.runsBat === 6) return 'bg-six text-black'
  if (b.runsBat === 4) return 'bg-four text-black'
  if (b.extraType) return 'bg-transparent text-six ring-1 ring-six/60'
  if (b.runsBat === 0) return 'bg-white/8 text-white/80 ring-1 ring-white/20 ring-inset'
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
