/**
 * Shared cricket domain: types + pure functions used by BOTH the server
 * (simulator, Ask-the-match facts, scoring) and the web client (scorecard).
 * Everything here is deterministic and side-effect free, so it is unit tested once.
 */

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'run out' | 'stumped';
export type Bucket = '0-5' | '6-10' | '11+';
export const BUCKETS: readonly Bucket[] = ['0-5', '6-10', '11+'] as const;

export const OVERS_PER_INNINGS = 20;
export const BALLS_PER_OVER = 6;

export interface Player {
  id: string;
  name: string;
  short: string;
  role: 'bat' | 'wk' | 'ar' | 'bowl';
  bat: number; // batting skill 0..1
  bowl?: number; // bowling skill 0..1 (only bowlers / all-rounders)
  style?: 'pace' | 'spin';
}

export interface Team {
  code: string;
  name: string;
  color: string;
  players: Player[]; // batting order
}

export interface Wicket {
  kind: WicketKind;
  playerOutId: string;
  playerOut: string;
  fielderId: string | null;
  fielder: string | null;
  bowlerCredited: boolean;
}

export interface ScoreSnapshot {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string; // "14.3" — legal balls only
  runRate: number;
  target: number | null;
  requiredRuns: number | null;
  ballsLeft: number | null;
  requiredRate: number | null;
}

export type BallEvent =
  | 'FOUR'
  | 'SIX'
  | 'WICKET'
  | 'OVER_END'
  | 'INNINGS_END'
  | 'MATCH_END'
  | 'FIFTY'
  | 'HUNDRED'
  | 'FREE_HIT';

/** One delivery. This exact shape is stored, served by REST and pushed over WebSocket. */
export interface Ball {
  type: 'ball';
  seq: number;
  matchId: string;
  game: number;
  innings: 1 | 2;
  /** 0-based over index (over 0 = first over). Predictions use the same index. */
  over: number;
  /** Ball number inside the over (1..6). Wides/no-balls repeat the number of the ball that gets re-bowled. */
  ballInOver: number;
  label: string; // "14.3"
  isLegal: boolean;
  battingTeam: string;
  bowlingTeam: string;
  batterId: string;
  batter: string;
  nonStrikerId: string;
  nonStriker: string;
  bowlerId: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  totalRuns: number;
  freeHit: boolean;
  wicket: Wicket | null;
  events: BallEvent[];
  score: ScoreSnapshot;
  result: string | null; // set on MATCH_END
  /** Batters at the crease AFTER this delivery (null once the innings is over). */
  crease: { strikerId: string; striker: string; nonStrikerId: string; nonStriker: string } | null;
  commentary: string | null;
  commentarySource: 'ai' | 'template' | null;
  ts: string;
}

// ---------------------------------------------------------------- formatting

