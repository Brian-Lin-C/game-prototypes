/**
 * hud.ts — 《别蒸我！》高级极简 DOM UI（无大段说明文字、无 emoji、纯 SVG 矢量图标）。
 * 教学提示由「世界坐标投影的立体键帽小气泡」承担，玩家完成动作后自动消失；
 * 胖瘦与窄门关系由汤量条上的「窄门极限刻度线」图形化传达。
 */

import type { RunStats } from "./player";
import { CFG } from "./config";

export type GamePhase = "loading" | "title" | "playing" | "paused" | "victory" | "gameover";
export type GameMode = "casual" | "challenge";

export interface HudCallbacks {
  onStart: (mode: GameMode) => void;
  onResume: () => void;
  onPause: () => void;
  onRespawn: () => void;
  onRestart: () => void;
  onMenu: () => void;
  onToggleMute: () => void;
  onModeChange: (mode: GameMode) => void;
  onSelectChapter: (id: number) => void;
  onNextChapter: () => void;
}

export interface HudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  time: number;
  bestTime: number | null;
  soup: number;
  temp: number;
  radius: number;
  zoneName: string;
  checkpointIndex: number;
  checkpointCount: number;
  coinsGot: number;
  coinsTotal: number;
  stats: RunStats;
  muted: boolean;
  chaseActive?: boolean;
  chaseGap?: number;
}

export interface ScreenPrompt {
  x: number; y: number; // 屏幕像素坐标（气泡尖端指向的位置）
  keys: string[];
  label: string;
  mouseKind?: "left" | "right" | null;
}

