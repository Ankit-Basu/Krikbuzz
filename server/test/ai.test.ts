import { describe, expect, it } from 'vitest';
import type { Ball } from '../../shared/cricket.js';
import { answerByRules, answerQuestion } from '../src/ai/ask.js';
import { templateCommentary, validateCommentary } from '../src/ai/commentary.js';
import { buildFacts } from '../src/ai/facts.js';
import { checkGrounded, extractNumbers, factNumbers } from '../src/ai/guardrails.js';
import type { Llm } from '../src/ai/llm.js';
import { ruleModerate } from '../src/ai/moderation.js';
import { deterministicSummary, rolesRight, summariseInnings } from '../src/ai/summary.js';
import { GameEngine } from '../src/sim/engine.js';
import { createRng } from '../src/sim/rng.js';
import { fixtureFor } from '../src/sim/teams.js';

function midGame(balls = 160) {
  const rng = createRng(3);
  const fx = fixtureFor(1, true);
  const e = new GameEngine('demo', 1, fx.team1, fx.team2, fx.venue);
  const out: Ball[] = [];
  for (let i = 1; i <= balls && !e.complete; i++) out.push(e.apply(e.nextDelivery(rng), { seq: i, ts: new Date().toISOString() }));
  const { facts } = buildFacts('Demo', { game: 1, team1: fx.team1, team2: fx.team2, venue: fx.venue, result: null, status: 'live' }, out);
  return { facts, balls: out };
}

/** Fake LLM that returns a canned reply, to test the guardrails around it. */
const fakeLlm = (reply: string): Llm => ({
  available: true,
  provider: 'fake',
  chat: async () => reply,
  canSpend: () => true,
  stats: () => ({ calls: 0, failures: 0, rateLimited: 0, circuitOpenUntil: 0 }),
});

describe('number guardrail', () => {
  it('extracts digits and number words, ignoring "a four" / "a six" outcomes', () => {
    expect(extractNumbers('Mehta has 54 off 31, run rate 8.50 and twelve fours')).toEqual(['54', '31', '8.5', '12']);
    expect(extractNumbers('What a shot, that is a six!')).toEqual([]);
  });
  it('rejects an answer containing a number that is not in the facts', () => {
    const allowed = factNumbers({ runs: 120, overs: '14.3', topScorer: { runs: 54 } });
    expect(checkGrounded('The score is 120 after 14.3 overs', allowed).ok).toBe(true);
    const bad = checkGrounded('He scored 61 runs', allowed);
    expect(bad.ok).toBe(false);
    expect(bad.unsupported).toEqual(['61']);
  });
});

