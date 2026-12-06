// Particle system — 3D-projected canvas particles for the visualizer.
//
// What lives here (pure / testable):
//   - project3D() — perspective math (no canvas dependency)
//   - Particle class — physics (update) + rendering (draw)
//   - drawStar / drawFlower — pure shape primitives
//   - spawnBurst / spawnStream — mutate an injected particles[] array
//   - getNoteColor — synesthesia color lookup
//
// What stays in the shell:
//   - The `particles[]` allocation + per-frame draw loop (caller owns it)
//   - W / H derivation (caller passes them per-spawn)
//   - shadowBlur gating policy (caller decides via shouldUseShadow callback)

import { createScratchCanvas } from './scratch-canvas';

// =====================================================================
// 3D projection
// =====================================================================

export const FOCAL_LENGTH = 800;
export const NEAR_CLIPPING = -100;

export interface ProjectedPoint {
  /** Projected screen x (px). */
  x: number;
  /** Projected screen y (px). */
  y: number;
  /** Perspective scale factor (1 at z=0, smaller as z grows). */
  scale: number;
  /** Original size scaled by perspective. */
  size: number;
  /** Always true when returned (null is the not-visible signal). */
  visible: true;
}

export interface Project3DOptions {
  /** Screen width (logical px). */
  screenW: number;
  /** Screen height (logical px). */
  screenH: number;
  /** Override the focal length (defaults to FOCAL_LENGTH). */
  focalLength?: number;
  /** Override the near-clipping plane. */
  nearClipping?: number;
}

/**
 * Project a 3D logical point (origin = screen center) to screen coords.
 *
 * Returns null if the point is behind the camera (z < nearClipping). Otherwise
 * a `ProjectedPoint` with the screen position + perspective-scaled size.
 */
export function project3D(
  x: number,
  y: number,
  z: number,
  size: number,
  opts: Project3DOptions
): ProjectedPoint | null {
  const near = opts.nearClipping ?? NEAR_CLIPPING;
  if (z < near) return null;
  const focal = opts.focalLength ?? FOCAL_LENGTH;
  const scale = focal / (focal + z);
  return {
    x: opts.screenW / 2 + x * scale,
    y: opts.screenH / 2 + y * scale,
    scale,
    size: size * scale,
    visible: true,
  };
}

// =====================================================================
// Particle class
// =====================================================================

export type ParticleType = 'circle' | 'ring' | 'star' | 'note' | 'flower';

export interface ParticleDrawOptions {
  /** Canvas width — passed to project3D each draw call. */
  screenW: number;
  /** Canvas height. */
  screenH: number;
  /** Whether to apply ctx.shadowColor/shadowBlur. Caller decides per frame
   *  (typically: SHADOW_BLUR_ENABLED && particles.length < 300). */
  useShadow: boolean;
}

/**
 * A single 3D particle. Owns its own physics (update) and rendering (draw).
 *
 * Rendering reads only from the injected ctx + opts — no globals. Physics
 * is pure with respect to globals (it mutates only `this`).
 */
