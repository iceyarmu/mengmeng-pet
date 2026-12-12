import { catAudio } from './audio';
import { formatAgentUsageMeta, localizeAgentStatusText, isOpaqueSessionId } from './agentCompanionLabel';
import { t } from './i18n';

function resolveCacheHitLabel(): string {
  const localized = t('agent.cache_hit');
  return localized && localized !== 'agent.cache_hit' ? localized : 'cache';
}

export type AgentStatusKind = 'working' | 'thinking' | 'waiting' | 'done' | 'error' | 'idle';
export type AgentActionKind =
  | 'happy'
  | 'pet'
  | 'angry'
  | 'curious'
  | 'sleep'
  | 'wake'
  | 'tail_pat';

export interface AgentCompanionEvent {
  kind: 'status' | 'action' | 'bubble';
  status?: AgentStatusKind | string;
  action?: AgentActionKind | string;
  source?: string;
  session?: string;
  text?: string;
  tool?: string;
  autoType?: boolean;
  sound?: boolean;
  ttlMs?: number;
  ts?: number;
  cost?: number;
  currency?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  /** Parallel tasks stack. Omit both spellings to keep one bubble per source. */
  taskId?: string;
  task_id?: string;
  taskLabel?: string;
  task_label?: string;
  /** Codex thread / session id for `codex://threads/<id>`. */
  threadId?: string;
  thread_id?: string;
  cwd?: string;
  /** Parent process of the hook, when the desktop app recorded one. */
  pid?: number;
}

export interface CodexFocusTarget {
  source: string;
  threadId: string;
  cwd: string;
  pid: number | null;
}

export interface AgentCompanionTarget {
  isListeningToMusic(now: number): boolean;
  onKeyDown(vk: number, repeat?: boolean): void;
  onKeyUp(vk: number): void;
  triggerCuriousDemo(duration?: number): void;
  triggerCrossDemo(): void;
  triggerSleepDemo(): void;
  triggerHappyDemo?(duration?: number): void;
  triggerBoopDemo?(): void;
  triggerChinScratchDemo?(duration?: number): void;
  triggerDizzyDemo?(duration?: number): void;
  triggerWakeDemo?(): void;
  triggerTailPatDemo?(): void;
}

// Full-keyboard coding key pools split by left/right paw for natural randomized alternation
const LEFT_CODING_VKS: readonly number[] = [
  // Home / core letters (weighted higher)
  0x41, 0x53, 0x44, 0x46, 0x47, 0x45, 0x52, 0x54, 0x43, 0x56,
  0x41, 0x53, 0x44, 0x46, 0x45, 0x52, 0x54,
  // Outer left letters & numbers
  0x51, 0x57, 0x5a, 0x58, 0x42,
  0x31, 0x32, 0x33, 0x34, 0x35,
];

const RIGHT_CODING_VKS: readonly number[] = [
  // Home / core letters (weighted higher)
  0x48, 0x4a, 0x4b, 0x4c, 0x49, 0x4f, 0x50, 0x55, 0x4e, 0x4d, 0x59,
  0x49, 0x4c, 0x4e, 0x4f, 0x50, 0x55,
  // Code punctuation & numbers (- = [ ] ; ' , . / 6-0)
  0xba, 0xbc, 0xbe, 0xbf, 0xdb, 0xdd, 0xde, 0xbd, 0xbb,
  0x36, 0x37, 0x38, 0x39, 0x30,
];

export interface BubbleSummaryCounts {
  waiting: number;
  error: number;
  done: number;
  running: number;
}

export type AgentBubbleHeadwearTier = 'none' | 'crown' | 'hat' | 'tall';

export interface AgentBubbleAnchorInput {
  stageHeight: number;
  peekEdge: 'none' | 'left' | 'right';
  is3D: boolean;
  keyboardLayout: string;
  headphonesOn: boolean;
  catBreed: string;
  /** Top-of-head accessory clearance tier (Golden Crown, Plaza hats, fishing straw hat, tall wizard/chef/halo hats). */
  headwear?: AgentBubbleHeadwearTier;
}

export interface AgentBubbleAnchorResult {
  /** Desired CSS `bottom` distance from the window bottom edge so the lowest bubble hugs right above the pet/hat. */
  desiredBottomPx: number;
  /** Space already available inside the un-extended pet stage above the bottom-most bubble anchor (can be negative for tall hats). */
  builtInHeadroomPx: number;
}

/**
 * Computes the vertical bottom-anchor for the upward-stacking agent bubble container.
 * - Normal mode: clears ears / Naiwa's tall standing silhouette / headphones / Golden Crown / Plaza hats with comfortable breathing room.
 * - Edge-peek mode (`left` / `right`): hugs just above the peeking head + any active headwear.
 * - When tall headwear reaches near the top of `#pet-stage`, `builtInHeadroomPx` may go negative so the native window
 *   transparently expands upward via `bubble_headroom` while keeping the pet anchored at the same screen bottom (#177).
 */
