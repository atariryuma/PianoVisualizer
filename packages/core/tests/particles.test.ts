import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  project3D,
  Particle,
  drawStar,
  drawFlower,
  getNoteColor,
  spawnBurst,
  spawnStream,
  FOCAL_LENGTH,
  NEAR_CLIPPING,
  type SpawnOptions,
} from '../src/render/particles';
import { makeCanvasStub } from './_fixtures/canvas-stub';

const SCREEN = { screenW: 800, screenH: 600 };

const SPAWN: SpawnOptions = {
  screenW: 800,
  screenH: 600,
  themeColors: ['#aaa', '#bbb', '#ccc'],
  flow: 30,
  maxParticles: 100,
};

// =====================================================================
// project3D
// =====================================================================

describe('project3D', () => {
  it('returns null for points behind the camera (z < NEAR_CLIPPING)', () => {
    expect(project3D(0, 0, NEAR_CLIPPING - 1, 10, SCREEN)).toBeNull();
  });

  it('z=0 yields scale=1 (full size, projected at center)', () => {
    const p = project3D(0, 0, 0, 10, SCREEN)!;
    expect(p.scale).toBe(1);
    expect(p.size).toBe(10);
    expect(p.x).toBe(400); // screen center
    expect(p.y).toBe(300);
  });

  it('positive z shrinks size and pulls toward center', () => {
    const at0 = project3D(100, 50, 0, 10, SCREEN)!;
    const farther = project3D(100, 50, 800, 10, SCREEN)!;
    expect(farther.scale).toBeLessThan(at0.scale);
    expect(farther.size).toBeLessThan(at0.size);
    // x at 100 logical → 400+100*scale on screen → smaller scale = closer to 400
    expect(Math.abs(farther.x - 400)).toBeLessThan(Math.abs(at0.x - 400));
  });

  it('negative z (between NEAR_CLIPPING and 0) yields scale > 1', () => {
    const p = project3D(0, 0, -50, 10, SCREEN)!;
    expect(p.scale).toBeGreaterThan(1);
    expect(p.size).toBeGreaterThan(10);
  });

  it('respects custom focal length and near clipping', () => {
    const tight = project3D(0, 0, -200, 10, { ...SCREEN, nearClipping: -100 });
    expect(tight).toBeNull(); // stricter clipping rejects it
    const loose = project3D(0, 0, -200, 10, { ...SCREEN, nearClipping: -300 });
    expect(loose).not.toBeNull();
  });

  it('FOCAL_LENGTH = 800 is the documented default', () => {
    expect(FOCAL_LENGTH).toBe(800);
  });
});

// =====================================================================
// Particle physics
// =====================================================================

describe('Particle.update', () => {
  it('advances position by velocity', () => {
    const p = new Particle(0, 0, 0, '#fff', 10, 1, 2, 3, 100, 'circle');
    p.update();
    expect(p.x).toBeCloseTo(1, 5);
    // gravity bumps vy by 0.15 BEFORE drag is applied, so y advances by 2 only this frame
    expect(p.y).toBeCloseTo(2, 5);
    expect(p.z).toBeCloseTo(3, 5);
  });

  it('applies gravity to non-star non-note particles', () => {
    const circle = new Particle(0, 0, 0, '#fff', 10, 0, 0, 0, 100, 'circle');
    const initialVy = circle.vy;
    circle.update();
    // gravity adds 0.15 then drag (0.99) is applied
    expect(circle.vy).toBeCloseTo((initialVy + 0.15) * 0.99, 5);
  });

  it('does NOT apply gravity to stars or notes', () => {
    const star = new Particle(0, 0, 0, '#fff', 10, 0, 0, 0, 100, 'star');
    star.update();
    expect(star.vy).toBeCloseTo(0, 5); // 0 * 0.99 = 0
    const note = new Particle(0, 0, 0, '#fff', 10, 0, 0, 0, 100, 'note');
    note.update();
    expect(note.vy).toBeCloseTo(0, 5);
  });

  it('decrements life by 1 each tick', () => {
    const p = new Particle(0, 0, 0, '#fff', 10, 0, 0, 0, 100, 'circle');
    p.update();
    expect(p.life).toBe(99);
    expect(p.maxLife).toBe(100); // unchanged
  });

  it('applies drag (0.99) to all 3 velocity components', () => {
    const p = new Particle(0, 0, 0, '#fff', 10, 10, 10, 10, 100, 'star');
    p.update();
    expect(p.vx).toBeCloseTo(9.9, 5);
    expect(p.vy).toBeCloseTo(9.9, 5);
    expect(p.vz).toBeCloseTo(9.9, 5);
  });

  it('rotates angle by spin', () => {
    const p = new Particle(0, 0, 0, '#fff', 10, 0, 0, 0, 100, 'circle');
    p.spin = 0.1;
    const initialAngle = p.angle;
    p.update();
    expect(p.angle).toBeCloseTo(initialAngle + 0.1, 5);
  });
});

