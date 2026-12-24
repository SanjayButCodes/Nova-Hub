export const MAX_BRIEFING_PREFERENCES = 400;

export const BRIEFING_PRESETS: readonly string[] = [
  'Short and motivational',
  'Focus on study and exams',
  'Remind me about health and water',
  'Practical, no fluff',
  'Friendly tone',
  'Prioritise deadlines',
];

export function clampBriefingPreferences(text: string): string {
  return text.slice(0, MAX_BRIEFING_PREFERENCES);
}

export function hasPhrase(text: string, phrase: string): boolean {
  return text.toLowerCase().includes(phrase.toLowerCase());
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** What the text becomes when a preset chip is toggled; unchanged when adding would pass the limit. */
export function togglePhrase(text: string, phrase: string): string {
  if (hasPhrase(text, phrase)) {
    const removed = text.replace(new RegExp(`${escapeRegExp(phrase)}[.,;]?\\s*`, 'i'), '');
    return removed.replace(/\s{2,}/g, ' ').trim();
  }
  const base = text.trim();
  const joined = base === '' ? `${phrase}.` : `${base}${/[.!?]$/.test(base) ? ' ' : '. '}${phrase}.`;
  return joined.length > MAX_BRIEFING_PREFERENCES ? text : joined;
}

/** True when adding the phrase would not fit (already added phrases can always be removed). */
export function phraseWouldOverflow(text: string, phrase: string): boolean {
  return !hasPhrase(text, phrase) && togglePhrase(text, phrase) === text;
}