export function computeAgentBubbleAnchor(input: AgentBubbleAnchorInput): AgentBubbleAnchorResult {
  const stageH = Math.max(1, input.stageHeight);
  const topMargin = 6;
  const gapAbovePet = Math.max(7, Math.min(12, Math.round(stageH * 0.024)));
  const isDafeiyu = input.catBreed === 'dafeiyu';
  const isNaiwa = input.catBreed === 'naiwa';
  const layout = input.keyboardLayout;
  const headwear: AgentBubbleHeadwearTier = input.headwear ?? 'none';

  let headTopFrac: number;
  if (input.peekEdge === 'left' || input.peekEdge === 'right') {
    headTopFrac = isDafeiyu ? 0.285 : isNaiwa ? 0.235 : 0.268;
  } else if (isDafeiyu) {
    headTopFrac = layout === '108' ? 0.195 : layout === '98' ? 0.205 : 0.215;
  } else if (isNaiwa) {
    // Standing 3D Naiwa frog reaches noticeably higher than a seated cat
    headTopFrac = layout === '108' ? 0.166 : layout === '98' ? 0.142 : 0.118;
  } else if (input.is3D) {
    if (layout === '108') headTopFrac = input.headphonesOn ? 0.165 : 0.188;
    else if (layout === '98') headTopFrac = input.headphonesOn ? 0.142 : 0.164;
    else headTopFrac = input.headphonesOn ? 0.120 : 0.142;
  } else {
    if (layout === '108') headTopFrac = input.headphonesOn ? 0.105 : 0.135;
    else if (layout === '98') headTopFrac = input.headphonesOn ? 0.120 : 0.152;
    else headTopFrac = input.headphonesOn ? 0.136 : 0.172;
  }

  // Lift bubble cleanly above Golden Crown / Plaza hats / fishing straw hat so headwear is never obscured
  if (headwear === 'crown') {
    headTopFrac -= isNaiwa ? 0.078 : 0.074;
  } else if (headwear === 'hat') {
    headTopFrac -= isNaiwa ? 0.098 : 0.092;
  } else if (headwear === 'tall') {
    headTopFrac -= isNaiwa ? 0.145 : 0.140;
  }

  const rawAnchorTopPx = Math.round(stageH * headTopFrac) - gapAbovePet;
  return {
    desiredBottomPx: Math.max(0, Math.round(stageH - rawAnchorTopPx)),
    builtInHeadroomPx: rawAnchorTopPx - topMargin,
  };
}

export interface AgentCompanionOptions {
  /** Column that holds one pill per task. Newest sits at the bottom, nearest the pet. */
  stackEl: HTMLElement | null;
  getTarget: () => AgentCompanionTarget | null;
  is3DTarget: () => boolean;
  allowSound: () => boolean;
  /** Called after the stack changes so the window can keep every bubble on screen. */
  onBubbleFrame?: (el: HTMLElement | null) => void;
  /** User clicked 收起 or the collapsed pill. Not fired when settings restore the mode. */
  onCollapsedChange?: (collapsed: boolean) => void;
  /** A finished-only pill was clicked. The caller focuses Codex. */
  onOpenSource?: (target: CodexFocusTarget) => void;
  /** Skip pet reactions. Screenshots use this so a pose stays put. */
  enableReactions?: boolean;
  isTypingBlocked?: () => boolean;
  summaryText?: (counts: BubbleSummaryCounts, latest: string) => string;
}

const MAX_VISIBLE_BUBBLES = 4;

export type PillLevel = 'waiting' | 'error' | 'done' | 'running';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(name: string, attrs: Record<string, string>): SVGElement {
  const el = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}

const ICON_STROKE = {
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '1.9',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
};

/** Line icon from the status-pill reference, in a 24 viewBox scaled to the pill in CSS. */
export function createStatusIcon(level: PillLevel): SVGSVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }) as SVGSVGElement;
  svg.classList.add('agent-status-icon');
  if (level === 'waiting') {
    svg.append(
      svgEl('path', { ...ICON_STROKE, d: 'M12 5v8', 'stroke-width': '2.6' }),
      svgEl('circle', { cx: '12', cy: '18', r: '1.4', fill: 'currentColor', stroke: 'none' }),
    );
  } else if (level === 'error') {
    svg.append(
      svgEl('path', { ...ICON_STROKE, d: 'M12 3 22 20H2L12 3Z' }),
      svgEl('path', { ...ICON_STROKE, d: 'M12 9v4.5' }),
      svgEl('circle', { cx: '12', cy: '16.8', r: '1', fill: 'currentColor', stroke: 'none' }),
    );
  } else if (level === 'done') {
    svg.append(svgEl('path', { ...ICON_STROKE, d: 'm5 12 4.5 4.5L19 7', 'stroke-width': '2.8' }));
  } else {
    const hand = svgEl('path', { ...ICON_STROKE, d: 'M12 3v9h9' });
    hand.classList.add('agent-status-hand');
    svg.append(svgEl('circle', { ...ICON_STROKE, cx: '12', cy: '12', r: '9' }), hand);
  }
  return svg;
}

/** Flat tinted count badge. The same element the collapsed stack and the preview use. */
export function createStatusPill(level: PillLevel, count: string): HTMLButtonElement {
  const pill = document.createElement('button');
  pill.type = 'button';
  pill.className = 'agent-status-pill';
  pill.dataset.level = level;
  const num = document.createElement('span');
  num.className = 'agent-status-count';
  num.textContent = count;
  pill.append(createStatusIcon(level), num);
  return pill;
}