// ─── dtNorm 正規化（リフレッシュレート非依存の物理） ────────────────

describe('Particle.update — dtNorm', () => {
  function makePair(): [Particle, Particle] {
    const a = new Particle(1, 2, 3, '#fff', 10, 4, 5, 6, 100, 'circle');
    const b = new Particle(1, 2, 3, '#fff', 10, 4, 5, 6, 100, 'circle');
    b.angle = a.angle;
    b.spin = a.spin;
    return [a, b];
  }

  it('update(1) は引数なし update() と完全同値（60fps 従来挙動の固定）', () => {
    const [a, b] = makePair();
    a.update();
    b.update(1);
    expect(b.x).toBe(a.x);
    expect(b.y).toBe(a.y);
    expect(b.z).toBe(a.z);
    expect(b.vx).toBe(a.vx);
    expect(b.vy).toBe(a.vy);
    expect(b.vz).toBe(a.vz);
    expect(b.life).toBe(a.life);
    expect(b.angle).toBe(a.angle);
  });

  it('update(2) は位置・重力・寿命・回転を2倍、摩擦は 1-(1-0.99)*2=0.98', () => {
    const p = new Particle(0, 0, 0, '#fff', 10, 10, 0, 10, 100, 'circle');
    p.spin = 0.1;
    const angle0 = p.angle;
    p.update(2);
    expect(p.x).toBeCloseTo(20, 5); // 10 * 2
    expect(p.z).toBeCloseTo(20, 5);
    // 重力 0.15*2 が先、そのあと摩擦 0.98
    expect(p.vy).toBeCloseTo(0.3 * 0.98, 5);
    expect(p.vx).toBeCloseTo(10 * 0.98, 5);
    expect(p.life).toBeCloseTo(98, 5);
    expect(p.angle).toBeCloseTo(angle0 + 0.2, 5);
  });

  it('update(0.5)（120Hz 相当）は半分だけ進む', () => {
    const p = new Particle(0, 0, 0, '#fff', 10, 10, 0, 0, 100, 'star');
    p.update(0.5);
    expect(p.x).toBeCloseTo(5, 5);
    expect(p.life).toBeCloseTo(99.5, 5);
    // star は重力なし、摩擦 1-(0.01*0.5)=0.995
    expect(p.vx).toBeCloseTo(10 * 0.995, 5);
  });
});

// =====================================================================
// Particle.draw
// =====================================================================

