import { catAudio } from './audio';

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
  text?: string;
  tool?: string;
  autoType?: boolean;
  sound?: boolean;
  ttlMs?: number;
  ts?: number;
  /** Parallel tasks stack. Omit both spellings to keep one bubble per source. */
  taskId?: string;
  task_id?: string;
  taskLabel?: string;
  task_label?: string;
}

export interface AgentCompanionTarget {
  onKeyDown(vk: number, repeat?: boolean): void;
  onKeyUp(vk: number): void;
  triggerCuriousDemo(duration?: number): void;
  triggerCrossDemo(): void;
  triggerSleepDemo(): void;
  triggerHappyDemo?(duration?: number): void;
  triggerWakeDemo?(): void;
  triggerTailPatDemo?(): void;
}

// Natural coding keystroke VKs (home-row letters, symbols, space, enter, backspace)
const CODING_VKS: readonly number[] = [
  0x41, 0x43, 0x44, 0x45, 0x46, 0x47, 0x49, 0x4c, 0x4d, 0x4e,
  0x4f, 0x50, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x20,
  0x20, 0x0d, 0x08, 0xbc, 0xbe,
];

export interface AgentCompanionOptions {
  /** Column that holds one pill per task. Newest sits at the bottom, nearest the pet. */
  stackEl: HTMLElement | null;
  getTarget: () => AgentCompanionTarget | null;
  is3DTarget: () => boolean;
  allowSound: () => boolean;
  /** Called after the stack changes so the window can keep every bubble on screen. */
  onBubbleFrame?: (el: HTMLElement | null) => void;
}

const MAX_VISIBLE_BUBBLES = 4;

interface BubbleSlot {
  key: string;
  status: AgentStatusKind;
  wantsType: boolean;
  el: HTMLDivElement;
  ttl: number | null;
  updatedAt: number;
}

function eventTaskId(ev: AgentCompanionEvent): string {
  return (ev.taskId || ev.task_id || '').trim();
}

function eventTaskLabel(ev: AgentCompanionEvent): string {
  return (ev.taskLabel || ev.task_label || '').trim();
}

function slotKey(source: string | undefined, taskId: string): string {
  return `${(source || '').trim()}\u0000${taskId}`;
}

export class AgentCompanionController {
  private readonly stackEl: HTMLElement | null;
  private readonly getTarget: () => AgentCompanionTarget | null;
  private readonly is3DTarget: () => boolean;
  private readonly allowSound: () => boolean;
  private readonly onBubbleFrame: ((el: HTMLElement | null) => void) | null;

  private readonly slots = new Map<string, BubbleSlot>();
  private activeStatus: AgentStatusKind = 'idle';
  private privacyPaused = false;
  private autoTyping = false;
  private realUserInputUntil = 0;
  private typeTimer: number | null = null;
  private releaseTimers = new Set<number>();
  private heldVirtualVks = new Set<number>();
  private burstRemaining = 0;
  private lastSoundAt = 0;