describe('Ask the match', () => {
  it('answers "who is the top scorer?" exactly from stored data', () => {
    const { facts } = midGame();
    const r = answerByRules('who is the top scorer?', facts)!;
    const top = facts.leaders.topScorer!;
    expect(r.source).toBe('rules');
    expect(r.answer).toContain(top.name);
    expect(r.answer).toContain(String(top.runs));
    expect(checkGrounded(r.answer, factNumbers(facts)).ok).toBe(true);
  });
  it('answers score, run rate and chase questions with grounded numbers', () => {
    const { facts } = midGame(200);
    for (const q of ["what's the score", 'what is the run rate?', 'how many sixes have been hit?', 'who is bowling', 'how many runs are needed to win?']) {
      const r = answerByRules(q, facts);
      expect(r, q).not.toBeNull();
      expect(checkGrounded(r!.answer, factNumbers(facts)).ok, `${q} → ${r!.answer}`).toBe(true);
    }
  });
  it('refuses predictions and questions outside the match data', async () => {
    const { facts } = midGame();
    for (const q of ['who will win?', "what is Mehta's career average?", 'will it rain today?']) {
      const r = await answerQuestion(q, facts, fakeLlm('{"answerable":true,"answer":"Definitely MUM"}'));
      expect(r.source, q).toBe('refusal');
    }
  });
  it('refuses unknown questions when there is no LLM', async () => {
    const { facts } = midGame();
    const r = await answerQuestion('what colour are the sight screens?', facts, {
      ...fakeLlm(''),
      available: false,
      canSpend: () => false,
    });
    expect(r.source).toBe('refusal');
  });
  it('blocks an LLM answer that invents a number', async () => {
    const { facts } = midGame();
    const r = await answerQuestion('describe the fielding effort', facts, fakeLlm('{"answerable":true,"answer":"They saved 987654 runs in the field."}'));
    expect(r.source).toBe('refusal');
    expect(r.answer).toMatch(/couldn't verify/);
  });
  it('passes a grounded LLM answer through', async () => {
    const { facts } = midGame();
    const runs = facts.current!.runs;
    const r = await answerQuestion('describe the innings so far', facts, fakeLlm(`{"answerable":true,"answer":"A steady innings, ${runs} on the board."}`));
    expect(r.source).toBe('llm');
  });
});

describe('commentary', () => {
  it('template commentary is always one grounded line', () => {
    const { balls } = midGame(240);
    for (const b of balls) {
      const line = templateCommentary(b);
      expect(line).not.toMatch(/\n/);
      expect(validateCommentary(line, b), line).toBe(line);
    }
  });
  it('rejects model commentary with invented stats or players', () => {
    const { balls } = midGame(30);
    const b = balls.find((x) => x.runsBat === 4) ?? balls[0]!;
    expect(validateCommentary('What a shot, that is his 37th boundary of the season!', b)).toBeNull();
    expect(validateCommentary('Varun Chakra would have loved bowling that one.', { ...b, bowler: 'Jasraj Gill' })).toBeNull();
  });
  it('keeps multi-word surnames whole and capitalises them at the start of a sentence', () => {
    const { balls } = midGame(60);
    const b = { ...balls.find((x) => !x.wicket && !x.extraType && x.runsBat === 4)!, batter: 'Ryan du Toit' };
    const line = templateCommentary(b);
    expect(line).toMatch(/\b[Dd]u Toit\b/);
    expect(line).not.toMatch(/(^|[^u] )Toit\b/);
  });
  it('cleans up generated-sounding model lines', () => {
    const { balls } = midGame(30);
    const b = balls[0]!;
    const bowler = b.bowler.split(' ').slice(1).join(' ');
    expect(validateCommentary(`Tidy from ${bowler} \u2014 nothing doing there.`, b)).toBe(`Tidy from ${bowler}, nothing doing there.`);
    expect(validateCommentary(`Incredible stuff from ${bowler}.`, b)).toBeNull();
  });
});

describe('innings summary', () => {
  const inn = { innings: 1, bowlingTeam: 'Chennai Cyclones' };
  it('rejects a summary that mixes up who batted and who bowled', () => {
    // the first two are from a real model reply: every number in it was right
    expect(rolesRight("Andre Lewis' unbeaten 29 anchoring the chase.", inn)).toBe(false);
    expect(rolesRight("Ashwin Pillai's 1/7 helped restrict Chennai Cyclones.", inn)).toBe(false);
    expect(rolesRight('Chennai Cyclones posted 142/6.', inn)).toBe(false);
    expect(rolesRight('Chennai Cyclones were restricted to 142/6.', inn)).toBe(false);
    expect(rolesRight('Ashwin Pillai took 1/7 as Chennai Cyclones held Kolkata Comets to 142/6.', inn)).toBe(true);
    expect(rolesRight('Chennai Cyclones chased it down with 9 balls left.', { innings: 2, bowlingTeam: 'Kolkata Comets' })).toBe(true);
  });
  it('falls back to the computed summary when the model gets it wrong', async () => {
    const { facts } = midGame(240);
    const first = facts.innings[0]!;
    const s = await summariseInnings(fakeLlm(JSON.stringify({ summary: `${first.battingTeam} made ${first.runs} in the chase.` })), facts, 1, 'demo');
    expect(s.source).toBe('template');
    expect(s.summary).toContain(`${first.battingTeam} finished on ${first.runs}`);
  });
  it('never mentions a boundary count of zero', () => {
    const { facts } = midGame(240);
    const batting = facts.innings[0]!.batting.map((b) => ({ ...b, sixes: 0 }));
    const text = JSON.stringify(deterministicSummary(facts, { ...facts.innings[0]!, batting }).highlights);
    expect(text).not.toMatch(/\b0 (six|four)/);
  });
});

describe('chat moderation (rules layer)', () => {
  it.each(['you are an idiot', 'you are an idiotWhat a chase', 'f*ck you', 'F U C K this', 'teri maa ki... chutiya', 'bhenchod umpire', 'I will kill you', 'kys loser', 'check www.spam.com'])(
    'blocks %s',
    (t) => expect(ruleModerate(t).allowed).toBe(false),
  );
  it.each(['What a shot!', 'That was a stupid shot honestly', 'Pakistan and India both play tonight', 'SIXXXX!!! Mehta you beauty', 'useless bowling in the death overs'])(
    'allows %s',
    (t) => expect(ruleModerate(t).allowed).toBe(true),
  );
});
