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

interface RoomBase {
  w: number;
  h: number;
  x: number;
  y: number;
}

let roomBase: RoomBase | null = null;
let roomTask: Promise<void> = Promise.resolve();

/** Grow the Tauri window upward so a bubble raised above the ears is not clipped. */
export function applyBubbleHeadroom(extra: number, resize: () => void): Promise<void> {
  roomTask = roomTask.then(() => applyBubbleHeadroomNow(extra, resize)).catch(() => undefined);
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
