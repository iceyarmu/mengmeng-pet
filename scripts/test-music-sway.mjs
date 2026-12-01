import assert from 'node:assert/strict';
import test from 'node:test';
import { MusicSwayDriver } from '../src/musicSway.ts';

const beat = { beat: true, loudness: 0.8, bass: 0.9 };
const locked = { ...beat, periodMs: 500, confidence: 1 };

for (const fps of [30, 60, 120]) {
  for (const [label, events, next] of [
    ['early unclocked beat', [[0, beat]], [200, beat]],
    ['regaining tempo after a missed beat', [[0, locked], [500, locked]], [1500, locked]],
    ['accent during tempo acquisition', [[0, beat], [200, locked]], [250, { ...locked, accentOnly: true }]],
  ]) {
    test(`${label} preserves the pose at the event at ${fps} FPS`, () => {
      const live = new MusicSwayDriver();
      const uninterrupted = new MusicSwayDriver();
      const [changeAt, change] = next;
      const tick = 1000 / fps;
      let eventIndex = 0;
      for (let frame = 0; frame < Math.round(changeAt / tick); frame++) {
        const now = frame * tick;
        while (eventIndex < events.length && events[eventIndex][0] <= now + 1e-6) {
          const [at, sample] = events[eventIndex++];
          live.setSample(sample, at);
          uninterrupted.setSample(sample, at);
        }
        live.step(1 / fps, now, 1);
        uninterrupted.step(1 / fps, now, 1);
      }
      live.setSample(change, changeAt);
      const actual = live.step(1 / fps, changeAt, 1);
      const expected = uninterrupted.step(1 / fps, changeAt, 1);
      assert.ok(Math.abs(actual.yaw - expected.yaw) < 1e-8);
      assert.ok(Math.abs(actual.nod - expected.nod) < 1e-8);

      // The new beat still drives the head once the transition completes.
      let difference = 0;
      for (let frame = 1; frame <= fps / 4; frame++) {
        const now = changeAt + frame * tick;
        const a = live.step(1 / fps, now, 1);
        const b = uninterrupted.step(1 / fps, now, 1);
        difference = Math.max(difference, Math.abs(a.yaw - b.yaw), Math.abs(a.nod - b.nod));
      }
      assert.ok(difference > 0.001);
    });
  }
}
