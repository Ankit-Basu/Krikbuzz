/**
 * Grounding guardrails. The rule: an AI answer may only contain numbers that exist in the
 * facts we gave it. We extract every number the model wrote (digits AND number words) and
 * reject the answer if any of them cannot be found in the fact sheet.
 */

const WORD_NUMBERS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  hundred: 100, century: 100, once: 1, twice: 2, thrice: 3, single: 1, double: 2, triple: 3,
};

// cricket words that look like numbers but are outcomes, not stats ("a four", "hit a six")
const OUTCOME_WORDS = /\b(?:a|another|the|for|huge|big|massive|glorious|cracking|first|second|third|consecutive|back-to-back|maximum|crunching|lovely|cracking|majestic|stunning|towering|flat|clean|one-bounce|edged|lofted)\s+(?:four|six)(?:es)?\b/gi;

export function normaliseNumber(n: number | string): string {
  const v = typeof n === 'number' ? n : Number(String(n).replace(/,/g, ''));
  if (!Number.isFinite(v)) return String(n);
  return String(Math.round(v * 100) / 100);
}

/** Numbers mentioned in free text, normalised ("8.50" → "8.5", "1,200" → "1200", "twelve" → "12"). */
export function extractNumbers(text: string, opts: { includeWords?: boolean } = {}): string[] {
  const out: string[] = [];
  const cleaned = text.replace(OUTCOME_WORDS, ' ');
  for (const m of cleaned.matchAll(/(?<![\w.])\d{1,3}(?:,\d{3})+(?:\.\d+)?|(?<![\w.])\d+(?:\.\d+)?/g)) {
    out.push(normaliseNumber(m[0]));
  }
  if (opts.includeWords !== false) {
    for (const m of cleaned.toLowerCase().matchAll(/\b[a-z]+\b/g)) {
      const w = WORD_NUMBERS[m[0]];
      // "one" is usually a pronoun ("gets one past the edge"), not a statistic
      if (w != null && !['one', 'single', 'double', 'triple', 'once'].includes(m[0])) out.push(String(w));
    }
  }
  return out;
}

/** Every number that appears anywhere in a facts object (deep), plus derived formats like "14.3" overs. */
export function factNumbers(facts: unknown): Set<string> {
  const set = new Set<string>();
  const walk = (v: unknown) => {
    if (v == null) return;
    if (typeof v === 'number') set.add(normaliseNumber(v));
    else if (typeof v === 'string') for (const n of extractNumbers(v, { includeWords: false })) set.add(n);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === 'object') Object.values(v as Record<string, unknown>).forEach(walk);
  };
  walk(facts);
  return set;
}

export interface GroundingCheck {
  ok: boolean;
  unsupported: string[];
}

/** Reject any number in `answer` that is not in `allowed` (question numbers / milestones may be allowed too). */
export function checkGrounded(answer: string, allowed: Set<string>, extraAllowed: Iterable<string> = []): GroundingCheck {
  const ok = new Set([...allowed, ...extraAllowed]);
  const unsupported = [...new Set(extractNumbers(answer))].filter((n) => !ok.has(n));
  return { ok: unsupported.length === 0, unsupported };
}

/** Names the model may mention: anything else that matches a known player is an invention. */
export function mentionsUnknownPlayer(text: string, allowedNames: string[], allPlayers: string[]): boolean {
  const lower = text.toLowerCase();
  const allowed = new Set(allowedNames.flatMap((n) => [n.toLowerCase(), ...n.toLowerCase().split(' ')]));
  for (const p of allPlayers) {
    const full = p.toLowerCase();
    const surname = full.split(' ').slice(-1)[0]!;
    if (allowed.has(full) || allowed.has(surname)) continue;
    if (lower.includes(full) || new RegExp(`\\b${surname.replace(/[^a-z]/g, '')}\\b`).test(lower)) return true;
  }
  return false;
}
