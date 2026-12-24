import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPaletteItems, extractTime, parseQuickText, type PaletteContext } from './quickAdd';

const ctx: PaletteContext = {
  canAddTask: true,
  taskBlockedReason: 'Connect Google first.',
  focusRunning: false,
  isDesktop: true,
};

test('extractTime understands 12-hour, 24-hour and spoken times', () => {
  assert.equal(extractTime('6:30pm')?.time, '18:30');
  assert.equal(extractTime('6.30 PM')?.time, '18:30');
  assert.equal(extractTime('18:45')?.time, '18:45');
  assert.equal(extractTime('7am')?.time, '07:00');
  assert.equal(extractTime('12am')?.time, '00:00');
  assert.equal(extractTime('12 pm')?.time, '12:00');
  assert.equal(extractTime('noon')?.time, '12:00');
  assert.equal(extractTime('midnight')?.time, '00:00');
});

test('extractTime rejects impossible times', () => {
  assert.equal(extractTime('25:00'), null);
  assert.equal(extractTime('13pm'), null);
  assert.equal(extractTime('0am'), null);
  assert.equal(extractTime('9:75'), null);
});

test('bare digits are only a time when asked for', () => {
  assert.equal(extractTime('630'), null);
  assert.equal(extractTime('630', true)?.time, '06:30');
  assert.equal(extractTime('1830', true)?.time, '18:30');
  assert.equal(extractTime('2575', true), null);
});

test('extractTime removes the time and the word before it from the rest', () => {
  assert.deepEqual(extractTime('gym at 6:30am please'), {
    time: '06:30',
    rest: 'gym please',
    at: 7,
  });
  assert.equal(extractTime('stretch'), null);
});

test('parseQuickText reads the intent word, the time and the label', () => {
  assert.deepEqual(parseQuickText('alarm 6:30am gym'), {
    intent: 'alarm',
    text: 'gym',
    time: '06:30',
    timeFirst: true,
  });
  assert.deepEqual(parseQuickText('task: buy milk at 5pm'), {
    intent: 'task',
    text: 'buy milk at 5pm',
    time: null,
    timeFirst: false,
  });
  assert.equal(parseQuickText('habit  Stretch ').intent, 'habit');
  assert.equal(parseQuickText('habit  Stretch ').text, 'Stretch');
  assert.equal(parseQuickText('wake 0615').time, '06:15');
});

test('a word that only starts like an intent word is plain text', () => {
  assert.equal(parseQuickText('tasks').intent, null);
  assert.equal(parseQuickText('a quick note').intent, null);
  assert.equal(parseQuickText('').intent, null);
});

test('plain text offers task and habit; a leading time offers the alarm first', () => {
  const plain = buildPaletteItems('buy milk', ctx);
  assert.deepEqual(
    plain.map((i) => i.id),
    ['add-task', 'add-habit'],
  );

  const timed = buildPaletteItems('7am gym', ctx);
  assert.equal(timed[0].id, 'add-alarm');
  assert.deepEqual(timed[0].action, { type: 'add-alarm', time: '07:00', label: 'gym' });

  const mid = buildPaletteItems('call mum at 5pm', ctx);
  assert.deepEqual(
    mid.map((i) => i.id),
    ['add-task', 'add-alarm', 'add-habit'],
  );
});

test('an intent word shows exactly one add item and no commands', () => {
  const items = buildPaletteItems('task buy milk', ctx);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].action, { type: 'add-task', title: 'buy milk' });

  assert.equal(buildPaletteItems('alarm gym', ctx).length, 0);
  assert.equal(buildPaletteItems('alarm 6pm', ctx)[0].id, 'add-alarm');
});

test('adding a task is disabled with a reason when Google is not linked', () => {
  const items = buildPaletteItems('task buy milk', { ...ctx, canAddTask: false });
  assert.equal(items[0].disabledReason, 'Connect Google first.');
  assert.equal(buildPaletteItems('habit x', ctx)[0].disabledReason, undefined);
});

test('an empty query lists commands; matching commands come before a task of the same name', () => {
  const all = buildPaletteItems('', ctx);
  assert.ok(all.every((i) => i.group !== 'Add'));
  assert.ok(all.some((i) => i.id === 'go-overview'));

  const tasks = buildPaletteItems('tasks', ctx);
  assert.equal(tasks[0].id, 'go-tasks');
  assert.ok(tasks.some((i) => i.id === 'add-task'));
});

test('the focus command reflects the timer and the first tab is called Today on phones', () => {
  assert.equal(buildPaletteItems('focus', ctx)[0].action.type, 'toggle-focus');
  assert.match(buildPaletteItems('focus', { ...ctx, focusRunning: true })[0].label, /^Pause/);

  const phone = buildPaletteItems('', { ...ctx, isDesktop: false });
  assert.equal(phone.find((i) => i.id === 'go-overview')?.label, 'Today');
  assert.equal(phone.some((i) => i.id === 'go-schedule'), false);
});