interface BubbleSlot {
  key: string;
  source: string;
  taskId: string;
  threadId: string;
  cwd: string;
  pid: number | null;
  status: AgentStatusKind;
  wantsType: boolean;
  el: HTMLDivElement;
  ttl: number | null;
  updatedAt: number;
  rawText: string;
}

function eventTaskId(ev: AgentCompanionEvent): string {
  return (ev.taskId || ev.task_id || ev.session || '').trim();
}

function eventTaskLabel(ev: AgentCompanionEvent): string {
  return (ev.taskLabel || ev.task_label || '').trim();
}

function eventThreadId(ev: AgentCompanionEvent): string {
  return (ev.threadId || ev.thread_id || '').trim();
}

function eventCwd(ev: AgentCompanionEvent): string {
  return (ev.cwd || '').trim();
}

function slotKey(source: string | undefined, taskId: string): string {
  return `${(source || '').trim()}\u0000${taskId}`;
}

export function formatBubbleSummary(
  tr: (key: string, vars?: Record<string, string | number>) => string,
  counts: BubbleSummaryCounts,
  latest: string,
): string {
  const parts: string[] = [];
  if (counts.waiting) parts.push(tr('menu.summary_waiting', { n: counts.waiting }));
  if (counts.error) parts.push(tr('menu.summary_error', { n: counts.error }));
  if (counts.running) parts.push(tr('menu.summary_running', { n: counts.running }));
  if (counts.done) parts.push(tr('menu.summary_done', { n: counts.done }));
  const sep = tr('menu.summary_join');
  const head = parts.join(sep && sep !== 'menu.summary_join' ? sep : '，');
  return latest ? `${head}\n${latest}` : head;
}

export class AgentCompanionController {
  private readonly stackEl: HTMLElement | null;
  private readonly getTarget: () => AgentCompanionTarget | null;
  private readonly is3DTarget: () => boolean;
  private readonly allowSound: () => boolean;
  private readonly onBubbleFrame: ((el: HTMLElement | null) => void) | null;
  private readonly onCollapsedChange: ((collapsed: boolean) => void) | null;
  private readonly onOpenSource: ((target: CodexFocusTarget) => void) | null;
  private readonly enableReactions: boolean;
  private summaryText: ((counts: BubbleSummaryCounts, latest: string) => string) | null;

  private readonly slots = new Map<string, BubbleSlot>();
  private readonly isTypingBlocked?: () => boolean;
  private collapsed = false;
  private collapseLabel = '收起';
  private bouncePending = false;
  private tooltipPinned = false;
  private activeStatus: AgentStatusKind = 'idle';
  private privacyPaused = false;
  private autoTyping = false;
  private realUserInputUntil = 0;
  private typeTimer: number | null = null;
  private releaseTimers = new Set<number>();
  private heldVirtualVks = new Set<number>();
  private burstRemaining = 0;
  private burstMinDelayMs = 75;
  private burstSpanDelayMs = 90;
  private lastHand: 'L' | 'R' = 'L';
  private lastVirtualVk = 0;
  private lastSoundAt = 0;

  constructor(opts: AgentCompanionOptions) {
    this.isTypingBlocked = opts.isTypingBlocked;
    this.stackEl = opts.stackEl;
    this.getTarget = opts.getTarget;
    this.is3DTarget = opts.is3DTarget;
    this.allowSound = opts.allowSound;
    this.onBubbleFrame = opts.onBubbleFrame ?? null;
    this.onCollapsedChange = opts.onCollapsedChange ?? null;
    this.onOpenSource = opts.onOpenSource ?? null;
    this.enableReactions = opts.enableReactions !== false;
    this.summaryText = opts.summaryText ?? null;
  }

  /** Restore the saved mode. Does not notify `onCollapsedChange`. */
  public setCollapsed(collapsed: boolean): void {
    if (this.collapsed === collapsed) return;
    this.applyCollapsed(collapsed);
  }

  public setCollapseLabel(label: string): void {
    const next = label.trim() || '收起';
    if (next === this.collapseLabel) return;
    this.collapseLabel = next;
    if (!this.collapsed && this.slots.size > 0) this.paintStack();
  }

  public setSummaryText(fn: ((counts: BubbleSummaryCounts, latest: string) => string) | null): void {
    this.summaryText = fn;
    if (this.collapsed && this.slots.size > 0) this.paintStack();
  }

  /** Keep the hover tooltip open. Used by screenshot pages. */
  public pinTooltip(open: boolean): void {
    this.tooltipPinned = open;
    if (this.collapsed) this.paintStack();
  }

  public setPrivacyMode(active: boolean): void {
    this.privacyPaused = Boolean(active);
    if (this.privacyPaused) {
      this.releaseAllVirtualKeys();
      this.clearAllBubbles();
    }
  }

  /** Pause synthetic coding keystrokes briefly so the user's real keyboard/mouse always wins. */
  public notifyRealUserInput(): void {
    if (!this.autoTyping) return;
    this.realUserInputUntil = performance.now() + 1800;
    this.releaseAllVirtualKeys();
  }

