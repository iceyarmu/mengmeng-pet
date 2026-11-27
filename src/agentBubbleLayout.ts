/** Gap between the bubble's bottom edge and the top of the ears. */
export const BUBBLE_EAR_GAP = 12;
/** Keep at least this much of the window above a raised bubble. */
export const BUBBLE_TOP_MARGIN = 8;

export interface BubbleLayout {
  /** Bottom is locked above the ears, so extra lines grow upward. */
  anchored: boolean;
  /** CSS pixels the pet window must grow above its base height. */
  extra: number;
}

export interface EarCorner {
  /** CSS x of the right ear's outer edge, relative to the canvas. */
  earRight: number;
  /** CSS y of the right ear's top, relative to the canvas. */
  earTop: number;
}

const BADGE_GAP = 8;
const BADGE_EDGE = 8;

/**
 * Place a status bubble. In 3D (and whenever a top-pinned bubble would cover
 * the ears) the bottom edge stays a small gap above the ears and the text
 * grows upward. Short 2D text keeps the compact top pin.
 *
 * `canvasHeight` is the pet canvas height, not a window that has already
 * grown to make room. The canvas stays bottom-aligned in that window.
 */
export function layoutStatusBubble(
  el: HTMLElement,
  earTopInCanvas: number,
  canvasHeight: number,
  forceAnchor: boolean,
): BubbleLayout {
  if (el.classList.contains('anchor-badge')) {
    el.classList.remove('anchor-badge');
    el.style.left = '';
    el.style.right = '';
    el.style.top = '';
    el.style.bottom = '';
    el.style.transform = '';
  }
  const height = Math.max(1, canvasHeight);
  const ear = Number.isFinite(earTopInCanvas)
    ? Math.min(height - 4, Math.max(0, earTopInCanvas))
    : height * 0.18;
  const fromBottom = height - ear + BUBBLE_EAR_GAP;
  const bubbleTop = height - fromBottom - el.offsetHeight;
  const lift = forceAnchor || bubbleTop < BUBBLE_TOP_MARGIN;
  if (!lift) {
    el.classList.remove('anchor-above');
    el.style.bottom = '';
    el.style.top = '';
    return { anchored: false, extra: 0 };
  }
  el.classList.add('anchor-above');
  el.style.top = 'auto';
  el.style.bottom = `${Math.round(fromBottom)}px`;
  return {
    anchored: true,
    extra: Math.max(0, Math.ceil(BUBBLE_TOP_MARGIN - bubbleTop)),
  };
}

/**
 * Park the collapsed badge just outside the right ear, like a corner notification.
 * The pill stays 8px clear of the ear and inside the window. A tooltip above it
 * can grow the window upward; the bear stays planted.
 */
export function layoutStatusBadge(
  el: HTMLElement,
  corner: EarCorner,
  canvasWidth: number,
  canvasHeight: number,
): BubbleLayout {
  const width = Math.max(1, canvasWidth);
  const height = Math.max(1, canvasHeight);
  el.classList.add('anchor-badge');
  el.classList.remove('anchor-above');
  el.style.right = 'auto';
  el.style.transform = 'none';

  const pill = el.querySelector<HTMLElement>('.agent-status-pill');
  const pillW = Math.max(28, pill?.offsetWidth || el.offsetWidth);
  const pillH = Math.max(22, pill?.offsetHeight || 24);
  const stackW = Math.max(pillW, el.offsetWidth);
  const stackH = Math.max(pillH, el.offsetHeight);
  const above = Math.max(0, stackH - pillH);

  const earRight = Number.isFinite(corner.earRight) ? corner.earRight : width * 0.62;
  const earTop = Number.isFinite(corner.earTop) ? corner.earTop : height * 0.16;

  let pillLeft = earRight + BADGE_GAP;
  let pillTop = earTop - Math.round(pillH * 0.15);
  if (pillLeft + pillW > width - BADGE_EDGE) {
    pillLeft = Math.min(earRight - Math.round(pillW * 0.15), width - BADGE_EDGE - pillW);
    pillTop = earTop - pillH - BADGE_GAP;
  }
  pillLeft = Math.max(BADGE_EDGE, Math.min(pillLeft, width - BADGE_EDGE - pillW));
  // A badge alone stays inside the canvas so the pet window does not grow or
  // shift. A tooltip above it may still ask for a little headroom.
  if (above < 1) pillTop = Math.max(BADGE_EDGE, pillTop);
  pillTop = Math.max(-240, pillTop);

  const stackLeft = pillLeft + pillW - stackW;
  const stackTop = pillTop - above;
  el.style.left = `${Math.round(stackLeft)}px`;
  el.style.top = 'auto';
  el.style.bottom = `${Math.round(height - (pillTop + pillH))}px`;
  return {
    anchored: true,
    extra: above > 0 ? Math.max(0, Math.ceil((BADGE_EDGE - stackTop) / 8) * 8) : 0,
  };
}

interface RoomBase {
  w: number;
  h: number;
  x: number;
  y: number;
}

let roomBase: RoomBase | null = null;
let roomTask: Promise<void> = Promise.resolve();
let queuedExtra: number | null = null;

/** Grow the Tauri window upward so a bubble raised above the ears is not clipped. */
export function applyBubbleHeadroom(extra: number, resize: () => void): Promise<void> {
  const next = extra < 1 ? 0 : Math.round(extra);
  if (queuedExtra === next) return roomTask;
  queuedExtra = next;
  roomTask = roomTask.then(() => applyBubbleHeadroomNow(next, resize)).catch(() => undefined);
  return roomTask;
}

async function applyBubbleHeadroomNow(extra: number, resize: () => void): Promise<void> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const { LogicalSize, PhysicalPosition } = await import('@tauri-apps/api/dpi');
  const win = getCurrentWindow();
  const root = document.documentElement;
  if (extra < 1) {
    if (!roomBase) return;
    const base = roomBase;
    roomBase = null;
    await win.setSize(new LogicalSize(base.w, base.h));
    await win.setPosition(new PhysicalPosition(base.x, base.y));
    root.classList.remove('agent-bubble-room');
    root.style.removeProperty('--pet-base-h');
    resize();
    return;
  }
  const factor = (await win.scaleFactor()) || 1;
  const pos = await win.outerPosition();
  if (!roomBase) {
    const inner = await win.innerSize();
    roomBase = {
      w: inner.width / factor,
      h: inner.height / factor,
      x: pos.x,
      y: pos.y,
    };
    root.style.setProperty('--pet-base-h', `${Math.round(roomBase.h)}px`);
    root.classList.add('agent-bubble-room');
  }
  const base = roomBase;
  await win.setSize(new LogicalSize(base.w, base.h + extra));
  // Headroom appears above the pet; the pet stays planted on screen.
  await win.setPosition(new PhysicalPosition(base.x, Math.round(base.y - extra * factor)));
  resize();
}
