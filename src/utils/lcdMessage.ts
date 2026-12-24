// What someone types for the Nova's screen, and how the firmware's notice lays it out (see Ui::render in nova_ui.cpp:
// notices are left-aligned, nothing is centred; the top row is cut to 16 characters).
import { Animator, type AnimFrame } from './lcdAnim';
import { cleanText, LCD_WIDTH } from './lcdCore';
import { defaultView, Ui } from './lcdUi';

export const LCD_MESSAGE_MAX = LCD_WIDTH;
/** How long the message can stay on the screen. */
export const LCD_MESSAGE_SECONDS = [3, 5, 8, 15, 30, 60, 120, 300, 600, 900, 1800, 3600] as const;
export const LCD_MESSAGE_DEFAULT_SECONDS = 8;

/** "30 seconds", "1 minute", "2 minutes", "1 hour". */
export function formatLcdDuration(seconds: number): string {
  const unit = (n: number, name: string) => `${n} ${name}${n === 1 ? '' : 's'}`;
  if (seconds >= 3600 && seconds % 3600 === 0) return unit(seconds / 3600, 'hour');
  if (seconds >= 60 && seconds % 60 === 0) return unit(seconds / 60, 'minute');
  return unit(seconds, 'second');
}

export interface LcdMessagePreset {
  label: string;
  top: string;
  bottom: string;
}

export const LCD_MESSAGE_PRESETS: readonly LcdMessagePreset[] = [
  { label: 'Time to focus!', top: 'Time to focus!', bottom: '' },
  { label: 'Water break', top: 'Water break', bottom: '' },
  { label: 'Meeting soon', top: 'Meeting soon', bottom: '' },
  { label: 'Good night', top: 'Good night', bottom: '' },
];

const REPLACEMENTS: Record<string, string> = {
  '\u00df': 'ss',
  '\u00e6': 'ae',
  '\u00c6': 'AE',
  '\u0153': 'oe',
  '\u0152': 'OE',
  '\u00f8': 'o',
  '\u00d8': 'O',
  '\u0111': 'd',
  '\u0110': 'D',
  '\u0142': 'l',
  '\u0141': 'L',
  '\u00fe': 'th',
  '\u2018': "'",
  '\u2019': "'",
  '\u201a': "'",
  '\u201c': '"',
  '\u201d': '"',
  '\u201e': '"',
  '\u2013': '-',
  '\u2014': '-',
  '\u2212': '-',
  '\u2026': '...',
  '\u20ac': 'EUR',
  '\u00a3': 'GBP',
  '\u00d7': 'x',
  '\u2022': '*',
  '\u00b7': '.',
};

/**
 * Printable ASCII for a 16 character row. Accents are dropped (é becomes e), typographic quotes and dashes become the plain
 * ones, anything else the display cannot draw disappears. Single spaces only; a space at the end stays so words can be typed.
 */
export function sanitizeLcdInput(text: string): string {
  let out = '';
  for (const ch of text.normalize('NFKD')) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x300 && code <= 0x36f) continue; // the accent of an NFKD letter
    let piece = REPLACEMENTS[ch] ?? ch;
    if (piece === '\\') piece = '/'; // many 1602 modules draw a backslash as a yen sign
    else if (piece === '~') piece = '-';
    for (const c of piece) {
      const u = c.charCodeAt(0);
      if (c === '\t' || c === '\n' || c === '\r' || u === 0xa0) out += ' ';
      else if (c.length === 1 && u >= 0x20 && u <= 0x7e) out += c;
    }
  }
  return out.replace(/^ +/, '').replace(/ {2,}/g, ' ').slice(0, LCD_MESSAGE_MAX);
}

export interface LcdMessageRows {
  top: string;
  bottom: string;
  /** Pictures for the custom characters in the rows (the animated dots of "..." are not custom, so usually unused). */
  frame: AnimFrame;
}

/** The two rows exactly as the Nova's firmware settles them for a notice (16 characters each). */
export function lcdMessageRows(top: string, bottom: string): LcdMessageRows {
  const view = { ...defaultView(), mode: 'notice' as const, noticeTop: top, noticeBottom: bottom };
  const ui = new Ui();
  ui.reset(0);
  const uiFrame = ui.render(view, 0);
  // 1050 ms in, the three dots of a text that ends in "..." have all appeared.
  const frame = new Animator().compose(uiFrame, view, 1050);
  return { top: frame.top, bottom: frame.bottom, frame };
}

export function isLcdMessageEmpty(top: string, bottom: string): boolean {
  return cleanText(top) === '' && cleanText(bottom) === '';
}

export interface LcdMessage {
  top: string;
  bottom: string;
  seconds: number;
}

/** The message to send: both rows cleaned and cut to 16, and a duration from the allowed list. */
export function buildLcdMessage(top: string, bottom: string, seconds: number): LcdMessage {
  const allowed: readonly number[] = LCD_MESSAGE_SECONDS;
  return {
    top: cleanText(sanitizeLcdInput(top)).slice(0, LCD_MESSAGE_MAX),
    bottom: cleanText(sanitizeLcdInput(bottom)).slice(0, LCD_MESSAGE_MAX),
    seconds: allowed.includes(seconds) ? seconds : LCD_MESSAGE_DEFAULT_SECONDS,
  };
}