export function formatTime(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const rem = s - m * 60;
  return `${String(m).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
}

const SVG_BUN = `<svg viewBox="0 0 96 96" width="76" height="76" aria-hidden="true">
  <defs>
    <radialGradient id="bunG" cx="38%" cy="28%" r="72%">
      <stop offset="0" stop-color="#fffdf6"/><stop offset=".62" stop-color="#ffe9c8"/><stop offset="1" stop-color="#f3c48d"/>
    </radialGradient>
  </defs>
  <ellipse cx="48" cy="82" rx="32" ry="7" fill="rgba(120,60,20,0.18)"/>
  <path d="M18 60 C14 38 32 22 48 20 C64 22 82 38 78 60 C76 74 64 80 48 80 C32 80 20 74 18 60 Z" fill="url(#bunG)" stroke="#d99648" stroke-width="2"/>
  <path d="M30 64 C28 46 36 30 46 22 M66 64 C68 46 60 30 50 22 M48 76 C48 56 48 36 48 20" fill="none" stroke="rgba(200,130,60,0.32)" stroke-width="2.2" stroke-linecap="round"/>
  <circle cx="48" cy="19" r="5.5" fill="#ffbe55" stroke="#d99648" stroke-width="1.6"/>
  <circle cx="38" cy="55" r="4" fill="#2b1810"/><circle cx="58" cy="55" r="4" fill="#2b1810"/>
  <circle cx="36.8" cy="53.8" r="1.3" fill="#fff"/><circle cx="56.8" cy="53.8" r="1.3" fill="#fff"/>
  <ellipse cx="31" cy="61" rx="5" ry="3" fill="rgba(255,110,145,0.42)"/><ellipse cx="65" cy="61" rx="5" ry="3" fill="rgba(255,110,145,0.42)"/>
  <path d="M45 62 Q48 65 51 62" fill="none" stroke="#4a2618" stroke-width="2" stroke-linecap="round"/>
</svg>`;

const SVG_COIN = `<svg viewBox="0 0 24 24" width="16" height="16"><circle cx="12" cy="12" r="8.5" fill="none" stroke="#46c96b" stroke-width="4"/><circle cx="12" cy="12" r="3" fill="#ffd15c"/></svg>`;

export class Hud {
  private root: HTMLElement;
  private cb: HudCallbacks;
  private el: Record<string, HTMLElement> = {};
  private lastTextUpdate = 0;
  private lastPromptHtml = "";
  private lastPromptVisible = false;
  private toastTimer: number | null = null;
  private mode: GameMode = "casual";
  private selectedChapter = 1;
  private medalMap: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
  private lastBest: number | null = null;
  private panels: Record<GamePhase, HTMLElement | null> = {
    loading: null, title: null, playing: null, paused: null, victory: null, gameover: null,
  };

  constructor(root: HTMLElement, cb: HudCallbacks) {
    this.root = root;
    this.cb = cb;
    root.innerHTML = this.template();
    const ids = [
      "hud-loading", "hud-title", "hud-playing", "hud-paused", "hud-victory", "hud-gameover",
      "time-val", "best-val", "zone-name", "soup-fill", "soup-pct", "door-badge", "temp-pill",
      "crosshair", "mute-btn", "p-mute-btn", "title-best", "title-mode-casual", "title-mode-challenge",
      "toast-box", "v-medal", "v-time", "v-best", "v-stats", "v-newbest", "g-time", "g-stats",
      "cp-dots", "coin-count", "world-prompt", "chase-pill", "chase-dot", "chapter-grid", "v-chapter", "v-next-btn", "v-retry-btn", "v-retry-sub",
    ];
    for (const id of ids) this.el[id] = root.querySelector<HTMLElement>(`#${id}`)!;
    this.panels = {
      loading: this.el["hud-loading"], title: this.el["hud-title"], playing: this.el["hud-playing"],
      paused: this.el["hud-paused"], victory: this.el["hud-victory"], gameover: this.el["hud-gameover"],
    };
    this.bindButtons();
    this.setPhase("loading");
  }

  private bindButtons(): void {
    this.root.querySelectorAll<HTMLButtonElement>("button[data-act]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const act = btn.dataset.act!;
        if (act === "start") this.cb.onStart(this.mode);
        else if (act === "resume") this.cb.onResume();
        else if (act === "pause") this.cb.onPause();
        else if (act === "respawn") this.cb.onRespawn();
        else if (act === "restart") this.cb.onRestart();
        else if (act === "menu") this.cb.onMenu();
        else if (act === "mute") this.cb.onToggleMute();
        else if (act === "mode-casual") this.setMode("casual");
        else if (act === "mode-challenge") this.setMode("challenge");
        else if (act === "next") this.cb.onNextChapter();
        else if (act === "select-ch") this.cb.onSelectChapter(Number(btn.dataset.ch || "1"));
      });
    });
  }

  setMode(mode: GameMode): void {
    this.mode = mode;
    this.el["title-mode-casual"].classList.toggle("active", mode === "casual");
    this.el["title-mode-challenge"].classList.toggle("active", mode === "challenge");
    this.cb.onModeChange(mode);
  }

  setBest(best: number | null): void {
    this.lastBest = best;
    this.el["title-best"].textContent = best !== null ? `本关最佳 ${formatTime(best)}` : "暂无纪录 · 冲一把！";
    this.setChapterSelection(this.selectedChapter, best);
  }

  setMedals(m: Record<number, number>): void {
    this.medalMap = m;
    this.setChapterSelection(this.selectedChapter, this.lastBest);
  }

  setChapterSelection(id: number, best: number | null): void {
    this.selectedChapter = id;
    this.lastBest = best;
    const cards = this.el["chapter-grid"].querySelectorAll<HTMLElement>(".ch-card");
    cards.forEach((c) => {
      const cid = Number(c.dataset.ch || "1");
      c.classList.toggle("active", cid === id);
    });
    for (let ch = 1; ch <= 3; ch++) {
      const span = this.root.querySelector<HTMLElement>(`[data-best-for="${ch}"]`);
      if (!span) continue;
      const cache = (window as unknown as { __chBestCache?: Record<number, number | null> }).__chBestCache;
      const b = ch === id ? best : (cache ? cache[ch] : null);
      const medal = this.medalMap[ch] || 0;
      const icon = medal >= 3 ? "🥇 " : medal === 2 ? "🥈 " : medal === 1 ? "🥉 " : "";
      span.textContent = b != null ? `${icon}最佳 ${formatTime(b)}` : (icon ? `${icon}已通关` : "最佳 —");
    }
  }

  setPhase(phase: GamePhase): void {
    for (const [k, panel] of Object.entries(this.panels)) {
      if (panel) panel.style.display = k === phase ? (k === "playing" ? "block" : "flex") : "none";
    }
    this.root.dataset.phase = phase;
    if (phase !== "playing") this.updateWorldPrompt(null);
  }

  /** 仅在重要事件（检查点、彩蛋破门）弹一条极短提示 */
  toast(text: string, color = "#ffbe3b"): void {
    const box = this.el["toast-box"];
    if (!box) return;
    box.innerHTML = "";
    const div = document.createElement("div");
    div.className = "toast-item";
    div.style.borderLeftColor = color;
    div.textContent = text;
    box.appendChild(div);
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      div.classList.add("out");
      window.setTimeout(() => { if (div.parentElement) div.remove(); }, 260);
    }, 1500);
  }

  /** 世界坐标投影过来的键帽小气泡（位置每渲染帧更新，内容只在变化时改 DOM） */
  updateWorldPrompt(p: ScreenPrompt | null): void {
    const el = this.el["world-prompt"];
    if (!el) return;
    if (!p) {
      if (this.lastPromptVisible) { el.style.display = "none"; this.lastPromptVisible = false; }
      return;
    }
    el.style.display = "flex";
    this.lastPromptVisible = true;
    el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;

    let html = "";
    if (p.mouseKind) {
      const leftOn = p.mouseKind === "left";
      html += `<svg class="mouse-svg" viewBox="0 0 24 32" width="22" height="28"><rect x="2" y="1" width="20" height="30" rx="10" fill="#fff" stroke="#7b5b43" stroke-width="2"/><path d="M12 2 V15 M2 13 H22" stroke="#7b5b43" stroke-width="1.8"/><path d="${leftOn ? "M4 3 h7 v10 h-9 v-5 q0-5 2-5z" : "M20 3 h-7 v10 h9 v-5 q0-5 -2-5z"}" fill="#ff7a3c"/></svg>`;
    }
    for (const k of p.keys) html += `<kbd class="bubble-key">${k}</kbd>`;
    html += `<span class="bubble-label">${p.label}</span>`;
    if (html !== this.lastPromptHtml) {
      el.innerHTML = html + `<i class="bubble-tail"></i>`;
      this.lastPromptHtml = html;
    }
  }

  showVictory(time: number, best: number | null, isNewBest: boolean, s: RunStats, goldT: number = CFG.GOLD_TIME, silverT: number = CFG.SILVER_TIME, hasNext = true, chapterName = ""): void {
    const medal = time <= goldT ? "金汤奖牌" : time <= silverT ? "银汤奖牌" : "铜皮奖牌";
    if (chapterName) this.el["v-chapter"].textContent = chapterName;
    this.el["v-next-btn"].style.display = hasNext ? "" : "none";
    this.el["v-retry-btn"].style.display = hasNext ? "none" : "";
    this.el["v-retry-sub"].style.display = hasNext ? "" : "none";
    this.el["v-medal"].textContent = medal;
    this.el["v-time"].textContent = formatTime(time);
    this.el["v-best"].textContent = best !== null ? `最佳纪录 ${formatTime(best)}` : "最佳 —";
    this.el["v-newbest"].style.display = isNewBest ? "inline-block" : "none";
    this.el["v-stats"].innerHTML = this.statsHtml(s);
    this.setPhase("victory");
  }

  showGameOver(time: number, s: RunStats): void {
    this.el["g-time"].textContent = formatTime(time);
    this.el["g-stats"].innerHTML = this.statsHtml(s);
    this.setPhase("gameover");
  }

  private statsHtml(s: RunStats): string {
    const cells: Array<[string, string]> = [
      ["果冻弹射", `${s.bounces}`],
      ["最高连弹", `×${s.maxCombo}`],
      ["掉落次数", `${s.falls}`],
      ["喝汤总量", `${s.drinks.toFixed(0)}`],
    ];
    return cells.map(([k, v]) => `<div class="stat-cell"><div class="stat-k">${k}</div><div class="stat-v">${v}</div></div>`).join("");
  }

  update(s: HudSnapshot): void {
    this.el["soup-fill"].style.transform = `scaleX(${Math.max(0, Math.min(1, s.soup / CFG.SOUP_MAX)).toFixed(3)})`;
    const cpPill = this.el["chase-pill"];
    cpPill.style.display = s.chaseActive ? "flex" : "none";
    if (s.chaseActive) {
      const gap = Math.max(0, Math.min(1, s.chaseGap ?? 1));
      this.el["chase-dot"].style.left = `${(6 + gap * 88).toFixed(1)}%`;
    }

    const now = performance.now();
    if (now - this.lastTextUpdate < 60) return;
    this.lastTextUpdate = now;

    this.el["time-val"].textContent = s.mode === "challenge"
      ? formatTime(Math.max(0, CFG.CHALLENGE_LIMIT - s.time))
      : formatTime(s.time);
    this.el["best-val"].textContent = s.bestTime !== null ? `最佳 ${formatTime(s.bestTime)}` : "休闲逃跑";
    this.el["zone-name"].textContent = s.zoneName;
    this.el["soup-pct"].textContent = `${Math.round(s.soup)}%`;
    this.el["coin-count"].textContent = `${s.coinsGot}/${s.coinsTotal}`;

    // 胖瘦与窄门图形状态（与汤量条刻度线一致：60%）
    const tooFat = s.soup > CFG.DOOR_SOUP_LIMIT;
    const door = this.el["door-badge"];
    door.classList.toggle("fat", tooFat);
    door.textContent = tooFat ? "太胖 · 钻不了窄门" : "苗条 · 能钻窄门";

    const tp = this.el["temp-pill"];
    if (s.temp < -0.6) { tp.textContent = "冻硬 · 能碎冰糖"; tp.dataset.temp = "ice"; }
    else if (s.temp > 0.45) { tp.textContent = "蒸软 · 更弹"; tp.dataset.temp = "hot"; }
    else { tp.textContent = "常温 Q 弹"; tp.dataset.temp = "warm"; }

    const dots: string[] = [];
    const total = Math.max(3, s.checkpointCount);
    for (let i = 0; i < total; i++) {
      dots.push(`<span class="cp-dot ${i <= s.checkpointIndex ? "on" : ""}"></span>`);
    }
    this.el["cp-dots"].innerHTML = dots.join("");
    this.el["mute-btn"].textContent = s.muted ? "静" : "声";
    this.el["p-mute-btn"].textContent = s.muted ? "开启音效 (M)" : "关闭音效 (M)";
  }

  private template(): string {
    return `
      <div id="toast-box" aria-live="polite"></div>

      <section id="hud-loading" class="panel-layer">
        <div class="panel-card compact">
          <div class="bun-svg-wrap">${SVG_BUN}</div>
          <h2>正在生火蒸包…</h2>
        </div>
      </section>

      <section id="hud-title" class="title-layout">
        <div class="panel-card title-card">
          <div class="title-head">
            <div class="bun-svg-wrap">${SVG_BUN}</div>
            <div>
              <h1>别蒸我！</h1>
              <div class="title-sub">灌汤小笼包 · 后厨多关卡大冒险</div>
            </div>
          </div>
          <div class="pill-row">
            <span class="pill"><kbd>WASD</kbd> 跑</span>
            <span class="pill"><kbd>Space</kbd> 跳</span>
            <span class="pill"><kbd>左键</kbd> 呲汤</span>
            <span class="pill"><kbd>右键</kbd> 下坐</span>
          </div>
          <div class="slogan">贴碗吸汤恢复 Q 弹 · 果冻下坐弹更高 · 喷汁飞渡云海</div>
          <div class="chapter-grid" id="chapter-grid">
            <button type="button" class="ch-card active" data-act="select-ch" data-ch="1">
              <div class="ch-num">第 1 关 · 1</div>
              <svg viewBox="0 0 40 40" width="34" height="34"><rect x="5" y="18" width="30" height="16" rx="4" fill="#e2b472" stroke="#9c6728" stroke-width="2"/><ellipse cx="20" cy="18" rx="15" ry="5" fill="#f2cf8e" stroke="#9c6728" stroke-width="2"/><circle cx="20" cy="10" r="7" fill="#fff2d9" stroke="#d99648" stroke-width="2"/></svg>
              <div class="ch-name">后厨大逃亡</div>
              <div class="ch-sub">吸汤弹力 · 蒸汽果冻 · 冰火与热汤</div>
              <div class="ch-best" data-best-for="1">最佳 —</div>
            </button>
            <button type="button" class="ch-card" data-act="select-ch" data-ch="2">
              <div class="ch-num">第 2 关 · 2</div>
              <svg viewBox="0 0 40 40" width="34" height="34"><circle cx="22" cy="18" r="12" fill="none" stroke="#ffbe3b" stroke-width="5"/><path d="M4 30 C12 28 18 24 24 18" stroke="#ff9d2e" stroke-width="4" fill="none" stroke-linecap="round"/><circle cx="10" cy="30" r="4" fill="#fff2d9"/></svg>
              <div class="ch-name">喷汁云海</div>
              <div class="ch-sub">超远喷汁滑翔 · 加速环 · 金汤珠续航</div>
              <div class="ch-best" data-best-for="2">最佳 —</div>
            </button>
            <button type="button" class="ch-card" data-act="select-ch" data-ch="3">
              <div class="ch-num">第 3 关 · 3</div>
              <svg viewBox="0 0 40 40" width="34" height="34"><rect x="6" y="26" width="12" height="8" rx="3" fill="#ff5a8a"/><rect x="22" y="16" width="12" height="8" rx="3" fill="#ffb92e"/><path d="M12 22 L12 6 M8 11 L12 5 L16 11" stroke="#2eb38f" stroke-width="3" fill="none" stroke-linecap="round"/></svg>
              <div class="ch-name">云上果冻塔</div>
              <div class="ch-sub">超级果冻 · 垂直弹射直冲云霄</div>
              <div class="ch-best" data-best-for="3">最佳 —</div>
            </button>
          </div>
          <div class="mode-row">
            <button type="button" id="title-mode-casual" class="chip-btn active" data-act="mode-casual">休闲逃跑</button>
            <button type="button" id="title-mode-challenge" class="chip-btn" data-act="mode-challenge">限时挑战</button>
          </div>
          <div class="start-row">
            <button type="button" class="primary-btn" data-act="start">开跑！（Space）</button>
            <div id="title-best" class="best-note">最佳用时 —</div>
          </div>
          <div class="fine-print">点击卡片或按 1 / 2 / 3 选关 · 点击画面锁定鼠标 · Esc 暂停</div>
        </div>
      </section>

      <section id="hud-playing" class="play-hud">
        <div class="hud-top-left">
          <div class="timer-box glass-dark">
            <div id="time-val" class="timer-val">00:00.0</div>
            <div id="best-val" class="timer-best">休闲逃跑</div>
          </div>
          <div class="zone-box">
            <div id="zone-name" class="zone-name">案板起跑</div>
            <div id="cp-dots" class="cp-dots"></div>
          </div>
          <div id="chase-pill" style="display:none;margin-top:2px;background:rgba(58,30,18,0.84);border-radius:999px;padding:5px 11px;width:172px;align-items:center;gap:8px;box-shadow:0 4px 14px rgba(60,25,5,0.2)">
            <svg viewBox="0 0 24 24" width="18" height="18" style="flex-shrink:0"><path d="M6 18a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 16 8.3 4.2 4.2 0 0 1 18.5 18Z" fill="#fff5e6"/><path d="M7 20.5c3-1.5 6 1.5 10 0" stroke="#ffae3d" stroke-width="2" fill="none" stroke-linecap="round"/></svg>
            <div style="position:relative;flex:1;height:8px;background:rgba(255,220,170,0.24);border-radius:99px">
              <div id="chase-dot" style="position:absolute;top:-4px;left:90%;width:16px;height:16px;border-radius:50%;background:#ffe9c4;border:2px solid #e04b32;transform:translateX(-50%)"></div>
            </div>
          </div>
        </div>

        <div class="hud-top-right">
          <div class="soup-card">
            <div class="soup-head">
              <span class="soup-title">肚汤量</span>
              <b id="soup-pct">35%</b>
            </div>
            <div class="soup-bar">
              <div id="soup-fill" class="soup-fill"></div>
              <div class="door-tick" title="窄门通行上限"></div>
            </div>
            <div class="soup-subrow">
              <span id="door-badge" class="door-badge">苗条 · 能钻窄门</span>
              <span id="temp-pill" class="temp-pill" data-temp="warm">常温 Q 弹</span>
            </div>
          </div>
          <div class="coin-pill">${SVG_COIN}<span id="coin-count">0/0</span></div>
          <div class="hud-btn-row">
            <button type="button" class="icon-btn clickable" title="暂停 (Esc)" data-act="pause">
              <svg viewBox="0 0 24 24" width="16" height="16"><rect x="6" y="5" width="4" height="14" rx="1.5" fill="#6b3c1c"/><rect x="14" y="5" width="4" height="14" rx="1.5" fill="#6b3c1c"/></svg>
            </button>
            <button type="button" class="icon-btn clickable" title="回检查点 (R)" data-act="respawn">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#6b3c1c" stroke-width="2.4" stroke-linecap="round"><path d="M5 10a7 7 0 1 1 2 6"/><path d="M5 4v6h6"/></svg>
            </button>
            <button type="button" class="icon-btn clickable" title="重跑本关 (T)" data-act="restart">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#6b3c1c" stroke-width="2.4" stroke-linecap="round"><path d="M19 14a7 7 0 1 1-2-7"/><path d="M19 4v6h-6"/></svg>
            </button>
            <button type="button" id="mute-btn" class="icon-btn clickable" title="静音切换 (M)" data-act="mute" style="font-size:11px;font-weight:800;color:#6b3c1c">声</button>
          </div>
        </div>

        <div id="crosshair" class="crosshair"><i></i></div>
        <div id="world-prompt" class="world-prompt"></div>
      </section>

      <section id="hud-paused" class="panel-layer">
        <div class="panel-card compact">
          <div class="stamp">先关火歇口气</div>
          <h2>游戏暂停</h2>
          <div class="btn-col">
            <button type="button" class="primary-btn" data-act="resume">继续（Space / Esc）</button>
            <button type="button" class="sub-btn" data-act="respawn">回检查点（R）</button>
            <button type="button" class="sub-btn" data-act="restart">重跑本关（T）</button>
            <button type="button" id="p-mute-btn" class="sub-btn" data-act="mute">关闭音效 (M)</button>
            <button type="button" class="text-btn" data-act="menu">回主菜单</button>
          </div>
        </div>
      </section>

      <section id="hud-victory" class="panel-layer">
        <div class="panel-card compact victory-card">
          <div id="v-chapter" class="stamp gold-stamp">没进蒸笼 · 撞响金铃</div>
          <div id="v-medal" class="medal-text">金汤奖牌</div>
          <div class="big-time-row"><span id="v-time" class="big-time">00:00.0</span><span id="v-newbest" class="newbest">新纪录！</span></div>
          <div id="v-best" class="best-note" style="margin-bottom:10px">最佳 —</div>
          <div id="v-stats" class="stats-grid"></div>
          <div class="start-row center">
            <button type="button" id="v-next-btn" class="primary-btn" data-act="next">下一关（Space）</button>
            <button type="button" id="v-retry-btn" class="primary-btn" data-act="restart" style="display:none">再跑一次（Space）</button>
            <button type="button" id="v-retry-sub" class="sub-btn" data-act="restart">重跑本关（R）</button>
            <button type="button" class="sub-btn" data-act="menu">选关菜单</button>
          </div>
        </div>
      </section>

      <section id="hud-gameover" class="panel-layer">
        <div class="panel-card compact">
          <div class="stamp red-stamp">上桌时间到</div>
          <h2>被端上桌啦</h2>
          <div id="g-time" class="sub" style="font-size:22px;font-weight:900;color:#b83324">03:00.0</div>
          <div id="g-stats" class="stats-grid"></div>
          <div class="start-row center">
            <button type="button" class="primary-btn" data-act="restart">再跑一次（Space）</button>
            <button type="button" class="sub-btn" data-act="menu">回主菜单</button>
          </div>
        </div>
      </section>
    `;
  }

  dispose(): void {
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.root.innerHTML = "";
    this.root.removeAttribute("data-phase");
  }
}
