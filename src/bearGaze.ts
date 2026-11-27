export interface BearGazeHighlight {
  x: number;
  y: number;
  r: number;
}

export interface BearGazePose {
  pupilX: number;
  pupilY: number;
  pupilR: number;
  highlights: BearGazeHighlight[];
}

/** Warm-brown socket from `paintBearEyePatches`, in the eye's local space. */
const BEAR_PATCH = { cx: 0, cy: 1, rx: 21, ry: 17.5 };
const BEAR_PUPIL_R = 10.2;
const BEAR_PUPIL_REST = { x: 0, y: 0.6 };
const BEAR_PATCH_MARGIN = 1.7;
const BEAR_CATCHLIGHTS = [
  { x: -3.3, y: -3.1, r: 2.45 },
  { x: 3.2, y: 2.7, r: 1.15 },
];

/**
 * Place the teddy's black pupil and catchlights for a normalized gaze (-1..1).
 * The pupil stays inside the brown patch. Catchlights follow less than the pupil
 * so they read as a fixed light sliding on a glossy eye. Both eyes share this pose.
 */
export function bearGazePose(gazeX: number, gazeY: number): BearGazePose {
  const innerRx = BEAR_PATCH.rx - BEAR_PUPIL_R - BEAR_PATCH_MARGIN;
  const innerRy = BEAR_PATCH.ry - BEAR_PUPIL_R - BEAR_PATCH_MARGIN;
  let dx = BEAR_PUPIL_REST.x - BEAR_PATCH.cx + gazeX * innerRx * 0.92;
  let dy = BEAR_PUPIL_REST.y - BEAR_PATCH.cy + gazeY * innerRy * 0.92;
  const nx = dx / innerRx;
  const ny = dy / innerRy;
  const norm = Math.hypot(nx, ny);
  if (norm > 1) {
    dx /= norm;
    dy /= norm;
  }
  const pupilX = BEAR_PATCH.cx + dx;
  const pupilY = BEAR_PATCH.cy + dy;
  const shiftX = pupilX - BEAR_PUPIL_REST.x;
  const shiftY = pupilY - BEAR_PUPIL_REST.y;
  const follow = 0.38;
  const highlights = BEAR_CATCHLIGHTS.map((spot) => {
    let x = spot.x + shiftX * follow;
    let y = spot.y + shiftY * follow;
    const maxR = Math.max(0.4, BEAR_PUPIL_R - spot.r - 0.55);
    const hx = x - pupilX;
    const hy = y - pupilY;
    const dist = Math.hypot(hx, hy);
    if (dist > maxR && dist > 1e-6) {
      x = pupilX + (hx / dist) * maxR;
      y = pupilY + (hy / dist) * maxR;
    }
    return { x, y, r: spot.r };
  });
  return { pupilX, pupilY, pupilR: BEAR_PUPIL_R, highlights };
}

/** True when a circle stays inside the warm-brown eye patch, including a margin. */
export function bearCircleInsidePatch(cx: number, cy: number, radius: number, margin = 0.8): boolean {
  const innerRx = BEAR_PATCH.rx - radius - margin;
  const innerRy = BEAR_PATCH.ry - radius - margin;
  if (innerRx <= 0 || innerRy <= 0) return false;
  const nx = (cx - BEAR_PATCH.cx) / innerRx;
  const ny = (cy - BEAR_PATCH.cy) / innerRy;
  return nx * nx + ny * ny <= 1;
}
