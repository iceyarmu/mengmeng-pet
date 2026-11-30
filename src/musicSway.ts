/** Shared head-sway driver for the bear. Samples are tiny levels, never audio. */

export interface MusicSwaySample {
  loudness: number;
  bass: number;
  beat: boolean;
}

export interface MusicSwayPose {
  /** Radians, left/right. */
  roll: number;
  /** Radians, downward nod. */
  nod: number;
  /** Radians, small vertical bob. */
  bob: number;
}

export interface MusicActLevels {
  typing: number;
  dizzy: number;
  treat: number;
  boop: number;
  scruff: number;
  sleep: number;
  chin: number;
  groom: number;
}

const ZERO: MusicSwayPose = { roll: 0, nod: 0, bob: 0 };

/**
 * One full left-right-left cycle. At 120 BPM the head takes about two beats
 * to drift from one side to the other, then two beats to come back.
 */
const SWAY_PERIOD_S = 2.1;
const SWAY_OMEGA = (Math.PI * 2) / SWAY_PERIOD_S;
/** Critically damped follow. Slow enough to pass the pendulum, fast enough to kill jitter. */
const GLIDE_OMEGA = 4.2;

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

/** Keep typing / dizzy / snack / boop readable. Idle music uses the full layer. */
export function musicActGain(parts: MusicActLevels): number {
  const strong = Math.max(parts.dizzy, parts.treat, parts.boop, parts.scruff, parts.sleep, parts.chin, parts.groom);
  const typingCut = clamp01(parts.typing) * 0.6;
  const strongCut = Math.min(1, Math.max(0, strong)) * 0.78;
  return 1 - Math.max(typingCut, strongCut);
}

/**
 * Moderate arc. Loudness only nudges the size: a quiet song and a loud one
 * stay in a narrow band instead of snapping from a whisper to a big tilt.
 */
function swayAmplitude(loud: number): number {
  const x = clamp01(loud);
  const presence = 1 - Math.exp(-x * 4.5);
  return (0.18 + 0.04 * x) * presence;
}

/** Sine pendulum. The nod is the same swing, softened, not a beat kick. */
function pendulum(phase: number, loud: number, gain: number): MusicSwayPose {
  const g = gain <= 0 ? 0 : gain;
  const amp = swayAmplitude(loud) * g;
  if (amp < 1e-4) return ZERO;
  const s = Math.sin(phase);
  const easedSide = s * s;
  return {
    roll: -s * amp,
    nod: easedSide * 0.042 * g,
    bob: easedSide * 0.016 * g,
  };
}

function glide(pos: number, vel: number, target: number, dt: number): [number, number] {
  const w = GLIDE_OMEGA;
  const acc = w * w * (target - pos) - 2 * w * vel;
  const nextVel = vel + acc * dt;
  const nextPos = pos + nextVel * dt;
  return [nextPos, nextVel];
}

/**
 * Loudness gently scales a slow pendulum. Beats do not kick the head.
 * `setDemo` holds a steady 120 BPM-era level for previews. `setPreviewTime`
 * pins the pendulum so a capture can show exact phases.
 */
export class MusicSwayDriver {
  private loud = 0;
  private targetLoud = 0;
  private phase = 0;
  private demo = false;
  private still: MusicSwayPose | null = null;
  private previewSeconds: number | null = null;
  private roll = 0;
  private rollV = 0;
  private nod = 0;
  private nodV = 0;
  private bob = 0;
  private bobV = 0;

  setSample(sample: MusicSwaySample): void {
    this.targetLoud = clamp01(sample.loudness);
  }

  setDemo(on: boolean): void {
    this.demo = on;
    this.phase = 0;
    this.resetGlide();
    if (!on) {
      this.targetLoud = 0;
      this.loud = 0;
    } else {
      this.targetLoud = 0.62;
      this.loud = 0.62;
    }
  }

  setStill(pose: MusicSwayPose | null): void {
    this.still = pose;
  }

  /** Dev preview clock, in seconds. Null returns to the live pendulum. */
  setPreviewTime(seconds: number | null): void {
    this.previewSeconds = seconds == null || !Number.isFinite(seconds) ? null : Math.max(0, seconds);
  }

  step(dt: number, _nowMs: number, gain: number): MusicSwayPose {
    const g = gain <= 0 ? 0 : gain;
    if (this.still) {
      return {
        roll: this.still.roll * g,
        nod: this.still.nod * g,
        bob: this.still.bob * g,
      };
    }
    if (this.previewSeconds != null) {
      return pendulum(this.previewSeconds * SWAY_OMEGA, this.demo ? 0.62 : Math.max(this.loud, this.targetLoud), g);
    }
    if (this.demo) this.targetLoud = 0.62;
    const stepDt = Math.min(0.05, Math.max(0, dt));
    const follow = 1 - Math.exp(-stepDt * 1.25);
    this.loud += (this.targetLoud - this.loud) * follow;
    if (this.loud < 0.0008) this.loud = 0;
    this.phase += stepDt * SWAY_OMEGA;
    const target = pendulum(this.phase, this.loud, g);
    [this.roll, this.rollV] = glide(this.roll, this.rollV, target.roll, stepDt);
    [this.nod, this.nodV] = glide(this.nod, this.nodV, target.nod, stepDt);
    [this.bob, this.bobV] = glide(this.bob, this.bobV, target.bob, stepDt);
    if (Math.abs(this.roll) < 1e-4 && Math.abs(this.nod) < 1e-4 && Math.abs(this.bob) < 1e-4 && this.loud === 0) {
      return ZERO;
    }
    return { roll: this.roll, nod: this.nod, bob: this.bob };
  }

  private resetGlide(): void {
    this.roll = 0;
    this.rollV = 0;
    this.nod = 0;
    this.nodV = 0;
    this.bob = 0;
    this.bobV = 0;
  }
}