export class Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  color: string;
  baseSize: number;
  life: number;
  maxLife: number;
  type: ParticleType;
  angle: number;
  spin: number;
  /** Caller can override per-particle gravity. Defaults to 0; the type-based
   *  gravity bump in update() applies regardless. */
  gravity: number;

  constructor(
    x: number,
    y: number,
    z: number,
    color: string,
    size: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    type: ParticleType = 'circle'
  ) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.color = color;
    this.baseSize = size;
    this.vx = vx;
    this.vy = vy;
    this.vz = vz;
    this.life = life;
    this.maxLife = life;
    this.type = type;
    this.angle = Math.random() * Math.PI * 2;
    this.spin = (Math.random() - 0.5) * 0.04;
    this.gravity = 0;
  }

  /** One physics tick. Mutates self only.
   *
   *  dtNorm はフレーム時間の正規化係数（16.67ms = 60fps の1フレームを 1 とする）。
   *  120Hz 端末で per-frame 積分が2倍速になるのを防ぐ。dtNorm=1 のとき従来の
   *  per-frame 実装と完全に同値（摩擦 0.99 は一次近似 1-(1-0.99)*dtNorm で、
   *  dtNorm=1 でちょうど 0.99）。 */
  update(dtNorm: number = 1): void {
    this.x += this.vx * dtNorm;
    this.y += this.vy * dtNorm;
    this.z += this.vz * dtNorm;
    // Type-based gravity bump — stars and notes float, others fall.
    if (this.type !== 'star' && this.type !== 'note') {
      this.vy += 0.15 * dtNorm;
    }
    const friction = 1 - (1 - 0.99) * dtNorm;
    this.vx *= friction;
    this.vy *= friction;
    this.vz *= friction;
    this.life -= dtNorm;
    this.angle += this.spin * dtNorm;
  }

  /**
   * Draw self into the provided 2D context. No-op if the particle has
   * projected behind the camera or has shrunk below the visibility threshold.
   */
  draw(ctx: CanvasRenderingContext2D, opts: ParticleDrawOptions): void {
    const p = project3D(this.x, this.y, this.z, this.baseSize, opts);
    if (!p) return;
    const a = Math.max(0, this.life / this.maxLife);
    const size = p.size * (0.4 + 0.6 * a);
    if (size < 0.5) return;

    // One transform in, its inverse out — no save()/restore() per particle.
    // Those two calls were a tenth of the frame under dense playing on a
    // machine with no GPU (measured 2026-12-06): a state save copies the whole
    // canvas state, hundreds of times a frame. The caller wraps the particle
    // loop in ONE save/restore, which is what contains the style changes below.
    const cos = Math.cos(this.angle);
    const sin = Math.sin(this.angle);
    ctx.globalAlpha = a;
    ctx.transform(cos, sin, -sin, cos, p.x, p.y);

    switch (this.type) {
      case 'circle': {
        ctx.beginPath();
        ctx.arc(0, 0, size, 0, Math.PI * 2);
        ctx.fillStyle = this.color;
        if (opts.useShadow) {
          ctx.shadowColor = this.color;
          ctx.shadowBlur = size * 2;
        }
        ctx.fill();
        break;
      }
      case 'ring': {
        ctx.beginPath();
        ctx.arc(0, 0, size, 0, Math.PI * 2);
        ctx.strokeStyle = this.color;
        ctx.lineWidth = 1.5 * p.scale;
        if (opts.useShadow) {
          ctx.shadowColor = this.color;
          ctx.shadowBlur = size;
        }
        ctx.stroke();
        break;
      }
      case 'star': {
        if (opts.useShadow) {
          ctx.shadowColor = this.color;
          ctx.shadowBlur = size * 1.5;
        }
        if (!drawShapeSprite(ctx, 'star', this.color, size)) {
          drawStar(ctx, 0, 0, 5, size, size * 0.45, this.color, opts.useShadow);
        }
        break;
      }
      case 'note': {
        if (opts.useShadow) {
          ctx.shadowColor = this.color;
          ctx.shadowBlur = 10 * p.scale;
        }
        const fontPx = size * 2.5;
        const sprite = getNoteSprite(this.color);
        if (sprite) {
          // One glyph rasterized once per colour, then scaled. Setting a new
          // font size per particle per frame made the browser shape and
          // rasterize the glyph again every time: 47 % of the frame under
          // dense playing (measured 2026-12-06).
          const side = (fontPx * NOTE_SPRITE_PX) / NOTE_SPRITE_FONT_PX;
          ctx.drawImage(sprite, -side / 2, -side / 2, side, side);
        } else {
          ctx.font = fontPx + 'px serif';
          ctx.fillStyle = this.color;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('♪', 0, 0);
        }
        break;
      }
      case 'flower': {
        if (opts.useShadow) {
          ctx.shadowColor = this.color;
          ctx.shadowBlur = size;
        }
        if (!drawShapeSprite(ctx, 'flower', this.color, size)) {
          drawFlower(ctx, 0, 0, size, this.color, a, opts.useShadow);
        }
        break;
      }
    }
    if (opts.useShadow) ctx.shadowBlur = 0;
    ctx.transform(cos, -sin, sin, cos, -(cos * p.x + sin * p.y), sin * p.x - cos * p.y);
    ctx.globalAlpha = 1;
  }
}

// =====================================================================
// Shape sprites (star, flower)
// =====================================================================
//
// A flower is six path fills (five rotated ellipses and a disc) and a star a
// ten-point path. Built and rasterized again for every particle on every
// frame, those two shapes were about a quarter of the frame under dense
// playing with no GPU. Each is now drawn once per colour and stamped with
// `drawImage`, like the ♪ glyph below. The flower's cream centre is baked in
// at full strength and fades with the particle (it used to fade twice).

/** Radius the shapes are rasterized at. Particles draw them at up to about
 *  40 CSS px, so 48 stays sharp without a large source to scale down. */
const SHAPE_SPRITE_R = 48;
/** Sprite side: the shape's reach (1 radius) plus a margin for anti-aliasing. */
const SHAPE_SPRITE_PX = SHAPE_SPRITE_R * 2 + 8;
const SHAPE_SPRITE_MAX = 96;