  constructor(opts: AgentCompanionOptions) {
    this.stackEl = opts.stackEl;
    this.getTarget = opts.getTarget;
    this.is3DTarget = opts.is3DTarget;
    this.allowSound = opts.allowSound;
    this.onBubbleFrame = opts.onBubbleFrame ?? null;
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

  public handleEvent(ev: AgentCompanionEvent): void {
    if (!ev || typeof ev !== 'object') return;
    if (this.privacyPaused) return;

    const target = this.getTarget();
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
        this.upsertBubble(ev, ev.text || '写代码中…', 'working', ev.autoType !== false, ev.ttlMs ?? 45_000);
        break;
      case 'thinking':
        target?.triggerCuriousDemo(is3d ? 2.6 : 2600);
        this.upsertBubble(ev, ev.text || '思考中…', 'thinking', Boolean(ev.autoType), ev.ttlMs ?? 35_000);
        break;
      case 'waiting':
        target?.triggerCuriousDemo(is3d ? 4.2 : 4200);
        this.upsertBubble(ev, ev.text || '等你确认操作', 'waiting', false, ev.ttlMs ?? 90_000);
        if (ev.sound !== false && this.allowSound()) this.playNoticeThrottled('waiting');
        break;
      case 'done':
        if (target?.triggerHappyDemo) target.triggerHappyDemo(is3d ? 2.8 : 2800);
        else target?.triggerCuriousDemo(is3d ? 2.2 : 2200);
        this.upsertBubble(ev, ev.text || '任务完成！', 'done', false, ev.ttlMs ?? 6_500);
        if (ev.sound !== false && this.allowSound()) this.playNoticeThrottled('done');
        break;
      case 'error':
        target?.triggerCrossDemo();
        this.upsertBubble(ev, ev.text || '任务出错了', 'error', false, ev.ttlMs ?? 8_500);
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

  private startAutoTyping(): void {
    if (this.autoTyping) return;
    this.autoTyping = true;
    this.burstRemaining = 5 + Math.floor(Math.random() * 7);
    this.scheduleNextVirtualKey(40);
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
      if (this.privacyPaused || now < this.realUserInputUntil) {
        this.scheduleNextVirtualKey(260);
        return;
      }

      const target = this.getTarget();
      if (target) {
        const vk = CODING_VKS[Math.floor(Math.random() * CODING_VKS.length)];
        target.onKeyDown(vk, false);
        this.heldVirtualVks.add(vk);
        const holdMs = 55 + Math.floor(Math.random() * 55);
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
        this.burstRemaining = 5 + Math.floor(Math.random() * 8);
        this.scheduleNextVirtualKey(260 + Math.floor(Math.random() * 340));
      } else {
        this.scheduleNextVirtualKey(75 + Math.floor(Math.random() * 105));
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
    const stack = this.stackEl;
    if (!stack) return;
    const taskId = eventTaskId(ev);
    const key = slotKey(ev.source, taskId);
    let slot = this.slots.get(key);
    if (!slot) {
      const el = document.createElement('div');
      el.className = 'agent-bubble';
      el.setAttribute('role', 'status');
      stack.appendChild(el);
      slot = { key, status: 'idle', wantsType: false, el, ttl: null, updatedAt: 0 };
      this.slots.set(key, slot);
    }
    const who = ev.source && ev.source !== 'AI' && ev.source !== 'MCP' ? ev.source.trim() : '';
    const label = eventTaskLabel(ev);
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
    slot.el.dataset.taskId = taskId;
    slot.el.textContent = full;
    slot.el.title = full;
    slot.el.setAttribute('aria-label', full);
    slot.el.classList.remove('is-clamped');
    slot.status = tone === 'info' ? 'idle' : tone;
    slot.wantsType = wantsType;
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
    slot.ttl = window.setTimeout(() => {
      const current = this.slots.get(key);
      if (!current) return;
      current.ttl = null;
      current.el.remove();
      this.slots.delete(key);
      this.paintStack();
      this.syncMotion();
    }, Math.max(1200, Math.min(300_000, ms)));
  }

  /** Newest update is last in the column, so it sits closest to the pet. */
  private paintStack(): void {
    const stack = this.stackEl;
    if (!stack) return;
    const ordered = [...this.slots.values()].sort((a, b) => a.updatedAt - b.updatedAt);
    const hiddenCount = Math.max(0, ordered.length - MAX_VISIBLE_BUBBLES);
    const visible = ordered.slice(hiddenCount);
    const hidden = ordered.slice(0, hiddenCount);
    stack.replaceChildren();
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
    requestAnimationFrame(() => {
      for (const slot of visible) this.clampBubble(slot.el);
      this.onBubbleFrame?.(this.slots.size ? stack : null);
    });
  }

  private clampBubble(el: HTMLElement): void {
    const style = getComputedStyle(el);
    const line = parseFloat(style.lineHeight) || 15;
    const pad = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    const border = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    el.classList.toggle('is-clamped', el.scrollHeight > line * 5 + pad + border + 1);
  }

  /** Keep the pet typing while any visible task is still working. */
  private syncMotion(): void {
    const wantsType = [...this.slots.values()].some((s) => s.wantsType);
    if (wantsType) this.startAutoTyping();
    else this.stopAutoTyping();
    const rank: Record<string, number> = {
      working: 5,
      thinking: 4,
      waiting: 3,
      error: 2,
      done: 1,
      idle: 0,
    };
    let best: AgentStatusKind = 'idle';
    let bestRank = 0;
    for (const slot of this.slots.values()) {
      const r = rank[slot.status] ?? 0;
      if (r > bestRank) {
        bestRank = r;
        best = slot.status;
      }
    }
    this.activeStatus = best;
  }

  public getStatus(): AgentStatusKind {
    return this.activeStatus;
  }

  public dispose(): void {
    this.clearAllBubbles();
    this.stopAutoTyping();
  }
}
