import test from 'node:test';
import assert from 'node:assert/strict';
import { CELL_H, CELL_W, glyphColumns, lcdGhostPath, lcdLitPath, LCD_VIEW } from './lcdFont';
import { buildLcdSnapshot, buildLcdView, type LcdPreviewInput } from './lcdPreview';
import { IDLE_POMODORO as idlePomodoro, previewInput } from './lcdTestData';
import { Ui } from './lcdUi';
import type { PomodoroState } from '../types/hub';

/** The rows the firmware Ui shows on this page of a Nova that was fed `input`, after `presses` of button A. */
function pageRows(input: LcdPreviewInput, presses = 0, items = 0): [string, string] {
  const snapshot = buildLcdSnapshot(input);
  const view = buildLcdView(input, snapshot);
  const ui = new Ui();
  ui.reset(0);
  for (let i = 0; i < presses; i += 1) ui.nextPage(0);
  for (let i = 0; i < items; i += 1) ui.nextItem(0);
  const frame = ui.render(view, 0);
  return [frame.top, frame.bottom];
}

test('the sync data for the Nova is built like the server does', () => {
  const snap = buildLcdSnapshot(previewInput());
  assert.equal(snap.googleLinked, true);
  assert.deepEqual(
    snap.events.map((e) => [e.startMin, e.endMin, e.title, e.allDay]),
    [
      [540, 570, 'Morning Standup', false],
      [660, 705, 'Design Review', false],
      [810, 900, 'Deep Work Block with a long name', false],
    ].filter((e) => e[0] !== 540),
  );
  assert.deepEqual([snap.tasksOpen, snap.topTasks], [1, ['Review project notes']]);
  assert.deepEqual([snap.habitsDone, snap.habitsTotal, snap.habitsTodo], [1, 2, ['Stretch']]);
  assert.deepEqual(snap.alarms.map((a) => [a.label, a.hour, a.minute, a.enabled]), [
    ['Wake up', 7, 30, true],
    ['Off', 6, 0, false],
  ]);
  assert.equal(snap.weather.tempC, 20);
  assert.equal(snap.weather.feelsLikeC, 20);
  assert.deepEqual([snap.weather.hasFeelsLike, snap.weather.hasRain, snap.weather.rainPct], [true, true, 30]);
  assert.ok(snap.briefing.length > 20);
});

test('weather numbers are rounded away from zero and clamped like nova_json.cpp', () => {
  const cold = buildLcdSnapshot(
    previewInput({
      weather: { tempC: -0.5, highC: 1234, lowC: -150, condition: 'Snow', location: '', windKmh: -3, precipChancePct: 150 },
    }),
  );
  assert.deepEqual(
    [cold.weather.tempC, cold.weather.highC, cold.weather.lowC, cold.weather.windKmh, cold.weather.rainPct],
    [-1, 99, -99, 0, 100],
  );
  assert.equal(cold.weather.hasFeelsLike, false);
  assert.equal(buildLcdSnapshot(previewInput({ weather: null })).weather.valid, false);
});

test('Home, Schedule and the Status pages say what the firmware would say', () => {
  assert.deepEqual(pageRows(previewInput()), ['10:15 20C PCLDY', '11:00 Design Rev']);
  assert.deepEqual(pageRows(previewInput(), 1), ['11:00-11:45  1/2', 'Design Review']);
  assert.deepEqual(pageRows(previewInput(), 2), ['20C FEELS 20C', 'Partly cloudy - Kolkata'.slice(0, 16)]);
  assert.deepEqual(pageRows(previewInput(), 3), ['TASKS: 1 OPEN', '1 Review project'.slice(0, 16)]);
  assert.deepEqual(pageRows(previewInput(), 6), ['NEXT ALARM', '07:30 Wake up']);
  assert.deepEqual(pageRows(previewInput(), 8), ['WIFI HomeNet', 'CONNECTED']);
  assert.deepEqual(pageRows(previewInput(), 8, 1), ['SERVER OK', 'SYNC 42S AGO']);
});

test('a timer in progress shows on Home', () => {
  const running: PomodoroState = { ...idlePomodoro, isRunning: true, secondsRemaining: 754 };
  assert.equal(pageRows(previewInput({ pomodoro: running }))[1], 'FOCUS 12:34');
  const view = buildLcdView(previewInput({ pomodoro: running }), buildLcdSnapshot(previewInput()));
  assert.deepEqual([view.pomodoroRunning, view.pomodoroInProgress, view.pomodoroRemaining, view.pomodoroTotal], [true, true, 754, 1500]);
  const idle = buildLcdView(previewInput(), buildLcdSnapshot(previewInput()));
  assert.equal(idle.pomodoroInProgress, false);
});

test('a Nova the server lost marks short top rows with "!", one nobody has heard from does not', () => {
  const lost = previewInput({ deviceOffline: true, serverOk: false });
  assert.equal(pageRows(lost)[0], '10:15 20C PCLDY!');
  assert.equal(pageRows(lost, 3)[0], 'TASKS: 1 OPEN  !');
  const never = previewInput({ deviceOffline: false, serverOk: false, lastSeenAt: null });
  assert.equal(pageRows(never)[0], '10:15 20C PCLDY');
  assert.equal(pageRows(never, 8, 1)[0], 'NO SERVER');
});
// The standup is over at 10:15, so the server does not send it.
    [
      [660, 705, 'Design Review', false],
      [810, 900, 'Deep Work Block with a long name', false],
    ]

test('lcdLitPath draws the lit pixels of characters and of custom characters', () => {
  const lit = (ch: string) => glyphColumns(ch).reduce((n, col) => n + col.toString(2).replace(/0/g, '').length, 0);
  const pixels = (d: string) => (d.match(/M/g) ?? []).length;
  assert.equal(pixels(lcdLitPath([''])), 0);
  assert.equal(pixels(lcdLitPath([' '])), 0);
  assert.equal(pixels(lcdLitPath(['A'])), lit('A'));
  assert.equal(pixels(lcdLitPath(['AB', 'C'])), lit('A') + lit('B') + lit('C'));
  // The second row starts one cell height lower, the second column one cell width to the right.
  const first = /^M([\d.]+) ([\d.]+)/.exec(lcdLitPath(['', 'I']));
  assert.ok(Number(first?.[2]) >= 3 + CELL_H);
  const secondCol = /^M([\d.]+)/.exec(lcdLitPath([' I']));
  assert.ok(Number(secondCol?.[1]) >= 3 + CELL_W);

  const bell = { rows: [0x04, 0x0e, 0x0e, 0x0e, 0x1f, 0x00, 0x04, 0x00] };
  const glyphs = [bell, bell];
  assert.equal(pixels(lcdLitPath(['\u0001'], glyphs)), 1 + 3 + 3 + 3 + 5 + 1);
  assert.equal(pixels(lcdLitPath(['\u0007'], glyphs)), 0); // no picture for that code
  // The eighth pixel row is drawn too (the Bluetooth rune uses it).
  const eight = { rows: [0, 0, 0, 0, 0, 0, 0, 0x1f] };
  assert.equal(pixels(lcdLitPath(['\u0001'], [eight, eight])), 5);
});

test('unknown characters draw as a question mark and the ghost grid covers every pixel', () => {
  assert.deepEqual(glyphColumns('é'), glyphColumns('?'));
  assert.equal((lcdGhostPath().match(/M/g) ?? []).length, 16 * 2 * 5 * 8);
  assert.equal(lcdGhostPath(), lcdGhostPath());
  assert.ok(LCD_VIEW.width > 16 * CELL_W - 1);
  assert.ok(LCD_VIEW.height >= 2 * CELL_H);
});