type SpriteShape = 'star' | 'flower';
const shapeSprites = new Map<string, CanvasImageSource | null>();

function getShapeSprite(shape: SpriteShape, color: string): CanvasImageSource | null {
  const key = shape + '|' + color;
  const hit = shapeSprites.get(key);
  if (hit !== undefined) return hit;
  if (shapeSprites.size >= SHAPE_SPRITE_MAX) shapeSprites.clear();
  const scratch = createScratchCanvas(SHAPE_SPRITE_PX, SHAPE_SPRITE_PX);
  let sprite: CanvasImageSource | null = null;
  if (scratch) {
    const c = scratch.ctx as unknown as CanvasRenderingContext2D;
    const mid = SHAPE_SPRITE_PX / 2;
    if (shape === 'star') {
      drawStar(c, mid, mid, 5, SHAPE_SPRITE_R, SHAPE_SPRITE_R * 0.45, color, false);
    } else {
      drawFlower(c, mid, mid, SHAPE_SPRITE_R, color, 1, false);
    }
    sprite = scratch.canvas;
  }
  shapeSprites.set(key, sprite);
  return sprite;
}

/**
 * Stamp a star or a flower of radius `size`, centred on the origin of the
 * current transform. Returns false where no sprite can be made (tests, a host
 * with no canvas); the caller then draws the path. Alpha, rotation and glow
 * come from the context, as for any `drawImage`.
 */
export function drawShapeSprite(
  ctx: CanvasRenderingContext2D,
  shape: SpriteShape,
  color: string,
  size: number,
  cx = 0,
  cy = 0
): boolean {
  const sprite = getShapeSprite(shape, color);
  if (!sprite) return false;
  const side = (SHAPE_SPRITE_PX * size) / SHAPE_SPRITE_R;
  ctx.drawImage(sprite, cx - side / 2, cy - side / 2, side, side);
  return true;
}

// =====================================================================
// Note-glyph sprites
// =====================================================================

/** Font size the ♪ glyph is rasterized at. Particles draw it at up to about
 *  60 CSS px, so 128 stays sharp on a 2x display. */
const NOTE_SPRITE_FONT_PX = 128;
/** Sprite side. Wider than the font so the glyph's flag and tail fit. */
const NOTE_SPRITE_PX = 192;
/** Colours come from a small palette; the cap only guards against a caller
 *  that passes unbounded colour strings. */
const NOTE_SPRITE_MAX = 48;

const noteSprites = new Map<string, CanvasImageSource | null>();

/** The ♪ glyph in `color`, drawn once. Returns null where no canvas can be
 *  created (tests, workers without OffscreenCanvas): the caller then draws the
 *  text directly. */
function getNoteSprite(color: string): CanvasImageSource | null {
  const hit = noteSprites.get(color);
  if (hit !== undefined) return hit;
  if (noteSprites.size >= NOTE_SPRITE_MAX) noteSprites.clear();
  const sprite = makeNoteSprite(color);
  noteSprites.set(color, sprite);
  return sprite;
}

function makeNoteSprite(color: string): CanvasImageSource | null {
  const scratch = createScratchCanvas(NOTE_SPRITE_PX, NOTE_SPRITE_PX);
  if (!scratch) return null;
  const c = scratch.ctx;
  c.font = NOTE_SPRITE_FONT_PX + 'px serif';
  c.fillStyle = color;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('♪', NOTE_SPRITE_PX / 2, NOTE_SPRITE_PX / 2);
  return scratch.canvas;
}

// =====================================================================
// Pure shape primitives (callable independently of Particle)
// =====================================================================

/**
 * Draw an N-pointed star centered at (cx, cy) with outer radius oR and inner
 * radius iR. Mutates ctx state (caller should save/restore around).
 */
export function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  points: number,
  outerR: number,
  innerR: number,
  color: string,
  useShadow: boolean
): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (Math.PI * i) / points - Math.PI / 2;
    if (i === 0) ctx.moveTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
    else ctx.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  ctx.closePath();
  ctx.fillStyle = color;
  if (useShadow) {
    ctx.shadowColor = color;
    ctx.shadowBlur = outerR * 1.5;
  }
  ctx.fill();
}

/**
 * Draw a 5-petal flower centered at (cx, cy) with petal radius `s` and a
 * cream-colored center disc whose alpha tracks `a` (the particle's lifetime).
 */
