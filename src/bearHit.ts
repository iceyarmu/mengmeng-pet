export type BearHitZone = 'nose' | 'chin' | 'head';

/** Drawn head ellipse in `drawBearFigure`, local to the head origin. */
const HEAD = { x: 0, y: -8, rx: 68, ry: 58 };
/** Ear circles, slightly padded so the rim of the ear still counts. */
const EARS = [
  { x: -46, y: -62, r: 26 },
  { x: 46, y: -62, r: 26 },
];
/** Nose on the muzzle. Small, so a face rub still counts as the head around it. */
const NOSE = { x: 0, y: 20, rx: 12, ry: 9 };
/** Lower muzzle. Stays above the hoodie neck (local y ≈ 36). */
const CHIN = { x: 0, y: 32, rx: 24, ry: 11 };

function inEllipse(
  x: number,
  y: number,
  c: { x: number; y: number; rx: number; ry: number },
): boolean {
  const dx = (x - c.x) / c.rx;
  const dy = (y - c.y) / c.ry;
  return dx * dx + dy * dy <= 1;
}

/** Head-local point, undoing the head tilt used when the teddy is drawn. */
export function bearHeadLocal(
  lx: number,
  ly: number,
  headX: number,
  headY: number,
  tilt: number,
): { x: number; y: number } {
  const dx = lx - headX;
  const dy = ly - headY;
  const cos = Math.cos(-tilt);
  const sin = Math.sin(-tilt);
  return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
}

/**
 * Hit zone for the 2D teddy. The head includes the round skull and both ears.
 * The hoodie and belly are not part of it.
 */
export function bearHitZone(
  lx: number,
  ly: number,
  headX: number,
  headY: number,
  tilt = 0,
): BearHitZone | null {
  const p = bearHeadLocal(lx, ly, headX, headY, tilt);
  if (inEllipse(p.x, p.y, NOSE)) return 'nose';
  if (inEllipse(p.x, p.y, CHIN)) return 'chin';
  if (inEllipse(p.x, p.y, HEAD)) return 'head';
  for (const ear of EARS) {
    if (Math.hypot(p.x - ear.x, p.y - ear.y) <= ear.r) return 'head';
  }
  return null;
}
