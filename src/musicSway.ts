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
 * Loudness sets sway size. A beat kicks a nod that eases out.
 * `setDemo` synthesizes a 120 BPM pulse for previews. `setStill` freezes a pose.
 */
export class MusicSwayDriver {
  private loud = 0;
  private targetLoud = 0;
  private beatEnv = 0;
  private phase = 0;
  private demo = false;
  private demoStart = -1;
  private demoBeat = -1;
  private still: MusicSwayPose | null = null;

  setSample(sample: MusicSwaySample): void {
    this.targetLoud = clamp01(sample.loudness);
    if (sample.beat) this.beatEnv = 1;
  }

  setDemo(on: boolean): void {
    this.demo = on;
    this.demoStart = -1;
    this.demoBeat = -1;
    if (!on) {
      this.targetLoud = 0;
      this.beatEnv = 0;
      this.loud = 0;
    }
  }

  setStill(pose: MusicSwayPose | null): void {
    this.still = pose;
  }

  step(dt: number, nowMs: number, gain: number): MusicSwayPose {
    const g = gain <= 0 ? 0 : gain;
    if (this.still) {
      return {
        roll: this.still.roll * g,
        nod: this.still.nod * g,
        bob: this.still.bob * g,
      };
    }
    if (this.demo) this.synth(nowMs);
    const step = Math.min(0.05, Math.max(0, dt));
    const follow = 1 - Math.exp(-step * 8);
    this.loud += (this.targetLoud - this.loud) * follow;
    if (this.loud < 0.0008) this.loud = 0;
    this.beatEnv *= Math.exp(-step * 7.2);
    if (this.beatEnv < 0.004) this.beatEnv = 0;
    const hz = 0.9 + this.loud * 0.25;
    this.phase += step * hz * Math.PI * 2;
    if (g === 0 || (this.loud === 0 && this.beatEnv === 0)) return ZERO;
    return {
      roll: Math.sin(this.phase) * this.loud * 0.38 * g,
      nod: this.beatEnv * 0.24 * g,
      bob: Math.sin(this.phase * 2) * this.loud * 0.05 * g,
    };
  }

  /** 120 BPM: a loudness bump and a nod on every beat, sway running underneath. */
  private synth(nowMs: number): void {
    if (this.demoStart < 0) this.demoStart = nowMs;
    const t = (nowMs - this.demoStart) / 1000;
    const period = 0.5;
    const phase = t % period;
    this.targetLoud = 0.4 + 0.5 * Math.exp(-phase * 6);
    const beatIndex = Math.floor(t / period + 1e-4);
    if (beatIndex !== this.demoBeat) {
      this.demoBeat = beatIndex;
      this.beatEnv = 1;
    }
  }
}