  public syncExternalActivityState(): void {
    this.syncMotion();
  }

  public handleEvent(ev: AgentCompanionEvent): void {
    if (!ev || typeof ev !== 'object') return;
    if (this.privacyPaused) return;

    const target = this.isTypingBlocked?.() ? null : this.getTarget();
    const is3d = this.is3DTarget();
    const ttl = Math.max(1200, Math.min(300_000, ev.ttlMs ?? 6500));

    if (ev.kind === 'action' && ev.action) {
      this.dispatchAction(ev.action, target, is3d);
      if (ev.text) this.upsertBubble(ev, ev.text, 'info', false, ttl);
      if (ev.sound && this.allowSound()) {
        this.playNoticeThrottled(ev.action === 'angry' ? 'error' : 'done');
      }
      this.syncMotion();
      return;
    }

    if (ev.kind === 'bubble') {
      if (ev.text) this.upsertBubble(ev, ev.text, 'info', false, ttl);
      else this.removeBubble(ev);
      this.syncMotion();
      return;
    }

    const status = (ev.status || 'idle').toLowerCase() as AgentStatusKind;

    switch (status) {
      case 'working':
        this.upsertBubble(ev, ev.text || t('agent.status.writing_code'), 'working', ev.autoType !== false, ev.ttlMs ?? 45_000);
        break;
      case 'thinking':
        if (this.enableReactions) target?.triggerCuriousDemo(is3d ? 2.6 : 2600);
        this.upsertBubble(ev, ev.text || t('agent.status.thinking'), 'thinking', Boolean(ev.autoType), ev.ttlMs ?? 35_000);
        break;
      case 'waiting':
        if (this.enableReactions) target?.triggerCuriousDemo(is3d ? 4.2 : 4200);
        this.upsertBubble(ev, ev.text || t('agent.status.awaiting_confirm'), 'waiting', false, ev.ttlMs ?? 90_000);
        if (ev.sound !== false && this.allowSound()) this.playNoticeThrottled('waiting');
        break;
      case 'done':
        if (this.enableReactions) {
          if (target?.triggerHappyDemo) target.triggerHappyDemo(is3d ? 2.8 : 2800);
          else target?.triggerCuriousDemo(is3d ? 2.2 : 2200);
        }
        this.upsertBubble(ev, ev.text || t('agent.status.done'), 'done', false, ev.ttlMs ?? 6_500);
        if (ev.sound !== false && this.allowSound()) this.playNoticeThrottled('done');
        break;
      case 'error':
        if (this.enableReactions) target?.triggerCrossDemo();
        this.upsertBubble(ev, ev.text || t('agent.status.error'), 'error', false, ev.ttlMs ?? 8_500);
        if (ev.sound !== false && this.allowSound()) this.playNoticeThrottled('error');
        break;
      default:
        if (ev.text) this.upsertBubble(ev, ev.text, 'info', false, ev.ttlMs ?? 3_200);
        else this.removeBubble(ev);
        break;
    }
    this.syncMotion();
  }

  private dispatchAction(
    action: string,
    target: AgentCompanionTarget | null,
    is3d: boolean,
  ): void {
    if (!target) return;
    switch (action.toLowerCase()) {
      case 'happy':
      case 'pet':
        if (target.triggerHappyDemo) {
          target.triggerHappyDemo(is3d ? 2.8 : 2800);
        } else {
          target.triggerCuriousDemo(is3d ? 2.4 : 2400);
        }
        break;
      case 'angry':
        target.triggerCrossDemo();
        break;
      case 'boop':
        target.triggerBoopDemo?.();
        break;
      case 'chin':
        if (target.triggerChinScratchDemo) {
          target.triggerChinScratchDemo(is3d ? 2.8 : 2800);
        } else if (target.triggerHappyDemo) {
          target.triggerHappyDemo(is3d ? 2.8 : 2800);
        }
        break;
      case 'dizzy':
        target.triggerDizzyDemo?.(is3d ? 3.8 : 3800);
        break;
      case 'curious':
        target.triggerCuriousDemo(is3d ? 3.5 : 3500);
        break;
      case 'sleep':
        target.triggerSleepDemo();
        break;
      case 'wake':
        if (target.triggerWakeDemo) {
          target.triggerWakeDemo();
        } else {
          target.triggerCuriousDemo(is3d ? 1.5 : 1500);
        }
        break;
      case 'tail_pat':
        if (target.triggerTailPatDemo) {
          target.triggerTailPatDemo();
        } else {
          target.onKeyDown(0x0d, false);
          window.setTimeout(() => target.onKeyUp(0x0d), 140);
        }
        break;
    }
  }

  private playNoticeThrottled(kind: 'done' | 'waiting' | 'error'): void {
    const now = performance.now();
    if (now - this.lastSoundAt < 1200) return;
    this.lastSoundAt = now;
    catAudio.playAgentNotice(kind);
  }

