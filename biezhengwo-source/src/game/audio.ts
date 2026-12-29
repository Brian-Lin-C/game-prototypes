/**
 * audio.ts — 全部用 Web Audio 实时合成，零外部音频文件。
 * 包含：吸汤咕噜、果冻弹性回弹（随连跳升调）、呲汤嘶声（持续循环增益）、打滑溜冰、
 * 破皮爆浆、蒸汽喷涌、鸡蛋碎裂、刀剁砧板、铜铃、检查点、胜利/失败与轻快后厨木琴配乐。
 * 首次点击或按键后自动解锁；M 键静音并记忆到 localStorage。
 */
import { storage } from "./storage";

export type SfxId =
  | "jump" | "slam" | "boing" | "pop" | "burst" | "slip" | "egg" | "chop"
  | "checkpoint" | "bell" | "win" | "lose" | "ui" | "splat" | "step" | "coin" | "land" | "candy" | "boost";

const MUTE_KEY = "bunrun.muted";

export class SoundFX {
  muted = false;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private sprayGain: GainNode | null = null;
  private sprayFilter: BiquadFilterNode | null = null;
  private slurpGain: GainNode | null = null;
  private steamGain: GainNode | null = null;

  private musicTimer: number | null = null;
  private nextNoteTime = 0;
  private stepIndex = 0;
  private musicPlaying = false;
  private intensity = 0;
  private disposed = false;

  private readonly unlock = () => {
    this.ensureCtx();
  };

  constructor() {
    this.muted = storage.get<boolean>("bunrun.muted", false);
    window.addEventListener("pointerdown", this.unlock);
    window.addEventListener("keydown", this.unlock);
  }

  private ensureCtx(): AudioContext | null {
    if (this.disposed) return null;
    if (!this.ctx) {
      try {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.ctx = new AC();
      } catch {
        return null;
      }
      const ctx = this.ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.55;
      this.master.connect(ctx.destination);
      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = 0.85;
      this.sfxBus.connect(this.master);
      this.musicBus = ctx.createGain();
      this.musicBus.gain.value = 0.22;
      this.musicBus.connect(this.master);

      // 预生成 2 秒白噪声 Buffer
      const len = ctx.sampleRate * 2;
      this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      let seed = 1337;
      for (let i = 0; i < len; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        data[i] = (seed / 4294967296) * 2 - 1;
      }
      this.buildLoops(ctx);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  private makeLoopSource(ctx: AudioContext): { src: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode } {
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.sfxBus!);
    src.start();
    return { src, gain, filter };
  }

  private buildLoops(ctx: AudioContext): void {
    const spray = this.makeLoopSource(ctx);
    spray.filter.type = "bandpass";
    spray.filter.frequency.value = 2200;
    spray.filter.Q.value = 0.9;
    this.sprayGain = spray.gain;
    this.sprayFilter = spray.filter;

    const slurp = this.makeLoopSource(ctx);
    slurp.filter.type = "lowpass";
    slurp.filter.frequency.value = 420;
    slurp.filter.Q.value = 6;
    this.slurpGain = slurp.gain;

    const steam = this.makeLoopSource(ctx);
    steam.filter.type = "bandpass";
    steam.filter.frequency.value = 900;
    steam.filter.Q.value = 0.5;
    this.steamGain = steam.gain;
  }

  /** 每帧设置持续音效强度（0～1），避免每帧新建节点 */
  setLoops(spray01: number, slurp01: number, steam01: number): void {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    if (this.sprayGain && this.sprayFilter) {
      this.sprayGain.gain.setTargetAtTime(Math.min(1, spray01) * 0.32, t, 0.04);
      this.sprayFilter.frequency.setTargetAtTime(1500 + spray01 * 1600, t, 0.06);
    }
    if (this.slurpGain) {
      const wobble = 0.5 + 0.5 * Math.sin(t * 26);
      this.slurpGain.gain.setTargetAtTime(Math.min(1, slurp01) * (0.14 + wobble * 0.14), t, 0.03);
    }
    if (this.steamGain) {
      this.steamGain.gain.setTargetAtTime(Math.min(1, steam01) * 0.13, t, 0.1);
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    storage.set("bunrun.muted", this.muted);
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.55, this.ctx.currentTime, 0.03);
    }
    if (this.muted && this.sprayGain) {
      this.sprayGain.gain.setTargetAtTime(0, this.ctx!.currentTime, 0.02);
    }
    return this.muted;
  }