describe('Particle.draw', () => {
  it('skips drawing when projected behind camera', () => {
    const stub = makeCanvasStub();
    const p = new Particle(0, 0, NEAR_CLIPPING - 100, '#fff', 10, 0, 0, 0, 100, 'circle');
    p.draw(stub.ctx, { ...SCREEN, useShadow: false });
    expect(stub.calls).toHaveLength(0);
  });

  it('skips when projected size shrinks below 0.5', () => {
    const stub = makeCanvasStub();
    // Tiny particle far away → projected size << 0.5
    const p = new Particle(0, 0, 100000, '#fff', 1, 0, 0, 0, 100, 'circle');
    p.draw(stub.ctx, { ...SCREEN, useShadow: false });
    expect(stub.calls).toHaveLength(0);
  });

  it('moves to the projected position with one transform and undoes it, with no state save', () => {
    const stub = makeCanvasStub();
    const p = new Particle(0, 0, 0, '#abc', 10, 0, 0, 0, 100, 'circle');
    p.draw(stub.ctx, { ...SCREEN, useShadow: false });
    // save()/restore() per particle was a tenth of the frame on a machine with
    // no GPU; the caller saves once around the whole loop instead.
    expect(stub.countCalls('save')).toBe(0);
    expect(stub.countCalls('restore')).toBe(0);
    const tf = stub.calls.filter((c) => c.method === 'transform').map((c) => c.args as number[]);
    expect(tf).toHaveLength(2);
    // The second is the inverse of the first: together they are the identity.
    const [a, b, c, d, e, f] = tf[0];
    const [a2, b2, c2, d2, e2, f2] = tf[1];
    expect(a * a2 + c * b2).toBeCloseTo(1);
    expect(b * a2 + d * b2).toBeCloseTo(0);
    expect(a * c2 + c * d2).toBeCloseTo(0);
    expect(b * c2 + d * d2).toBeCloseTo(1);
    expect(a * e2 + c * f2 + e).toBeCloseTo(0);
    expect(b * e2 + d * f2 + f).toBeCloseTo(0);
    expect(stub.props.globalAlpha).toBe(1);
    expect(stub.countCalls('arc')).toBe(1);
    expect(stub.countCalls('fill')).toBe(1);
    expect(stub.props.fillStyle).toBe('#abc');
  });

  it('applies shadowBlur only when useShadow=true', () => {
    const stubOff = makeCanvasStub();
    new Particle(0, 0, 0, '#abc', 10, 0, 0, 0, 100, 'circle').draw(stubOff.ctx, {
      ...SCREEN,
      useShadow: false,
    });
    expect(stubOff.props.shadowBlur).toBeUndefined();

    const stubOn = makeCanvasStub();
    new Particle(0, 0, 0, '#abc', 10, 0, 0, 0, 100, 'circle').draw(stubOn.ctx, {
      ...SCREEN,
      useShadow: true,
    });
    // Glow is on for the fill and switched off again afterwards (the particle
    // no longer save()/restore()s, so it tidies up what it turned on).
    const blurs = stubOn.calls.filter((c) => c.method === 'set shadowBlur').map((c) => c.args[0]);
    expect(blurs[0]).toBeGreaterThan(0);
    expect(blurs[blurs.length - 1]).toBe(0);
    expect(stubOn.props.shadowColor).toBe('#abc');
  });

  it('renders different shapes per type', () => {
    const types = ['circle', 'ring', 'star', 'note', 'flower'] as const;
    for (const t of types) {
      const stub = makeCanvasStub();
      const p = new Particle(0, 0, 0, '#fff', 10, 0, 0, 0, 100, t);
      p.draw(stub.ctx, { ...SCREEN, useShadow: false });
      expect(stub.calls.length, `type ${t} should draw`).toBeGreaterThan(0);
    }
  });
});

// =====================================================================
// Note-glyph sprites
// =====================================================================