export function oversFromBalls(legalBalls: number): string {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

export function runRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return round2((runs * BALLS_PER_OVER) / legalBalls);
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function strikeRate(runs: number, balls: number): number {
  return balls > 0 ? round2((runs * 100) / balls) : 0;
}

export function economy(runs: number, legalBalls: number): number {
  return runRate(runs, legalBalls);
}

// ---------------------------------------------------------------- predictions

export function bucketFor(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function isBucket(v: unknown): v is Bucket {
  return typeof v === 'string' && (BUCKETS as readonly string[]).includes(v);
}

/** 10 points for the right bucket, 3 for an adjacent ("next") bucket, else 0. */
export function pointsFor(predicted: Bucket, actual: Bucket): number {
  const d = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  if (d === 0) return 10;
  if (d === 1) return 3;
  return 0;
}

export function adjacentBuckets(actual: Bucket): Bucket[] {
  const i = BUCKETS.indexOf(actual);
  return BUCKETS.filter((_, j) => Math.abs(i - j) === 1);
}

// ---------------------------------------------------------------- scorecard

export interface BatterLine {
  id: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  status: 'batting' | 'out' | 'yet to bat';
  onStrike: boolean;
  dismissal: string | null;
  order: number;
}

export interface BowlerLine {
  id: string;
  name: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
  dots: number;
  wides: number;
  noBalls: number;
}

export interface FallOfWicket {
  wicket: number;
  runs: number;
  overs: string;
  playerId: string;
  player: string;
}

export interface InningsCard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRuns: number | null;
  requiredRate: number | null;
  ballsLeft: number | null;
  extras: { wides: number; noBalls: number; byes: number; legByes: number; total: number };
  fours: number;
  sixes: number;
  dots: number;
  batting: BatterLine[];
  bowling: BowlerLine[];
  fallOfWickets: FallOfWicket[];
  overRuns: number[]; // runs (incl. extras) per over index
  partnership: { runs: number; balls: number; batterIds: string[] };
  complete: boolean;
  currentBowlerId: string | null;
  lastBallLabel: string | null;
}

export function dismissalText(w: Wicket, bowler: string): string {
  switch (w.kind) {
    case 'bowled':
      return `b ${bowler}`;
    case 'lbw':
      return `lbw b ${bowler}`;
    case 'caught':
      return w.fielder && w.fielder !== bowler ? `c ${w.fielder} b ${bowler}` : `c & b ${bowler}`;
    case 'stumped':
      return `st ${w.fielder ?? '?'} b ${bowler}`;
    case 'run out':
      return `run out (${w.fielder ?? '?'})`;
  }
}

/**
 * Build a full innings scorecard from its balls (in seq order).
 * `lineup` is the batting side's batting order so "yet to bat" can be listed.
 */
export function buildInningsCard(
  balls: Ball[],
  innings: 1 | 2,
  battingTeam: string,
  bowlingTeam: string,
  lineup: Pick<Player, 'id' | 'name'>[] = [],
  target: number | null = null,
): InningsCard {
  const batters = new Map<string, BatterLine>();
  const bowlers = new Map<string, BowlerLine>();
  const overRuns: number[] = [];
  const bowlerOverRuns = new Map<string, number>(); // key `${bowler}:${over}` → runs conceded
  const bowlerOverLegal = new Map<string, number>();
  const fow: FallOfWicket[] = [];
  const extras = { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 };
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  let dots = 0;
  let order = 0;
  let partnershipRuns = 0;
  let partnershipBalls = 0;
  let complete = false;
  let last: Ball | null = null;

  const batterLine = (id: string, name: string): BatterLine => {
    let b = batters.get(id);
    if (!b) {
      b = {
        id,
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        status: 'batting',
        onStrike: false,
        dismissal: null,
        order: order++,
      };
      batters.set(id, b);
    }
    return b;
  };
  const bowlerLine = (id: string, name: string): BowlerLine => {
    let b = bowlers.get(id);
    if (!b) {
      b = { id, name, legalBalls: 0, overs: '0.0', maidens: 0, runs: 0, wickets: 0, economy: 0, dots: 0, wides: 0, noBalls: 0 };
      bowlers.set(id, b);
    }
    return b;
  };

  for (const ball of balls) {
    if (ball.innings !== innings) continue;
    last = ball;
    const striker = batterLine(ball.batterId, ball.batter);
    batterLine(ball.nonStrikerId, ball.nonStriker);
    const bowler = bowlerLine(ball.bowlerId, ball.bowler);

    runs += ball.totalRuns;
    overRuns[ball.over] = (overRuns[ball.over] ?? 0) + ball.totalRuns;
    partnershipRuns += ball.totalRuns;

    if (ball.extraType !== 'wide') striker.balls += 1;
    striker.runs += ball.runsBat;
    if (ball.runsBat === 4) {
      striker.fours += 1;
      fours += 1;
    }
    if (ball.runsBat === 6) {
      striker.sixes += 1;
      sixes += 1;
    }

    // bowler concedes bat runs + wides + no-balls, never byes / leg-byes
    let conceded = ball.runsBat;
    if (ball.extraType === 'wide') {
      extras.wides += ball.extras;
      bowler.wides += ball.extras;
      conceded += ball.extras;
    } else if (ball.extraType === 'noball') {
      extras.noBalls += ball.extras;
      bowler.noBalls += 1;
      conceded += ball.extras;
    } else if (ball.extraType === 'bye') {
      extras.byes += ball.extras;
    } else if (ball.extraType === 'legbye') {
      extras.legByes += ball.extras;
    }
    extras.total += ball.extras;
    bowler.runs += conceded;
    const key = `${ball.bowlerId}:${ball.over}`;
    bowlerOverRuns.set(key, (bowlerOverRuns.get(key) ?? 0) + conceded);

    if (ball.isLegal) {
      legalBalls += 1;
      partnershipBalls += 1;
      bowler.legalBalls += 1;
      bowlerOverLegal.set(key, (bowlerOverLegal.get(key) ?? 0) + 1);
      if (ball.totalRuns === 0) {
        dots += 1;
        bowler.dots += 1;
      }
      if (bowlerOverLegal.get(key) === BALLS_PER_OVER && bowlerOverRuns.get(key) === 0) bowler.maidens += 1;
    }

    if (ball.wicket) {
      wickets += 1;
      if (ball.wicket.bowlerCredited) bowler.wickets += 1;
      const out = batterLine(ball.wicket.playerOutId, ball.wicket.playerOut);
      out.status = 'out';
      out.dismissal = dismissalText(ball.wicket, ball.bowler);
      fow.push({
        wicket: wickets,
        runs,
        overs: oversFromBalls(legalBalls),
        playerId: ball.wicket.playerOutId,
        player: ball.wicket.playerOut,
      });
      partnershipRuns = 0;
      partnershipBalls = 0;
    }
    if (ball.events.includes('INNINGS_END') || ball.events.includes('MATCH_END')) complete = true;
  }

  for (const b of batters.values()) b.strikeRate = strikeRate(b.runs, b.balls);
  for (const b of bowlers.values()) {
    b.overs = oversFromBalls(b.legalBalls);
    b.economy = economy(b.runs, b.legalBalls);
  }

  // the engine tells us exactly who is at the crease after the last ball (incl. a new batter on 0*)
  if (last?.crease && !complete) {
    batterLine(last.crease.strikerId, last.crease.striker).onStrike = true;
    batterLine(last.crease.nonStrikerId, last.crease.nonStriker);
  }

  const batting = [...batters.values()].sort((a, b) => a.order - b.order);
  const seen = new Set(batting.map((b) => b.id));
  for (const p of lineup) {
    if (!seen.has(p.id)) {
      batting.push({
        id: p.id,
        name: p.name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        status: 'yet to bat',
        onStrike: false,
        dismissal: null,
        order: 99,
      });
    }
  }

  const maxBalls = OVERS_PER_INNINGS * BALLS_PER_OVER;
  const chasing = innings === 2 && target != null;
  const requiredRuns = chasing ? Math.max(0, target! - runs) : null;
  const ballsLeft = chasing ? Math.max(0, maxBalls - legalBalls) : null;

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: oversFromBalls(legalBalls),
    runRate: runRate(runs, legalBalls),
    target: chasing ? target : null,
    requiredRuns,
    ballsLeft,
    requiredRate: chasing && ballsLeft! > 0 ? runRate(requiredRuns!, ballsLeft!) : null,
    extras,
    fours,
    sixes,
    dots,
    batting,
    bowling: [...bowlers.values()],
    fallOfWickets: fow,
    overRuns: Array.from({ length: overRuns.length }, (_, i) => overRuns[i] ?? 0),
    partnership: {
      runs: partnershipRuns,
      balls: partnershipBalls,
      batterIds: last?.crease ? [last.crease.strikerId, last.crease.nonStrikerId] : [],
    },
    complete,
    currentBowlerId: last && !last.events.includes('OVER_END') ? last.bowlerId : null,
    lastBallLabel: last?.label ?? null,
  };
}

