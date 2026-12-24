import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Animator, bootSplashFrame, type AnimFrame } from './lcdAnim';
import type { LcdSnapshot } from './lcdCore';
import { defaultView, NOVA_FIRMWARE_VERSION, Ui, type Page, type UiMode, type UiView } from './lcdUi';

// Fidelity proof: firmware/nova/test/dump_frames.cpp runs the real C++ Ui + Animator through fixed scenarios and
// records every frame; this test feeds the same scenarios to the TypeScript port and expects identical rows,
// custom-character bitmaps and frame pacing. Regenerate the recording (never edit it by hand) from firmware/nova/test:
//   c++ -std=c++17 -I.. -I"$HOME/Study/Arduino/libraries/ArduinoJson/src" dump_frames.cpp ../nova_core.cpp ../nova_json.cpp ../nova_tone.cpp ../nova_ui.cpp ../nova_anim.cpp -o /tmp/dump_frames && /tmp/dump_frames fixtures/lcd_golden.json
const GOLDEN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../firmware/nova/test/fixtures/lcd_golden.json');

interface RecordedFrame {
  top: string;
  bottom: string;
  used: number;
  glyphs: Record<string, number[]>;
  busy: boolean;
  nextMs: number;
}

type Step =
  | { op: 'reset' | 'touch' | 'nextPage' | 'previousPage' | 'nextItem' | 'startBriefing'; t: number }
  | { op: 'gotoPage'; t: number; page: Page }
  | ({ op: 'view' } & Record<string, unknown>)
  | ({ op: 'frame'; t: number; ui: { top: string; bottom: string; mode: UiMode; page: Page; part: number; direction: number } } & RecordedFrame)
  | ({ op: 'bootSplash'; elapsed: number } & RecordedFrame);

interface Golden {
  firmwareVersion: string;
  snapshots: LcdSnapshot[];
  scenarios: { name: string; steps: Step[] }[];
}

const golden = JSON.parse(fs.readFileSync(GOLDEN, 'utf8')) as Golden;

function describe(frame: { top: string; bottom: string }): string {
  const show = (row: string) => row.replace(/[\u0001-\u0007]/g, (c) => `<${c.charCodeAt(0)}>`);
  return `[${show(frame.top)}] [${show(frame.bottom)}]`;
}

function compare(label: string, got: AnimFrame, want: RecordedFrame, problems: string[]): void {
  const mismatch: string[] = [];
  if (got.top !== want.top || got.bottom !== want.bottom) mismatch.push(`rows ${describe(got)} but the firmware drew ${describe(want)}`);
  if (got.used !== want.used) mismatch.push(`glyph slots in use ${got.used} vs ${want.used}`);
  for (let slot = 1; slot < 8; slot += 1) {
    if (!((want.used >> slot) & 1)) continue;
    const wantRows = want.glyphs[String(slot)];
    if (got.glyph[slot].rows.some((r, i) => r !== wantRows[i])) {
      mismatch.push(`glyph ${slot} ${got.glyph[slot].rows.join(',')} vs ${wantRows.join(',')}`);
    }
  }
  if (got.busy !== want.busy) mismatch.push(`busy ${got.busy} vs ${want.busy}`);
  if (got.nextMs !== want.nextMs) mismatch.push(`nextMs ${got.nextMs} vs ${want.nextMs}`);
  if (mismatch.length > 0) problems.push(`${label}: ${mismatch.join('; ')}`);
}

interface Result {
  frames: number;
  problems: string[];
}

function replay(scenario: Golden['scenarios'][number]): Result {
  const ui = new Ui();
  const anim = new Animator();
  let view: UiView = defaultView();
  const result: Result = { frames: 0, problems: [] };

  for (const step of scenario.steps) {
    switch (step.op) {
      case 'reset':
        ui.reset(step.t);
        anim.reset();
        break;
      case 'touch':
        ui.touch(step.t);
        break;
      case 'nextPage':
        ui.nextPage(step.t);
        break;
      case 'previousPage':
        ui.previousPage(step.t);
        break;
      case 'nextItem':
        ui.nextItem(step.t);
        break;
      case 'startBriefing':
        ui.startBriefing(step.t);
        break;
      case 'gotoPage':
        ui.gotoPage(step.page, step.t);
        break;
      case 'view': {
        const { op: _op, snapshot, ...changes } = step;
        void _op;
        view = { ...view, ...(changes as Partial<UiView>) };
        if (snapshot !== undefined) view.snapshot = (snapshot as number) < 0 ? null : golden.snapshots[snapshot as number];
        break;
      }
      case 'frame': {
        const label = `${scenario.name} @${step.t}`;
        const f = ui.render(view, step.t);
        const ours = { top: f.top, bottom: f.bottom, mode: f.mode, page: f.page, part: f.part, direction: f.direction };
        if (JSON.stringify(ours) !== JSON.stringify(step.ui)) {
          result.problems.push(`${label}: Ui frame ${JSON.stringify(ours)} vs ${JSON.stringify(step.ui)}`);
        }
        compare(label, anim.compose(f, view, step.t), step, result.problems);
        result.frames += 1;
        break;
      }
      case 'bootSplash':
        compare(`${scenario.name} splash ${step.elapsed}ms`, bootSplashFrame(anim, step.elapsed, NOVA_FIRMWARE_VERSION), step, result.problems);
        result.frames += 1;
        break;
    }
  }
  return result;
}

test('the recording was made by the firmware version this port is for', () => {
  assert.equal(golden.firmwareVersion, NOVA_FIRMWARE_VERSION);
});

test('the port draws the same frames as the real firmware', (t) => {
  let frames = 0;
  const problems: string[] = [];
  for (const scenario of golden.scenarios) {
    const result = replay(scenario);
    frames += result.frames;
    problems.push(...result.problems);
  }
  t.diagnostic(`${frames - problems.length} of ${frames} frames match in ${golden.scenarios.length} scenarios`);
  assert.ok(frames > 1000, `only ${frames} recorded frames`);
  assert.equal(problems.length, 0, `${problems.length} frames differ:\n${problems.slice(0, 15).join('\n')}`);
});

test('the recording covers the animations it is meant to prove', () => {
  const names = golden.scenarios.map((s) => s.name);
  const has = (part: string) => assert.ok(names.some((n) => n.includes(part)), `no scenario for ${part}`);
  for (const part of [
    'boot_splash', 'home_Clear sky day', 'home_Clear sky night', 'home_Light rain', 'home_Heavy snow', 'home_Dense fog', 'home_Thunderstorm',
    'home_Partly cloudy', 'home_Overcast', 'pages_slide_forward', 'pages_slide_back', 'item_wipe', 'notice_syncing', 'ringing_label', 'timer_page',
    'home_timer_focus_running', 'timer_finished_focus', 'timer_finished_break', 'hotspot_', 'bluetooth_', 'status_server', 'plane_', 'rotation_idle',
    'briefing_started', 'home_offline_marker',
  ]) {
    has(part);
  }

  const frames = golden.scenarios.flatMap((s) => s.steps).filter((s) => s.op === 'frame' || s.op === 'bootSplash') as (Step & RecordedFrame)[];
  const customChars = frames.filter((f) => f.used !== 0).length;
  assert.ok(customChars > 800, `only ${customChars} frames use custom characters`);
  assert.ok(frames.some((f) => f.busy), 'no busy frames');
  assert.ok(frames.some((f) => !f.busy), 'no calm frames');
  // Several custom characters at once (the busiest recorded frame uses five of the seven).
  const slots = frames.reduce((acc, f) => acc | f.used, 0);
  assert.equal(slots & 0x3e, 0x3e);
});
