/**
 * input.ts — 键盘鼠标优先输入层（基于模板扩展鼠标按键、按住状态与防浏览器默认行为）。
 * 方向约定与模板及 verify-game.mjs 保持一致：
 *   W = 前进（moveZ=+1，镜头前方），S = 后退，A = 左移（moveX=-1），D = 右移（moveX=+1）。
 *   鼠标向右移 => yaw 减小（向右转头）；鼠标向上移 => pitch 增大（抬头）。
 */
import { CFG } from "./config";

const KEYMAP: Record<string, [axis: "moveX" | "moveZ", dir: 1 | -1]> = {
  KeyW: ["moveZ", 1], ArrowUp: ["moveZ", 1],
  KeyS: ["moveZ", -1], ArrowDown: ["moveZ", -1],
  KeyA: ["moveX", -1], ArrowLeft: ["moveX", -1],
  KeyD: ["moveX", 1], ArrowRight: ["moveX", 1],
};

const PREVENT_DEFAULT_CODES = new Set([
  "Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab",
]);

export class Input {
  moveX = 0;
  moveZ = 0;
  yawDelta = 0;
  pitchDelta = 0;
  readonly actions = new Set<string>();

  private held = new Set<string>();
  private mouseHeld = [false, false, false];
  private mousePressed = new Set<number>();
  private mouseReleased = new Set<number>();
  private touchMoveId: number | null = null;
  private touchAimId: number | null = null;
  private touchMoveOrigin = { x: 0, y: 0 };
  private touchAimOrigin = { x: 0, y: 0 };
  private unsubscribe: Array<() => void> = [];

  constructor(private target: HTMLElement = document.body) {
    const on = <T extends Event>(
      el: Window | Document | HTMLElement,
      type: string,
      fn: (e: T) => void,
      opts?: AddEventListenerOptions,
    ) => {
      const handler = fn as EventListener;
      el.addEventListener(type, handler, opts);
      this.unsubscribe.push(() => el.removeEventListener(type, handler, opts));
    };

    on<KeyboardEvent>(window, "keydown", (e) => {
      if (PREVENT_DEFAULT_CODES.has(e.code)) e.preventDefault();
      if (!e.repeat) this.actions.add(e.code);
      this.held.add(e.code);
      this.recomputeAxes();
    });
    on<KeyboardEvent>(window, "keyup", (e) => {
      this.held.delete(e.code);
      this.recomputeAxes();
    });

    on<MouseEvent>(target, "mousedown", (e) => {
      if (e.button >= 0 && e.button < 3) {
        this.mouseHeld[e.button] = true;
        this.mousePressed.add(e.button);
      }
    });
    on<MouseEvent>(window, "mouseup", (e) => {
      if (e.button >= 0 && e.button < 3) {
        this.mouseHeld[e.button] = false;
        this.mouseReleased.add(e.button);
      }
    });
    on<MouseEvent>(target, "contextmenu", (e) => e.preventDefault());

    on<MouseEvent>(window, "mousemove", (e) => {
      if (document.pointerLockElement || (e.buttons & 1) !== 0 || (e.buttons & 2) !== 0 || (e.buttons & 4) !== 0) {
        // 单事件限幅：过滤 Chrome 指针锁定切换瞬间偶发的上千像素假尖峰（转身突然猛跳的常见来源），不影响正常快速甩鼠标
        const mx = clamp(e.movementX, -150, 150);
        const my = clamp(e.movementY, -150, 150);
        this.yawDelta -= mx * CFG.CAM_SENS;
        this.pitchDelta -= my * CFG.CAM_SENS;
      }
    });

    on(window, "blur", () => this.resetAll());
    on(document, "visibilitychange", () => { if (document.hidden) this.resetAll(); });

    on<TouchEvent>(target, "touchstart", (e) => this.onTouch(e, true), { passive: true });
    on<TouchEvent>(target, "touchmove", (e) => this.onTouch(e, false), { passive: true });
    on<TouchEvent>(target, "touchend", (e) => this.onTouchEnd(e), { passive: true });
    on<TouchEvent>(target, "touchcancel", (e) => this.onTouchEnd(e), { passive: true });
  }

  isDown(code: string): boolean {
    return this.held.has(code) || code === "LMB" && this.mouseHeld[0] || code === "RMB" && this.mouseHeld[2];
  }

  mouseIsDown(button: number): boolean {
    return !!this.mouseHeld[button];
  }

  consumeMousePressed(button: number): boolean {
    const has = this.mousePressed.has(button);
    this.mousePressed.delete(button);
    return has;
  }

  /** 每帧末尾清空尚未消费的鼠标边沿，防止漏检后跨帧误触发 */
  endFrame(): void {
    this.mousePressed.clear();
    this.mouseReleased.clear();
  }

  consumeAction(code: string): boolean {
    const has = this.actions.has(code);
    if (has) this.actions.delete(code);
    return has;
  }

  clearActions(): void {
    this.actions.clear();
    this.mousePressed.clear();
  }

  clearAllInput(): void {
    this.resetAll();
  }

  consumeLook(): { yaw: number; pitch: number } {
    const r = { yaw: this.yawDelta, pitch: this.pitchDelta };
    this.yawDelta = 0;
    this.pitchDelta = 0;
    return r;
  }

  dispose(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    this.held.clear();
    this.actions.clear();
    this.mouseHeld = [false, false, false];
    this.mousePressed.clear();
    this.mouseReleased.clear();
    this.recomputeAxes();
  }

  private onTouch(e: TouchEvent, start: boolean): void {
    const w = window.innerWidth;
    for (const t of Array.from(e.changedTouches)) {
      if (start) {
        if (t.clientX < w / 2 && this.touchMoveId === null) {
          this.touchMoveId = t.identifier;
          this.touchMoveOrigin = { x: t.clientX, y: t.clientY };
        } else if (t.clientX >= w / 2 && this.touchAimId === null) {
          this.touchAimId = t.identifier;
          this.touchAimOrigin = { x: t.clientX, y: t.clientY };
        }
      } else if (t.identifier === this.touchMoveId) {
        this.moveX = clamp((t.clientX - this.touchMoveOrigin.x) / 60, -1, 1);
        this.moveZ = clamp(-(t.clientY - this.touchMoveOrigin.y) / 60, -1, 1);
      } else if (t.identifier === this.touchAimId) {
        this.yawDelta -= (t.clientX - this.touchAimOrigin.x) * CFG.CAM_SENS * 0.5;
        this.pitchDelta += -(t.clientY - this.touchAimOrigin.y) * CFG.CAM_SENS * 0.5;
        this.touchAimOrigin = { x: t.clientX, y: t.clientY };
      }
    }
  }

  private onTouchEnd(e: TouchEvent): void {
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === this.touchMoveId) {
        this.touchMoveId = null;
        this.recomputeAxes();
      } else if (t.identifier === this.touchAimId) {
        this.touchAimId = null;
      }
    }
  }

  private resetAll(): void {
    this.held.clear();
    this.actions.clear();
    this.mouseHeld = [false, false, false];
    this.mousePressed.clear();
    this.touchMoveId = null;
    this.touchAimId = null;
    this.yawDelta = 0;
    this.pitchDelta = 0;
    this.recomputeAxes();
  }

  private recomputeAxes(): void {
    let x = 0, z = 0;
    for (const code of this.held) {
      const m = KEYMAP[code];
      if (m) {
        if (m[0] === "moveX") x += m[1]; else z += m[1];
      }
    }
    this.moveX = clamp(x, -1, 1);
    this.moveZ = clamp(z, -1, 1);
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
