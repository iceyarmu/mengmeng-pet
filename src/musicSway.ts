/** Shared head-sway driver for the bear. Samples are tiny levels, never audio. */

export interface MusicSwaySample {
  loudness: number;
  bass: number;
  beat: boolean;
  active?: boolean;
  strength?: number;
  periodMs?: number;
  confidence?: number;
  accentOnly?: boolean;
}

export interface MusicSwayPose {
  /** Radians, left/right. */
  roll: number;
  yaw?: number;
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
  return (1 - clamp01(parts.sleep)) * (1 - Math.max(typingCut, strongCut));
}

const RAD = Math.PI / 180;

function smooth(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/** Fast downstroke followed by a longer release. The peak is at age zero. */
function nodEnvelope(age: number, release: number): number {
  return age < 0 ? smooth(1 + age / 95) : 1 - smooth(age / release);
}

export class MusicSwayDriver {
  private peak = -Infinity;
  private side = -1;
  private strength = 0;
  private period = 0;
  private level = 0;
  private lastSample = -Infinity;
  private lastAudible = -Infinity;
  private demo = false;
  private still: MusicSwayPose | null = null;
  private previewSeconds: number | null = null;
  private yaw = 0;
  private nod = 0;
  private actionGain = 1;
  private correctionAt = -Infinity;
  private correctionYaw = 0;
  private correctionNod = 0;

  reset(): void {
    this.correctionAt = -Infinity;
    this.peak = -Infinity;
    this.period = this.strength = this.level = 0;
    this.side = -1;
    this.lastSample = -Infinity;
    this.lastAudible = -Infinity;
  }

  isListening(now: number): boolean {
    // Level events have a 500 ms heartbeat. Allow brief gaps between notes.
    return this.demo || now - this.lastAudible < 1500;
  }

  setSample(sample: MusicSwaySample, now = performance.now()): void {
    if (sample.active === false) {
      this.reset();
      return;
    }
    // Sample both trajectories at the event time so even a late or unclocked
    // beat can pick up the current motion, including an unfinished correction.
    const previous = sample.beat ? this.targetAt(now, false) : null;
    this.level = clamp01(sample.loudness);
    this.lastSample = now;
    if (sample.beat || this.level > 0.06 || sample.bass > 0.06) this.lastAudible = now;
    if (!previous) return;
    const strength = clamp01(sample.strength ?? sample.bass);
    if (sample.accentOnly && this.period > 0) {
      this.strength = Math.min(1, this.strength + strength * 0.22);
    } else {
      this.alignBeat(sample, now, strength);
    }
    this.correctionAt = -Infinity;
    const next = this.targetAt(now, false);
    this.correctionYaw = previous.yaw - next.yaw;
    this.correctionNod = previous.nod - next.nod;
    this.correctionAt = now;
  }

  private alignBeat(sample: MusicSwaySample, now: number, strength: number): void {
    const period = sample.confidence && sample.periodMs ? sample.periodMs : 0;
    const elapsed = now - this.peak;
    if (this.period && period && elapsed >= 0 && elapsed < this.period * 2.2) {
      const beats = Math.max(1, Math.round(elapsed / this.period));
      if (beats % 2) this.side *= -1;
      // Correct jitter without restarting a predicted downstroke.
      const expected = this.peak + beats * this.period;
      this.peak = Math.abs(now - expected) < period * 0.2 ? expected + (now - expected) * 0.4 : now;
    } else {
      this.side = Number.isFinite(this.peak) ? -this.side : -1;
      this.peak = now + 85;
    }
    this.period = period;
    this.strength = strength;
  }

  setDemo(on: boolean): void { this.demo = on; this.reset(); }
  setStill(pose: MusicSwayPose | null): void { this.still = pose; }
  setPreviewTime(seconds: number | null): void { this.previewSeconds = seconds; }

  step(dt: number, now: number, targetGain: number): MusicSwayPose {
    if (targetGain <= 0) {
      this.actionGain = 0;
      this.yaw = this.nod = 0;
      return ZERO;
    }
    // Crossfade the music layer independently of beat timing and paw strikes.
    const timeConstant = targetGain < this.actionGain ? 0.15 : 0.25;
    this.actionGain += (targetGain - this.actionGain) * -Math.expm1(-dt / timeConstant);
    const gain = this.actionGain;
    if (this.still) {
      const { roll, nod, bob, yaw = 0 } = this.still;
      return { roll: roll * gain, nod: nod * gain, bob: bob * gain, yaw: yaw * gain };
    }
    const { yaw, nod } = this.targetAt(now, this.demo || this.previewSeconds !== null);
    // Exponential follow also brings a stopped session smoothly back to rest.
    const follow = this.previewSeconds === null ? 1 - Math.exp(-Math.min(dt, 0.12) * 75) : 1;
    this.yaw += (yaw - this.yaw) * follow;
    this.nod += (nod - this.nod) * follow;
    return { roll: this.yaw * 0.3 * gain, yaw: this.yaw * gain, nod: this.nod * gain, bob: 0 };
  }

  private targetAt(now: number, preview: boolean): { yaw: number; nod: number } {
    const age = preview ? (this.previewSeconds === null ? now : this.previewSeconds * 1000) : now - this.peak;
    const period = preview ? 500 : this.period;
    const strength = preview ? 0.75 : this.strength;
    let yaw = 0;
    let nod = 0;
    if (preview || (Number.isFinite(age) && age < (period ? period * 2 : 650))) {
      const cycle = period ? Math.max(0, Math.floor((age + 95) / period)) : 0;
      const localAge = age - cycle * period;
      const release = period ? Math.min(290, period * 0.65) : 260;
      const fade = preview ? 1 : period ? 1 - smooth((age / period - 1.25) / 0.75) : 1 - smooth((age - 100) / 400);
      const side = preview ? -1 : this.side;
      const swing = period ? Math.cos(Math.PI * age / period) : smooth((age + 95) / 95);
      yaw = side * swing * (10 + 6 * strength) * RAD * fade;
      nod = nodEnvelope(localAge, release) * (8 + 10 * strength) * RAD * fade;
      if (period && localAge < 0) nod -= 2 * RAD * Math.sin(Math.PI * clamp01(-localAge / 95)) * fade;
    } else if (this.level && now - this.lastSample < 650) {
      yaw = Math.sin(now * 0.003) * this.level * RAD;
    }
    // Decay only the discontinuity. The new beat keeps advancing during the blend.
    const elapsed = now - this.correctionAt;
    const remaining = preview || elapsed >= 95 ? 0 : 1 - smooth(elapsed / 95);
    return { yaw: yaw + remaining * this.correctionYaw, nod: nod + remaining * this.correctionNod };
  }
}