  setMuted(v: boolean): void {
    if (this.muted !== v) this.toggleMute();
  }

  setIntensity(v: number): void {
    this.intensity = Math.max(0, Math.min(1, v));
  }

  sfx(id: SfxId, param = 0): void {
    if (this.muted || this.disposed) return;
    const ctx = this.ensureCtx();
    if (!ctx || !this.sfxBus) return;
    switch (id) {
      case "jump": this.tone(260, 480, 0.11, "sine", 0.22); break;
      case "slam": this.tone(210, 70, 0.14, "triangle", 0.26); break;
      case "boing": {
        // 连跳升调果冻声
        const base = 180 + Math.min(10, param) * 26;
        this.tone(base, base * 2.6, 0.24, "sine", 0.34, 0.0);
        this.tone(base * 1.5, base * 3.2, 0.18, "triangle", 0.14, 0.02);
        break;
      }
      case "pop":
        this.tone(520, 980, 0.07, "sine", 0.22);
        this.noiseHit(0.07, 1800, 0.2);
        break;
      case "burst":
        this.tone(320, 110, 0.32, "sawtooth", 0.2);
        this.noiseHit(0.42, 2400, 0.34);
        break;
      case "slip": this.tone(900, 380, 0.22, "sine", 0.1); break;
      case "boost":
        this.tone(320, 1180, 0.26, "sine", 0.24);
        this.tone(480, 1560, 0.22, "triangle", 0.12, 0.04);
        this.noiseHit(0.22, 2800, 0.18);
        break;
      case "candy": {
        this.noiseHit(0.14, 5200, 0.32);
        this.tone(1760, 1180, 0.12, "triangle", 0.18);
        this.tone(2349, 1568, 0.16, "sine", 0.16, 0.03);
        this.tone(1320, 880, 0.2, "triangle", 0.14, 0.06);
        break;
      }
      case "egg":
        this.noiseHit(0.12, 3600, 0.4);
        this.tone(880, 220, 0.1, "triangle", 0.2);
        this.tone(180, 90, 0.16, "sine", 0.22, 0.05);
        break;
      case "chop":
        this.tone(120, 45, 0.16, "triangle", 0.28);
        this.noiseHit(0.08, 600, 0.22);
        break;
      case "checkpoint":
        this.tone(523, 523, 0.12, "triangle", 0.22);
        this.tone(659, 659, 0.12, "triangle", 0.22, 0.1);
        this.tone(784, 784, 0.22, "triangle", 0.26, 0.2);
        break;
      case "bell":
        this.bell(param || 1);
        break;
      case "win":
        this.bell(1);
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
          this.tone(f, f, 0.28, "triangle", 0.26, 0.12 + i * 0.11);
        });
        break;
      case "lose":
        [330, 294, 262, 196].forEach((f, i) => {
          this.tone(f, f * 0.92, 0.24, "sawtooth", 0.12, i * 0.15);
        });
        break;
      case "ui": this.tone(480, 620, 0.06, "sine", 0.14); break;
      case "splat": this.noiseHit(0.14, 900, 0.22); this.tone(160, 80, 0.12, "sine", 0.18); break;
      case "step": this.tone(240, 180, 0.035, "sine", 0.05); break;
      case "coin": {
        // 五声音阶递升拾取音（连吃越弹越高，音调清亮像风铃）
        const pent = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
        const f = 587.33 * Math.pow(2, pent[Math.max(0, Math.min(pent.length - 1, Math.round(param)))] / 12);
        this.tone(f, f * 1.008, 0.14, "sine", 0.2);
        this.tone(f * 2, f * 2.01, 0.09, "triangle", 0.08, 0.012);
        break;
      }
      case "land":
        this.tone(210, 110, 0.11, "sine", 0.16);
        this.noiseHit(0.05, 700, 0.08);
        break;
    }
  }

  private tone(f0: number, f1: number, dur: number, type: OscillatorType, gainVal: number, delay = 0): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, f0), t);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(gainVal, t + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    osc.connect(env).connect(this.sfxBus!);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  private noiseHit(dur: number, freq: number, gainVal: number): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = freq;
    const env = ctx.createGain();
    env.gain.setValueAtTime(gainVal, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(env).connect(this.sfxBus!);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  private bell(pitchMul: number): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const freqs = [523.25, 1046.5, 1567.98, 2093];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = f * pitchMul;
      const dur = 1.6 - i * 0.28;
      env.gain.setValueAtTime(0.22 / (i + 1), t);
      env.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      osc.connect(env).connect(this.sfxBus!);
      osc.start(t);
      osc.stop(t + dur + 0.05);
    });
  }

  startMusic(): void {
    if (this.musicPlaying || this.disposed) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    this.musicPlaying = true;
    this.nextNoteTime = ctx.currentTime + 0.08;
    this.stepIndex = 0;
    // 轻快五声音阶（C D E G A），木琴拨弦感
    const notes = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25];
    const pattern = [0, 2, 4, 2, 3, 1, 4, 6, 0, 4, 2, 3, 5, 4, 2, 1];
    const tick = () => {
      if (!this.musicPlaying || !this.ctx) return;
      const c = this.ctx;
      while (this.nextNoteTime < c.currentTime + 0.2) {
        const idx = pattern[this.stepIndex % pattern.length];
        const isBarBeat = this.stepIndex % 4 === 0;
        if (!this.muted && (this.intensity > 0.05 || isBarBeat)) {
          const t = this.nextNoteTime;
          const osc = c.createOscillator();
          const g = c.createGain();
          osc.type = "triangle";
          const mul = this.intensity > 0.6 && this.stepIndex % 8 >= 4 ? 2 : 1;
          osc.frequency.value = notes[idx] * mul;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(isBarBeat ? 0.2 : 0.11, t + 0.008);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
          osc.connect(g).connect(this.musicBus!);
          osc.start(t);
          osc.stop(t + 0.22);
          // 轻木鱼鼓点
          if (isBarBeat) {
            const drum = c.createOscillator();
            const dg = c.createGain();
            drum.type = "sine";
            drum.frequency.setValueAtTime(150, t);
            drum.frequency.exponentialRampToValueAtTime(65, t + 0.09);
            dg.gain.setValueAtTime(0.26, t);
            dg.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
            drum.connect(dg).connect(this.musicBus!);
            drum.start(t);
            drum.stop(t + 0.12);
          }
        }
        this.nextNoteTime += 0.215; // 约 139 BPM 八分音符的轻快节奏
        this.stepIndex++;
      }
      this.musicTimer = window.setTimeout(tick, 80);
    };
    tick();
  }

  stopMusic(): void {
    this.musicPlaying = false;
    if (this.musicTimer !== null) {
      clearTimeout(this.musicTimer);
      this.musicTimer = null;
    }
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener("pointerdown", this.unlock);
    window.removeEventListener("keydown", this.unlock);
    this.stopMusic();
    if (this.ctx && this.ctx.state !== "closed") void this.ctx.close();
    this.ctx = null;
    this.master = null;
    this.sfxBus = null;
    this.musicBus = null;
    this.noiseBuffer = null;
  }
}

