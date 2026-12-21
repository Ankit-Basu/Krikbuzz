import { outcomeText, type Ball } from '../../../shared/cricket.js';
import { TEAMS } from '../sim/teams.js';
import { checkGrounded, factNumbers, mentionsUnknownPlayer } from './guardrails.js';
import { parseJsonObject, type Llm } from './llm.js';

const ALL_PLAYERS = TEAMS.flatMap((t) => t.players.map((p) => p.name));
/** Everything after the first name, so "Ryan du Toit" is "du Toit", not "Toit". */
const surname = (n: string) => {
  const parts = n.trim().split(/\s+/);
  return parts.length > 1 ? parts.slice(1).join(' ') : n;
};
/** "du Toit" starts a sentence as "Du Toit". */
const capitaliseStarts = (line: string) => line.replace(/(^|(?<!\.)[.!?]\s+)([a-z])/g, (_m, pre: string, ch: string) => pre + ch.toUpperCase());

/** Hype words that make a line read like generated filler; a line using them falls back to the template. */
const HYPE = /\b(wow|incredible|unbelievable|masterclass|sensational|electrifying|breathtaking|spectacular|jaw-dropping|stunning)\b/i;

/** The ONLY facts the commentator sees: this delivery and the score after it. */
export function ballFacts(b: Ball) {
  return {
    over: b.label,
    bowler: b.bowler,
    batter: b.batter,
    nonStriker: b.nonStriker,
    outcome: outcomeText(b),
    runsOffBat: b.runsBat,
    extras: b.extras,
    extraType: b.extraType,
    freeHit: b.freeHit,
    wicket: b.wicket ? { how: b.wicket.kind, out: b.wicket.playerOut, fielder: b.wicket.fielder } : null,
    scoreAfter: `${b.battingTeam} ${b.score.runs}/${b.score.wickets} (${b.score.overs} ov)`,
    target: b.score.target,
    needed: b.score.requiredRuns != null ? `${b.score.requiredRuns} off ${b.score.ballsLeft}` : null,
    events: b.events.filter((e) => e !== 'FREE_HIT'),
    result: b.result,
  };
}

const SYSTEM = `You are a TV cricket commentator calling ball by ball for Indian viewers.
Write exactly ONE line of live commentary (max 22 words) for the delivery in the JSON.
Rules:
- Use ONLY facts in the JSON. Never invent statistics, records, speeds, distances, history or player details.
- Any number you write must appear in the JSON. Prefer no numbers at all except the score.
- Mention only the batter, non-striker, bowler or fielder named in the JSON, by surname (everything after the first name, e.g. "du Toit").
- Roles matter: the bowler bowls, the batter bats (scores runs or gets out). Never say a batter bowled.
- Sound like a real broadcaster: plain, specific, varied. No hype words (wow, incredible, unbelievable, masterclass, sensational).
- Save excitement for wickets, fours and sixes; at most one exclamation mark. Dot balls and singles stay calm.
- No hashtags, emojis, quotes, em dashes or line breaks.`;

