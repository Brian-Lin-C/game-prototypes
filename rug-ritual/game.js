(() => {
  "use strict";

  // ================= 手感调参区 =================
  const TUNING = Object.freeze({
    W: 960, H: 600,
    RUG_X: 60, RUG_Y: 48, RUG_W: 840, RUG_H: 504,
    CELL: 4, GW: 210, GH: 126,

    BRUSH_RX: 76, BRUSH_RY: 46, BRUSH_MUD_DPS: 112,
    BRUSH_DRY_OIL_MULT: 0.05, BRUSH_FOAM_OIL_MULT: 0.85, BRUSH_FOAM_MUD_MULT: 1.12,
    BRUSH_DRY_CRUST_MULT: 0.18, BRUSH_FOAM_CRUST_MULT: 1.15,

    FOAM_RADIUS: 64, FOAM_OIL_DPS: 4.5,
    FOAM_DURATION: 6.0, FOAM_WATER_DPS: 14,

    SQUEEGEE_HALF_LEN: 84, SQUEEGEE_HALF_THICK: 20,
    SQUEEGEE_WATER_DPS: 280,

    WATER_FROM_DIRT: 0.42, WATER_MAX: 100,
    EVAP_PER_SEC: 0.3, WATER_AVG_FULL_PCT: 55,

    COMBO_GRACE: 1.4, COMBO_DECAY_PER_SEC: 16, COMBO_MAX_MULT_BONUS: 0.25,

    COMPLETE_DIRT_RATIO: 0.994, COMPLETE_WETNESS_PCT: 10,
    PAR_TIME_SEC: 36, MAX_PARTICLES: 220, MAX_FLOAT_TEXTS: 24
  });

  const GW = TUNING.GW, GH = TUNING.GH, N = GW * GH, CELL = TUNING.CELL;
  const RX = TUNING.RUG_X, RY = TUNING.RUG_Y, RW = TUNING.RUG_W, RH = TUNING.RUG_H;
  const $ = (id) => document.getElementById(id);
  const canvas = $("rugCanvas");
  const ctx = canvas.getContext("2d", { alpha: false });

  const patternCanvas = document.createElement("canvas");
  patternCanvas.width = RW; patternCanvas.height = RH;
  const pctx = patternCanvas.getContext("2d");
  const dirtCanvas = document.createElement("canvas");
  dirtCanvas.width = GW; dirtCanvas.height = GH;
  const dctx = dirtCanvas.getContext("2d");
  const dirtImg = dctx.createImageData(GW, GH);
  const pixels = dirtImg.data;
  const grain = new Float32Array(N);
  for (let i = 0; i < N; i++) grain[i] = 0.84 + 0.28 * hash01(i * 1.731 + 17.3);

  const mudHp = new Float32Array(N), mudMax = new Float32Array(N);
  const oilHp = new Float32Array(N), oilMax = new Float32Array(N);
  const crustHp = new Float32Array(N), crustMax = new Float32Array(N);
  const water = new Float32Array(N), foam = new Float32Array(N);
  const particles = [], floatTexts = [], streaks = [];

  const TOOLS = {
    brush: { label: "硬毛刷", spacing: TUNING.BRUSH_SPACING },
    foam: { label: "泡沫枪", spacing: TUNING.FOAM_SPACING },
    squeegee: { label: "刮水器", spacing: TUNING.SQUEEGEE_SPACING }
  };
  const PATTERN_CATALOG = [
    { id: "classic_1", name: "经典波斯菱格毯", series: "经典织物", pool: 0, drawIndex: 3, oilWeight: 0, crustCount: 5, stars: "★☆☆", areaM2: 12, rarity: "常规" },
    { id: "classic_2", name: "柿柿如意传统花毯", series: "经典织物", pool: 0, drawIndex: 1, oilWeight: 0.16, crustCount: 9, stars: "★★☆", areaM2: 12, rarity: "常规" },
    { id: "panda_1", name: "把图给我·熊猫头毯", series: "熊猫头梗图", pool: 1, src: "./assets/rugs/panda_1.jpg", oilWeight: 0.2, crustCount: 11, stars: "★★☆", areaM2: 16, rarity: "梗图·稀有" },
    { id: "panda_2", name: "答对了·熊猫头毯", series: "熊猫头梗图", pool: 1, src: "./assets/rugs/panda_2.jpg", oilWeight: 0.22, crustCount: 12, stars: "★★☆", areaM2: 16, rarity: "梗图·稀有" },
    { id: "panda_3", name: "只有龙图·熊猫头毯", series: "熊猫头梗图", pool: 1, src: "./assets/rugs/panda_3.jpg", oilWeight: 0.22, crustCount: 12, stars: "★★☆", areaM2: 16, rarity: "梗图·稀有" },
    { id: "nailong_1", name: "傲娇抱臂·奶龙毯", series: "奶龙梗图", pool: 2, src: "./assets/rugs/nailong_1.jpg", oilWeight: 0.24, crustCount: 14, stars: "★★★", areaM2: 20, rarity: "梗图·典藏" },
    { id: "nailong_2", name: "让我想想·奶龙毯", series: "奶龙梗图", pool: 2, src: "./assets/rugs/nailong_2.jpg", oilWeight: 0.25, crustCount: 15, stars: "★★★", areaM2: 20, rarity: "梗图·典藏" },
    { id: "nailong_3", name: "指指点点·奶龙毯", series: "奶龙梗图", pool: 2, src: "./assets/rugs/nailong_3.jpg", oilWeight: 0.26, crustCount: 15, stars: "★★★", areaM2: 20, rarity: "梗图·典藏" }
  ];
  const imageCache = {};
  function preloadPool(tier) {
    for (const item of PATTERN_CATALOG) {
      if (item.pool !== tier || !item.src || imageCache[item.src]) continue;
      const img = new Image();
      img.onload = () => { imageCache[item.src] = img; if (S.patternSpec && S.patternSpec.src === item.src) drawCurrentPattern(S.patternSpec); };
      img.src = item.src;
    }
  }
  function drawCurrentPattern(spec) {
    if (spec.src && imageCache[spec.src]) {
      pctx.clearRect(0, 0, RW, RH);
      pctx.drawImage(imageCache[spec.src], 0, 0, RW, RH);
    } else if (spec.src) {
      drawPattern(spec.pool === 2 ? 2 : 3);
    } else {
      drawPattern(spec.drawIndex);
    }
  }

  function projectMilestoneState(n) {
    return { tier1: n >= 2, tier2: n >= 4, tier3: n >= 7, unlockedPoolMax: n >= 4 ? 2 : (n >= 2 ? 1 : 0) };
  }

  const S = {
    tool: "brush", brushLevel: 0, coins: 0, runEarned: 0, milestoneCoins: 0,
    rugSerial: 0, patternIndex: 0, patternSpec: PATTERN_CATALOG[0], lastPatternId: "",
    completedCount: 0, unlockedTier: 0, forcePoolNext: null, projectM2: 0, memeFever: false,
    discovered: new Set(), lastUnlockText: null, coveredCellRatio: 0,
    elapsed: 0, started: false, completed: false, bannerShown: false, bannerDelay: 0,
    clean: 0, wetness: 0, mudSum: 0, oilSum: 0, crustSum: 0, waterSum: 0, initMud: 1, initOil: 0, initCrust: 0, initDirt: 1,
    heat: 0, peakCombo: 1, lastWorkAt: -10, comboMult: 1,
    milestones: { m25: false, m50: false, m75: false },
    times: { t25: null, t50: null, t75: null },
    metrics: { dryOilSec: 0, switches: 0, maxCombo: 1, deliveries: 0 },
    hintPos: { x: RX + RW * 0.5, y: RY + RH * 0.5 },
    pointer: { x: 480, y: 300, tx: 480, ty: 300, bladeAngle: 0, px: 480, py: 300, down: false, mouseScrub: false, spaceScrub: false, inside: false, totalDist: 0, nextStamp: 0, idleTimer: 0, angle: 0, isVirtual: false },
    visualDirty: true, texFull: true, texBox: null, lastTexDrawAt: 0, evapVisualTimer: 0, evapPending: false, evapTimer: 0, uiTimer: 0, simTime: 0, shake: 0, revealSweep: -1,
    soundEnergy: 0, squeegeeEnergy: 0, oilContactSec: 0, crustContactSec: 0, fps: 60,
    guideTimer: 0, guideLevel: "tutorial", guide: { mode: "softStart", tool: "brush", x: 480, y: 300, r: 72, anchorBaseDirt: 0, progress: 0, cycles: 0, anchorId: 0, label: "", short: "" },
    opMode: "toggle",
    foamedCleanedTotal: 0, foamPraised: false, foamPraiseUntil: 0,
    auto: { mode: "scrub", oilPhase: "", angle: 0, phaseTimer: 0, rowY: 64, dir: 1, target: null, retargetTimer: 0, waitNext: 0, x: 480, y: 300 }
  };

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function hash01(n) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123; return s - Math.floor(s); }
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function fmtTime(t) { return t === null || t === undefined ? "—" : t.toFixed(1) + "s"; }

  // ================= Web Audio 合成音效 =================
  class SoundEngine {
    constructor() { this.ctx = null; this.muted = false; this.scrubGain = null; this.scrubFilter = null; this.sqGain = null; this.sqFilter = null; this.lastPop = 0; }
    ensure() {
      if (this.muted) return;
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        const master = this.ctx.createGain(); master.gain.value = 0.72; master.connect(this.ctx.destination); this.master = master;
        const len = this.ctx.sampleRate * 2;
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = buf.getChannelData(0);
        let last = 0;
        for (let i = 0; i < len; i++) { const white = Math.random() * 2 - 1; last = last * 0.72 + white * 0.28; data[i] = last * 1.8; }
        const src1 = this.ctx.createBufferSource(); src1.buffer = buf; src1.loop = true;
        this.scrubFilter = this.ctx.createBiquadFilter(); this.scrubFilter.type = "bandpass"; this.scrubFilter.frequency.value = 900; this.scrubFilter.Q.value = 0.9;
        this.scrubGain = this.ctx.createGain(); this.scrubGain.gain.value = 0;
        src1.connect(this.scrubFilter); this.scrubFilter.connect(this.scrubGain); this.scrubGain.connect(master); src1.start();

        const src2 = this.ctx.createBufferSource(); src2.buffer = buf; src2.loop = true; src2.playbackRate.value = 1.23;
        this.sqFilter = this.ctx.createBiquadFilter(); this.sqFilter.type = "bandpass"; this.sqFilter.frequency.value = 2100; this.sqFilter.Q.value = 1.6;
        this.sqGain = this.ctx.createGain(); this.sqGain.gain.value = 0;
        src2.connect(this.sqFilter); this.sqFilter.connect(this.sqGain); this.sqGain.connect(master); src2.start();
      }
      if (this.ctx.state === "suspended") this.ctx.resume();
    }
    setLoops(scrubLevel, sqLevel, speedRatio, foamy) {
      if (!this.ctx || this.muted || this.quietSim) return;
      const now = this.ctx.currentTime;
      this.scrubGain.gain.setTargetAtTime(clamp(scrubLevel, 0, 0.12), now, 0.035);
      this.scrubFilter.frequency.setTargetAtTime((foamy ? 1180 : 860) + speedRatio * 240, now, 0.06);
      this.sqGain.gain.setTargetAtTime(clamp(sqLevel, 0, 0.13), now, 0.03);
      this.sqFilter.frequency.setTargetAtTime(1750 + speedRatio * 650, now, 0.05);
    }
    tone(freq, dur = 0.12, gain = 0.06, type = "sine", delay = 0) {
      if (!this.ctx || this.muted || this.quietSim) return;
      const t = this.ctx.currentTime + delay;
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
    }
    pop() {
      if (!this.ctx || this.muted || this.quietSim) return;
      const t = performance.now();
      if (t - this.lastPop < 95) return;
      this.lastPop = t;
      this.tone(520 + Math.random() * 320, 0.045, 0.018, "sine");
    }
    milestone(step) { [523.25, 659.25, 783.99].forEach((f, i) => this.tone(f * (1 + step * 0.06), 0.24, 0.05, "triangle", i * 0.055)); }
    upgrade() { this.tone(440, 0.09, 0.05, "triangle"); this.tone(660, 0.14, 0.055, "triangle", 0.06); this.tone(880, 0.18, 0.04, "sine", 0.11); }
    deliver() { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, 0.42, 0.055, "sine", i * 0.075)); this.tone(180, 0.12, 0.045, "triangle", 0.02); }
  }
  const sound = new SoundEngine();

  // ================= 图案绘制 =================
  function roundRectPath(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  function drawPattern(index) {
    const c = pctx, w = RW, h = RH;
    c.clearRect(0, 0, w, h);
    const palettes = [
      { bg: "#e9c98f", border: "#b85b3e", inner: "#f7ead2", accent: "#567d6d", accent2: "#d96f43" },
      { bg: "#f3e5ca", border: "#a94735", inner: "#d96b42", accent: "#5a8064", accent2: "#e4a83c" },
      { bg: "#dcebe7", border: "#386b6c", inner: "#f6efe0", accent: "#e58b3d", accent2: "#397b7b" },
      { bg: "#293d52", border: "#d59a4b", inner: "#efe2c4", accent: "#bd5445", accent2: "#4c8c86" }
    ];
    const p = palettes[index % palettes.length];
    c.fillStyle = p.bg; c.fillRect(0, 0, w, h);
    c.fillStyle = p.border; c.fillRect(0, 0, w, 26); c.fillRect(0, h - 26, w, 26); c.fillRect(0, 0, 26, h); c.fillRect(w - 26, 0, 26, h);
    c.fillStyle = p.inner;
    for (let x = 20; x < w - 12; x += 30) {
      c.beginPath(); c.moveTo(x, 6); c.lineTo(x + 10, 13); c.lineTo(x, 20); c.closePath(); c.fill();
      c.beginPath(); c.moveTo(x, h - 20); c.lineTo(x + 10, h - 13); c.lineTo(x, h - 6); c.closePath(); c.fill();
    }
    c.strokeStyle = p.accent2; c.lineWidth = 5; c.strokeRect(36, 36, w - 72, h - 72);

    if (index % 4 === 0) {
      c.fillStyle = p.inner;
      for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; c.beginPath(); c.arc(w / 2 + Math.cos(a) * 290, h / 2 + Math.sin(a) * 175, 24, 0, Math.PI * 2); c.fill(); }
      c.fillStyle = "#f5dfb8"; c.beginPath(); c.arc(w / 2, h / 2 + 8, 150, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#d98243";
      c.beginPath(); c.moveTo(w / 2 - 135, h / 2 - 55); c.lineTo(w / 2 - 112, h / 2 - 175); c.lineTo(w / 2 - 35, h / 2 - 125); c.closePath(); c.fill();
      c.beginPath(); c.moveTo(w / 2 + 135, h / 2 - 55); c.lineTo(w / 2 + 112, h / 2 - 175); c.lineTo(w / 2 + 35, h / 2 - 125); c.closePath(); c.fill();
      c.beginPath(); c.arc(w / 2, h / 2 - 20, 122, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#fff4df"; c.beginPath(); c.ellipse(w / 2, h / 2 + 26, 82, 68, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#3b2c26";
      c.beginPath(); c.ellipse(w / 2 - 46, h / 2 - 30, 11, 15, 0, 0, Math.PI * 2); c.ellipse(w / 2 + 46, h / 2 - 30, 11, 15, 0, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.ellipse(w / 2, h / 2 + 8, 15, 10, 0, 0, Math.PI * 2); c.fill();
      c.strokeStyle = "#3b2c26"; c.lineWidth = 4;
      c.beginPath(); c.arc(w / 2 - 12, h / 2 + 25, 12, 0.2, Math.PI - 0.2); c.stroke();
      c.beginPath(); c.arc(w / 2 + 12, h / 2 + 25, 12, 0.2, Math.PI - 0.2); c.stroke();
      c.fillStyle = "rgba(238,120,115,.5)";
      c.beginPath(); c.ellipse(w / 2 - 76, h / 2 + 4, 19, 11, 0, 0, Math.PI * 2); c.ellipse(w / 2 + 76, h / 2 + 4, 19, 11, 0, 0, Math.PI * 2); c.fill();
      for (const [px, py] of [[140, 120], [w - 140, 120], [140, h - 120], [w - 140, h - 120]]) {
        c.fillStyle = p.accent; c.beginPath(); c.ellipse(px, py + 8, 16, 12, 0, 0, Math.PI * 2); c.fill();
        for (let k = -1; k <= 1; k++) { c.beginPath(); c.arc(px + k * 16, py - 10 - Math.abs(k) * 3, 6.5, 0, Math.PI * 2); c.fill(); }
      }
    } else if (index % 4 === 1) {
      c.fillStyle = "#e7cf9f"; c.fillRect(46, 46, w - 92, h - 92);
      for (let row = 0; row < 3; row++) for (let col = 0; col < 5; col++) {
        const cx = 112 + col * 154 + (row % 2) * 18, cy = 104 + row * 146;
        c.fillStyle = p.accent;
        c.beginPath(); c.ellipse(cx - 28, cy - 32, 30, 14, -0.5, 0, Math.PI * 2); c.ellipse(cx + 28, cy - 32, 30, 14, 0.5, 0, Math.PI * 2); c.fill();
        c.fillStyle = col % 2 ? "#e87938" : "#dc6035"; c.beginPath(); c.arc(cx, cy, 42, 0, Math.PI * 2); c.fill();
        c.fillStyle = "rgba(255,210,120,.5)"; c.beginPath(); c.arc(cx - 13, cy - 13, 12, 0, Math.PI * 2); c.fill();
        c.fillStyle = "#3f644e"; c.beginPath(); c.arc(cx, cy - 34, 9, 0, Math.PI * 2); c.fill();
      }
    } else if (index % 4 === 2) {
      c.fillStyle = p.inner; c.fillRect(46, 46, w - 92, h - 92);
      for (let row = 0; row < 3; row++) for (let col = 0; col < 6; col++) {
        const cx = 96 + col * 130, cy = 100 + row * 152;
        c.fillStyle = (row + col) % 2 ? p.accent : p.accent2;
        c.beginPath(); c.moveTo(cx, cy - 52); c.lineTo(cx + 48, cy); c.lineTo(cx, cy + 52); c.lineTo(cx - 48, cy); c.closePath(); c.fill();
        c.fillStyle = "#f8efdb"; c.beginPath(); c.arc(cx, cy, 22, 0, Math.PI * 2); c.fill();
        c.fillStyle = (row + col) % 2 ? p.accent2 : p.accent; c.beginPath(); c.arc(cx, cy, 10, 0, Math.PI * 2); c.fill();
      }
    } else {
      c.fillStyle = p.inner; c.fillRect(46, 46, w - 92, h - 92);
      for (let row = 0; row < 4; row++) for (let col = 0; col < 7; col++) {
        const cx = 74 + col * 116, cy = 82 + row * 112;
        c.fillStyle = (row + col) % 3 === 0 ? p.accent : ((row + col) % 3 === 1 ? p.border : p.accent2);
        c.beginPath(); c.moveTo(cx, cy - 44); c.lineTo(cx + 46, cy); c.lineTo(cx, cy + 44); c.lineTo(cx - 46, cy); c.closePath(); c.fill();
        c.fillStyle = "#f4e9d3"; c.beginPath(); c.arc(cx, cy, 12, 0, Math.PI * 2); c.fill();
      }
    }
    c.save();
    c.globalAlpha = 0.045; c.strokeStyle = "#3b2b1f"; c.lineWidth = 1;
    for (let y = 1; y < h; y += 4) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y + 1); c.stroke(); }
    c.globalAlpha = 0.03;
    for (let x = 1; x < w; x += 5) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); }
    c.restore();
  }

  function preloadForSpec(spec) { if (spec && spec.pool > 0) preloadPool(spec.pool); }

  function chooseNextPattern() {
    let pool = S.unlockedTier;
    if (S.forcePoolNext !== null) { pool = S.forcePoolNext; S.forcePoolNext = null; }
    else {
      const r = Math.random();
      if (S.unlockedTier >= 2) pool = r < 0.48 ? 2 : (r < 0.78 ? 1 : 0);
      else if (S.unlockedTier === 1) pool = r < 0.62 ? 1 : 0;
      else pool = 0;
    }
    let candidates = PATTERN_CATALOG.filter((x) => x.pool === pool && x.id !== S.lastPatternId);
    if (!candidates.length) candidates = PATTERN_CATALOG.filter((x) => x.pool === pool);
    if (!candidates.length) candidates = PATTERN_CATALOG.filter((x) => x.pool === 0);
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  function startRug(patternRef = null) {
    mudHp.fill(0); mudMax.fill(0); oilHp.fill(0); oilMax.fill(0); crustHp.fill(0); crustMax.fill(0); water.fill(0); foam.fill(0);
    particles.length = 0; floatTexts.length = 0; streaks.length = 0;
    let spec;
    if (patternRef && typeof patternRef === "object") spec = patternRef;
    else if (patternRef === 0) spec = PATTERN_CATALOG[0];
    else spec = chooseNextPattern();
    S.patternSpec = spec;
    preloadForSpec(spec);
    S.lastPatternId = spec.id;
    S.patternIndex = PATTERN_CATALOG.indexOf(spec);
    const seed = 9301 + (S.rugSerial + S.completedCount * 7) * 7919 + S.patternIndex * 131;
    const rng = mulberry32(seed);
    const blobs = [];
    for (let i = 0, n = 24 + Math.floor(rng() * 8); i < n; i++) {
      blobs.push({ x: 70 + rng() * (RW - 140), y: 60 + rng() * (RH - 120), r: 40 + rng() * 64, strength: 0.72 + rng() * 0.42 });
    }
    const footprints = [];
    for (let f = 0; f < 5; f++) footprints.push({ x: 110 + rng() * (RW - 220), y: 100 + rng() * (RH - 200), a: (rng() - 0.5) * 1.2, s: 0.85 + rng() * 0.25 });
    const oilBlobs = [];
    const oilCount = spec.oilWeight > 0 ? Math.max(3, Math.round(spec.oilWeight * 42)) : 0;
    if (oilCount > 0) for (let i = 0, n = oilCount; i < n; i++) oilBlobs.push({ x: 80 + rng() * (RW - 160), y: 70 + rng() * (RH - 140), r: 34 + rng() * 44, strength: 0.9 + rng() * 0.3 });

    const crustBlobs = [];
    for (let i = 0; i < spec.crustCount; i++) {
      const base = blobs[Math.floor(rng() * blobs.length)];
      crustBlobs.push({ x: base.x + (rng() - 0.5) * 45, y: base.y + (rng() - 0.5) * 45, r: 26 + rng() * 32, strength: 0.8 + rng() * 0.35 });
    }
    let mudSum = 0, oilSum = 0, crustSum = 0;
    let bestBlob = blobs[0], bestW = -1;
    for (const b of blobs) { const s = b.strength * b.r; if (s > bestW) { bestW = s; bestBlob = b; } }
    S.hintPos = { x: RX + bestBlob.x, y: RY + bestBlob.y };

    for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) {
      const i = gy * GW + gx, lx = (gx + 0.5) * CELL, ly = (gy + 0.5) * CELL;
      const noise = (hash01(i * 0.713 + seed) - 0.5) * 0.22;
      let m = 0;
      for (const b of blobs) {
        const dx = lx - b.x, dy = ly - b.y, d = Math.sqrt(dx * dx + dy * dy) / b.r;
        if (d < 1.12) m = Math.max(m, (1.12 - d) * b.strength * 1.45);
      }
      for (const fp of footprints) {
        const dx = lx - fp.x, dy = ly - fp.y;
        const ux = (dx * Math.cos(fp.a) + dy * Math.sin(fp.a)) / (17 * fp.s), uy = (-dx * Math.sin(fp.a) + dy * Math.cos(fp.a)) / (31 * fp.s);
        const sole = Math.hypot(ux, uy);
        let toe = 0;
        for (let t = -1.5; t <= 1.5; t += 1) {
          const tx = t * 10 * fp.s, ty = -42 * fp.s - Math.abs(t) * 3;
          const wx = dx * Math.cos(fp.a) - dy * Math.sin(fp.a) - tx, wy = dx * Math.sin(fp.a) + dy * Math.cos(fp.a) - ty;
          toe = Math.max(toe, 1 - Math.hypot(wx, wy) / (6.5 * fp.s));
        }
        m = Math.max(m, Math.max(1.05 - sole, toe) * 1.3);
      }
      const localM = clamp((m + noise - 0.18) / 0.75, 0, 1);
      m = clamp(0.9 + localM * 0.42 + noise * 0.2, 0.82, 1.42);
      let o = 0;
      for (const ob of oilBlobs) {
        const d = Math.hypot(lx - ob.x, ly - ob.y) / ob.r;
        if (d < 1.15) o = Math.max(o, (1.15 - d) * ob.strength * 1.35);
      }
      o = clamp((o + noise * 0.7 - 0.15) / 0.72, 0, 1);
      if (o > 0.25) m = Math.max(m, 0.78);
      let c = 0;
      for (const cb of crustBlobs) {
        const d = Math.hypot(lx - cb.x, ly - cb.y) / cb.r;
        if (d < 1.1) c = Math.max(c, (1.1 - d) * cb.strength * 1.5);
      }
      c = clamp((c + noise * 1.3 - 0.12) / 0.72, 0, 1);
      const mm = Math.round(m * 78), om = Math.round(o * 115), cm = Math.round(c * 115);
      mudMax[i] = mm; mudHp[i] = mm; oilMax[i] = om; oilHp[i] = om; crustMax[i] = cm; crustHp[i] = cm;
      mudSum += mm; oilSum += om; crustSum += cm;
    }
    let coveredCount = 0; for (let i = 0; i < N; i++) if (mudHp[i] > 0 || oilHp[i] > 0 || crustHp[i] > 0) coveredCount++;
    S.coveredCellRatio = coveredCount / N;
    S.initMud = Math.max(1, mudSum); S.initOil = oilSum; S.initCrust = crustSum; S.initDirt = Math.max(1, mudSum + oilSum + crustSum);
    S.mudSum = mudSum; S.oilSum = oilSum; S.crustSum = crustSum; S.waterSum = 0;
    S.clean = 0; S.wetness = 0; S.elapsed = 0; S.started = false; S.completed = false; S.bannerShown = false; S.bannerDelay = 0;
    S.heat = 0; S.comboMult = 1; S.peakCombo = 1; S.lastWorkAt = -10;
    S.milestones = { m25: false, m50: false, m75: false }; S.times = { t25: null, t50: null, t75: null };
    S.metrics.dryOilSec = 0; S.metrics.switches = 0; S.metrics.maxCombo = 1;
    S.shake = 0; S.revealSweep = -1; S.oilContactSec = 0; S.crustContactSec = 0;
    S.pointer.down = false; S.pointer.mouseScrub = false; S.pointer.spaceScrub = false; S.pointer.totalDist = 0; S.pointer.nextStamp = TUNING.BRUSH_SPACING; S.milestoneCoins = 0;
    S.tool = "brush";
    document.querySelectorAll(".tool-card[data-tool]").forEach((btn) => btn.classList.toggle("active", btn.dataset.tool === "brush"));
    S.guide.mode = S.guideLevel === "minimal" ? "free" : "softStart"; S.guide.tool = "brush"; S.guide.cycles = 0; S.guide.anchorId = 0; S.guide.progress = 0; S.guideTimer = 0;
    S.auto.mode = "scrub"; S.auto.oilPhase = ""; S.auto.angle = 0; S.auto.phaseTimer = 0; S.auto.rowY = 64; S.auto.dir = 1; S.auto.waitNext = 0; S.auto.target = null;
    S.auto.x = S.hintPos.x; S.auto.y = S.hintPos.y;
    markFullTex();
    drawCurrentPattern(spec);
    $("rugTitleChip").textContent = `难度 ${spec.stars}`;
    $("deliverBanner").classList.add("hidden"); $("coachBubble").classList.remove("hidden");
    $("autoDemoToggle").checked = false;
    S.pointer.isVirtual = false;
    updateToolStrip(); updateGuideUI(); updateCoachLive(true); updateUI(true); updateOpModeUI();
  }

  // ================= 粒子浮字 =================
  function spawnParticle(p) { if (particles.length >= TUNING.MAX_PARTICLES) particles.shift(); particles.push(p); }
  function addFloatText(x, y, text, color = "#fff6d9", size = 20) { if (floatTexts.length >= TUNING.MAX_FLOAT_TEXTS) floatTexts.shift(); floatTexts.push({ x, y, text, color, size, life: 1, max: 1 }); }
  function updateEffects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) { const p = particles[i]; p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += (p.gravity || 0) * dt; if (p.life <= 0) particles.splice(i, 1); }
    for (let i = floatTexts.length - 1; i >= 0; i--) { const t = floatTexts[i]; t.life -= dt; t.y -= 36 * dt; if (t.life <= 0) floatTexts.splice(i, 1); }
    for (let i = streaks.length - 1; i >= 0; i--) { streaks[i].life -= dt; if (streaks[i].life <= 0) streaks.splice(i, 1); }
  }

  // ================= 清洁逻辑 =================
  function markTexBounds(b, pad = 2) {
    const x0 = Math.max(0, b.x0 - pad), y0 = Math.max(0, b.y0 - pad), x1 = Math.min(GW - 1, b.x1 + pad), y1 = Math.min(GH - 1, b.y1 + pad);
    if (!S.texBox) S.texBox = { x0, y0, x1, y1 };
    else {
      S.texBox.x0 = Math.min(S.texBox.x0, x0); S.texBox.y0 = Math.min(S.texBox.y0, y0);
      S.texBox.x1 = Math.max(S.texBox.x1, x1); S.texBox.y1 = Math.max(S.texBox.y1, y1);
    }
    S.visualDirty = true;
  }
  function markFullTex() { S.visualDirty = true; S.texFull = true; S.texBox = null; }

  function localCellBounds(cx, cy, r) {
    return {
      x0: clamp(Math.floor((cx - RX - r) / CELL), 0, GW - 1), x1: clamp(Math.floor((cx - RX + r) / CELL), 0, GW - 1),
      y0: clamp(Math.floor((cy - RY - r) / CELL), 0, GH - 1), y1: clamp(Math.floor((cy - RY + r) / CELL), 0, GH - 1)
    };
  }

  // ================= 跟手判定：只在当前刷头位置按 dt 结算，不沿两点连线铺印章 =================
  function applyBrushContact(cx, cy, dt) {
    if (S.completed) return;
    const rX = TUNING.BRUSH_RX, rY = TUNING.BRUSH_RY, rMax = Math.max(rX, rY), b = localCellBounds(cx, cy, rMax), combo = S.comboMult;
    const levelMult = 1 + S.brushLevel * 0.2;
    let removedTotal = 0, anyFoam = false;
    for (let gy = b.y0; gy <= b.y1; gy++) {
      const wy = RY + (gy + 0.5) * CELL, dy = wy - cy;
      for (let gx = b.x0; gx <= b.x1; gx++) {
        const wx = RX + (gx + 0.5) * CELL, dx = wx - cx, dy = wy - cy, nd2 = (dx * dx) / (rX * rX) + (dy * dy) / (rY * rY);
        if (nd2 > 1) continue;
        const i = gy * GW + gx, w = 1 - 0.22 * nd2, m = mudHp[i], o = oilHp[i], c = crustHp[i];
        if (m <= 0 && o <= 0 && c <= 0) continue;
        const hasFoam = foam[i] > 0;
        if (hasFoam) anyFoam = true;
        const baseD = TUNING.BRUSH_MUD_DPS * levelMult * w * dt * combo;
        const rm = Math.min(m, baseD * (hasFoam ? TUNING.BRUSH_FOAM_MUD_MULT : 1));
        const ro = Math.min(o, baseD * (hasFoam ? TUNING.BRUSH_FOAM_OIL_MULT : TUNING.BRUSH_DRY_OIL_MULT));
        const rc = Math.min(c, baseD * (hasFoam ? TUNING.BRUSH_FOAM_CRUST_MULT : TUNING.BRUSH_DRY_CRUST_MULT));
        const oldW = water[i];
        const newW = Math.min(TUNING.WATER_MAX, oldW + (rm + ro + rc) * TUNING.WATER_FROM_DIRT);
        if (rm > 0) { mudHp[i] = m - rm; S.mudSum -= rm; }
        if (ro > 0) { oilHp[i] = o - ro; S.oilSum -= ro; }
        if (rc > 0) { crustHp[i] = c - rc; S.crustSum -= rc; }
        water[i] = newW; S.waterSum += newW - oldW;
        removedTotal += rm + ro + rc;
        if (hasFoam) S.foamedCleanedTotal += (ro + rc);
      }
    }
    if (removedTotal > 0.001) {
      S.started = true; markTexBounds(b, 2); S.lastWorkAt = S.simTime;
      S.soundEnergy = Math.min(0.2, S.soundEnergy + removedTotal * 0.0007);
      S.heat = Math.min(100, S.heat + (14 + Math.min(36, removedTotal * 0.02)) * dt * 2.2);
      S.comboMult = 1 + TUNING.COMBO_MAX_MULT_BONUS * (S.heat / 100);
      if (S.comboMult > S.metrics.maxCombo) S.metrics.maxCombo = S.comboMult;
      if (S.foamedCleanedTotal > 900 && !S.foamPraised) { S.foamPraised = true; S.foamPraiseUntil = S.simTime + 4; }
      if (Math.random() < dt * 18) {
        const a = Math.random() * Math.PI * 2, sp = 40 + Math.random() * 110;
        spawnParticle({ x: cx + (Math.random() - 0.5) * 30, y: cy + (Math.random() - 0.5) * 30, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 30, gravity: 260, life: 0.3 + Math.random() * 0.2, max: 0.5, size: 2.4 + Math.random() * 2.6, color: anyFoam ? "#eefaff" : "#6d523d", type: anyFoam ? "bubble" : "dirt" });
      }
      if (anyFoam && Math.random() < dt * 5) sound.pop();
    }
  }

  function applyFoamContact(cx, cy, dt) {
    if (S.completed) return;
    const r = TUNING.FOAM_RADIUS, r2 = r * r, b = localCellBounds(cx, cy, r);
    let changed = false;
    for (let gy = b.y0; gy <= b.y1; gy++) {
      const wy = RY + (gy + 0.5) * CELL, dy = wy - cy;
      for (let gx = b.x0; gx <= b.x1; gx++) {
        const wx = RX + (gx + 0.5) * CELL, dx = wx - cx, d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const i = gy * GW + gx, w = 1 - 0.35 * (d2 / r2);
        foam[i] = Math.max(foam[i], TUNING.FOAM_DURATION * Math.min(1.1, 0.65 + w * 0.45));
        const wAdd = Math.min(TUNING.WATER_MAX - water[i], TUNING.FOAM_WATER_DPS * w * dt);
        water[i] += wAdd; S.waterSum += wAdd;
        if (oilHp[i] > 0) { const ro = Math.min(oilHp[i], TUNING.FOAM_OIL_DPS * w * dt); oilHp[i] -= ro; S.oilSum -= ro; }
        changed = true;
      }
    }
    if (changed) {
      S.started = true; markTexBounds(b, 2); S.lastWorkAt = S.simTime;
      S.heat = Math.min(100, S.heat + 5 * dt);
      S.comboMult = 1 + TUNING.COMBO_MAX_MULT_BONUS * (S.heat / 100);
      if (Math.random() < dt * 10) sound.pop();
      for (let k = 0; k < 1; k++) {
        if (Math.random() < dt * 24) {
          const a = Math.random() * Math.PI * 2, rr = Math.random() * r * 0.7;
          spawnParticle({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr, vx: (Math.random() - 0.5) * 20, vy: -22 - Math.random() * 26, gravity: -10, life: 0.5 + Math.random() * 0.25, max: 0.75, size: 4 + Math.random() * 5, color: "#f5fdff", type: "foam" });
        }
      }
    }
  }

  function applySqueegeeContact(cx, cy, angle, dt) {
    if (S.completed) return;
    const ux = Math.cos(angle), uy = Math.sin(angle), nx = -uy, ny = ux;
    const halfL = TUNING.SQUEEGEE_HALF_LEN, halfT = TUNING.SQUEEGEE_HALF_THICK;
    const b = localCellBounds(cx, cy, halfL + halfT);
    let removed = 0;
    for (let gy = b.y0; gy <= b.y1; gy++) {
      const wy = RY + (gy + 0.5) * CELL, dy = wy - cy;
      for (let gx = b.x0; gx <= b.x1; gx++) {
        const wx = RX + (gx + 0.5) * CELL, dx = wx - cx;
        const along = dx * nx + dy * ny, across = dx * ux + dy * uy;
        if (Math.abs(along) > halfL || Math.abs(across) > halfT) continue;
        const i = gy * GW + gx, edgeFall = clamp((halfL - Math.abs(along)) / 16 + 0.3, 0, 1);
        const rm = Math.min(water[i], TUNING.SQUEEGEE_WATER_DPS * edgeFall * dt);
        water[i] -= rm; S.waterSum -= rm; removed += rm; foam[i] *= 0.92;
      }
    }
    if (removed > 0.01) {
      markTexBounds(b, 2);
      S.started = true; S.lastWorkAt = S.simTime;
      S.squeegeeEnergy = Math.min(0.15, S.squeegeeEnergy + removed * 0.0004);
      S.heat = Math.min(100, S.heat + Math.min(14, removed * 0.03) * dt * 2);
      S.comboMult = 1 + TUNING.COMBO_MAX_MULT_BONUS * (S.heat / 100);
      if (Math.random() < dt * 16) streaks.push({ x: cx, y: cy, ux: nx, uy: ny, half: halfL * 0.94, life: 0.32, max: 0.32 });
      if (streaks.length > 40) streaks.shift();
    } else if (Math.random() < dt * 8) {
      // 即使经过偏干处也留下一道淡亮边，刷头动作清晰
      streaks.push({ x: cx, y: cy, ux: nx, uy: ny, half: halfL * 0.85, life: 0.22, max: 0.22 });
    }
  }

  function applyToolContact(x, y, angle, dt) {
    if (S.tool === "brush") applyBrushContact(x, y, dt);
    else if (S.tool === "foam") applyFoamContact(x, y, dt);
    else applySqueegeeContact(x, y, angle, dt);
  }

  function beginStroke(x, y) {
    const p = S.pointer;
    p.down = true; p.x = x; p.y = y; p.tx = x; p.ty = y; p.px = x; p.py = y; p.idleTimer = 0;
  }
  function endStroke() { S.pointer.down = false; }

  function selectTool(tool, byUser = true) {
    if (!TOOLS[tool] || S.tool === tool) return;
    S.tool = tool;
    if (byUser && S.started && !S.completed) S.metrics.switches++;
    S.pointer.tx = S.pointer.x; S.pointer.ty = S.pointer.y;
    document.querySelectorAll(".tool-card[data-tool]").forEach((btn) => btn.classList.toggle("active", btn.dataset.tool === tool));
    updateToolStrip();
    updateCoachLive(true);
  }

  // ================= 自动示范 =================
  function averageFoamAround(cx, cy, rad = 50) {
    const b = localCellBounds(cx, cy, rad); let v = 0, c = 0;
    for (let gy = b.y0; gy <= b.y1; gy += 2) for (let gx = b.x0; gx <= b.x1; gx += 2) { v += foam[gy * GW + gx]; c++; }
    return c ? v / c : 0;
  }
  function findAutoTarget() {
    let bestScore = -Infinity, bx = S.hintPos.x, by = S.hintPos.y, type = "mud";
    for (let gy = 2; gy < GH - 2; gy += 2) for (let gx = 2; gx < GW - 2; gx += 2) {
      const i = gy * GW + gx, m = mudHp[i], o = oilHp[i], c = crustHp[i];
      if (m + o + c < 0.2) continue;
      const wx = RX + (gx + 0.5) * CELL, wy = RY + (gy + 0.5) * CELL;
      const score = (m + o * 1.35 + c * 1.5) - Math.hypot(wx - S.auto.x, wy - S.auto.y) * 0.42 + hash01(i + Math.floor(S.simTime * 2)) * 18;
      if (score > bestScore) { bestScore = score; bx = wx; by = wy; type = o > m * 0.85 ? "oil" : (c > m * 0.8 ? "crust" : "mud"); }
    }
    return { x: bx, y: by, type };
  }
  function mudHpAt(x, y) { const gx = Math.floor((x - RX) / CELL), gy = Math.floor((y - RY) / CELL); return gx >= 0 && gx < GW && gy >= 0 && gy < GH ? mudHp[gy * GW + gx] : 0; }
  function oilHpAt(x, y) { const gx = Math.floor((x - RX) / CELL), gy = Math.floor((y - RY) / CELL); return gx >= 0 && gx < GW && gy >= 0 && gy < GH ? oilHp[gy * GW + gx] : 0; }
  function crustHpAt(x, y) { const gx = Math.floor((x - RX) / CELL), gy = Math.floor((y - RY) / CELL); return gx >= 0 && gx < GW && gy >= 0 && gy < GH ? crustHp[gy * GW + gx] : 0; }
  function dirtAt(x, y) { return mudHpAt(x, y) + oilHpAt(x, y) + crustHpAt(x, y); }
  function foamAt(x, y) { const gx = Math.floor((x - RX) / CELL), gy = Math.floor((y - RY) / CELL); return gx >= 0 && gx < GW && gy >= 0 && gy < GH ? foam[gy * GW + gx] : 0; }

  function moveVirtualToward(tx, ty, maxStep) {
    const dx = tx - S.pointer.x, dy = ty - S.pointer.y, d = Math.hypot(dx, dy);
    if (d < 0.001) return;
    const step = Math.min(d, maxStep);
    S.pointer.px = S.pointer.x; S.pointer.py = S.pointer.y;
    S.pointer.x += (dx / d) * step; S.pointer.y += (dy / d) * step;
    S.pointer.tx = S.pointer.x; S.pointer.ty = S.pointer.y;
  }

  function updateAutoDemo(dt) {
    if (S.completed) {
      S.auto.waitNext += dt; endStroke();
      if (S.auto.waitNext > 2.6 && $("autoDemoToggle").checked) nextRug();
      return;
    }
    S.started = true; S.pointer.isVirtual = true; S.pointer.down = true;
    S.auto.retargetTimer -= dt; S.auto.phaseTimer += dt;
    if (S.auto.mode === "scrub") {
      if (S.clean >= TUNING.COMPLETE_DIRT_RATIO) { S.auto.mode = "squeegee"; S.auto.phaseTimer = 0; }
      if (S.auto.retargetTimer <= 0 || !S.auto.target || dirtAt(S.auto.target.x, S.auto.target.y) < 0.5) {
        S.auto.target = findAutoTarget(); S.auto.retargetTimer = 0.32;
      }
      const t = S.auto.target;
      let desiredTool = "brush";
      if (t.type === "oil" || t.type === "crust") {
        const localFoam = averageFoamAround(t.x, t.y);
        if (localFoam < 1.2 && S.auto.oilPhase !== "spray") { S.auto.oilPhase = "spray"; S.auto.phaseTimer = 0; }
        if (S.auto.oilPhase === "spray") {
          desiredTool = "foam";
          if (S.auto.phaseTimer > 0.55 || localFoam > 3.2) { S.auto.oilPhase = "brush"; S.auto.phaseTimer = 0; }
        } else {
          desiredTool = "brush";
          if (S.auto.phaseTimer > 1.8 && localFoam < 0.8) { S.auto.oilPhase = "spray"; S.auto.phaseTimer = 0; }
        }
      } else { S.auto.oilPhase = ""; desiredTool = "brush"; }
      selectTool(desiredTool, false);
      S.auto.angle += dt * 11;
      const radius = desiredTool === "foam" ? 30 : 40;
      moveVirtualToward(t.x + Math.cos(S.auto.angle) * radius, t.y + Math.sin(S.auto.angle) * radius * 0.75, 760 * dt);
    } else {
      selectTool("squeegee", false);
      const targetX = S.auto.dir > 0 ? RX + RW - 12 : RX + 12;
      if (Math.abs(S.pointer.x - targetX) < 24) {
        S.auto.dir *= -1; S.auto.rowY += 42; if (S.auto.rowY > RY + RH - 12) S.auto.rowY = RY + 12;
      }
      const nx = clamp(S.pointer.x + S.auto.dir * 860 * dt, RX + 8, RX + RW - 8);
      S.pointer.px = S.pointer.x; S.pointer.py = S.pointer.y;
      S.pointer.x = nx; S.pointer.y = lerp(S.pointer.y, S.auto.rowY, Math.min(1, dt * 9));
      S.pointer.bladeAngle = Math.atan2(S.pointer.y - S.pointer.py, S.pointer.x - S.pointer.px);
    }
  }

  // ================= 主循环 =================
  const FIXED_DT = 1 / 60;
  let simAcc = 0, lastRenderAt = 0, lastFrame = performance.now();
  function simulateStep(dt, silent = false) {
    S.simTime += dt;

    if ($("autoDemoToggle").checked) updateAutoDemo(dt);
    if (S.pointer.down && !S.completed) { applyToolContact(S.pointer.x, S.pointer.y, S.pointer.bladeAngle, dt); S._saveDirty = true; }
    S._lastSavePerf = S._lastSavePerf || performance.now();
    if (!silent && S._saveDirty && performance.now() - S._lastSavePerf >= 4000) { saveNow('auto', true); }

    if (S.started && !S.completed) S.elapsed += dt;
    if (S.simTime - S.lastWorkAt > TUNING.COMBO_GRACE) S.heat = Math.max(0, S.heat - TUNING.COMBO_DECAY_PER_SEC * dt);
    S.comboMult = 1 + TUNING.COMBO_MAX_MULT_BONUS * (S.heat / 100);
    if (S.comboMult > S.metrics.maxCombo) S.metrics.maxCombo = S.comboMult;

    S.evapTimer += dt;
    if (S.evapTimer >= 0.1) {
      const step = S.evapTimer; S.evapTimer = 0; let wChanged = false;
      for (let i = 0; i < N; i++) {
        if (foam[i] > 0) foam[i] = Math.max(0, foam[i] - step);
        if (water[i] > 0) { const nw = Math.max(0, water[i] - TUNING.EVAP_PER_SEC * step); S.waterSum -= water[i] - nw; water[i] = nw; wChanged = true; }
      }
      if (wChanged) {
        S.evapVisualTimer += step; S.evapPending = true;
        if (S.evapVisualTimer >= 0.5) { S.evapVisualTimer = 0; S.evapPending = false; markFullTex(); }
      }
    }

    if (S.mudSum < 0) S.mudSum = 0;
    if (S.oilSum < 0) S.oilSum = 0;
    if (S.crustSum < 0) S.crustSum = 0;
    let clean = clamp(1 - (S.mudSum + S.oilSum + S.crustSum) / S.initDirt, 0, 1);
    if (clean >= TUNING.COMPLETE_DIRT_RATIO && !S.completed) {
      S.mudSum = 0; S.oilSum = 0; S.crustSum = 0; for (let i = 0; i < N; i++) { mudHp[i] = 0; oilHp[i] = 0; crustHp[i] = 0; }
      clean = 1; markFullTex();
    }
    S.clean = clean;
    S.wetness = clamp(((S.waterSum / N) / TUNING.WATER_AVG_FULL_PCT) * 100, 0, 100);
    checkMilestones();

    if (!S.completed && S.started && S.pointer.down && S.tool === "brush") {
      const m = mudHpAt(S.pointer.x, S.pointer.y), o = oilHpAt(S.pointer.x, S.pointer.y), f = foamAt(S.pointer.x, S.pointer.y);
      if (o > 4 && f <= 0) { S.oilContactSec += dt; S.metrics.dryOilSec = S.oilContactSec; }
      else S.oilContactSec = Math.max(0, S.oilContactSec - dt * 2);
      const c = crustHpAt(S.pointer.x, S.pointer.y);
      if (c > 3 && f <= 0) S.crustContactSec += dt; else S.crustContactSec = Math.max(0, S.crustContactSec - dt * 2);
    }
    if (!S.completed && clean >= TUNING.COMPLETE_DIRT_RATIO && S.wetness <= TUNING.COMPLETE_WETNESS_PCT) completeRug();
    if (S.completed && !S.bannerShown) {
      S.bannerDelay -= dt;
      if (S.bannerDelay <= 0) { S.bannerShown = true; $("deliverBanner").classList.remove("hidden"); $("coachBubble").classList.add("hidden"); }
    }

    const movingSpeed = S.pointer.down ? 1 : 0.4;
    const scrubLv = S.pointer.down && S.tool === "brush" ? S.soundEnergy : 0;
    const foamLv = S.pointer.down && S.tool === "foam" ? 0.035 : 0;
    const sqLv = S.pointer.down && S.tool === "squeegee" ? Math.max(0.025, S.squeegeeEnergy) : 0;
    if (!silent) sound.setLoops(Math.min(0.11, scrubLv + foamLv), Math.min(0.12, sqLv), movingSpeed, S.tool === "foam");
    S.soundEnergy *= 0.75; S.squeegeeEnergy *= 0.72;

    if (S.shake > 0) S.shake = Math.max(0, S.shake - dt * 20);
    updateEffects(dt);
    S.uiTimer += dt;
    S.guideTimer += dt;
    if (S.guideTimer >= 0.14) { S.guideTimer = 0; updateGuidance(); updateGuideUI(); }
    if (S.uiTimer >= 0.07) { S.uiTimer = 0; updateUI(false); updateCoachLive(false); }
  }

  function frame(now) {
    const rawDt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000)); lastFrame = now;
    simAcc = Math.min(0.12, simAcc + rawDt);
    while (simAcc >= FIXED_DT) { simulateStep(FIXED_DT, false); simAcc -= FIXED_DT; }
    // 高刷屏限到约 60Hz 绘制，避免 120/144Hz 白烧 GPU 与 CPU
    if (now - lastRenderAt >= 14.5) { render(); lastRenderAt = now; }
    requestAnimationFrame(frame);
  }

  function checkMilestones() {
    const list = [["m10", 0.10, "t10", 0.08, 1], ["m25", 0.25, "t25", 0.12, 2], ["m50", 0.50, "t50", 0.15, 3], ["m75", 0.75, "t75", 0.20, 4]];
    for (const [flag, threshold, tKey, amount, step] of list) {
      if (!S.milestones[flag] && S.clean >= threshold && !S.completed) {
        const payBase = S.patternSpec && S.patternSpec.pool > 0 ? 48 : 40;
        const payout = Math.round(payBase * amount);
        S.milestones[flag] = true; S.times[tKey] = S.elapsed;
        S.coins += payout; S.runEarned += payout; S.milestoneCoins += payout; sound.milestone(step);
        saveNow('milestone', true);
        addFloatText(S.pointer.x || 480, (S.pointer.y || 300) - 28, `+${payout}g`, "#ffe39a", 25);
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2, sp = 60 + Math.random() * 120;
          spawnParticle({ x: S.pointer.x, y: S.pointer.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 50, gravity: 180, life: 0.6 + Math.random() * 0.25, max: 0.85, size: 4 + Math.random() * 2.5, color: "#f2c15b", type: "coin" });
        }
      }
    }
  }

  function completeRug() {
    S.completed = true; endStroke();
    S.mudSum = 0; S.oilSum = 0; S.crustSum = 0;
    for (let i = 0; i < N; i++) { mudHp[i] = 0; oilHp[i] = 0; crustHp[i] = 0; water[i] = 0; foam[i] = 0; }
    S.waterSum = 0; S.wetness = 0; S.clean = 1; markFullTex(); S.revealSweep = 0;
    const par = TUNING.PAR_TIME_SEC + S.rugSerial * 1.5;
    let grade = "C";
    if (S.elapsed <= par && S.metrics.dryOilSec < 5) grade = "S"; else if (S.elapsed <= par * 1.45) grade = "A"; else if (S.elapsed <= par * 2.1) grade = "B";
    const spec = S.patternSpec;
    S.completedCount++;
    S.projectM2 += spec.areaM2 || 12;
    const isNewDiscovery = !S.discovered.has(spec.id);
    S.discovered.add(spec.id);
    const prevTier = S.unlockedTier;
    const ms = projectMilestoneState(S.completedCount);
    S.unlockedTier = Math.max(S.unlockedTier, ms.unlockedPoolMax);
    S.lastUnlockText = null;
    if (S.unlockedTier > prevTier) {
      preloadPool(S.unlockedTier);
      S.forcePoolNext = S.unlockedTier;
      S.lastUnlockText = S.unlockedTier === 1 ? "宏毯工程突破！解锁「熊猫头梗图毯」池，下一单优先送来熊猫盲毯！" : "宏毯工程再突破！解锁「奶龙梗图毯」池，下一单优先送来奶龙盲毯！";
      sound.milestone(4);
    }
    if (ms.tier3 && !S.memeFever) { S.memeFever = true; S.lastUnlockText = "梗图热潮解锁：梗图订单小费 +12%，梗图盲毯出现率提升！"; sound.milestone(4); }
    const baseTip = { S: 1.3, A: 1.18, B: 1.08, C: 1 }[grade];
    const tipMult = baseTip * (S.memeFever ? 1.12 : 1);
    const basePay = spec.pool > 0 ? 48 : 40;
    const totalPay = Math.round(basePay * tipMult), tail = Math.max(0, totalPay - (S.milestoneCoins || 0));
    S.coins += tail; S.runEarned += tail; S.lastGrade = grade; S.lastTotalPay = totalPay;
    S.metrics.deliveries++;
    S.shake = $("reduceMotionToggle").checked ? 0 : 5;
    sound.deliver(); addFloatText(480, 200, `+${totalPay}g`, "#ffe08a", 34);
    for (let i = 0; i < 52; i++) {
      const x = RX + Math.random() * RW, y = RY + Math.random() * RH, a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
      spawnParticle({ x, y, vx: Math.cos(a) * (40 + Math.random() * 90), vy: Math.sin(a) * (40 + Math.random() * 90), gravity: 70, life: 0.9 + Math.random() * 0.5, max: 1.4, size: 3 + Math.random() * 4, color: ["#f3c65d", "#ffffff", "#9ad3b7", "#e98a62"][i % 4], type: "spark" });
    }
    $("gradeStamp").textContent = grade;
    $("patternUnlock").textContent = (isNewDiscovery ? `新图鉴揭示！` : `图案揭示 · `) + `${spec.name}（${spec.rarity}）`;
    const uEl = $("unlockText");
    if (S.lastUnlockText) { uEl.textContent = S.lastUnlockText; uEl.classList.remove("hidden"); } else { uEl.classList.add("hidden"); }
    $("deliverSummary").textContent = `用时 ${S.elapsed.toFixed(1)}s（S线 ${par.toFixed(0)}s）· 收入 +${totalPay}g · 峰值 ×${S.metrics.maxCombo.toFixed(2)}`;
    S.bannerDelay = 0.85;
    saveNow("deliver", true);
  }

  function nextRug() { S.rugSerial++; startRug(null); }
  function getUpgradeCost() { return Math.round(15 * Math.pow(1.18, S.brushLevel)); }

  function updateProjectUI() {
    const n = S.completedCount, ms = projectMilestoneState(n);
    $("projectBar").style.width = `${Math.min(100, (n / 7) * 100).toFixed(1)}%`;
    $("projectCountText").textContent = `已完成 ${n}/7 张`;
    $("projectAreaText").textContent = `净化 ${S.projectM2} m²`;
    const stageNum = ms.tier2 ? 3 : (ms.tier1 ? 2 : 1);
    $("projectStagePill").textContent = ms.tier3 ? "热潮已开" : `阶段 ${stageNum}/3`;
    const setRow = (rowId, stId, done, text) => {
      $(rowId).classList.toggle("done", done);
      $(stId).textContent = done ? "已解锁" : text;
    };
    setRow("msRow1", "msState1", ms.tier1, `进度 ${Math.min(n, 2)}/2`);
    setRow("msRow2", "msState2", ms.tier2, `进度 ${Math.min(n, 4)}/4`);
    setRow("msRow3", "msState3", ms.tier3, `进度 ${Math.min(n, 7)}/7`);
    $("collectionCount").textContent = `${S.discovered.size} / ${PATTERN_CATALOG.length}`;
    $("currentPoolLabel").textContent = `当前盲毯：${S.patternSpec ? S.patternSpec.series : "经典织物"}`;
  }

  function updateUpgradeButton() {
    const cost = getUpgradeCost();
    $("upgradeTitle").textContent = `强化刷头 Lv.${S.brushLevel + 1}`;
    $("upgradeCost").textContent = `+20% 刷洗力 · 花费 ${cost}g`;
    $("upgradeBrushBtn").classList.toggle("affordable", S.coins >= cost);
    $("upgradeBrushBtn").classList.toggle("broke", S.coins < cost && S.coins > 0);
  }
  function buyBrushUpgrade() {
    const cost = getUpgradeCost();
    if (S.coins < cost) { addFloatText(480, 140, `金币不足（差 ${cost - S.coins}g）`, "#ffe5b8", 20); return false; }
    S.coins -= cost; S.brushLevel++;
    sound.ensure(); sound.upgrade(); updateUpgradeButton();
    addFloatText(S.pointer.x || 480, (S.pointer.y || 280) - 40, `刷头功率 Lv${S.brushLevel + 1}！`, "#fff0b8", 24);
    saveNow("upgrade", true);
    return true;
  }


  const TOOL_GUIDE_TEXT = {
    brush: { name: "硬毛刷", when: "软泥直线平推；泡沫盖住后的硬痂/油斑", avoid: "油斑和干硬痂没泡软时，别原地硬搓" },
    foam: { name: "泡沫枪", when: "对准油斑或深褐硬痂，把白沫盖满它", avoid: "喷白沫只是泡软，盖满后要换刷子刷掉" },
    squeegee: { name: "刮水器", when: "污垢已清、出现浅青湿区时刮干收尾", avoid: "刮不走泥和油；还有脏污先换工具" }
  };

  function updateToolStrip() {
    const info = TOOL_GUIDE_TEXT[S.tool];
    $("tgToolName").textContent = info.name;
    $("tgWhen").textContent = info.when;
    $("tgAvoid").textContent = info.avoid;
    updateGuideUI();
  }

  function bestCluster(kind) {
    let bestMass = 0, bx = RX + RW * 0.5, by = RY + RH * 0.5;
    for (let gy = 8; gy < GH - 8; gy += 5) for (let gx = 8; gx < GW - 8; gx += 5) {
      const i = gy * GW + gx;
      if (kind !== "water" && foam[i] > 1.4) continue;
      let mass = 0;
      for (let yy = gy - 8; yy <= gy + 8; yy += 4) for (let xx = gx - 8; xx <= gx + 8; xx += 4) {
        const j = yy * GW + xx;
        mass += kind === "water" ? water[j] : kind === "oil" ? oilHp[j] : kind === "crust" ? crustHp[j] : mudHp[j];
      }
      if (mass > bestMass) { bestMass = mass; bx = RX + (gx + 0.5) * CELL; by = RY + (gy + 0.5) * CELL; }
    }
    return { x: bx, y: by, mass: bestMass };
  }

  function circleDirtStats(cx, cy, rad) {
    let dirt = 0, foamedDirt = 0;
    const b = localCellBounds(cx, cy, rad), r2 = rad * rad;
    for (let gy = b.y0; gy <= b.y1; gy++) for (let gx = b.x0; gx <= b.x1; gx++) {
      const dx = RX + (gx + 0.5) * CELL - cx, dy = RY + (gy + 0.5) * CELL - cy;
      if (dx * dx + dy * dy > r2) continue;
      const i = gy * GW + gx, d = mudHp[i] + oilHp[i] + crustHp[i];
      dirt += d;
      if (foam[i] > 0.8) foamedDirt += d;
    }
    return { dirt, foamCover: dirt > 0.01 ? foamedDirt / dirt : 1 };
  }

  function bestUnfoamedSpecial(exclude = []) {
    let bestMass = 0, bx = 0, by = 0;
    for (let gy = 10; gy < GH - 10; gy += 6) for (let gx = 10; gx < GW - 10; gx += 6) {
      const wx = RX + (gx + 0.5) * CELL, wy = RY + (gy + 0.5) * CELL;
      if (exclude.some((pt) => Math.hypot(pt.x - wx, pt.y - wy) < 120)) continue;
      let oilM = 0, crustM = 0, foamCnt = 0, cnt = 0;
      for (let yy = Math.max(0, gy - 12); yy <= Math.min(GH - 1, gy + 12); yy += 3) for (let xx = Math.max(0, gx - 12); xx <= Math.min(GW - 1, gx + 12); xx += 3) {
        const j = yy * GW + xx;
        oilM += oilHp[j]; crustM += crustHp[j]; if (foam[j] > 0.8) foamCnt++; cnt++;
      }
      const special = Math.max(oilM, crustM * 1.15);
      const foamRatio = cnt ? foamCnt / cnt : 0;
      if (foamRatio < 0.2 && special > bestMass) { bestMass = special; bx = wx; by = wy; }
    }
    return bestMass >= 1200 ? { x: bx, y: by, mass: bestMass } : null;
  }

  function beginFoamAnchor(target) {
    const g = S.guide;
    const st = circleDirtStats(target.x, target.y, g.r);
    g.mode = "foamCover"; g.tool = "foam"; g.x = target.x; g.y = target.y;
    g.anchorId = (g.anchorId || 0) + 1;
    g.anchorBaseDirt = Math.max(1, st.dirt); g.progress = 0; g.anchorInitForBrush = st.dirt;
  }

  function updateGuidance() {
    const g = S.guide;
    if (S.guideLevel === "minimal") {
      // 极简档：不锁目标、不闪工具卡；只保留污垢清完后的湿度提醒
      g.mode = (!S.completed && S.clean >= 0.995 && S.wetness > TUNING.COMPLETE_WETNESS_PCT) ? "squeegeeHint" : "free";
      g.tool = null; g.short = "按颜色小抄选择工具，自由清洁";
      return;
    }
    if (S.completed) { g.mode = "done"; g.tool = null; g.short = "已交付完成，准备下一张"; return; }

    const dirtDone = S.clean >= 0.995;
    if (dirtDone && S.wetness > TUNING.COMPLETE_WETNESS_PCT) {
      if (g.mode !== "squeegee") { const w = bestCluster("water"); g.x = w.x; g.y = w.y; }
      g.mode = "squeegee"; g.tool = "squeegee"; g.short = "污垢已清：用刮水器刮浅青湿区";
      return;
    }
    if (dirtDone && S.wetness <= TUNING.COMPLETE_WETNESS_PCT) { g.mode = "free"; g.tool = null; g.short = "正在收尾"; return; }

    if (g.mode === "softStart") {
      g.tool = "brush"; g.short = "先用椭圆硬毛刷直线平推软泥，清到 20%";
      if (S.clean >= 0.20 || S.elapsed > 22) {
        const t = g.cycles < 2 ? bestUnfoamedSpecial() : null;
        if (t) beginFoamAnchor(t); else { g.mode = "free"; g.tool = null; g.short = "自由清洁：软泥直刷，油/硬痂先泡后刷"; }
      }
      return;
    }

    if (g.mode === "foamCover") {
      // 锚点锁定：绝不换位置，看真实泡沫覆盖率
      const st = circleDirtStats(g.x, g.y, g.r);
      g.progress = Math.min(1, st.foamCover);
      g.tool = "foam"; g.short = `把这一团的白沫盖满（已覆盖 ${(g.progress * 100).toFixed(0)}% / 62%）`;
      if (st.dirt <= g.anchorBaseDirt * 0.32 || g.progress >= 0.62) {
        g.mode = "brushTarget"; g.tool = "brush";
      }
      return;
    }

    if (g.mode === "brushTarget") {
      const st = circleDirtStats(g.x, g.y, g.r);
      const cleanedRatio = clamp(1 - st.dirt / Math.max(1, g.anchorBaseDirt), 0, 1);
      g.progress = cleanedRatio;
      // 若泡沫散尽但圈内还剩很多脏，允许在同一锚点补泡（仍不挪位置）
      if (cleanedRatio < 0.45 && st.foamCover < 0.12 && st.dirt > g.anchorBaseDirt * 0.4) {
        g.mode = "foamCover"; g.tool = "foam"; g.short = "这一团泡沫散了，原地补一点泡沫再刷";
        return;
      }
      g.tool = "brush"; g.short = `同一位置换硬毛刷，把这团刷净（${(cleanedRatio * 100).toFixed(0)}%）`;
      if (cleanedRatio >= 0.65 || st.dirt < 8) {
        g.cycles++;
        const next = g.cycles < 2 ? bestUnfoamedSpecial() : null;
        if (next) beginFoamAnchor(next);
        else { g.mode = "free"; g.tool = null; g.short = "配方已学会！自由刷软泥，见油/硬痂先泡后刷"; }
      }
      return;
    }

    // free 状态：只在污垢清完时切刮水，平时安静不闪卡
    g.mode = "free"; g.tool = null; g.short = "自由清洁：软泥直推，油斑/硬痂先泡再刷";
  }

  function updateGuideUI() {
    const g = S.guide;
    const activeTip = S.guideLevel === "tutorial" && ["foamCover", "brushTarget", "squeegee"].includes(g.mode) && !S.completed;
    document.querySelectorAll(".tool-card[data-tool]").forEach((btn) => {
      const rec = activeTip && btn.dataset.tool === g.tool;
      btn.classList.toggle("recommended", rec);
      btn.classList.toggle("free-mode", !activeTip);
      const badge = btn.querySelector(".rec-badge");
      if (badge && rec) badge.textContent = g.mode === "squeegee" ? "收尾用它" : (g.mode === "brushTarget" ? "换我刷" : "先用泡沫");
    });
    if (S.completed) { $("tgNext").textContent = "点击‘下一张’或按空格继续"; return; }
    if (activeTip && g.tool) $("tgNext").textContent = S.tool === g.tool ? g.short : `建议下一步：${g.short}`;
    else $("tgNext").textContent = g.short || "自由清洁";
  }

  function drawGuideLabel(c, x, y, text, bg) {
    c.save();
    c.font = '800 13px "Microsoft YaHei", sans-serif';
    const w = c.measureText(text).width + 24;
    const lx = clamp(x - w / 2, RX + 4, RX + RW - w - 4), ly = clamp(y - 98, RY + 8, RY + RH - 36);
    c.fillStyle = bg; roundRectPath(c, lx, ly, w, 28, 14); c.fill();
    c.strokeStyle = "rgba(255,255,255,.85)"; c.lineWidth = 2; c.stroke();
    c.fillStyle = "#fff"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(text, lx + w / 2, ly + 14.5);
    c.restore();
  }

  function updateCoachLive(force = false) {
    const el = $("coachBubble");
    let msg = "", cls = "coach-bubble", title = "", text = "";
    const oilLeft = S.oilSum > S.initOil * 0.05 && S.initOil > 0;
    const crustLeft = S.crustSum > S.initCrust * 0.06 && S.initCrust > 0;
    const pointerCrustDry = !S.completed && S.pointer.down && S.tool === "brush" && crustHpAt(S.pointer.x, S.pointer.y) > 4 && foamAt(S.pointer.x, S.pointer.y) <= 0;
    const pointerOilDry = !S.completed && S.pointer.down && S.tool === "brush" && oilHpAt(S.pointer.x, S.pointer.y) > 4 && foamAt(S.pointer.x, S.pointer.y) <= 0;
    if (S.completed) {
      cls += " soft"; msg = "干干净净！欣赏一下花纹，或按空格洗下一张";
      title = "交付完成"; text = `本张用时 ${S.elapsed.toFixed(1)} 秒。你会想主动点“下一张”吗？这是最核心的保留信号。`;
    } else if (pointerOilDry && S.oilContactSec > 0.9) {
      cls += " warn"; msg = "干刷油渍很慢！按 2 喷泡沫软化，再切回刷子";
      title = "油渍要先用泡沫"; text = "干刷油渍效率极低。按 2 或点泡沫枪，在琥珀油斑上喷出白沫，再切 1 刷子。";
    } else if (pointerCrustDry && S.crustContactSec > 0.8 && oilHpAt(S.pointer.x, S.pointer.y) < 4) {
      cls += " warn"; msg = "深色硬痂太干难刷！按 2 喷泡沫浸软，再切回刷子";
      title = "硬痂先泡软"; text = "深褐色干裂硬痂光靠干刷很费劲。泡沫浸润后再刷，硬痂会成片松脱。";
    } else if (S.simTime < S.foamPraiseUntil) {
      cls += " soft"; msg = "对，就是这样！泡沫浸软后再刷特别省力";
      title = "连泡带刷已经上手"; text = "记住这个顺序：油斑或深褐硬痂先泡白沫，再换刷子刷；学会后可关掉右侧‘地面标签’。";
    } else if (S.guide.mode === "foamCover") {
      msg = "看地面虚线圈：先按 2 用泡沫枪在这里喷出白沫";
      title = "先泡软这一团硬痂/油斑";
      text = "泡沫枪是‘泡软剂’。对准琥珀色虚线圈喷到盖住白沫，指引会接着提示你换硬毛刷。";
    } else if (S.guide.mode === "brushTarget") {
      msg = "白沫已浸软！按 1 换硬毛刷在这个绿圈里刷开";
      title = "同一位置刷净它";
      text = "绿圈里的油斑/硬痂已经泡软，切回 1 硬毛刷在圈内来回搓，很快就松脱。";
    } else if (S.clean >= 0.995 && S.wetness > TUNING.COMPLETE_WETNESS_PCT) {
      cls += " soft"; msg = "看蓝色水光区！按 3 切刮水器，把湿的地方刮干";
      title = "浅青色区域还湿着"; text = "带青色描边和闪光的区域就是残余水膜。对着蓝区来回刮，湿度降到 10% 以下交付。";
    } else if (!S.started && S.elapsed < 12) {
      msg = "按住并拖动刷子，刷开这块泥印（1 刷 / 2 泡 / 3 刮）";
      title = "先刷开泥印"; text = "直接在泥斑上画圈或来回扫。前 25% 就会掉金币，攒到 15g 能立刻强化刷头。";
    } else if (oilLeft && S.tool === "brush" && S.clean < 0.4) {
      msg = "琥珀色是油渍：按 2 喷泡沫再刷会快得多";
      title = "发现油渍层"; text = "先试一次干刷油看有多慢，再喷泡沫刷——这个反差是原型要验证的重点。";
    } else if (S.tool === "squeegee" && S.wetness < 5 && S.clean < 0.85) {
      cls += " warn"; msg = "地毯已经偏干啦，切回 1 刷子继续清脏污";
      title = "切回刷子清污渍"; text = "刮水器负责收尾，清泥和油还得靠刷子与泡沫。";
    } else {
      msg = S.clean < 0.25 ? "顺着泥印拖动，第一笔就会有干净条纹" : S.clean < 0.75 ? `洁净度 ${(S.clean * 100).toFixed(0)}%，保持连击倍率清得更快` : "快干净了！留意上方湿度条，必要时刮几下水";
      title = oilLeft ? "分层清洁推进中" : "保持手速与连击";
      text = crustLeft && !oilLeft ? "普通棕泥直接刷；深褐色硬痂先用泡沫枪浸软再刷，省力很多。浅青色是未干水膜。" : oilLeft ? "泥直接刷；油斑与深色硬痂先喷泡沫再刷，又快又爽。浅青色区域是水膜。" : "连续刷在脏处积累连击（最高 ×1.9）；刷干净处会断连击。";
    }
    if (force || el.dataset.msg !== msg) { el.textContent = msg; el.dataset.msg = msg; }
    el.className = (S.completed && S.bannerShown) ? (cls + " hidden") : cls;
    $("hintTitle").textContent = title; $("hintText").textContent = text;
    $("layerChips").textContent = (S.mudSum > 5 ? "泥" : "泥✓") + "·" + (S.initCrust > 0 ? (S.crustSum > 5 ? "痂" : "痂✓") : "无痂") + "·" + (S.initOil > 0 ? (S.oilSum > 5 ? "油" : "油✓") : "无油");
  }

  const uiCache = new Map();
  function setTextFast(id, val) {
    const s = String(val);
    if (uiCache.get(id) !== s) { uiCache.set(id, s); $(id).textContent = s; }
  }
  function setBarFast(id, pct) {
    const s = pct.toFixed(1) + "%";
    if (uiCache.get("bar:" + id) !== s) { uiCache.set("bar:" + id, s); $(id).style.width = s; }
  }

  function updateUI(force) {
    const coachHidden = !!(S.completed && S.bannerShown);
    if (uiCache.get("coachHidden") !== coachHidden) { uiCache.set("coachHidden", coachHidden); $("coachBubble").classList.toggle("hidden", coachHidden); }
    setTextFast("cleanPct", (S.clean * 100).toFixed(1));
    setBarFast("cleanBar", S.clean * 100);
    setBarFast("waterBar", S.wetness);
    $("waterBar").classList.toggle("wet-alert", !S.completed && S.clean >= 0.995 && S.wetness > TUNING.COMPLETE_WETNESS_PCT);
    setTextFast("waterPct", `${Math.round(S.wetness)}%`);
    setTextFast("comboValue", `×${S.comboMult.toFixed(2)}`);
    setBarFast("comboBar", S.heat);
    $("comboBlock").classList.toggle("hot", S.comboMult >= 1.8);
    setTextFast("coinCount", S.coins);
    setTextFast("timerChip", `${S.elapsed.toFixed(1)}s / S线${(TUNING.PAR_TIME_SEC + S.rugSerial * 1.5).toFixed(0)}s`);
    setTextFast("mTime", fmtTime(S.elapsed));
    setTextFast("mFirstPay", fmtTime(S.times.t10));
    setTextFast("mHalf", fmtTime(S.times.t50));
    setTextFast("mPeakCombo", `×${S.metrics.maxCombo.toFixed(2)}`);
    setTextFast("mDryOil", fmtTime(S.metrics.dryOilSec));
    setTextFast("mSwitches", `${S.metrics.switches} 次`);
    updateUpgradeButton();
    updateProjectUI();
    if (force || Math.floor(S.simTime * 2) % 2 === 0) {
      $("techInfo").textContent = `遮罩网格 ${GW}×${GH}（${N.toLocaleString()} 格） · FPS ${Math.round(S.fps)} · 刷子 Lv${S.brushLevel + 1}（功率 +${S.brushLevel * 20}%）`;
    }
  }

  // ================= 渲染 =================
  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.max(1, Math.round(rect.width * dpr)), ch = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  }
  window.addEventListener("resize", resizeCanvas);
  const deskCanvas = document.createElement("canvas");
  deskCanvas.width = TUNING.W; deskCanvas.height = TUNING.H;
  (function buildDesk() {
    const dc = deskCanvas.getContext("2d");
    const bg = dc.createRadialGradient(480, 250, 60, 480, 300, 640);
    bg.addColorStop(0, "#d8bc96"); bg.addColorStop(1, "#b79268");
    dc.fillStyle = bg; dc.fillRect(0, 0, TUNING.W, TUNING.H);
    dc.strokeStyle = "rgba(110,72,35,.09)"; dc.lineWidth = 2;
    for (let y = 26; y < TUNING.H; y += 52) { dc.beginPath(); dc.moveTo(0, y); dc.lineTo(TUNING.W, y); dc.stroke(); }
    dc.strokeStyle = "#ead9ba"; dc.lineWidth = 3;
    for (let y = RY + 6; y < RY + RH - 4; y += 11) {
      dc.beginPath(); dc.moveTo(RX - 2, y); dc.lineTo(RX - 16, y + 1); dc.stroke();
      dc.beginPath(); dc.moveTo(RX + RW + 2, y); dc.lineTo(RX + RW + 16, y + 1); dc.stroke();
    }
    dc.fillStyle = "rgba(58,36,16,.24)"; roundRectPath(dc, RX + 3, RY + 11, RW, RH, 14); dc.fill();
  })();
  if (window.ResizeObserver) { try { new ResizeObserver(() => resizeCanvas()).observe(canvas); } catch {} }

  const mixBuf = new Float32Array(4);
  function overColor(r, g, b, a) {
    const outA = a + mixBuf[3] * (1 - a);
    if (outA < 0.0001) { mixBuf[0] = 0; mixBuf[1] = 0; mixBuf[2] = 0; mixBuf[3] = 0; return; }
    mixBuf[0] = (r * a + mixBuf[0] * mixBuf[3] * (1 - a)) / outA;
    mixBuf[1] = (g * a + mixBuf[1] * mixBuf[3] * (1 - a)) / outA;
    mixBuf[2] = (b * a + mixBuf[2] * mixBuf[3] * (1 - a)) / outA;
    mixBuf[3] = outA;
  }

  function updateDirtTexture() {
    if (!S.visualDirty) return;
    const nowMs = performance.now();
    // 活跃清洗时纹理重绘限到约 30Hz；首次/完成/强刷立即全量更新
    if (!S.texFull && nowMs - S.lastTexDrawAt < 32) return;
    S.lastTexDrawAt = nowMs;
    const full = S.texFull || !S.texBox;
    const bx = full ? { x0: 0, y0: 0, x1: GW - 1, y1: GH - 1 } : S.texBox;
    const x0 = clamp(bx.x0, 0, GW - 1), y0 = clamp(bx.y0, 0, GH - 1), x1 = clamp(bx.x1, 0, GW - 1), y1 = clamp(bx.y1, 0, GH - 1);
    S.visualDirty = false; S.texFull = false; S.texBox = null;
    const d = pixels;
    let countPix = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * GW + x, p = i * 4, ma = mudHp[i] >= 40 ? 1 : mudHp[i] / 40, oa = clamp(oilHp[i] / 70, 0, 1), ca = clamp(crustHp[i] / 95, 0, 1), wa = clamp(water[i] / 100, 0, 1), gr = grain[i];
      mixBuf[0] = 0; mixBuf[1] = 0; mixBuf[2] = 0; mixBuf[3] = 0;
      if (oa > 0.005) {
        let r = 202 * gr, gg = 138 * gr, b = 36, a = oa * 0.98;
        if (oa > 0.15) {
          const left = x > 0 ? clamp(oilHp[i - 1] / 120, 0, 1) : 0, up = y > 0 ? clamp(oilHp[i - GW] / 120, 0, 1) : 0;
          if (oa - Math.min(left, up) > 0.22) { r = 132; gg = 80; b = 18; a = Math.min(1, oa); }
        }
        overColor(r, gg, b, a);
      }
      if (ma > 0.005) overColor(98 * gr, 84 * gr, 68 * gr, ma);
      if (ca > 0.005) {
        const crack = gr > 1.05 ? 1.18 : 0.9;
        overColor(70 * gr * crack, 47 * gr * crack, 31 * gr * crack, ca * 0.94);
      }
      if (wa > 0.03) {
        overColor(92, 192, 220, 0.30 * clamp(wa / 0.65, 0, 1));
        const x2 = Math.max(0, x - 2), y2 = Math.max(0, y - 2);
        const wl = water[y * GW + x2] / 100, wu = water[y2 * GW + x] / 100;
        const rim = Math.max(0, wa - 0.055) * (wl < 0.06 || wu < 0.06 ? 1.2 : 0.35);
        if (rim > 0.03) overColor(66, 180, 216, Math.min(0.42, rim));
      }
      if (mixBuf[3] < 0.0005) { d[p] = 0; d[p + 1] = 0; d[p + 2] = 0; d[p + 3] = 0; }
      else { d[p] = Math.round(mixBuf[0]); d[p + 1] = Math.round(mixBuf[1]); d[p + 2] = Math.round(mixBuf[2]); d[p + 3] = Math.round(mixBuf[3] * 255); }
      countPix++;
    }
    S.lastTexPixels = countPix;
    dctx.putImageData(dirtImg, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
  }

  function drawCursor(c) {
    const p = S.pointer;
    if (!p.inside && !p.isVirtual) return;
    c.save(); c.translate(p.x, p.y);
    if (S.tool === "brush") {
      c.rotate(-0.22 + (p.down ? Math.sin(S.simTime * 38) * 0.08 : 0));
      c.save();
      c.fillStyle = p.down ? "rgba(120,220,255,.16)" : "rgba(255,255,255,.08)";
      c.strokeStyle = p.down ? "rgba(90,190,220,.65)" : "rgba(255,255,255,.45)";
      c.lineWidth = 1.8; c.setLineDash([6, 5]);
      c.beginPath(); c.ellipse(0, 0, TUNING.BRUSH_RX, TUNING.BRUSH_RY, 0, 0, Math.PI * 2); c.fill(); c.stroke();
      c.restore();
      c.rotate(-0.08);
      c.fillStyle = "rgba(40,25,10,.2)"; roundRectPath(c, -46, 10, 96, 24, 10); c.fill();
      c.fillStyle = "#b87948"; roundRectPath(c, -48, -8, 96, 20, 8); c.fill();
      c.fillStyle = "#e8cf9c"; roundRectPath(c, -45, 8, 90, 8, 3); c.fill();
      c.fillStyle = "#d7a56f"; roundRectPath(c, -10, -38, 20, 28, 6); c.fill();
    } else if (S.tool === "foam") {
      c.rotate(0.2);
      c.fillStyle = "#6baec4"; roundRectPath(c, -15, -24, 30, 42, 8); c.fill();
      c.fillStyle = "#f3fbff"; roundRectPath(c, -12, -6, 24, 20, 5); c.fill();
      c.fillStyle = "#477f93"; c.fillRect(-10, -32, 24, 8);
      if (p.down) { c.fillStyle = "rgba(240,252,255,.45)"; c.beginPath(); c.arc(0, 26, TUNING.FOAM_RADIUS * 0.85, 0, Math.PI * 2); c.fill(); }
    } else {
      c.rotate(p.bladeAngle + Math.PI / 2);
      c.fillStyle = "#2d4545"; roundRectPath(c, -TUNING.SQUEEGEE_HALF_LEN, -9, TUNING.SQUEEGEE_HALF_LEN * 2, 18, 5); c.fill();
      c.fillStyle = "#171f1f"; c.fillRect(-TUNING.SQUEEGEE_HALF_LEN, 7, TUNING.SQUEEGEE_HALF_LEN * 2, 5);
      c.fillStyle = "#d49a63"; roundRectPath(c, -8, -48, 16, 40, 6); c.fill();
    }
    c.restore();
  }

  function render() {
    ctx.setTransform(canvas.width / TUNING.W, 0, 0, canvas.height / TUNING.H, 0, 0);
    ctx.drawImage(deskCanvas, 0, 0, TUNING.W, TUNING.H);
    ctx.save();
    if (S.shake > 0.1) ctx.translate((Math.random() - 0.5) * S.shake, (Math.random() - 0.5) * S.shake);
    ctx.drawImage(patternCanvas, RX, RY, RW, RH);
    updateDirtTexture();
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.drawImage(dirtCanvas, RX, RY, RW, RH); ctx.restore();

    ctx.save();
    let drawnBubbles = 0;
    for (let i = 0; i < N && drawnBubbles < 240; i += 5) {
      if (foam[i] <= 0.2) continue;
      const gx = i % GW, gy = (i / GW) | 0;
      const x = RX + (gx + 0.5) * CELL + (hash01(i) - 0.5) * 8, y = RY + (gy + 0.5) * CELL + (hash01(i + 9) - 0.5) * 8;
      const rr = (3 + hash01(i + 3) * 6) * Math.min(1, foam[i] / 2.5);
      ctx.fillStyle = "rgba(248,253,255,.68)"; ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(160,212,228,.55)"; ctx.lineWidth = 1; ctx.stroke();
      drawnBubbles++;
    }
    ctx.restore();

    // 湿区动态水光闪点：让眼睛立刻锁定未干位置
    ctx.save();
    ctx.lineCap = "round";
    let glints = 0;
    for (let i = 3; i < N && glints < 34; i += 19) {
      if (water[i] < 24) continue;
      const tw = Math.sin(S.simTime * 4.4 + hash01(i + 41) * 25);
      if (tw < 0.45) continue;
      const gx = i % GW, gy = (i / GW) | 0;
      const x = RX + (gx + 0.5) * CELL + (hash01(i + 5) - 0.5) * 12, y = RY + (gy + 0.5) * CELL + (hash01(i + 8) - 0.5) * 12;
      ctx.strokeStyle = `rgba(235,252,255,${0.3 + tw * 0.32})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x - 3.5, y + 2); ctx.lineTo(x + 3.5, y - 2); ctx.stroke();
      glints++;
    }
    ctx.restore();

    for (const st of streaks) {
      const a = st.life / st.max;
      ctx.strokeStyle = `rgba(255,255,255,${0.42 * a})`; ctx.lineWidth = 3.5; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(st.x - st.ux * st.half, st.y - st.uy * st.half); ctx.lineTo(st.x + st.ux * st.half, st.y + st.uy * st.half); ctx.stroke();
    }
    if (!S.started || (S.clean < 0.2 && S.elapsed < 10)) {
      const pulse = 1 + Math.sin(S.simTime * 4) * 0.12;
      ctx.strokeStyle = "rgba(255,250,220,.85)"; ctx.lineWidth = 3; ctx.setLineDash([10, 8]);
      ctx.beginPath(); ctx.arc(S.hintPos.x, S.hintPos.y, 62 * pulse, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    } else if (!S.completed && S.clean >= 0.90) {
      // 收尾防找像素：标出残余小污点的大致位置
      const spots = [];
      for (let i = 0; i < N && spots.length < 3; i += 4) {
        if (mudHp[i] + oilHp[i] + crustHp[i] < 1) continue;
        const gx = i % GW, gy = (i / GW) | 0;
        const x = RX + (gx + 0.5) * CELL, y = RY + (gy + 0.5) * CELL;
        if (spots.every((s) => Math.hypot(s.x - x, s.y - y) > 125)) spots.push({ x, y });
      }
      const pulse = 1 + Math.sin(S.simTime * 5) * 0.15;
      ctx.strokeStyle = "rgba(235,166,52,.95)"; ctx.lineWidth = 3; ctx.setLineDash([7, 6]);
      for (const sp of spots) { ctx.beginPath(); ctx.arc(sp.x, sp.y, 28 * pulse, 0, Math.PI * 2); ctx.stroke(); }
      ctx.setLineDash([]);
    }
    // 污垢已清但还没干时，给最大的残余湿区一圈蓝色提示环
    if (!S.completed && S.clean >= 0.995 && S.wetness > TUNING.COMPLETE_WETNESS_PCT) {
      let bestW = 0, bx = RX + RW * 0.5, by = RY + RH * 0.5;
      for (let gy = 8; gy < GH - 8; gy += 8) for (let gx = 8; gx < GW - 8; gx += 8) {
        let sum = 0;
        for (let yy = gy - 8; yy <= gy + 8; yy += 4) for (let xx = gx - 8; xx <= gx + 8; xx += 4) sum += water[yy * GW + xx];
        if (sum > bestW) { bestW = sum; bx = RX + (gx + 0.5) * CELL; by = RY + (gy + 0.5) * CELL; }
      }
      if (bestW > 120) {
        const pulse = 1 + Math.sin(S.simTime * 4.2) * 0.12;
        ctx.strokeStyle = "rgba(40,170,225,.95)"; ctx.lineWidth = 3.5; ctx.setLineDash([10, 6]);
        ctx.beginPath(); ctx.arc(bx, by, 52 * pulse, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
        if ($("calloutToggle").checked) drawGuideLabel(ctx, bx, by + 8, "按3刮这块湿区", "#258fbd");
      }
    }
    // 锁定锚点任务圈：任务未完成绝不挪动，圈内实时百分比进度
    const g = S.guide;
    if (!S.completed && S.guideLevel === "tutorial" && (g.mode === "foamCover" || g.mode === "brushTarget")) {
      const isBrush = g.mode === "brushTarget";
      const col = isBrush ? "rgba(42,156,104,.92)" : "rgba(220,140,36,.92)";
      ctx.save();
      ctx.fillStyle = isBrush ? "rgba(42,156,104,.07)" : "rgba(220,140,36,.07)";
      ctx.strokeStyle = col; ctx.lineWidth = 3.5; ctx.setLineDash([10, 7]);
      ctx.beginPath(); ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.setLineDash([]);
      // 底部进度弧
      ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(g.x, g.y, g.r + 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(g.progress, 0, 1)); ctx.stroke();
      ctx.restore();
      const txt = isBrush ? `按1刷净 ${(g.progress * 100).toFixed(0)}%` : `按2喷满 ${(g.progress * 100).toFixed(0)}%`;
      drawGuideLabel(ctx, g.x, g.y, txt, isBrush ? "#2b9363" : "#d48222");
    }
    if (S.revealSweep >= 0 && S.revealSweep < 1.1) {
      S.revealSweep += 0.025;
      const x = lerp(RX - 80, RX + RW + 80, S.revealSweep / 1.1);
      const grad = ctx.createLinearGradient(x - 60, 0, x + 60, 0);
      grad.addColorStop(0, "rgba(255,255,255,0)"); grad.addColorStop(0.5, "rgba(255,252,225,.38)"); grad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = grad; ctx.fillRect(RX, RY, RW, RH);
    }
    for (const p of particles) {
      const a = clamp(p.life / p.max, 0, 1);
      ctx.globalAlpha = a; ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (p.type === "bubble" || p.type === "foam" ? 1.15 - a * 0.2 : 1), 0, Math.PI * 2); ctx.fill();
      if (p.type === "bubble" || p.type === "foam") { ctx.strokeStyle = "rgba(150,205,225,.6)"; ctx.lineWidth = 1; ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
    for (const t of floatTexts) {
      ctx.globalAlpha = clamp(t.life / t.max, 0, 1);
      ctx.font = `800 ${t.size}px "Microsoft YaHei", sans-serif`; ctx.textAlign = "center";
      ctx.lineWidth = 4; ctx.strokeStyle = "rgba(60,40,20,.55)"; ctx.strokeText(t.text, t.x, t.y);
      ctx.fillStyle = t.color; ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;
    drawCursor(ctx);
    ctx.restore();
  }


  // ================= 容器宽度自适应与画布高度拟合 =================
  function updateLayoutClasses() {
    if (window.self !== window.top) document.body.classList.add("in-iframe");
  }

  function fitCanvasToViewport() {
    updateLayoutClasses();
    const body = document.body;
    const card = $("canvasCard");
    const stage = document.querySelector(".stage-column");
    if (!card || !stage) return;
    const appShell = document.querySelector(".app-shell");
    const dock = document.querySelector(".tool-dock");
    const strip = document.querySelector(".tool-guide-strip");
    body.classList.toggle("short-stage", window.innerHeight < 700);

    // 第一步：先固定坞与说明书的宽度（不随画布宽度变化，彻底切断反馈环）
    const stageW = stage.clientWidth;
    const dockW = Math.min(stageW, 1040);
    if (dock) dock.style.setProperty("width", dockW + "px", "important");
    if (strip) strip.style.setProperty("width", dockW + "px", "important");
    body.classList.toggle("cw-mid", dockW < 980);
    body.classList.toggle("cw-narrow", dockW < 700);
    body.classList.toggle("cw-tiny", dockW < 480);

    // 第二步：测量固定宽下的下方区块高度与画布文档顶部（画布高度不影响这两项）
    card.style.setProperty("height", "200px", "important");
    const padB = parseFloat(getComputedStyle(appShell).paddingBottom) || 0;
    const dockMT = dock ? parseFloat(getComputedStyle(dock).marginTop) || 0 : 0;
    const stripMT = strip ? parseFloat(getComputedStyle(strip).marginTop) || 0 : 0;
    const dockH = dock ? dock.getBoundingClientRect().height : 52;
    const stripH = strip && getComputedStyle(strip).display !== "none" ? strip.getBoundingClientRect().height : 0;
    const below = dockH + dockMT + stripH + stripMT + padB + 12;
    const cardDocTop = card.getBoundingClientRect().top + window.scrollY;
    const availH = Math.max(180, window.innerHeight - cardDocTop - below);

    // 第三步：一次算出画布宽高并应用
    const idealW = Math.floor(availH * (TUNING.W / TUNING.H));
    const w = Math.min(stageW, 1120, Math.max(300, idealW));
    const h = Math.round(w * (TUNING.H / TUNING.W));
    card.style.setProperty("width", w + "px", "important");
    card.style.setProperty("height", h + "px", "important");
    body.classList.toggle("canvas-xs", w < 680);
    body.classList.toggle("canvas-sm", w < 780);
    // 最终按真实文档溢出量回修一次（坞/说明书高度固定，回修严格 1:1 收敛）
    const extra = document.documentElement.scrollHeight - window.innerHeight;
    if (extra > 0) {
      const h2 = Math.max(180, h - extra - 2);
      const w2 = Math.min(w, Math.round(h2 * (TUNING.W / TUNING.H)));
      card.style.setProperty("width", w2 + "px", "important");
      card.style.setProperty("height", h2 + "px", "important");
    }
  }

  // ================= 输入绑定 =================

  function syncScrubDown() {
    const p = S.pointer;
    p.down = !!(p.mouseScrub || p.spaceScrub);
  }

  function updateOpModeUI() {
    const b = $("opModeBtn"), pill = $("scrubStatusPill");
    if (S.opMode === "toggle") {
      b.textContent = "操作：省力点按";
      pill.className = "scrub-status-pill" + (S.pointer.mouseScrub ? " active" : "");
      pill.textContent = S.pointer.mouseScrub ? "省力模式：刷洗中 · 移动鼠标即可，再点地毯或按 E 停止" : "省力模式：点一下地毯开始刷，再点一下停止（或按住空格刷）";
    } else {
      b.textContent = "操作：按住左键";
      pill.className = "scrub-status-pill hold-mode";
      pill.textContent = "传统模式：按住鼠标左键刷洗，松开停止（也可按住空格刷）";
    }
  }

  function eventToLogical(e) {
    const r = canvas.getBoundingClientRect();
    return { x: clamp(((e.clientX - r.left) / r.width) * TUNING.W, -40, TUNING.W + 40), y: clamp(((e.clientY - r.top) / r.height) * TUNING.H, -40, TUNING.H + 40) };
  }
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault(); sound.ensure();
    if ($("autoDemoToggle").checked) { $("autoDemoToggle").checked = false; S.pointer.isVirtual = false; }
    const p = eventToLogical(e), sp = S.pointer;
    sp.inside = true; sp.isVirtual = false;
    sp.x = p.x; sp.y = p.y; sp.tx = p.x; sp.ty = p.y;
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    if (S.opMode === "toggle") {
      sp.mouseScrub = !sp.mouseScrub;
    } else {
      sp.mouseScrub = true;
    }
    syncScrubDown();
    updateOpModeUI(); updateCoachLive(true);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (S.pointer.isVirtual) return;
    const pt = eventToLogical(e), p = S.pointer;
    p.inside = true;
    const dx = pt.x - p.x, dy = pt.y - p.y, d = Math.hypot(dx, dy);
    if (d > 3 && S.tool === "squeegee") {
      const ang = Math.atan2(dy, dx);
      let diff = ang - p.bladeAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      p.bladeAngle += diff * 0.45;
    }
    p.px = p.x; p.py = p.y;
    p.x = pt.x; p.y = pt.y; p.tx = pt.x; p.ty = pt.y;
  });
  function pointerUp(e) {
    const sp = S.pointer;
    if (S.opMode === "hold") sp.mouseScrub = false;
    syncScrubDown(); updateOpModeUI();
    try { if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); } catch {}
  }
  canvas.addEventListener("pointerup", pointerUp);
  canvas.addEventListener("pointercancel", (e) => { S.pointer.mouseScrub = false; syncScrubDown(); pointerUp(e); });
  canvas.addEventListener("pointerleave", () => { if (!S.pointer.down) S.pointer.inside = false; });

  document.querySelectorAll(".tool-card[data-tool]").forEach((btn) => btn.addEventListener("click", () => { sound.ensure(); selectTool(btn.dataset.tool, true); }));
  $("upgradeBrushBtn").addEventListener("click", buyBrushUpgrade);
  $("newRugBtn").addEventListener("click", () => { S.rugSerial++; startRug(null); });
  $("nextRugBtn").addEventListener("click", nextRug);
  $("opModeBtn").addEventListener("click", () => {
    S.opMode = S.opMode === "toggle" ? "hold" : "toggle";
    S.pointer.mouseScrub = false; S.pointer.spaceScrub = false; syncScrubDown();
    updateOpModeUI();
    saveNow("settings", true);
  });
  $("guideLevelBtn").addEventListener("click", () => {
    S.guideLevel = S.guideLevel === "tutorial" ? "minimal" : "tutorial";
    $("guideLevelBtn").textContent = S.guideLevel === "tutorial" ? "引导：教学" : "引导：极简";
    S.guide.mode = S.guideLevel === "minimal" ? "free" : "softStart";
    S.guide.cycles = 0; S.guideTimer = 0;
    updateGuidance(); updateGuideUI(); updateCoachLive(true);
  });
  $("muteBtn").addEventListener("click", () => {
    sound.muted = !sound.muted;
    if (sound.muted && sound.ctx) sound.setLoops(0, 0, 0, false);
    $("muteBtn").textContent = sound.muted ? "🔇 已静音" : "🔊 音效开";
    if (!sound.muted) sound.ensure();
  });
  $("autoDemoToggle").addEventListener("change", (e) => {
    S.pointer.mouseScrub = false; S.pointer.spaceScrub = false; endStroke(); updateOpModeUI(); S.pointer.isVirtual = e.target.checked;
    if (e.target.checked) { sound.ensure(); S.auto.x = S.pointer.x; S.auto.y = S.pointer.y; S.auto.mode = "scrub"; S.auto.waitNext = 0; }
  });
  window.addEventListener("keydown", (e) => {
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
    if (e.code === "Space" || e.key === " ") {
      if (S.completed && S.bannerShown) { if (!e.repeat) { e.preventDefault(); nextRug(); } return; }
      e.preventDefault();
      if (!S.pointer.isVirtual) { S.pointer.spaceScrub = true; syncScrubDown(); updateOpModeUI(); }
      return;
    }
    if (e.repeat) return;
    if (e.key === "e" || e.key === "E") { S.pointer.mouseScrub = false; syncScrubDown(); updateOpModeUI(); return; }
    if (e.key === "1") selectTool("brush", true);
    else if (e.key === "2") selectTool("foam", true);
    else if (e.key === "3") selectTool("squeegee", true);
    else if (e.key === "r" || e.key === "R") { S.rugSerial++; startRug(null); }
  });
  window.addEventListener("keyup", (e) => {
    if (e.code === "Space" || e.key === " ") { S.pointer.spaceScrub = false; if (!S.pointer.isVirtual) syncScrubDown(); updateOpModeUI(); }
  });


  // ================= 本地持久存档（localStorage + 导入导出） =================
  const SAVE_KEY = "rug_ritual_save_v1";
  let toastTimer = null;

  function bytesToBase64(u8) {
    let s = "";
    for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + 8192)));
    return btoa(s);
  }
  function base64ToBytes(b64) {
    const bin = atob(b64);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function packLayer(arr) {
    const u = new Uint8Array(N);
    for (let i = 0; i < N; i++) u[i] = Math.max(0, Math.min(255, Math.round(arr[i])));
    return bytesToBase64(u);
  }
  function unpackLayer(b64) {
    const u = base64ToBytes(b64);
    if (u.length !== N) throw new Error("存档层尺寸不匹配");
    const f = new Float32Array(N);
    for (let i = 0; i < N; i++) f[i] = u[i];
    return f;
  }

  function storageAvailable() {
    try { localStorage.setItem(SAVE_KEY + "_t", "1"); localStorage.removeItem(SAVE_KEY + "_t"); return true; } catch { return false; }
  }

  function showToast(msg, ms = 3600) {
    const el = $("toastTip");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), ms);
  }

  function buildSaveData() {
    const current = !S.completed ? {
      patternId: S.patternSpec ? S.patternSpec.id : "classic_1",
      m: packLayer(mudHp), o: packLayer(oilHp), c: packLayer(crustHp), w: packLayer(water),
      initMud: S.initMud, initOil: S.initOil, initCrust: S.initCrust, initDirt: S.initDirt,
      elapsed: S.elapsed, started: S.started,
      milestones: { ...S.milestones }, times: { ...S.times }, milestoneCoins: S.milestoneCoins || 0
    } : null;
    return {
      v: 1, game: "rug-ritual", savedAt: Date.now(), origin: location.origin,
      coins: S.coins, runEarned: S.runEarned, brushLevel: S.brushLevel,
      completedCount: S.completedCount, unlockedTier: S.unlockedTier, forcePoolNext: S.forcePoolNext,
      projectM2: S.projectM2, memeFever: S.memeFever, discovered: Array.from(S.discovered),
      rugSerial: S.rugSerial, lastPatternId: S.lastPatternId,
      current,
      settings: {
        opMode: S.opMode, guideLevel: S.guideLevel,
        callout: $("calloutToggle") ? $("calloutToggle").checked : true,
        reduceMotion: $("reduceMotionToggle") ? $("reduceMotionToggle").checked : false
      }
    };
  }

  function saveNow(reason = "manual", quiet = false) {
    if (!S.storageOk) {
      if (!quiet) showToast("浏览器禁止了本地存储，请用「导出存档文件」备份进度", 4500);
      return false;
    }
    try {
      const data = buildSaveData();
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
      S.lastSavedAt = data.savedAt; S._saveDirty = false; S._lastSavePerf = performance.now();
      const d = new Date(data.savedAt);
      const hh = String(d.getHours()).padStart(2, "0"), mm = String(d.getMinutes()).padStart(2, "0"), ss = String(d.getSeconds()).padStart(2, "0");
      const st = $("saveMenuStatus");
      if (st) { st.classList.remove("warn"); st.textContent = `已保存 ${hh}:${mm}:${ss} · 关闭网页也会自动保留`; }
      if (!quiet) showToast("存档已保存");
      return true;
    } catch (err) {
      const st = $("saveMenuStatus");
      if (st) { st.classList.add("warn"); st.textContent = "本地存储空间不足或被限制，请导出存档备份"; }
      if (!quiet) showToast("保存失败，请用导出存档备份");
      return false;
    }
  }

  function applySaveData(d) {
    if (!d || d.v !== 1 || d.game !== "rug-ritual") throw new Error("不是有效的净毯事务所存档");
    S.lastSavedAt = Number(d.savedAt) || Date.now();
    // 设置项
    if (d.settings) {
      S.opMode = d.settings.opMode === "hold" ? "hold" : "toggle";
      S.guideLevel = d.settings.guideLevel === "minimal" ? "minimal" : "tutorial";
      const glb = $("guideLevelBtn");
      if (glb) glb.textContent = S.guideLevel === "tutorial" ? "引导：教学" : "引导：极简";
      if ($("calloutToggle")) $("calloutToggle").checked = d.settings.callout !== false;
      if ($("reduceMotionToggle")) $("reduceMotionToggle").checked = !!d.settings.reduceMotion;
    }
    // 宏毯工程与收集
    S.coins = Number(d.coins) || 0;
    S.runEarned = Number(d.runEarned) || 0;
    S.brushLevel = Math.max(0, Number(d.brushLevel) || 0);
    S.completedCount = Math.max(0, Number(d.completedCount) || 0);
    S.unlockedTier = Math.max(0, Math.min(2, Number(d.unlockedTier) || 0));
    S.forcePoolNext = d.forcePoolNext === 1 || d.forcePoolNext === 2 ? d.forcePoolNext : null;
    S.projectM2 = Number(d.projectM2) || 0;
    S.memeFever = !!d.memeFever;
    S.discovered = new Set(Array.isArray(d.discovered) ? d.discovered : []);
    S.rugSerial = Math.max(0, Number(d.rugSerial) || 0);
    S.lastPatternId = d.lastPatternId || "";

    const c = d.current;
    if (c && c.m && c.o && c.c && c.w) {
      const nm = unpackLayer(c.m), no = unpackLayer(c.o), nc = unpackLayer(c.c), nw = unpackLayer(c.w);
      const spec = PATTERN_CATALOG.find((x) => x.id === (c.patternId || d.patternId)) || PATTERN_CATALOG[0];
      startRug(spec);
      let ms = 0, os = 0, cs = 0, ws = 0;
      for (let i = 0; i < N; i++) {
        mudHp[i] = nm[i]; oilHp[i] = no[i]; crustHp[i] = nc[i]; water[i] = nw[i];
        ms += nm[i]; os += no[i]; cs += nc[i]; ws += nw[i];
      }
      S.initMud = Number(c.initMud) || S.initMud;
      S.initOil = Number(c.initOil) || 0;
      S.initCrust = Number(c.initCrust) || S.initCrust;
      S.initDirt = Math.max(1, Number(c.initDirt) || (ms + os + cs));
      S.mudSum = ms; S.oilSum = os; S.crustSum = cs; S.waterSum = ws;
      S.clean = clamp(1 - (ms + os + cs) / S.initDirt, 0, 1);
      S.wetness = clamp(((ws / N) / TUNING.WATER_AVG_FULL_PCT) * 100, 0, 100);
      S.elapsed = Math.max(0, Number(c.elapsed) || 0);
      S.started = !!c.started;
      S.milestoneCoins = Number(c.milestoneCoins) || 0;
      S.milestones = Object.assign({ m10: false, m25: false, m50: false, m75: false }, c.milestones || {});
      S.times = Object.assign({ t10: null, t25: null, t50: null, t75: null }, c.times || {});
      S.completed = false; S.bannerShown = false; S.bannerDelay = 0;
      $("deliverBanner").classList.add("hidden");
      $("coachBubble").classList.remove("hidden");
      markFullTex();
    } else {
      startRug(null);
    }
    // 关卡元数据再次确认（startRug 不改这些，但确保刷头与金币一致）
    S.coins = Number(d.coins) || 0;
    S.brushLevel = Math.max(0, Number(d.brushLevel) || 0);
    S.heat = 0; S.comboMult = 1; S.pointer.down = false; S.pointer.mouseScrub = false; S.pointer.spaceScrub = false;
    updateToolStrip(); updateOpModeUI(); updateGuidance(); updateGuideUI(); updateCoachLive(true); updateUI(true);
    fitCanvasToViewport();
  }

  function loadInitialSave() {
    S.storageOk = storageAvailable();
    if (!S.storageOk) {
      const st = $("saveMenuStatus");
      if (st) { st.classList.add("warn"); st.textContent = "本地存储不可用：请用导出存档备份"; }
      startRug(PATTERN_CATALOG[0]);
      return false;
    }
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        applySaveData(d);
        const awayMin = Math.max(0, (Date.now() - (d.savedAt || Date.now())) / 60000);
        const msg = awayMin >= 2
          ? `欢迎回来（离开 ${awayMin >= 60 ? (awayMin / 60).toFixed(1) + " 小时" : Math.round(awayMin) + " 分钟"}）：已恢复宏毯工程 ${S.completedCount}/7 张${S.completedCount === 0 ? "" : ""}、金币与当前地毯进度`
          : `已恢复上次存档：宏毯工程 ${S.completedCount} 张 · 图鉴 ${S.discovered.size} 款`;
        setTimeout(() => showToast(msg, 4600), 350);
        const st = $("saveMenuStatus");
        if (st) st.textContent = "已载入本地存档 · 关闭网页会自动续存";
        return true;
      }
    } catch (err) {
      console.warn("存档读取失败，启用新档：", err);
    }
    startRug(PATTERN_CATALOG[0]);
    return false;
  }

  function resetSaveToFresh() {
    if (S.storageOk) { try { localStorage.removeItem(SAVE_KEY); } catch {} }
    S.coins = 0; S.brushLevel = 0; S.runEarned = 0;
    S.completedCount = 0; S.unlockedTier = 0; S.forcePoolNext = null;
    S.projectM2 = 0; S.memeFever = false; S.discovered = new Set();
    S.rugSerial = 0; S.lastPatternId = "";
    startRug(PATTERN_CATALOG[0]);
    saveNow("reset", true);
    updateUI(true);
    showToast("已重置为全新进度");
  }

  function exportSaveFile() {
    const data = buildSaveData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
    a.href = url; a.download = `净毯事务所-存档-${stamp}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast("存档文件已导出（可用于跨设备或本地/线上互导）");
  }

  function initSaveControls() {
    if ($("saveNowBtn")) $("saveNowBtn").addEventListener("click", () => saveNow("manual", false));
    if ($("exportSaveBtn")) $("exportSaveBtn").addEventListener("click", exportSaveFile);
    if ($("importSaveInput")) {
      $("importSaveInput").addEventListener("change", (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const d = JSON.parse(String(reader.result));
            applySaveData(d);
            saveNow("import", true);
            showToast("存档导入成功，已恢复全部进度与当前地毯", 4200);
          } catch (err) {
            showToast("导入失败：文件不是有效的净毯事务所存档", 4200);
          }
          e.target.value = "";
        };
        reader.readAsText(file);
      });
    }
    if ($("resetSaveBtn")) {
      let armed = false, armTimer = null;
      $("resetSaveBtn").addEventListener("click", () => {
        if (!armed) {
          armed = true;
          $("resetSaveBtn").classList.add("armed");
          $("resetSaveBtn").textContent = "再点一次确认清空全部进度";
          clearTimeout(armTimer);
          armTimer = setTimeout(() => { armed = false; $("resetSaveBtn").classList.remove("armed"); $("resetSaveBtn").textContent = "重置存档"; }, 4000);
        } else {
          clearTimeout(armTimer); armed = false;
          $("resetSaveBtn").classList.remove("armed"); $("resetSaveBtn").textContent = "重置存档";
          resetSaveToFresh();
          if ($("saveMenu")) $("saveMenu").removeAttribute("open");
        }
      });
    }
    // 自动存档：每 5 秒 + 切后台 + 关闭/刷新页面
    setInterval(() => { if (!document.hidden) saveNow("auto", true); }, 5000);
    document.addEventListener("visibilitychange", () => { if (document.hidden) saveNow("hide", true); });
    window.addEventListener("pagehide", () => saveNow("pagehide", true));
    window.addEventListener("beforeunload", () => saveNow("beforeunload", true));
  }

  window.__RUG__ = {
    tuning: TUNING,
    saveNow() { return saveNow("debug", true); },
    exportSaveData() { return buildSaveData(); },
    importSaveData(d) { applySaveData(d); saveNow("import", true); },
    resetSave() { resetSaveToFresh(); },
    profileRender(frames = 40, partial = true) {
      const t0 = performance.now();
      let pix = 0;
      for (let i = 0; i < frames; i++) {
        if (partial) markTexBounds(localCellBounds(S.pointer.x || 480, S.pointer.y || 300, 58), 2);
        else markFullTex();
        S.lastTexDrawAt = 0;
        render();
        pix += S.lastTexPixels || 0;
      }
      return { avgRenderMs: Number(((performance.now() - t0) / frames).toFixed(3)), avgTexPixelsPerRender: Math.round(pix / frames) };
    },
    advanceSimulation(seconds, doRender = true) {
      const exact = Math.max(0, seconds * 60 + (S._simCarry || 0));
      const steps = Math.min(12000, Math.floor(exact));
      S._simCarry = exact - steps;
      if (steps < 1) { updateUI(true); return S.clean; }
      sound.quietSim = true;
      try { for (let i = 0; i < steps; i++) simulateStep(1 / 60, true); }
      finally { sound.quietSim = false; }
      if (doRender) render(); updateUI(true); updateCoachLive(true); updateOpModeUI();
      return S.clean;
    },
    snapshot() {
      return {
        tool: S.tool, recommendedTool: S.guide.tool, guideMode: S.guide.mode, guideProgress: S.guide.progress, guideTarget: { x: S.guide.x, y: S.guide.y, r: S.guide.r }, opMode: S.opMode, guideLevel: S.guideLevel, scrubActive: S.pointer.down, clean: S.clean, wetness: S.wetness, coins: S.coins, brushLevel: S.brushLevel, storageOk: S.storageOk, lastSavedAt: S.lastSavedAt || 0,
        elapsed: S.elapsed, started: S.started, completed: S.completed, bannerShown: S.bannerShown,
        milestones: { ...S.times }, switches: S.metrics.switches, dryOilSec: S.metrics.dryOilSec, crustContactSec: S.crustContactSec, crustRemaining: S.crustSum,
        maxCombo: S.metrics.maxCombo, oilRemaining: S.oilSum, mudRemaining: S.mudSum,
        oilRatio: S.initOil / S.initDirt, deliveries: S.metrics.deliveries, rugSerial: S.rugSerial, toolPos: { x: S.pointer.x, y: S.pointer.y, tx: S.pointer.tx, ty: S.pointer.ty, down: S.pointer.down, isVirtual: S.pointer.isVirtual }, fps: S.fps, coveredCellRatio: S.coveredCellRatio, completedCount: S.completedCount, unlockedTier: S.unlockedTier, patternPool: S.patternSpec ? S.patternSpec.pool : 0, patternId: S.patternSpec ? S.patternSpec.id : '', patternSrc: S.patternSpec && S.patternSpec.src ? S.patternSpec.src : null, discoveredCount: S.discovered.size
      };
    },
    samplePoints(kind = "dirt", count = 30) {
      const pts = [], step = Math.max(1, Math.floor(N / 1400));
      for (let i = (Math.floor(S.simTime * 13) % step); i < N && pts.length < count * 4; i += step) {
        const ok = kind === "water" ? water[i] > 8 : kind === "oil" ? oilHp[i] > 5 : kind === "mud" ? mudHp[i] > 5 : kind === "crust" ? crustHp[i] > 5 : (mudHp[i] > 5 || oilHp[i] > 5 || crustHp[i] > 5);
        if (ok) { const gx = i % GW, gy = (i / GW) | 0; pts.push({ x: RX + (gx + 0.5) * CELL, y: RY + (gy + 0.5) * CELL }); }
      }
      const out = [];
      for (let k = 0; k < count && pts.length; k++) out.push(pts[Math.floor((k / count) * pts.length)]);
      return out;
    },
    projectMilestoneState(n) { return projectMilestoneState(n); },
    bestRemainingTarget(kind = "dirt") {
      let best = -Infinity, bx = RX + RW / 2, by = RY + RH / 2, bestNeedsFoam = false;
      for (let gy = 6; gy < GH - 6; gy += 3) for (let gx = 6; gx < GW - 6; gx += 3) {
        let sum = 0, nf = 0, cnt = 0;
        for (let yy = gy - 4; yy <= gy + 4; yy += 2) for (let xx = gx - 4; xx <= gx + 4; xx += 2) {
          const j = yy * GW + xx;
          if (kind === "water") sum += water[j];
          else { const m = mudHp[j], o = oilHp[j], c = crustHp[j]; sum += m + o + c; if ((o > 4 || c > 4) && foam[j] <= 0) nf++; }
          cnt++;
        }
        const wx = RX + (gx + 0.5) * CELL, wy = RY + (gy + 0.5) * CELL;
        if (sum <= 0.05) continue;
        const score = sum - Math.hypot(wx - S.pointer.x, wy - S.pointer.y) * 0.12;
        if (score > best) { best = score; bx = wx; by = wy; bestNeedsFoam = kind !== "water" && nf > cnt * 0.35; }
      }
      return { x: bx, y: by, value: best, needsFoam: bestNeedsFoam };
    },
    isPatternImageLoaded(src) { return !!(src && imageCache[src]); },
    firstOilPoint() { const pts = this.samplePoints("oil", 50); return pts.length ? pts[Math.floor(pts.length / 2)] : null; },
    bestOilPatches(count = 4) {
      const candidates = [];
      for (let gy = 6; gy < GH - 6; gy += 5) for (let gx = 6; gx < GW - 6; gx += 5) {
        const i = gy * GW + gx;
        if (oilHp[i] < 5) continue;
        const wx = RX + (gx + 0.5) * CELL, wy = RY + (gy + 0.5) * CELL;
        let sum = 0;
        for (let yy = Math.max(0, gy - 16); yy < Math.min(GH, gy + 16); yy++) for (let xx = Math.max(0, gx - 16); xx < Math.min(GW, gx + 16); xx++) sum += oilHp[yy * GW + xx];
        candidates.push({ x: wx, y: wy, sum });
      }
      candidates.sort((a, b) => b.sum - a.sum);
      const picked = [];
      for (const c of candidates) {
        if (picked.every((p) => Math.hypot(p.x - c.x, p.y - c.y) > 175)) picked.push(c);
        if (picked.length >= count) break;
      }
      return picked;
    },
    oilHpAround(x, y, r = 65) {
      let sum = 0;
      const b = localCellBounds(x, y, r), r2 = r * r;
      for (let gy = b.y0; gy <= b.y1; gy++) for (let gx = b.x0; gx <= b.x1; gx++) {
        const dx = RX + (gx + 0.5) * CELL - x, dy = RY + (gy + 0.5) * CELL - y;
        if (dx * dx + dy * dy <= r2) sum += oilHp[gy * GW + gx];
      }
      return sum;
    }
  };

  S.storageOk = storageAvailable();
  updateToolStrip();
  updateGuidance();
  loadInitialSave();
  initSaveControls();
  if (S.storageOk && !localStorage.getItem(SAVE_KEY)) saveNow("boot", true);
  // 梗图空闲预热：不抢占首屏加载，且玩家刷完前两张前已就绪
  setTimeout(() => preloadPool(1), 5000);
  setTimeout(() => preloadPool(2), 9000);
  updateOpModeUI();
  updateGuidance();
  updateGuideUI();
  fitCanvasToViewport();
  window.addEventListener("resize", fitCanvasToViewport);
  if (window.ResizeObserver) {
    const stageEl = document.querySelector(".stage-column");
    if (stageEl) new ResizeObserver(() => fitCanvasToViewport()).observe(stageEl);
  }
  setTimeout(fitCanvasToViewport, 60);
  requestAnimationFrame(frame);
})();