export function drawFlower(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  color: string,
  a: number,
  useShadow: boolean
): void {
  ctx.fillStyle = color;
  if (useShadow) {
    ctx.shadowColor = color;
    ctx.shadowBlur = s;
  }
  for (let i = 0; i < 5; i++) {
    const angle = (Math.PI * 2 * i) / 5;
    ctx.beginPath();
    ctx.ellipse(
      cx + Math.cos(angle) * s * 0.5,
      cy + Math.sin(angle) * s * 0.5,
      s * 0.5,
      s * 0.25,
      angle,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.25, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,200,' + a + ')';
  ctx.fill();
}

// =====================================================================
// Synesthesia color lookup
// =====================================================================

/**
 * Resolve a note name to a synesthesia color from a given color map.
 * Strips octave digits (e.g. "C4" → "C") before lookup.
 */
export function getNoteColor(
  noteName: string | null | undefined,
  colorMap: Record<string, string>
): string | null {
  if (!noteName) return null;
  const name = noteName.replace(/[0-9]/g, '');
  return colorMap[name] || null;
}

// =====================================================================
// Spawn helpers — push particles into an injected array
// =====================================================================

export interface SpawnOptions {
  /** Screen width (px). Used to convert screenX → logical 3D x. */
  screenW: number;
  /** Screen height (px). */
  screenH: number;
  /** Theme color palette. Picked from at random when overrideColor is null. */
  themeColors: readonly string[];
  /** Current flow value (0..100). Drives type-pool richness in spawnBurst,
   *  and stream count in spawnStream. */
  flow: number;
  /** Hard ceiling on the particles array. Spawning stops here. */
  maxParticles: number;
  /** Optional explicit color override (e.g. synesthesia note color). */
  overrideColor?: string | null;
}

/**
 * Burst of particles from (screenX, screenY). Type pool grows as flow
 * climbs — flowers above flow 35, extra stars above 60. Push into the
 * caller's `particles` array; stops when the cap is hit.
 *
 * Returns the number of particles actually pushed.
 */
export function spawnBurst(
  particles: Particle[],
  screenX: number,
  screenY: number,
  count: number,
  energy: number,
  opts: SpawnOptions
): number {
  const lx = screenX - opts.screenW / 2;
  const ly = screenY - opts.screenH / 2;
  const lz = 0;

  const typePool: ParticleType[] = ['circle', 'circle', 'ring', 'star', 'note'];
  if (opts.flow > 35) typePool.push('flower');
  if (opts.flow > 60) typePool.push('star', 'star');

  const actualCount = Math.min(count, opts.maxParticles - particles.length);
  if (actualCount <= 0) return 0;

  for (let i = 0; i < actualCount; i++) {
    const ang = Math.random() * Math.PI * 2;
    const spd = 1 + Math.random() * 3.5 * energy;
    const zSpd = (Math.random() - 0.5) * 10 * energy;
    const color =
      opts.overrideColor || opts.themeColors[Math.floor(Math.random() * opts.themeColors.length)];
    particles.push(
      new Particle(
        lx,
        ly,
        lz,
        color,
        3 + Math.random() * 9 * energy,
        Math.cos(ang) * spd,
        Math.sin(ang) * spd - 1.2,
        zSpd,
        70 + Math.random() * 90,
        typePool[Math.floor(Math.random() * typePool.length)]
      )
    );
  }
  return actualCount;
}

/**
 * Continuous-feel particle stream rising from (screenX, screenY). Stream
 * count grows linearly with flow. Used for sustained note visuals.
 *
 * Returns the number of particles actually pushed.
 */
export function spawnStream(
  particles: Particle[],
  screenX: number,
  screenY: number,
  energy: number,
  opts: SpawnOptions
): number {
  const lx = screenX - opts.screenW / 2;
  const ly = screenY - opts.screenH / 2;
  const targetCount = 2 + Math.floor(opts.flow / 25);
  let pushed = 0;
  for (let i = 0; i < targetCount; i++) {
    if (particles.length >= opts.maxParticles) break;
    const z = (Math.random() - 0.5) * 50;
    const color =
      opts.overrideColor || opts.themeColors[Math.floor(Math.random() * opts.themeColors.length)];
    particles.push(
      new Particle(
        lx + (Math.random() - 0.5) * 40,
        ly,
        z,
        color,
        2 + Math.random() * 5 * energy,
        (Math.random() - 0.5) * 1.2,
        -1.5 - Math.random() * 2.5 * energy,
        (Math.random() - 0.5) * 2,
        90 + Math.random() * 70,
        Math.random() > 0.6 ? 'note' : 'circle'
      )
    );
    pushed++;
  }
  return pushed;
}
