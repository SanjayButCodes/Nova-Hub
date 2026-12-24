import assert from 'node:assert/strict';
import test from 'node:test';
import { ALARM_PREVIEW_MS, LcdEngine, liveFromInput, type LcdOutput } from './lcdEngine';
import { previewInput } from './lcdTestData';

function engine(animated = true, overrides: Parameters<typeof previewInput>[0] = {}): LcdEngine {
  const e = new LcdEngine(animated);
  e.setLive(liveFromInput(previewInput(overrides)));
  return e;
}

/** What the component does: move the clock on a little, draw, repeat. */
function run(e: LcdEngine, ms: number, stepMs = 100): LcdOutput {
  let out = e.render();
  for (let t = 0; t < ms; t += stepMs) {
    e.advance(stepMs);
    out = e.render();
  }
  return out;
}

const text = (row: string) => row.replace(/[\u0001-\u0007]/g, ' ');

test('the preview starts on Home and rotates its pages like a Nova nobody touches', () => {
  const e = engine();
  const first = e.render();
  assert.equal(first.page, 'home');
  assert.equal(text(first.frame.top).trimEnd(), '10:15 20C PCLDY');
  assert.equal(run(e, 6800).page, 'home');
  assert.equal(run(e, 400).page, 'schedule');
  assert.equal(text(run(e, 500).frame.top), '11:00-11:45  1/2');
});

test('a button press stops the rotation for a while, like on the Nova', () => {
  const e = engine();
  e.render();
  e.nextPage();
  assert.equal(run(e, 1000).page, 'schedule');
  assert.equal(run(e, 18000).page, 'schedule');
  assert.equal(run(e, 1500).page, 'weather');
  e.previousPage();
  assert.equal(e.render().page, 'schedule');
});

test('the Next item button steps through the items of a page', () => {
  const e = engine();
  e.render();
  e.nextPage();
  assert.equal(run(e, 900).fullBottom, 'Design Review');
  e.nextItem();
  const out = run(e, 400);
  assert.equal(out.fullBottom, 'Deep Work Block with a long name');
  assert.equal(text(out.frame.top), '13:30-15:00  2/2');
});

test('holding the pointer over the preview keeps the page', () => {
  const e = engine();
  e.hold(true);
  assert.equal(run(e, 30000).page, 'home');
  e.hold(false);
  assert.equal(run(e, 21000).page, 'schedule');
});

test('a data update keeps the page and refreshes the text', () => {
  const e = engine();
  e.render();
  e.nextPage();
  run(e, 1000);
  e.setLive(liveFromInput(previewInput({ googleLinked: false })));
  const out = run(e, 100);
  assert.equal(out.page, 'schedule');
  assert.equal(text(out.frame.bottom).trimEnd(), 'LINK GOOGLE');
});

test('the boot scene plays the splash and then starts over on Home', () => {
  const e = engine();
  e.replayBoot();
  const start = e.render();
  assert.equal(start.preview, 'boot');
  assert.equal(start.frame.busy, true);
  assert.equal(text(start.frame.top).trim(), '');
  const flown = run(e, 1500);
  assert.equal(flown.preview, 'boot');
  assert.equal(text(flown.frame.top).trim(), 'NOVA HUB');
  assert.equal(flown.frame.bottom.trim(), 'v1.0');
  const after = run(e, 400);
  assert.equal(after.preview, null);
  assert.equal(after.page, 'home');
});

test('the alarm preview rings with swinging bells, then stops by itself or on request', () => {
  const e = engine();
  e.toggleAlarmPreview();
  const out = run(e, 700);
  assert.equal(out.preview, 'alarm');
  assert.equal(text(out.frame.top).slice(3, 13), ' WAKE UP! ');
  assert.notEqual(out.frame.top[0], '*');
  assert.ok(out.frame.top.charCodeAt(0) >= 1 && out.frame.top.charCodeAt(0) <= 7, 'a bell picture in the first cell');
  assert.equal(out.frame.bottom.trim(), 'Wake up');
  assert.equal(run(e, ALARM_PREVIEW_MS).preview, null);

  e.toggleAlarmPreview();
  assert.equal(e.render().preview, 'alarm');
  e.toggleAlarmPreview();
  assert.equal(e.render().preview, null);
});

test('an alarm that really rings shows the same screen without being a preview', () => {
  const e = engine(true, { ringingLabel: 'Work' });
  const out = run(e, 800);
  assert.equal(out.preview, null);
  assert.equal(out.label, 'Alarm ringing');
  assert.equal(text(out.frame.top).slice(3, 13), ' WAKE UP! ');
  assert.equal(out.frame.bottom.trim(), 'Work');
});

test('the finished-timer preview celebrates for a few seconds', () => {
  const e = engine();
  e.previewTimerFinished();
  const out = run(e, 600);
  assert.equal(out.preview, 'timer');
  assert.equal(out.frame.top.slice(2, 13), 'FOCUS DONE!');
  assert.equal(out.frame.bottom.slice(2, 14), 'TAKE A BREAK');
  assert.equal(run(e, 2600).preview, null);

  const breakDone = engine(true, { pomodoro: { ...previewInput().pomodoro, phase: 'break', secondsRemaining: 300 } });
  breakDone.previewTimerFinished();
  const second = run(breakDone, 600);
  assert.equal(second.frame.top.slice(2, 13), 'BREAK DONE!');
  assert.equal(second.frame.bottom.slice(1, 14), 'BACK TO FOCUS');
});

test('with animations off the screen is still: no transitions, no rotation, still preview scenes', () => {
  const e = engine(false);
  const first = e.render();
  assert.equal(first.frame.busy, false);
  e.nextPage();
  const page = e.render();
  assert.equal(page.page, 'schedule');
  assert.equal(page.frame.busy, false);
  assert.equal(text(page.frame.top), '11:00-11:45  1/2');
  assert.equal(run(e, 60000, 2000).page, 'schedule');

  e.previewTimerFinished();
  const timer = e.render();
  assert.equal(timer.preview, 'timer');
  assert.equal(timer.frame.top.slice(2, 13), 'FOCUS DONE!');
  e.endPreview();
  assert.equal(e.render().preview, null);

  e.replayBoot();
  const boot = e.render();
  assert.equal(boot.frame.bottom.trim(), 'v1.0');
  assert.equal(text(boot.frame.top).trim(), 'NOVA HUB');
  e.endPreview();
  assert.equal(e.render().page, 'home');
});

test('a button press while paused shows the new page at once', () => {
  const e = engine();
  e.render();
  e.setPaused(true);
  e.nextPage();
  const out = e.render();
  assert.equal(text(out.frame.top), '11:00-11:45  1/2');
});