describe('note particle glyph', () => {
  const g = globalThis as { OffscreenCanvas?: unknown };
  const original = g.OffscreenCanvas;
  let created: ReturnType<typeof makeCanvasStub>[];

  beforeEach(() => {
    created = [];
    g.OffscreenCanvas = class {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        const stub = makeCanvasStub();
        created.push(stub);
        return stub.ctx;
      }
    };
  });
  afterEach(() => {
    g.OffscreenCanvas = original;
  });

  const drawNote = (color: string, size = 10) => {
    const stub = makeCanvasStub();
    new Particle(0, 0, 0, color, size, 0, 0, 0, 100, 'note').draw(stub.ctx, {
      ...SCREEN,
      useShadow: false,
    });
    return stub;
  };

  it('draws the glyph as an image, not as text, on the play canvas', () => {
    const stub = drawNote('#sprite-a');
    expect(stub.countCalls('drawImage')).toBe(1);
    expect(stub.countCalls('fillText')).toBe(0);
  });

  it('rasterizes the glyph once per colour, whatever the size', () => {
    for (const size of [6, 9, 12, 15, 18]) drawNote('#sprite-b', size);
    drawNote('#sprite-b');
    expect(created).toHaveLength(1);
    expect(created[0].countCalls('fillText')).toBe(1);
    drawNote('#sprite-c');
    expect(created).toHaveLength(2);
  });

  it('scales the image with the particle and keeps it centred', () => {
    const small = drawNote('#sprite-d', 8).calls.find((c) => c.method === 'drawImage')!;
    const large = drawNote('#sprite-d', 16).calls.find((c) => c.method === 'drawImage')!;
    const [, sx, sy, sw, sh] = small.args as [unknown, number, number, number, number];
    const [, , , lw] = large.args as [unknown, number, number, number];
    expect(sx).toBeCloseTo(-sw / 2);
    expect(sy).toBeCloseTo(-sh / 2);
    expect(sw).toBe(sh);
    expect(lw).toBeCloseTo(sw * 2);
  });

  it('falls back to text where no canvas can be created', () => {
    g.OffscreenCanvas = undefined;
    const stub = drawNote('#sprite-e');
    expect(stub.countCalls('fillText')).toBe(1);
    expect(stub.countCalls('drawImage')).toBe(0);
  });
});

// =====================================================================
// drawStar / drawFlower
// =====================================================================

describe('drawStar', () => {
  it('draws an N-pointed star (N moveTo + 2N-1 lineTo + closePath)', () => {
    const stub = makeCanvasStub();
    drawStar(stub.ctx, 0, 0, 5, 10, 5, '#fff', false);
    expect(stub.countCalls('beginPath')).toBe(1);
    // 1 moveTo + 9 lineTo for a 5-pointed star (10 points total)
    expect(stub.countCalls('moveTo')).toBe(1);
    expect(stub.countCalls('lineTo')).toBe(9);
    expect(stub.countCalls('closePath')).toBe(1);
    expect(stub.countCalls('fill')).toBe(1);
  });

  it('honors useShadow', () => {
    const stub = makeCanvasStub();
    drawStar(stub.ctx, 0, 0, 5, 10, 5, '#abc', true);
    expect(stub.props.shadowBlur).toBe(15); // outerR * 1.5
    expect(stub.props.shadowColor).toBe('#abc');
  });
});

describe('drawFlower', () => {
  it('draws 5 petals + a center disc', () => {
    const stub = makeCanvasStub();
    drawFlower(stub.ctx, 0, 0, 10, '#abc', 0.8, false);
    // 5 ellipses for petals + 1 arc for center
    expect(stub.countCalls('ellipse')).toBe(5);
    expect(stub.countCalls('arc')).toBe(1);
    // Center fillStyle should switch to the cream color with the alpha.
    expect(stub.props.fillStyle).toMatch(/^rgba\(255,255,200,0\.8\)/);
  });
});

// =====================================================================
// getNoteColor
// =====================================================================

describe('getNoteColor', () => {
  const COLOR_MAP = {
    C: '#ff0000',
    D: '#00ff00',
    'F#': '#0000ff',
  };

  it('returns the mapped color for a bare name', () => {
    expect(getNoteColor('C', COLOR_MAP)).toBe('#ff0000');
  });

  it('strips octave digits before lookup', () => {
    expect(getNoteColor('C4', COLOR_MAP)).toBe('#ff0000');
    expect(getNoteColor('D5', COLOR_MAP)).toBe('#00ff00');
    expect(getNoteColor('F#3', COLOR_MAP)).toBe('#0000ff');
  });

  it('returns null for missing names', () => {
    expect(getNoteColor('Z', COLOR_MAP)).toBeNull();
    expect(getNoteColor('', COLOR_MAP)).toBeNull();
    expect(getNoteColor(null, COLOR_MAP)).toBeNull();
    expect(getNoteColor(undefined, COLOR_MAP)).toBeNull();
  });
});

