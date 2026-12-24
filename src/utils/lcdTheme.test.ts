import assert from 'node:assert/strict';
import test from 'node:test';
import { LCD_COLORS, LCD_GLASS_BACKGROUND, lcdDimFactor } from './lcdTheme';

test('the glass dims to half at 0% and stays full at 100%', () => {
  assert.equal(lcdDimFactor(100), 1);
  assert.equal(lcdDimFactor(0), 0.5);
  assert.equal(lcdDimFactor(50), 0.75);
});

test('out of range or broken brightness values are clamped', () => {
  assert.equal(lcdDimFactor(250), 1);
  assert.equal(lcdDimFactor(-20), 0.5);
  assert.equal(lcdDimFactor(Number.NaN), 1);
});

test('the screen is the classic green with dark pixels', () => {
  assert.match(LCD_COLORS.glass, /^#[0-9a-f]{6}$/);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(LCD_COLORS.glass.slice(i, i + 2), 16));
  assert.ok(g > r && g > b, 'green dominates');
  assert.ok(LCD_GLASS_BACKGROUND.includes(LCD_COLORS.glass));
  const pixel = parseInt(LCD_COLORS.pixel.slice(1, 3), 16);
  assert.ok(pixel < 0x40, 'dark glyphs on the light glass');
});