/** Deterministic, always-grounded fallback commentary (used when the LLM is off, slow or rate limited). */
export function templateCommentary(b: Ball): string {
  const bat = surname(b.batter);
  const bowl = surname(b.bowler);
  const pick = <T,>(arr: T[]) => arr[b.seq % arr.length]!;
  let line: string;
  if (b.wicket) {
    const w = b.wicket;
    const out = surname(w.playerOut);
    line =
      w.kind === 'bowled'
        ? pick([`Timber! ${bowl} knocks back the stumps and ${out} has to go.`, `Cleaned up! ${bowl} beats ${out} all ends up.`])
        : w.kind === 'caught'
          ? pick([`In the air... and taken by ${w.fielder ? surname(w.fielder) : 'the fielder'}! ${out} departs off ${bowl}.`, `${out} goes for it and holes out, ${w.fielder ? surname(w.fielder) : 'the fielder'} makes no mistake.`])
          : w.kind === 'lbw'
            ? pick([`Big appeal... and the finger goes up! ${out} trapped in front by ${bowl}.`, `Plumb! ${bowl} pins ${out} lbw.`])
            : w.kind === 'stumped'
              ? `Down the track and missed it, ${w.fielder ? surname(w.fielder) : 'the keeper'} whips the bails off: ${out} is stumped.`
              : `Mix-up in the middle and ${out} is run out by ${w.fielder ? surname(w.fielder) : 'a sharp throw'}!`;
  } else if (b.extraType === 'wide') {
    line = pick([`${bowl} strays down the leg side, called wide.`, `Too wide from ${bowl}, an extra to the total.`]);
  } else if (b.extraType === 'noball') {
    line = `No-ball from ${bowl}! ${b.runsBat ? `${bat} cashes in as well, ` : ''}free hit coming up.`;
  } else if (b.extraType === 'bye' || b.extraType === 'legbye') {
    line = `${b.extraType === 'bye' ? 'Byes' : 'Leg byes'} taken, ${b.extras} added to the total.`;
  } else if (b.runsBat === 6) {
    line = pick([`That is HUGE! ${bat} launches ${bowl} into the stands for SIX!`, `${bat} clears the ropes with ease, maximum!`, `Out of the park! ${bat} takes ${bowl} downtown.`]);
  } else if (b.runsBat === 4) {
    line = pick([`Cracking shot! ${bat} finds the gap and it races away for FOUR.`, `${bat} threads it through the field, four runs.`, `Short from ${bowl} and ${bat} pulls it to the fence!`]);
  } else if (b.runsBat === 0) {
    line = pick([`Dot ball, ${bowl} keeps it tight to ${bat}.`, `${bat} defends solidly back to ${bowl}.`, `Beaten! ${bowl} gets one past the outside edge.`]);
  } else {
    line = pick([`${bat} works it away for ${b.runsBat === 1 ? 'a single' : `${b.runsBat}`}.`, `Pushed into the gap, ${bat} picks up ${b.runsBat === 1 ? 'one' : b.runsBat}.`]);
  }
  if (b.events.includes('MATCH_END') && b.result) line += ` ${b.result}!`;
  else if (b.events.includes('INNINGS_END')) line += ` That ends the innings at ${b.score.runs}/${b.score.wickets}.`;
  return capitaliseStarts(line);
}

/** Validate a model line: single line, short, numbers grounded, no invented players. */
export function validateCommentary(text: string, b: Ball): string | null {
  const line = text
    .replace(/^["'\s]+|["'\s]+$/g, '')
    .split('\n')[0]!
    .replace(/\s*[\u2014\u2013]\s*/g, ', ') // em/en dashes read as generated text
    .trim();
  if (!line || line.length > 220 || HYPE.test(line)) return null;
  const facts = ballFacts(b);
  if (!checkGrounded(line, factNumbers(facts)).ok) return null;
  const named = [b.batter, b.bowler, b.nonStriker, b.wicket?.fielder, b.wicket?.playerOut].filter(Boolean) as string[];
  if (mentionsUnknownPlayer(line, named, ALL_PLAYERS)) return null;
  return line;
}

export async function aiCommentary(llm: Llm, b: Ball): Promise<string | null> {
  const raw = await llm.chat({
    purpose: 'commentary',
    model: 'fast',
    system: SYSTEM,
    user: JSON.stringify(ballFacts(b)),
    maxTokens: 60,
    temperature: 0.8,
    timeoutMs: 4000,
  });
  return validateCommentary(raw, b);
}

const BATCH_SYSTEM = `${SYSTEM}
You get a JSON array of the deliveries of ONE over. Return JSON only:
{"lines":[{"seq":<seq>,"text":"<one line>"}]} with exactly one line per delivery, in the same order.
Each line may only use the facts of its own delivery. Vary the wording between lines.`;

/**
 * One call upgrades a whole over (6x fewer requests than per-ball). Every returned line is validated
 * against ITS OWN ball's facts; lines that fail keep the grounded template text.
 */
export async function aiCommentaryBatch(llm: Llm, balls: Ball[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!balls.length) return out;
  const raw = await llm.chat({
    purpose: 'commentary',
    model: 'fast',
    system: BATCH_SYSTEM,
    user: JSON.stringify(balls.map((b) => ({ seq: b.seq, ...ballFacts(b) }))),
    maxTokens: 70 * balls.length,
    temperature: 0.8,
    json: true,
    timeoutMs: 12_000,
  });
  const parsed = parseJsonObject<{ lines?: { seq?: number; text?: string }[] }>(raw);
  for (const l of parsed?.lines ?? []) {
    const ball = balls.find((b) => b.seq === l.seq);
    if (!ball || typeof l.text !== 'string') continue;
    const ok = validateCommentary(l.text, ball);
    if (ok) out.set(ball.seq, ok);
  }
  return out;
}
