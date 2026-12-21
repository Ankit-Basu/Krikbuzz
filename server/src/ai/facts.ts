import { buildGameCard, outcomeText, type Ball, type GameCard, type GameMeta, type InningsCard } from '../../../shared/cricket.js';

/**
 * The fact sheet: everything "Ask the match" (and the innings summary) is allowed to know,
 * computed from stored balls. The LLM never sees anything else.
 */
export interface MatchFacts {
  match: {
    title: string;
    game: number;
    venue: string;
    status: 'live' | 'complete';
    result: string | null;
    teams: { code: string; name: string }[];
    battingFirst: string;
  };
  current: {
    innings: number;
    battingTeam: string;
    bowlingTeam: string;
    score: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    target: number | null;
    requiredRuns: number | null;
    ballsLeft: number | null;
    requiredRate: number | null;
    striker: string | null;
    nonStriker: string | null;
    bowler: string | null;
  } | null;
  innings: InningsFacts[];
  leaders: {
    topScorer: { name: string; team: string; runs: number; balls: number; fours: number; sixes: number } | null;
    bestBowler: { name: string; team: string; wickets: number; runs: number; overs: string } | null;
    mostSixes: { name: string; team: string; sixes: number } | null;
    mostFours: { name: string; team: string; fours: number } | null;
    biggestOver: { innings: number; over: number; overLabel: string; runs: number; team: string } | null;
  };
  lastBalls: { over: string; bowler: string; batter: string; outcome: string }[];
}

export interface InningsFacts {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  target: number | null;
  extras: InningsCard['extras'];
  fours: number;
  sixes: number;
  dots: number;
  complete: boolean;
  batting: { name: string; runs: number; balls: number; fours: number; sixes: number; strikeRate: number; status: string; dismissal: string | null }[];
  bowling: { name: string; overs: string; maidens: number; runs: number; wickets: number; economy: number; dots: number; wides: number; noBalls: number }[];
  fallOfWickets: { wicket: number; score: string; overs: string; player: string }[];
  partnership: { runs: number; balls: number };
  runsPerOver: { over: number; runs: number }[];
}

export function buildFacts(title: string, meta: GameMeta, balls: Ball[]): { facts: MatchFacts; card: GameCard } {
  const card = buildGameCard(meta, balls);
  const own = balls.filter((b) => b.game === meta.game);
  const last = own[own.length - 1] ?? null;
  const live = card.innings.find((i) => !i.complete) ?? null;
  const teamName = (code: string) => (code === meta.team1.code ? meta.team1.name : meta.team2.name);

  const innings: InningsFacts[] = card.innings.map((c) => ({
    innings: c.innings,
    battingTeam: teamName(c.battingTeam),
    bowlingTeam: teamName(c.bowlingTeam),
    runs: c.runs,
    wickets: c.wickets,
    overs: c.overs,
    runRate: c.runRate,
    target: c.target,
    extras: c.extras,
    fours: c.fours,
    sixes: c.sixes,
    dots: c.dots,
    complete: c.complete,
    batting: c.batting.map((b) => ({
      name: b.name,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: b.strikeRate,
      status: b.status === 'batting' ? (b.onStrike ? 'batting (on strike)' : 'batting') : b.status,
      dismissal: b.dismissal,
    })),
    bowling: c.bowling.map((b) => ({
      name: b.name,
      overs: b.overs,
      maidens: b.maidens,
      runs: b.runs,
      wickets: b.wickets,
      economy: b.economy,
      dots: b.dots,
      wides: b.wides,
      noBalls: b.noBalls,
    })),
    fallOfWickets: c.fallOfWickets.map((f) => ({ wicket: f.wicket, score: `${f.runs}/${f.wicket}`, overs: f.overs, player: f.player })),
    partnership: { runs: c.partnership.runs, balls: c.partnership.balls },
    runsPerOver: c.overRuns.map((runs, over) => ({ over: over + 1, runs })),
  }));

  // leaders across the whole game
  const allBat = card.innings.flatMap((c) => c.batting.filter((b) => b.status !== 'yet to bat').map((b) => ({ ...b, team: teamName(c.battingTeam) })));
  const allBowl = card.innings.flatMap((c) => c.bowling.map((b) => ({ ...b, team: teamName(c.bowlingTeam) })));
  const top = [...allBat].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const best = [...allBowl].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const six = [...allBat].sort((a, b) => b.sixes - a.sixes)[0];
  const four = [...allBat].sort((a, b) => b.fours - a.fours)[0];
  let biggest: MatchFacts['leaders']['biggestOver'] = null;
  for (const c of card.innings) {
    c.overRuns.forEach((runs, over) => {
      if (!biggest || runs > biggest.runs) biggest = { innings: c.innings, over: over + 1, overLabel: `over ${over + 1}`, runs, team: teamName(c.battingTeam) };
    });
  }

  const facts: MatchFacts = {
    match: {
      title,
      game: meta.game,
      venue: meta.venue,
      status: meta.status,
      result: meta.result,
      teams: [
        { code: meta.team1.code, name: meta.team1.name },
        { code: meta.team2.code, name: meta.team2.name },
      ],
      battingFirst: meta.team1.name,
    },
    current:
      live && last
        ? {
            innings: live.innings,
            battingTeam: teamName(live.battingTeam),
            bowlingTeam: teamName(live.bowlingTeam),
            score: `${live.runs}/${live.wickets}`,
            runs: live.runs,
            wickets: live.wickets,
            overs: live.overs,
            runRate: live.runRate,
            target: live.target,
            requiredRuns: live.requiredRuns,
            ballsLeft: live.ballsLeft,
            requiredRate: live.requiredRate,
            striker: last.crease?.striker ?? null,
            nonStriker: last.crease?.nonStriker ?? null,
            bowler: last.events.includes('OVER_END') || last.innings !== live.innings ? null : last.bowler,
          }
        : null,
    innings,
    leaders: {
      topScorer: top && top.balls > 0 ? { name: top.name, team: top.team, runs: top.runs, balls: top.balls, fours: top.fours, sixes: top.sixes } : null,
      bestBowler: best && best.legalBalls > 0 ? { name: best.name, team: best.team, wickets: best.wickets, runs: best.runs, overs: best.overs } : null,
      mostSixes: six && six.sixes > 0 ? { name: six.name, team: six.team, sixes: six.sixes } : null,
      mostFours: four && four.fours > 0 ? { name: four.name, team: four.team, fours: four.fours } : null,
      biggestOver: biggest,
    },
    lastBalls: own.slice(-6).map((b) => ({ over: b.label, bowler: b.bowler, batter: b.batter, outcome: outcomeText(b) })),
  };
  return { facts, card };
}