  private resetTypingBurst(): void {
    this.burstRemaining = 3 + Math.floor(Math.random() * 11);
    const speedRoll = Math.random();
    if (speedRoll < 0.35) {
      // Fast inspired coding flurry
      this.burstMinDelayMs = 52;
      this.burstSpanDelayMs = 56;
    } else if (speedRoll < 0.8) {
      // Steady natural typing cadence
      this.burstMinDelayMs = 80;
      this.burstSpanDelayMs = 82;
    } else {
      // Deliberate / careful editing cadence
      this.burstMinDelayMs = 135;
      this.burstSpanDelayMs = 95;
    }
  }

  private pickNextCodingVk(endOfBurst: boolean): number {
    if (endOfBurst && Math.random() < 0.32 && !this.heldVirtualVks.has(0x0d)) {
      this.lastVirtualVk = 0x0d;
      return 0x0d;
    }
    const actionRoll = Math.random();
    if (actionRoll < 0.08 && this.lastVirtualVk !== 0x20 && !this.heldVirtualVks.has(0x20)) {
      this.lastVirtualVk = 0x20;
      return 0x20;
    }
    if (actionRoll >= 0.08 && actionRoll < 0.115 && !this.heldVirtualVks.has(0x08)) {
      this.lastVirtualVk = 0x08;
      return 0x08;
    }
    const nextHand: 'L' | 'R' =
      Math.random() < 0.68 ? (this.lastHand === 'L' ? 'R' : 'L') : this.lastHand;
    const pool = nextHand === 'L' ? LEFT_CODING_VKS : RIGHT_CODING_VKS;
    const allowRepeat = Math.random() < 0.04;
    let chosen = pool[Math.floor(Math.random() * pool.length)];
    for (let attempt = 0; attempt < 6; attempt++) {
      const candidate = pool[Math.floor(Math.random() * pool.length)];
      if (!this.heldVirtualVks.has(candidate) && (allowRepeat || candidate !== this.lastVirtualVk)) {
        chosen = candidate;
        break;
      }
    }
    this.lastHand = nextHand;
    this.lastVirtualVk = chosen;
    return chosen;
  }

  private startAutoTyping(): void {
    if (this.autoTyping) return;
    this.autoTyping = true;
    this.lastHand = Math.random() < 0.5 ? 'L' : 'R';
    this.resetTypingBurst();
    this.scheduleNextVirtualKey(40 + Math.floor(Math.random() * 80));
  }

  private stopAutoTyping(): void {
    this.autoTyping = false;
    if (this.typeTimer !== null) {
      window.clearTimeout(this.typeTimer);
      this.typeTimer = null;
    }
    this.releaseAllVirtualKeys();
  }

  private releaseAllVirtualKeys(): void {
    for (const id of this.releaseTimers) {
      window.clearTimeout(id);
    }
    this.releaseTimers.clear();
    const target = this.getTarget();
    for (const vk of this.heldVirtualVks) {
      target?.onKeyUp(vk);
    }
    this.heldVirtualVks.clear();
  }

  private scheduleNextVirtualKey(delayMs: number): void {
    if (!this.autoTyping) return;
    if (this.typeTimer !== null) {
      window.clearTimeout(this.typeTimer);
    }
    this.typeTimer = window.setTimeout(() => {
      this.typeTimer = null;
      if (!this.autoTyping) return;

      const now = performance.now();
      const target = this.getTarget();
      if (this.privacyPaused || this.isTypingBlocked?.() || now < this.realUserInputUntil || target?.isListeningToMusic(now)) {
        this.scheduleNextVirtualKey(260);
        return;
      }

      const endOfBurst = this.burstRemaining <= 1;
      if (target) {
        const vk = this.pickNextCodingVk(endOfBurst);
        target.onKeyDown(vk, false);
        this.heldVirtualVks.add(vk);
        const holdMs = 42 + Math.floor(Math.random() * 73);
        const rid = window.setTimeout(() => {
          this.releaseTimers.delete(rid);
          if (this.heldVirtualVks.delete(vk)) {
            this.getTarget()?.onKeyUp(vk);
          }
        }, holdMs);
        this.releaseTimers.add(rid);
      }

      this.burstRemaining -= 1;
      if (this.burstRemaining <= 0) {
        this.resetTypingBurst();
        const pauseMs =
          Math.random() < 0.16
            ? 950 + Math.floor(Math.random() * 800)
            : 200 + Math.floor(Math.random() * 580);
        this.scheduleNextVirtualKey(pauseMs);
      } else {
        this.scheduleNextVirtualKey(
          this.burstMinDelayMs + Math.floor(Math.random() * this.burstSpanDelayMs),
        );
      }
    }, delayMs);
  }