// =====================================================================
// spawnBurst / spawnStream
// =====================================================================

describe('spawnBurst', () => {
  let particles: Particle[];
  beforeEach(() => {
    particles = [];
  });

  it('pushes the requested count when under the cap', () => {
    const n = spawnBurst(particles, 100, 100, 5, 1.0, SPAWN);
    expect(n).toBe(5);
    expect(particles).toHaveLength(5);
  });

  it('respects the maxParticles cap', () => {
    const opts = { ...SPAWN, maxParticles: 3 };
    const n = spawnBurst(particles, 100, 100, 100, 1.0, opts);
    expect(n).toBe(3);
    expect(particles).toHaveLength(3);
  });

  it('returns 0 when already at cap', () => {
    for (let i = 0; i < SPAWN.maxParticles; i++) {
      particles.push(new Particle(0, 0, 0, '#fff', 1, 0, 0, 0, 1, 'circle'));
    }
    expect(spawnBurst(particles, 100, 100, 5, 1.0, SPAWN)).toBe(0);
  });

  it('uses overrideColor when provided', () => {
    spawnBurst(particles, 100, 100, 10, 1.0, { ...SPAWN, overrideColor: '#beef00' });
    for (const p of particles) {
      expect(p.color).toBe('#beef00');
    }
  });

  it('picks colors from themeColors when no override', () => {
    spawnBurst(particles, 100, 100, 50, 1.0, SPAWN);
    for (const p of particles) {
      expect(SPAWN.themeColors).toContain(p.color);
    }
  });

  it('positions particles in logical coords (screen center = 0,0)', () => {
    spawnBurst(particles, SPAWN.screenW / 2, SPAWN.screenH / 2, 5, 1.0, SPAWN);
    for (const p of particles) {
      expect(p.x).toBe(0);
      expect(p.y).toBe(0);
    }
  });

  it('flow > 35 adds flower to type pool', () => {
    spawnBurst(particles, 0, 0, 100, 1.0, { ...SPAWN, flow: 50, maxParticles: 100 });
    const types = new Set(particles.map((p) => p.type));
    // With 100 samples, the chance of NOT seeing a flower is vanishingly small.
    expect(types.has('flower')).toBe(true);
  });

  it('flow ≤ 35 has no flower', () => {
    spawnBurst(particles, 0, 0, 100, 1.0, { ...SPAWN, flow: 30, maxParticles: 100 });
    const types = new Set(particles.map((p) => p.type));
    expect(types.has('flower')).toBe(false);
  });
});

describe('spawnStream', () => {
  let particles: Particle[];
  beforeEach(() => {
    particles = [];
  });

  it('count grows with flow', () => {
    spawnStream(particles, 100, 100, 1.0, { ...SPAWN, flow: 0 });
    const lowFlow = particles.length;
    particles = [];
    spawnStream(particles, 100, 100, 1.0, { ...SPAWN, flow: 100 });
    const highFlow = particles.length;
    expect(highFlow).toBeGreaterThan(lowFlow);
  });

  it('respects cap', () => {
    const n = spawnStream(particles, 100, 100, 1.0, { ...SPAWN, flow: 100, maxParticles: 3 });
    expect(n).toBeLessThanOrEqual(3);
  });

  it('only spawns notes and circles', () => {
    spawnStream(particles, 100, 100, 1.0, { ...SPAWN, flow: 100 });
    for (const p of particles) {
      expect(['note', 'circle']).toContain(p.type);
    }
  });
});
