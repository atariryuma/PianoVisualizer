import { describe, expect, it } from 'vitest';
import { createQualityGovernor } from '../../src/render/quality-governor';

/** Feed `seconds` of frames produced by `dtAt(i)`. */
function run(
  g: ReturnType<typeof createQualityGovernor>,
  seconds: number,
  dtAt: (i: number) => number
): void {
  let t = 0;
  let i = 0;
  while (t < seconds * 1000) {
    const dt = dtAt(i++);
    g.record(dt);
    t += dt;
  }
}

/** An overloaded device: slow and irregular. */
const jittery = (i: number): number => 24 + ((i * 7) % 5) * 6;

describe('quality governor', () => {
  it('never leaves level 0 on a device that holds 60 fps', () => {
    const changes: number[] = [];
    const g = createQualityGovernor({ maxLevel: 3, onChange: (l) => changes.push(l) });
    run(g, 600, () => 16.7);
    expect(g.getLevel()).toBe(0);
    expect(changes).toEqual([]);
  });

  it('never leaves level 0 on a 120 Hz display', () => {
    const g = createQualityGovernor({ maxLevel: 3 });
    run(g, 120, () => 8.3);
    expect(g.getLevel()).toBe(0);
  });

  it('ignores isolated long frames (score load, GC, tab switch)', () => {
    const g = createQualityGovernor({ maxLevel: 3 });
    // One 200 ms hitch every second, and a multi-second pause now and then.
    run(g, 300, (i) => (i % 60 === 0 ? 200 : i % 1000 === 999 ? 4000 : 16.7));
    expect(g.getLevel()).toBe(0);
  });

  it('steps down one level after sustained missed frames, not before', () => {
    const g = createQualityGovernor({ maxLevel: 3 });
    run(g, 2, jittery);
    expect(g.getLevel()).toBe(0);
    run(g, 2.5, jittery);
    expect(g.getLevel()).toBe(1);
  });

  it('stops stepping down once the frame rate recovers', () => {
    const g = createQualityGovernor({ maxLevel: 3 });
    run(g, 5, jittery);
    expect(g.getLevel()).toBe(1);
    run(g, 20, () => 16.7);
    expect(g.getLevel()).toBe(1);
  });

  it('keeps stepping down while frames are still missed, and stops at the max', () => {
    const g = createQualityGovernor({ maxLevel: 3 });
    run(g, 120, jittery);
    expect(g.getLevel()).toBe(3);
    expect(g.isStoodDown()).toBe(false);
  });

  it('tries one step up after a long clean run, and latches when that fails', () => {
    const changes: number[] = [];
    const g = createQualityGovernor({ maxLevel: 3, onChange: (l) => changes.push(l) });
    run(g, 5, jittery); // → 1
    run(g, 40, () => 16.7); // long clean run → probe back to 0
    expect(g.getLevel()).toBe(0);
    run(g, 6, jittery); // the probe fails → back to 1
    expect(g.getLevel()).toBe(1);
    run(g, 300, () => 16.7); // never probes again
    expect(g.getLevel()).toBe(1);
    expect(changes).toEqual([1, 0, 1]);
  });

  it('keeps a step up that holds', () => {
    const g = createQualityGovernor({ maxLevel: 3 });
    run(g, 5, jittery);
    run(g, 400, () => 16.7);
    expect(g.getLevel()).toBe(0);
  });

  it('gives full quality back when the display is rate-capped at 30 fps', () => {
    // iOS Low Power Mode: metronomic 33 ms that no quality level can change.
    const g = createQualityGovernor({ maxLevel: 3 });
    run(g, 60, () => 33.3);
    expect(g.getLevel()).toBe(0);
    expect(g.isStoodDown()).toBe(true);
    run(g, 60, jittery);
    expect(g.getLevel()).toBe(0);
  });

  it('does not mistake a weak device that improved to a steady 30 fps for a cap', () => {
    const g = createQualityGovernor({ maxLevel: 3 });
    // 20 fps at full quality …
    run(g, 4.5, () => 50);
    expect(g.getLevel()).toBe(1);
    // … and a steady 30 fps once everything is shed: that is real progress.
    run(g, 60, () => 33.3);
    expect(g.getLevel()).toBe(3);
    expect(g.isStoodDown()).toBe(false);
  });

  it('starts at a remembered level, clamped to the range', () => {
    expect(createQualityGovernor({ maxLevel: 3, initialLevel: 2 }).getLevel()).toBe(2);
    expect(createQualityGovernor({ maxLevel: 3, initialLevel: 9 }).getLevel()).toBe(3);
    expect(createQualityGovernor({ maxLevel: 3, initialLevel: -1 }).getLevel()).toBe(0);
  });
});