  private upsertBubble(
    ev: AgentCompanionEvent,
    text: string,
    tone: 'working' | 'thinking' | 'waiting' | 'done' | 'error' | 'info',
    wantsType: boolean,
    ttlMs: number,
  ): void {
    text = localizeAgentStatusText(text, t);
    const stack = this.stackEl;
    if (!stack) return;
    const taskId = eventTaskId(ev);
    const threadId = eventThreadId(ev);
    const cwd = eventCwd(ev);
    const key = slotKey(ev.source, taskId);
    const nextStatus: AgentStatusKind = tone === 'info' ? 'idle' : tone;
    let slot = this.slots.get(key);
    if (!slot && (nextStatus === 'done' || nextStatus === 'error')) {
      slot = this.openSlotForTerminal(ev.source, taskId, threadId);
      if (!slot && taskId && threadId && taskId === threadId) {
        const sameThread = this.slotsForThread(ev.source, threadId);
        if (sameThread.length === 1) slot = sameThread[0];
        else if (sameThread.length > 1) {
          // A session-level "done" must not mark every turn finished or add another finished bubble.
          return;
        }
      }
    }
    if (!slot) {
      const el = document.createElement('div');
      el.className = 'agent-bubble';
      el.setAttribute('role', 'status');
      stack.appendChild(el);
      slot = {
        key,
        source: (ev.source || '').trim(),
        taskId,
        threadId,
        cwd,
        pid: typeof ev.pid === 'number' ? ev.pid : null,
        status: 'idle',
        wantsType: false,
        el,
        ttl: null,
        updatedAt: 0,
        rawText: '',
      };
      this.slots.set(key, slot);
    }
    if (threadId) slot.threadId = threadId;
    if (cwd) slot.cwd = cwd;
    if (typeof ev.pid === 'number') slot.pid = ev.pid;
    const who = ev.source && ev.source !== 'AI' && ev.source !== 'MCP' ? ev.source.trim() : '';
    const label = eventTaskLabel(ev) || (ev.session ? (isOpaqueSessionId(ev.session) ? '' : ev.session.trim()) : '');
    const icon =
      tone === 'working'
        ? '💻'
        : tone === 'thinking'
          ? '🧠'
          : tone === 'waiting'
            ? '⏳'
            : tone === 'done'
              ? '✅'
              : tone === 'error'
                ? '❌'
                : '🐾';
    const head = [who, label].filter(Boolean).join(' · ');
    const full = `${icon} ${head ? `${head} · ` : ''}${text}`.replace(/\s+/g, ' ').trim();
    slot.el.dataset.tone = tone;
    slot.el.dataset.taskId = slot.taskId || taskId;
    let textEl = slot.el.querySelector<HTMLElement>('.agent-bubble-text');
    if (!textEl) {
      textEl = document.createElement('span');
      textEl.className = 'agent-bubble-text';
      slot.el.replaceChildren(textEl);
    }
    textEl.textContent = full;
    const meta = formatAgentUsageMeta(ev, resolveCacheHitLabel());
    let metaEl = slot.el.querySelector<HTMLElement>('.agent-bubble-meta');
    if (meta) {
      if (!metaEl) {
        metaEl = document.createElement('span');
        metaEl.className = 'agent-bubble-meta';
        slot.el.appendChild(metaEl);
      }
      metaEl.textContent = meta;
      slot.el.dataset.hasMeta = '1';
    } else {
      metaEl?.remove();
      delete slot.el.dataset.hasMeta;
    }
    slot.el.title = full;
    slot.el.setAttribute('aria-label', full);
    slot.el.classList.remove('is-clamped');
    if (this.collapsed && nextStatus === 'waiting' && slot.status !== 'waiting') {
      this.bouncePending = true;
    }
    slot.status = nextStatus;
    slot.wantsType = wantsType;
    slot.rawText = text;
    slot.updatedAt = performance.now();
    this.armTtl(slot, ttlMs);
    this.paintStack();
  }

  /** Drop only this source/task bubble. A missing task id clears that source's single bubble. */
  private removeBubble(ev: AgentCompanionEvent): void {
    const key = slotKey(ev.source, eventTaskId(ev));
    const slot = this.slots.get(key);
    if (!slot) return;
    if (slot.ttl !== null) window.clearTimeout(slot.ttl);
    slot.el.remove();
    this.slots.delete(key);
    this.paintStack();
  }

  private clearAllBubbles(): void {
    for (const slot of this.slots.values()) {
      if (slot.ttl !== null) window.clearTimeout(slot.ttl);
      slot.el.remove();
    }
    this.slots.clear();
    this.paintStack();
  }

  private armTtl(slot: BubbleSlot, ms: number): void {
    if (slot.ttl !== null) window.clearTimeout(slot.ttl);
    const key = slot.key;
    const delay = Math.max(1200, Math.min(300_000, ms));
    slot.ttl = window.setTimeout(() => {
      const current = this.slots.get(key);
      if (!current) return;
      current.ttl = null;
      current.el.remove();
      this.slots.delete(key);
      this.paintStack();
      this.syncMotion();
    }, delay);
  }

