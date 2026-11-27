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

/** Inset of the collapsed pill from the stage's top and right edges. */
export const BADGE_INSET = 10;

/**
 * Place a status bubble. In 3D (and whenever a top-pinned bubble would cover
 * the ears) the bottom edge stays a small gap above the ears and the text
 * grows upward. Short 2D text keeps the compact top pin.
 *
 * `earTopInCanvas` is the ear top in the rest pose, not the live bob.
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
 * Pin the collapsed badge to the stage's top-right corner.
 * `restEarTop` is the ear top in the bear's rest pose, canvas-relative.
 * It only decides whether the window needs a little headroom so the pill
 * clears the ears. It is not an animation sample, and the pill's pixel
 * position does not follow the head.
 */
export function layoutStatusBadge(
  el: HTMLElement,
  _canvasWidth: number,
  canvasHeight: number,
  restEarTop: number,
): BubbleLayout {
  const height = Math.max(1, canvasHeight);
  el.classList.add('anchor-badge');
  el.classList.remove('anchor-above');
  el.style.left = 'auto';
  el.style.transform = 'none';
  el.style.right = `${BADGE_INSET}px`;

  const pill = el.querySelector<HTMLElement>('.agent-status-pill');
  const pillH = Math.max(22, Math.round(pill?.offsetHeight || 24));
  const tip = el.querySelector<HTMLElement>('.agent-status-tip.is-open');
  const tipH = tip && tip.offsetHeight > 0 ? Math.round(tip.offsetHeight) + 6 : 0;
  const ear = Number.isFinite(restEarTop) ? restEarTop : height * 0.12;
  // Lift only as far as the rest pose needs. Typing bob does not change this.
  const overlap = Math.max(0, BADGE_INSET + pillH + BUBBLE_EAR_GAP - ear);
  const pillTop = BADGE_INSET - overlap;
  const tipTop = pillTop - tipH;
  const aboveCanvas = Math.max(0, -Math.min(pillTop, tipTop));
  const extra = aboveCanvas > 0 ? Math.ceil(aboveCanvas + BUBBLE_TOP_MARGIN) : 0;

  el.style.top = 'auto';
  el.style.bottom = `${Math.round(height - pillTop - pillH)}px`;
  return { anchored: true, extra };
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
