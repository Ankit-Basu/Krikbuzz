import type { InningsFacts, MatchFacts } from './facts.js';
import { checkGrounded, factNumbers } from './guardrails.js';
import { parseJsonObject, type Llm } from './llm.js';

export interface InningsSummary {
  matchId: string;
  game: number;
  innings: number;
  headline: string;
  summary: string;
  highlights: { title: string; detail: string }[];
  source: 'ai' | 'template';
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "6 fours and 2 sixes", "1 six", or "no boundaries": never "0 sixes". */
const boundaries = (fours: number, sixes: number) =>
  [fours && count(fours, 'four', 'fours'), sixes && count(sixes, 'six', 'sixes')].filter(Boolean).join(' and ') || 'no boundaries';

/** Three data-derived highlights: best batter, best bowler, and the turning-point over. */
export function deterministicSummary(f: MatchFacts, inn: InningsFacts): Omit<InningsSummary, 'matchId' | 'game' | 'source' | 'innings'> {
  const batters = inn.batting.filter((b) => b.balls > 0).sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const bowlers = [...inn.bowling].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
  const overs = [...inn.runsPerOver].sort((a, b) => b.runs - a.runs);
  const topBat = batters[0];
  const topBowl = bowlers[0];
  const bigOver = overs[0];
  const highlights: InningsSummary['highlights'] = [];
  if (topBat) {
    highlights.push({
      title: `${topBat.name} leads the way`,
      detail: `${topBat.runs} off ${count(topBat.balls, 'ball', 'balls')} with ${boundaries(topBat.fours, topBat.sixes)} (SR ${topBat.strikeRate}).`,
    });
  }
  if (topBowl) {
    highlights.push({
      title: `${topBowl.name} with the ball`,
      detail: `${topBowl.wickets}/${topBowl.runs} in ${topBowl.overs} overs, economy ${topBowl.economy}.`,
    });
  }
  if (bigOver) {
    highlights.push({
      title: `Over ${bigOver.over} swung it`,
      detail: `${inn.battingTeam} took ${bigOver.runs} runs from the ${bigOver.over}${['th', 'st', 'nd', 'rd'][bigOver.over % 10 < 4 && (bigOver.over < 11 || bigOver.over > 13) ? bigOver.over % 10 : 0]} over.`,
    });
  }
  while (highlights.length < 3) {
    highlights.push({ title: 'Boundaries', detail: `${boundaries(inn.fours, inn.sixes)} in the innings, ${count(inn.extras.total, 'extra', 'extras')} conceded.` });
  }
  const headline = `${inn.battingTeam} ${inn.runs}/${inn.wickets} (${inn.overs} ov)`;
  let summary = `${inn.battingTeam} finished on ${inn.runs}/${inn.wickets} in ${inn.overs} overs at a run rate of ${inn.runRate.toFixed(2)}.`;
  if (inn.innings === 1) summary += ` ${inn.bowlingTeam} need ${inn.runs + 1} to win.`;
  else if (f.match.result) summary += ` ${f.match.result}.`;
  return { headline, summary, highlights: highlights.slice(0, 3) };
}

const SYSTEM = `You write a short innings report for cricket fans using ONLY the JSON facts.
Return JSON: {"summary": string (2 sentences, max 45 words)}.
Every number you write must appear in the facts. No invented stats, no predictions, no other players.
"batted" is the team whose innings this is. "bowled" is the other side: its bowlers held back "batted", never their own team.
Extras are given away by "bowled" and added to the score of "batted".
If "firstInnings" is true nobody is chasing yet, so do not use the word chase.
Write like a calm TV commentator: plain verbs, no "powered by", "anchoring" or "stunning".`;

/**
 * Correct numbers can still tell the wrong story, so check who did what: the bowling side can't have made
 * the runs or been restricted, and there is no chase in the first innings.
 */
export function rolesRight(text: string, inn: Pick<InningsFacts, 'innings' | 'bowlingTeam'>): boolean {
  if (inn.innings === 1 && /\bchas(e|es|ed|ing)\b/i.test(text)) return false;
  const bowled = inn.bowlingTeam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const heldBack = 'restrict|limit|contain|stifl|curb|dismiss|bowl(?:ed)? out|held|hold|kept|keep';
  const heldOwnTeam = new RegExp(`\\b(?:${heldBack})\\w*\\b[^.]{0,40}\\b${bowled}`, 'i');
  const batted = new RegExp(`\\b${bowled}\\s+(?:were\\s+(?:${heldBack})|posted|scored|made|reached|finished|put up|piled)`, 'i');
  return !heldOwnTeam.test(text) && !batted.test(text);
}

export async function summariseInnings(llm: Llm, f: MatchFacts, inningsNo: number, matchId: string): Promise<InningsSummary> {
  const inn = f.innings.find((i) => i.innings === inningsNo)!;
  const base = deterministicSummary(f, inn);
  const out: InningsSummary = { matchId, game: f.match.game, innings: inningsNo, ...base, source: 'template' };
  if (!llm.canSpend('commentary', 'smart')) return out;
  try {
    const facts = { batted: inn.battingTeam, bowled: inn.bowlingTeam, firstInnings: inn.innings === 1, innings: inn, result: f.match.result, highlights: base.highlights };
    const raw = await llm.chat({
      purpose: 'commentary', // leaves the reserved requests for Ask
      model: 'smart',
      system: SYSTEM,
      user: JSON.stringify(facts),
      maxTokens: 160,
      temperature: 0.5,
      json: true,
      timeoutMs: 8000,
    });
    const parsed = parseJsonObject<{ summary?: string }>(raw);
    const text = parsed?.summary?.replace(/\s+/g, ' ').trim();
    if (text && text.length < 400 && checkGrounded(text, factNumbers(facts)).ok && rolesRight(text, inn)) return { ...out, summary: text, source: 'ai' };
  } catch {
    /* fall back to the deterministic summary */
  }
  return out;
}
