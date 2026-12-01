// At most four notes overlap, even on a fast track.
export const NOTE_INTERVAL = 0.46;
export const NOTE_LIFETIME = 1.8;
export type NoteKind = 'note' | 'notePair';

// Space similar hues apart so overlapping notes have distinct silhouettes.
export const NOTE_PALETTES = [
  ['#ffd0bd', '#ff565a', '#c62659'], // coral
  ['#befff4', '#0dcbb6', '#087eaa'], // turquoise
  ['#fff5a3', '#ffc52e', '#ef8115'], // gold
  ['#e5caff', '#ae6aff', '#7633d4'], // violet
  ['#e1ffa7', '#81d938', '#22975c'], // lime
  ['#ffccd9', '#ff62aa', '#d41e83'], // pink
  ['#bdeaff', '#44a9ff', '#365ada'], // blue
] as const;

const sprites = new Map<string, HTMLCanvasElement>();

export function noteSprite(kind: NoteKind, palette: number): HTMLCanvasElement {
  const key = kind + palette;
  const cached = sprites.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.font = 'bold 78px serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#473544';
  const fill = ctx.createLinearGradient(40, 20, 54, 77);
  const [highlight, color, shadow] = NOTE_PALETTES[palette];
  fill.addColorStop(0, highlight);
  fill.addColorStop(0.32, color);
  fill.addColorStop(0.78, color);
  fill.addColorStop(1, shadow);
  ctx.fillStyle = fill;
  const glyph = kind === 'note' ? '♪' : '♫';
  ctx.strokeText(glyph, 48, 50);
  ctx.fillText(glyph, 48, 50);
  sprites.set(key, canvas);
  return canvas;
}

export function noteScale(u: number): number {
  return 0.32 + 0.84 * u * (2 - u);
}

export function noteOpacity(u: number): number {
  return Math.min(1, u / 0.09, (1 - u) / 0.38);
}
