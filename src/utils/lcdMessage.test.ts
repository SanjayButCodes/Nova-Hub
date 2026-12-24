import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLcdMessage,
  formatLcdDuration,
  isLcdMessageEmpty,
  lcdMessageRows,
  LCD_MESSAGE_DEFAULT_SECONDS,
  LCD_MESSAGE_PRESETS,
  LCD_MESSAGE_SECONDS,
  sanitizeLcdInput,
} from './lcdMessage';

test('typing keeps printable ASCII and counts at most 16 characters', () => {
  assert.equal(sanitizeLcdInput('Time to focus!'), 'Time to focus!');
  assert.equal(sanitizeLcdInput('x'.repeat(40)), 'x'.repeat(16));
  assert.equal(sanitizeLcdInput('Sixteen chars ab and more'), 'Sixteen chars ab');
});

test('accents and typographic marks become plain ASCII', () => {
  assert.equal(sanitizeLcdInput('Café crème'), 'Cafe creme');
  assert.equal(sanitizeLcdInput('Müller & Søn'), 'Muller & Son');
  assert.equal(sanitizeLcdInput('Straße'), 'Strasse');
  assert.equal(sanitizeLcdInput('“Hi” – it’s me…'), '"Hi" - it\'s me..');
  assert.equal(sanitizeLcdInput('ＡＢＣ'), 'ABC');
});

test('anything the display cannot draw disappears', () => {
  assert.equal(sanitizeLcdInput('Go 🚀 now 日本'), 'Go now ');
  assert.equal(sanitizeLcdInput('a\tb\nc'), 'a b c');
  assert.equal(sanitizeLcdInput('a\u0000b\u0007c'), 'abc');
  // The two characters many 1602 modules draw wrongly are swapped like the firmware does.
  assert.equal(sanitizeLcdInput('a\\b ~ c'), 'a/b - c');
});

test('spaces: one at a time, none at the start, one may stay at the end while typing', () => {
  assert.equal(sanitizeLcdInput('   hello    world '), 'hello world ');
  assert.equal(sanitizeLcdInput('hello '), 'hello ');
  assert.equal(sanitizeLcdInput('   '), '');
});

test('notices are left-aligned like the firmware and 16 characters wide', () => {
  const rows = lcdMessageRows('Water break', 'Drink up');
  assert.equal(rows.top, 'Water break     ');
  assert.equal(rows.bottom, 'Drink up        ');
  const empty = lcdMessageRows('Hi', '');
  assert.equal(empty.bottom, ' '.repeat(16));
});

test('the dots of a notice that ends in "..." are all shown in the settled picture', () => {
  assert.equal(lcdMessageRows('SYNCING...', '').top, 'SYNCING...      ');
  assert.equal(lcdMessageRows('', 'Back soon...').bottom, 'Back soon...    ');
});

test('an empty message cannot be sent, one row is enough', () => {
  assert.equal(isLcdMessageEmpty('', ''), true);
  assert.equal(isLcdMessageEmpty('  ', '\t'), true);
  assert.equal(isLcdMessageEmpty('', 'x'), false);
  assert.equal(isLcdMessageEmpty('日本', ''), true);
});

test('the message to send is cleaned and the duration comes from the list', () => {
  assert.deepEqual(buildLcdMessage('  Café  time ', 'Go 🚀', 15), { top: 'Cafe time', bottom: 'Go', seconds: 15 });
  assert.equal(buildLcdMessage('a', 'b', 7).seconds, LCD_MESSAGE_DEFAULT_SECONDS);
  assert.equal(buildLcdMessage('a', 'b', Number.NaN).seconds, LCD_MESSAGE_DEFAULT_SECONDS);
  assert.deepEqual([...LCD_MESSAGE_SECONDS], [3, 5, 8, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]);
  assert.ok(LCD_MESSAGE_SECONDS.includes(LCD_MESSAGE_DEFAULT_SECONDS as 8));
  for (const s of LCD_MESSAGE_SECONDS) assert.equal(buildLcdMessage('a', 'b', s).seconds, s);
  assert.equal(buildLcdMessage('a', 'b', 90).seconds, LCD_MESSAGE_DEFAULT_SECONDS);
});

test('durations read as seconds, minutes or hours', () => {
  assert.equal(formatLcdDuration(3), '3 seconds');
  assert.equal(formatLcdDuration(30), '30 seconds');
  assert.equal(formatLcdDuration(60), '1 minute');
  assert.equal(formatLcdDuration(120), '2 minutes');
  assert.equal(formatLcdDuration(900), '15 minutes');
  assert.equal(formatLcdDuration(1800), '30 minutes');
  assert.equal(formatLcdDuration(3600), '1 hour');
  assert.equal(formatLcdDuration(7200), '2 hours');
  assert.equal(formatLcdDuration(90), '90 seconds');
  assert.equal(formatLcdDuration(1), '1 second');
});

test('the presets fit on the display as they are', () => {
  assert.deepEqual(
    LCD_MESSAGE_PRESETS.map((p) => p.label),
    ['Time to focus!', 'Water break', 'Meeting soon', 'Good night'],
  );
  for (const preset of LCD_MESSAGE_PRESETS) {
    assert.equal(sanitizeLcdInput(preset.top), preset.top);
    assert.ok(preset.top.length <= 16 && preset.bottom.length <= 16);
  }
});