  private applyCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    this.paintStack();
    this.syncMotion();
  }

  private userSetCollapsed(collapsed: boolean): void {
    if (this.collapsed === collapsed) return;
    this.applyCollapsed(collapsed);
    this.onCollapsedChange?.(collapsed);
  }

  private prefersReducedMotion(): boolean {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  }

  /** Newest update is last in the column, so it sits closest to the pet. */
  private paintStack(): void {
    const stack = this.stackEl;
    if (!stack) return;
    const ordered = [...this.slots.values()].sort((a, b) => a.updatedAt - b.updatedAt);
    const active = ordered.filter((slot) => slot.status !== 'idle');
    stack.replaceChildren();
    stack.classList.toggle('is-collapsed', this.collapsed);

    if (this.collapsed) {
      if (active.length === 0) {
        stack.classList.add('hidden');
        this.scheduleFrame(null);
        return;
      }
      const summary = this.buildSummary(active);
      const tip = document.createElement('div');
      tip.className = 'agent-status-tip';
      if (this.tooltipPinned) tip.classList.add('is-open');
      const tipText = document.createElement('span');
      tipText.className = 'agent-status-tip-text';
      tipText.textContent = summary;
      tip.appendChild(tipText);
      tip.setAttribute('aria-label', summary.replace(/\n/g, '，'));
      const level = this.pillLevel(active);
      const count = this.countForLevel(active, level);
      const pill = createStatusPill(level, count > 99 ? '99+' : String(count));
      const spoken = summary.replace(/\n/g, '，');
      pill.title = spoken;
      pill.setAttribute('aria-label', spoken);
      if (this.bouncePending && !this.prefersReducedMotion()) pill.classList.add('is-bouncing');
      this.bouncePending = false;
      const openTip = () => {
        tip.classList.add('is-open');
        this.scheduleFrame(stack);
      };
      const closeTip = () => {
        if (this.tooltipPinned) return;
        tip.classList.remove('is-open');
        this.scheduleFrame(stack);
      };
      const staysOnTip = (ev: MouseEvent) => {
        const next = ev.relatedTarget;
        return next instanceof Node && (next === pill || next === tip || pill.contains(next) || tip.contains(next));
      };
      pill.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (level === 'done') {
          const done = active.filter((slot) => slot.status === 'done');
          const target = this.focusTarget(done);
          this.dismissSlots(done);
          if (target) this.onOpenSource?.(target);
          return;
        }
        this.userSetCollapsed(false);
      });
      pill.addEventListener('mouseenter', openTip);
      pill.addEventListener('mouseleave', (ev) => {
        if (!staysOnTip(ev)) closeTip();
      });
      tip.addEventListener('mouseenter', openTip);
      tip.addEventListener('mouseleave', (ev) => {
        if (!staysOnTip(ev)) closeTip();
      });
      pill.addEventListener('focus', openTip);
      pill.addEventListener('blur', closeTip);
      stack.append(tip, pill);
      stack.classList.remove('hidden');
      this.scheduleFrame(stack);
      return;
    }

    const hiddenCount = Math.max(0, ordered.length - MAX_VISIBLE_BUBBLES);
    const visible = ordered.slice(hiddenCount);
    const hidden = ordered.slice(0, hiddenCount);
    if (ordered.length > 0) {
      const collapse = document.createElement('button');
      collapse.type = 'button';
      collapse.className = 'agent-bubble-collapse';
      collapse.textContent = this.collapseLabel;
      collapse.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.userSetCollapsed(true);
      });
      stack.appendChild(collapse);
    }
    if (hiddenCount > 0) {
      const more = document.createElement('div');
      more.className = 'agent-bubble-more';
      more.textContent = `+${hiddenCount}`;
      const titles = hidden.map((s) => s.el.getAttribute('aria-label') || '').filter(Boolean);
      more.title = titles.join('\n');
      stack.appendChild(more);
    }
    visible.forEach((slot, index) => {
      const depth = visible.length - 1 - index;
      slot.el.style.opacity = depth === 0 ? '1' : depth === 1 ? '0.9' : '0.78';
      stack.appendChild(slot.el);
    });
    stack.classList.toggle('hidden', this.slots.size === 0);
    this.scheduleFrame(this.slots.size ? stack : null);
  }

  private scheduleFrame(el: HTMLElement | null): void {
    requestAnimationFrame(() => {
      if (el) {
        for (const bubble of el.querySelectorAll<HTMLElement>('.agent-bubble')) this.clampBubble(bubble);
        for (const tip of el.querySelectorAll<HTMLElement>('.agent-status-tip.is-open')) this.clampTip(tip);
      }
      this.onBubbleFrame?.(el);
    });
  }

  private pillLevel(active: BubbleSlot[]): PillLevel {
    if (active.some((slot) => slot.status === 'waiting')) return 'waiting';
    if (active.some((slot) => slot.status === 'error')) return 'error';
    if (active.some((slot) => slot.status === 'working' || slot.status === 'thinking')) return 'running';
    return 'done';
  }

  /** The badge number is only the tasks in the visible state, not every open task. */
  private countForLevel(active: BubbleSlot[], level: PillLevel): number {
    if (level === 'waiting') return active.filter((slot) => slot.status === 'waiting').length;
    if (level === 'error') return active.filter((slot) => slot.status === 'error').length;
    if (level === 'done') return active.filter((slot) => slot.status === 'done').length;
    return active.filter((slot) => slot.status === 'working' || slot.status === 'thinking').length;
  }

  private slotsForThread(source: string | undefined, threadId: string): BubbleSlot[] {
    const src = (source || '').trim();
    if (!threadId) return [];
    return [...this.slots.values()].filter(
      (slot) => slot.source === src && (slot.threadId === threadId || slot.taskId === threadId),
    );
  }

  private openSlots(source: string | undefined, threadId = ''): BubbleSlot[] {
    const src = (source || '').trim();
    return [...this.slots.values()].filter((slot) => {
      if (slot.source !== src) return false;
      if (slot.status !== 'working' && slot.status !== 'thinking' && slot.status !== 'waiting') return false;
      return !threadId || slot.threadId === threadId || slot.taskId === threadId;
    });
  }

  /**
   * A Codex Stop sometimes arrives keyed by the thread id while the live turn
   * was keyed by `turn_id`. Close that one open turn instead of adding a second
   * finished bubble.
   */
  private openSlotForTerminal(source: string | undefined, taskId: string, threadId: string): BubbleSlot | undefined {
    const ids = [taskId, threadId].filter(Boolean);
    const hits = this.openSlots(source).filter((slot) => ids.includes(slot.taskId) || (slot.threadId !== '' && ids.includes(slot.threadId)));
    return hits.length === 1 ? hits[0] : undefined;
  }

  private focusTarget(done: BubbleSlot[]): CodexFocusTarget | null {
    const slot = [...done].sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (!slot) return null;
    return { source: slot.source, threadId: slot.threadId, cwd: slot.cwd, pid: slot.pid };
  }

  private dismissSlots(slots: BubbleSlot[]): void {
    for (const slot of slots) {
      if (slot.ttl !== null) window.clearTimeout(slot.ttl);
      slot.el.remove();
      this.slots.delete(slot.key);
    }
    this.paintStack();
    this.syncMotion();
  }

  private buildSummary(active: BubbleSlot[]): string {
    const counts: BubbleSummaryCounts = {
      waiting: active.filter((slot) => slot.status === 'waiting').length,
      error: active.filter((slot) => slot.status === 'error').length,
      done: active.filter((slot) => slot.status === 'done').length,
      running: active.filter((slot) => slot.status === 'working' || slot.status === 'thinking').length,
    };
    const latest = active[active.length - 1]?.rawText ?? '';
    if (this.summaryText) return this.summaryText(counts, latest);
    const parts: string[] = [];
    if (counts.waiting) parts.push(`${counts.waiting} 个等你确认`);
    if (counts.error) parts.push(`${counts.error} 个出错`);
    if (counts.running) parts.push(`${counts.running} 个运行中`);
    if (counts.done) parts.push(`${counts.done} 个完成`);
    return latest ? `${parts.join('，')}\n${latest}` : parts.join('，');
  }

  /** One rendered line, using the bubble's real font so YaHei and emoji match. */
  private measureLine(el: HTMLElement): number {
    const style = getComputedStyle(el);
    const probe = document.createElement('div');
    probe.textContent = '书签Ag💻';
    probe.style.cssText = [
      'position:absolute',
      'visibility:hidden',
      'pointer-events:none',
      'left:0',
      'top:0',
      'padding:0',
      'border:0',
      'margin:0',
      'white-space:nowrap',
      `font:${style.font}`,
      `line-height:${style.lineHeight}`,
    ].join(';');
    el.appendChild(probe);
    const h = probe.offsetHeight;
    probe.remove();
    return h > 0 ? h : parseFloat(style.lineHeight) || 18;
  }

  private clampTip(el: HTMLElement): void {
    const maxLines = 5;
    el.classList.remove('is-clamped');
    const textEl = el.querySelector<HTMLElement>('.agent-status-tip-text') ?? el;
    textEl.style.maxHeight = '';
    const line = this.measureLine(textEl);
    if (textEl.scrollHeight > line * maxLines + 1) {
      el.classList.add('is-clamped');
      textEl.style.maxHeight = `${Math.round(line * maxLines)}px`;
    }
  }

  private clampBubble(el: HTMLElement): void {
    const maxLines = 5;
    el.classList.remove('is-clamped', 'is-multiline');
    el.style.maxHeight = '';
    el.style.height = '';
    const textEl = el.querySelector<HTMLElement>('.agent-bubble-text') ?? el;
    textEl.style.maxHeight = '';
    const line = this.measureLine(el);
    const full = textEl.scrollHeight;
    el.classList.toggle('is-multiline', full > line + 1);
    if (full > line * maxLines + 1) {
      el.classList.add('is-clamped');
      textEl.style.maxHeight = `${Math.round(line * maxLines)}px`;
    } else {
      textEl.style.maxHeight = '';
    }
  }

  /** Typing only while the highest-priority task is still working. */
  private syncMotion(): void {
    const order: AgentStatusKind[] = ['waiting', 'error', 'done', 'working', 'thinking'];
    let top: AgentStatusKind = 'idle';
    for (const status of order) {
      if ([...this.slots.values()].some((slot) => slot.status === status)) {
        top = status;
        break;
      }
    }
    this.activeStatus = top;
    const type =
      !this.isTypingBlocked?.() && top === 'working' &&
      [...this.slots.values()].some((slot) => slot.status === 'working' && slot.wantsType);
    if (type) this.startAutoTyping();
    else this.stopAutoTyping();
  }

  public getActiveSessionCount(): number {
    return this.slots.size;
  }

  public getStatus(): AgentStatusKind {
    return this.activeStatus;
  }

  public dispose(): void {
    this.clearAllBubbles();
    this.stopAutoTyping();
  }
}