export interface GameMeta {
  game: number;
  team1: Team; // batting first
  team2: Team;
  venue: string;
  result: string | null;
  status: 'live' | 'complete';
}

export interface GameCard {
  game: number;
  venue: string;
  status: 'live' | 'complete';
  result: string | null;
  innings: InningsCard[];
}

export function buildGameCard(meta: GameMeta, balls: Ball[]): GameCard {
  const own = balls.filter((b) => b.game === meta.game);
  const first = buildInningsCard(own, 1, meta.team1.code, meta.team2.code, meta.team1.players);
  const cards: InningsCard[] = [first];
  if (own.some((b) => b.innings === 2) || first.complete) {
    cards.push(buildInningsCard(own, 2, meta.team2.code, meta.team1.code, meta.team2.players, first.runs + 1));
  }
  return { game: meta.game, venue: meta.venue, status: meta.status, result: meta.result, innings: cards };
}

/** Plain-English ball outcome, e.g. "FOUR", "1 run", "WICKET", "2 wides". */
export function outcomeText(b: Pick<Ball, 'runsBat' | 'extras' | 'extraType' | 'wicket'>): string {
  if (b.wicket) return 'WICKET';
  if (b.extraType === 'wide') return b.extras === 1 ? 'wide' : `${b.extras} wides`;
  if (b.extraType === 'noball') return b.runsBat ? `no-ball + ${b.runsBat}` : 'no-ball';
  if (b.extraType === 'bye') return `${b.extras} bye${b.extras > 1 ? 's' : ''}`;
  if (b.extraType === 'legbye') return `${b.extras} leg bye${b.extras > 1 ? 's' : ''}`;
  if (b.runsBat === 4) return 'FOUR';
  if (b.runsBat === 6) return 'SIX';
  if (b.runsBat === 0) return 'dot ball';
  return `${b.runsBat} run${b.runsBat > 1 ? 's' : ''}`;
}

/** Short chip text for "this over" strips: ".", "1", "4", "6", "W", "1wd", "nb". */
export function ballChip(b: Pick<Ball, 'runsBat' | 'extras' | 'extraType' | 'wicket'>): string {
  if (b.wicket) return 'W';
  if (b.extraType === 'wide') return b.extras > 1 ? `${b.extras}wd` : 'wd';
  if (b.extraType === 'noball') return b.runsBat ? `${b.runsBat}nb` : 'nb';
  if (b.extraType === 'bye') return `${b.extras}b`;
  if (b.extraType === 'legbye') return `${b.extras}lb`;
  return b.runsBat === 0 ? '•' : String(b.runsBat);
}
