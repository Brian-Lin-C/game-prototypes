/**
 * effects.ts — 对象池粒子（汤滴、蒸汽、彩纸火花）与汤洼/蛋液池（合并与回收）。
 * 热循环零 new：所有矩阵、向量、颜色对象在构造时一次性分配。
 */
import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-compat";
import { CFG } from "./config";
import { mulberry32 } from "./utils";

interface Drop {
  active: boolean;
  mode: number; // 0 喷出液滴（可成汤洼） 1 吸汤流线 2 爆浆喷泉 3 热风吹干水珠
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number; maxLife: number;
  tx: number; ty: number; tz: number; // mode 1 目标（角色嘴）
  puddleOk: boolean;
}

interface SprayPuff {
  active: boolean;
  hitGround: boolean; // 撞地后变成贴地翻滚白蒸汽花迅速蒸发
  steam?: boolean;    // 外围白蒸汽羽流粒子
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number; maxLife: number;
  size: number;
}

interface Steam {
  active: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number; maxLife: number;
  size: number;
}

interface Spark {
  active: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number; maxLife: number;
  size: number;
  color: number;
}

export interface Puddle {
  active: boolean;
  x: number; y: number; z: number;
  r: number; maxR: number;
  kind: "soup" | "egg";
  life: number; // 剩余寿命（Infinity 表示普通汤洼，-1 表示永不过期的大水洼可吸）
  slot: number;
  seedRot: number;
}

export class Effects {
  readonly group = new THREE.Group();
  private world: RAPIER.World;
  private playerBody: RAPIER.RigidBody | null;

  private dropMesh: THREE.InstancedMesh;
  private steamMesh: THREE.InstancedMesh;
  private sparkMesh: THREE.InstancedMesh;
  private sprayMesh!: THREE.InstancedMesh;
  private sprays: SprayPuff[] = [];
  private nextSpray = 0;
  private _u1 = new THREE.Vector3();
  private _u2 = new THREE.Vector3();
  private _dir = new THREE.Vector3();
  private _colB = new THREE.Color();
  private _colMid = new THREE.Color(0xffdc7a);

  private drops: Drop[] = [];
  private steams: Steam[] = [];
  private sparks: Spark[] = [];
  readonly puddles: Puddle[] = [];
  private puddleMeshes: THREE.Mesh[] = [];
  private soupPuddleMat: THREE.MeshStandardMaterial;
  private eggPuddleMat: THREE.MeshStandardMaterial;
  private puddleRing: THREE.InstancedMesh;
  private puddleRingMat: THREE.MeshBasicMaterial;

  // 冲击波纹环对象池（落地、果冻弹起、喝汤波纹视觉反馈）
  private shockRings: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; active: boolean; t: number; life: number; maxR: number }> = [];

  private nextDrop = 0;
  private nextSteam = 0;
  private nextSpark = 0;
  private nextPuddle = 0;
  private lastPuddleTime = 0;
  private elapsed = 0;

  private rng = mulberry32(20261228);
  private _m4 = new THREE.Matrix4();
  private _pos = new THREE.Vector3();
  private _scale = new THREE.Vector3();
  private _quat = new THREE.Quaternion();
  private _euler = new THREE.Euler();
  readonly cameraQuat = new THREE.Quaternion();
  private _qz = new THREE.Quaternion();
  private _zAxis = new THREE.Vector3(0, 0, 1);
  private _col = new THREE.Color();

  constructor(scene: THREE.Scene, world: RAPIER.World, playerBody: RAPIER.RigidBody | null = null) {
    scene.add(this.group);
    this.world = world;
    this.playerBody = playerBody;

    const dropMat = new THREE.MeshStandardMaterial({
      color: 0xffbe45, emissive: 0x6b3800, emissiveIntensity: 0.28, roughness: 0.18, metalness: 0.05,
    });
    this.dropMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2, 8, 6), dropMat, CFG.MAX_DROPS);
    this.dropMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dropMesh.frustumCulled = false;
    this.group.add(this.dropMesh);

    const steamCanvas = document.createElement("canvas");
    steamCanvas.width = 128; steamCanvas.height = 128;
    const sg = steamCanvas.getContext("2d")!;
    const grad = sg.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, "rgba(255,252,244,0.62)");
    grad.addColorStop(0.45, "rgba(255,250,238,0.32)");
    grad.addColorStop(1, "rgba(255,248,232,0)");
    sg.fillStyle = grad;
    sg.fillRect(0, 0, 128, 128);
    const steamTex = new THREE.CanvasTexture(steamCanvas);
    steamTex.colorSpace = THREE.SRGBColorSpace;
    const steamMat = new THREE.MeshBasicMaterial({
      map: steamTex, color: 0xffffff, transparent: true, opacity: 0.46, depthWrite: false,
    });
    this.steamMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), steamMat, CFG.MAX_STEAM);
    this.steamMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.steamMesh.frustumCulled = false;
    this.group.add(this.steamMesh);

    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.sparkMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.16, 0), sparkMat, CFG.MAX_SPARKS);
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;
    this.group.add(this.sparkMesh);

    for (let i = 0; i < CFG.MAX_DROPS; i++) {
      this.drops.push({ active: false, mode: 0, x: 0, y: -1000, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, tx: 0, ty: 0, tz: 0, puddleOk: false });
    }
    for (let i = 0; i < CFG.MAX_STEAM; i++) {
      this.steams.push({ active: false, x: 0, y: -1000, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, size: 1 });
    }
    for (let i = 0; i < CFG.MAX_SPARKS; i++) {
      this.sparks.push({ active: false, x: 0, y: -1000, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, size: 1, color: 0xffffff });
    }

    // 汤洼贴图（程序化 Canvas 画出油亮边缘与高光）
    const soupTex = this.makePuddleTexture("#f5a623", "#ffd166", "rgba(255,250,220,0.9)", false);
    const eggTex = this.makePuddleTexture("rgba(255,250,232,0.94)", "rgba(255,236,170,0.95)", "#ffae00", true);
    this.soupPuddleMat = new THREE.MeshStandardMaterial({
      map: soupTex, transparent: true, roughness: 0.12, metalness: 0.08, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.eggPuddleMat = new THREE.MeshStandardMaterial({
      map: eggTex, transparent: true, roughness: 0.14, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const circleGeo = new THREE.CircleGeometry(1, 28);
    circleGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < CFG.MAX_PUDDLES; i++) {
      const m = new THREE.Mesh(circleGeo, this.soupPuddleMat);
      m.visible = false;
      m.renderOrder = 2;
      this.group.add(m);
      this.puddleMeshes.push(m);
      this.puddles.push({
        active: false, x: 0, y: -1000, z: 0, r: 0, maxR: 1.6, kind: "soup",
        life: 0, slot: i, seedRot: this.rng() * Math.PI * 2,
      });
    }
    // 地面打滑提示亮边环（InstancedMesh 一圈合并）
    this.puddleRingMat = new THREE.MeshBasicMaterial({
      color: 0xfff0b5, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide,
    });
    const ringGeo = new THREE.RingGeometry(0.92, 1.0, 32);
    ringGeo.rotateX(-Math.PI / 2);
    this.puddleRing = new THREE.InstancedMesh(ringGeo, this.puddleRingMat, CFG.MAX_PUDDLES);
    this.puddleRing.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.puddleRing.frustumCulled = false;
    this.puddleRing.visible = false; // 按反馈去掉地面一圈圈亮环，不留圆环残影
    this.group.add(this.puddleRing);

    // 蒸汽式热汤喷射雾流池（软边 billboard 面片，每粒独立金→乳白渐变，一池一次 draw call）
    const spC = document.createElement("canvas");
    spC.width = 128; spC.height = 128;
    const spG = spC.getContext("2d")!;
    const spGr = spG.createRadialGradient(64, 64, 3, 64, 64, 62);
    spGr.addColorStop(0, "rgba(255,255,255,1)");
    spGr.addColorStop(0.45, "rgba(255,255,255,0.78)");
    spGr.addColorStop(0.78, "rgba(255,255,255,0.25)");
    spGr.addColorStop(1, "rgba(255,255,255,0)");
    spG.fillStyle = spGr; spG.fillRect(0, 0, 128, 128);
    const spTex = new THREE.CanvasTexture(spC);
    spTex.colorSpace = THREE.SRGBColorSpace;
    const spMat = new THREE.MeshBasicMaterial({ map: spTex, color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false, toneMapped: false });
    this.sprayMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), spMat, 420);
    this.sprayMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sprayMesh.frustumCulled = false;
    this.sprayMesh.renderOrder = 3;
    this._col.setHex(0xffb42e);
    for (let i = 0; i < 420; i++) {
      this.sprays.push({ active: false, hitGround: false, steam: false, x: 0, y: -1000, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.3, size: 0.4 });
      this.sprayMesh.setColorAt(i, this._col);
    }
    this.sprayMesh.count = 0;
    this.group.add(this.sprayMesh);

    scene.add(this.group);
  }

  private makePuddleTexture(outer: string, inner: string, center: string, isEgg: boolean): THREE.CanvasTexture {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 256;
    const g = c.getContext("2d")!;
    const grad = g.createRadialGradient(128, 128, 12, 128, 128, 124);
    if (isEgg) {
      grad.addColorStop(0, "#ffc21c");
      grad.addColorStop(0.32, "#ffc21c");
      grad.addColorStop(0.36, "#fff6dc");
      grad.addColorStop(0.85, "#f8ecc8");
      grad.addColorStop(1, "rgba(250,235,190,0)");
    } else {
      grad.addColorStop(0, center);
      grad.addColorStop(0.45, inner);
      grad.addColorStop(0.86, outer);
      grad.addColorStop(1, "rgba(245,166,35,0)");
    }
    g.fillStyle = grad;
    g.beginPath();
    // 略微不规则的油渍轮廓
    for (let i = 0; i <= 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const rr = 116 + Math.sin(a * 5 + (isEgg ? 1.3 : 0.4)) * 6 + Math.cos(a * 3) * 4;
      const x = 128 + Math.cos(a) * rr;
      const y = 128 + Math.sin(a) * rr;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
    g.fill();
    // 高光弯弧
    g.strokeStyle = "rgba(255,255,255,0.65)";
    g.lineWidth = 6;
    g.lineCap = "round";
    g.beginPath();
    g.arc(118, 116, 72, Math.PI * 1.1, Math.PI * 1.45);
    g.stroke();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /** 发射一圈扩散波纹环（horizontal 平贴地面 / false 竖直立环） */
  spawnShockRing(x: number, y: number, z: number, color: number, maxR = 3.2, life = 0.42): void {
    let r = this.shockRings.find((it) => !it.active);
    if (!r) {
      if (this.shockRings.length >= 12) r = this.shockRings[0];
      else {
        const geo = new THREE.TorusGeometry(1, 0.035, 8, 40);
        const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.rotation.x = Math.PI / 2;
        this.group.add(mesh);
        const created = { mesh, mat, active: false, t: 0, life, maxR };
        this.shockRings.push(created);
        r = created;
      }
    }
    if (!r) return;
    r.active = true; r.t = 0; r.life = life; r.maxR = maxR;
    r.mat.color.setHex(color);
    r.mesh.visible = true;
    r.mesh.position.set(x, y + 0.06, z);
    r.mesh.scale.setScalar(0.2);
  }

  rebindWorld(world: RAPIER.World): void {
    this.world = world;
  }

  setPlayerBody(b: RAPIER.RigidBody): void {
    this.playerBody = b;
  }

  /** 蒸汽式热汤喷流：近嘴浓金细流、中段金黄雾团、尾端乳白蒸汽上飘消散，寿命极短不留痕 */
  spawnSprayJet(x: number, y: number, z: number, dx: number, dy: number, dz: number): void {
    const len = Math.hypot(dx, dy, dz) || 1;
    this._dir.set(dx / len, dy / len, dz / len);
    // 构造两个正交基向量做锥形散射
    if (Math.abs(this._dir.y) < 0.9) this._u1.set(0, 1, 0); else this._u1.set(1, 0, 0);
    this._u1.cross(this._dir).normalize();
    this._u2.crossVectors(this._dir, this._u1).normalize();

    // 长射程浓金蒸汽主力（26~32m/s 初速，射程约 6m，出生沿 0~2m 段铺开使整条射流连续均匀）
    for (let i = 0; i < 10; i++) {
      const p = this.sprays[this.nextSpray];
      this.nextSpray = (this.nextSpray + 1) % this.sprays.length;
      p.active = true; p.hitGround = false; p.steam = false;
      const along = this.rng() * 1.8;
      p.x = x + this._dir.x * along + (this.rng() - 0.5) * 0.09;
      p.y = y + this._dir.y * along + (this.rng() - 0.5) * 0.09;
      p.z = z + this._dir.z * along + (this.rng() - 0.5) * 0.09;
      const speed = 26 + this.rng() * 6;
      const spread = 1.2 + this.rng() * 1.3;
      const a = this.rng() * Math.PI * 2;
      const ox = Math.cos(a) * spread, oy = Math.sin(a) * spread;
      p.vx = this._dir.x * speed + this._u1.x * ox + this._u2.x * oy;
      p.vy = this._dir.y * speed + this._u1.y * ox + this._u2.y * oy;
      p.vz = this._dir.z * speed + this._u1.z * ox + this._u2.z * oy;
      p.life = 0;
      p.maxLife = 0.35 + this.rng() * 0.1;
      p.size = 0.28 + this.rng() * 0.12;
    }
    // 外圈白蒸汽羽流沿 1~3.5m 中后段均匀包裹
    for (let i = 0; i < 2; i++) {
      const p = this.sprays[this.nextSpray];
      this.nextSpray = (this.nextSpray + 1) % this.sprays.length;
      p.active = true; p.hitGround = false; p.steam = true;
      const along = 0.9 + this.rng() * 2.4;
      const rad = 0.22 + this.rng() * 0.28;
      const a = this.rng() * Math.PI * 2;
      const ox = Math.cos(a) * rad, oy = Math.sin(a) * rad;
      p.x = x + this._dir.x * along + this._u1.x * ox + this._u2.x * oy;
      p.y = y + this._dir.y * along + this._u1.y * ox + this._u2.y * oy;
      p.z = z + this._dir.z * along + this._u1.z * ox + this._u2.z * oy;
      const sp = 18 + this.rng() * 6;
      p.vx = this._dir.x * sp + this._u1.x * ox * 3;
      p.vy = this._dir.y * sp + this._u1.y * ox * 3 + 0.4;
      p.vz = this._dir.z * sp + this._u1.z * ox * 3;
      p.life = 0;
      p.maxLife = 0.36 + this.rng() * 0.12;
      p.size = 0.32 + this.rng() * 0.16;
    }
  }

  spawnDrop(x: number, y: number, z: number, vx: number, vy: number, vz: number, mode: number, life = 1.5, puddleOk = true): void {
    const d = this.drops[this.nextDrop];
    this.nextDrop = (this.nextDrop + 1) % CFG.MAX_DROPS;
    d.active = true; d.mode = mode;
    d.x = x; d.y = y; d.z = z;
    d.vx = vx; d.vy = vy; d.vz = vz;
    d.life = 0; d.maxLife = life;
    d.puddleOk = puddleOk;
  }

  spawnDrinkStream(fromX: number, fromY: number, fromZ: number, targetX: number, targetY: number, targetZ: number): void {
    const d = this.drops[this.nextDrop];
    this.nextDrop = (this.nextDrop + 1) % CFG.MAX_DROPS;
    d.active = true; d.mode = 1;
    d.x = fromX + (this.rng() - 0.5) * 1.4;
    d.y = fromY + (this.rng() - 0.5) * 0.3;
    d.z = fromZ + (this.rng() - 0.5) * 1.4;
    d.tx = targetX; d.ty = targetY; d.tz = targetZ;
    d.vx = 0; d.vy = 8; d.vz = 0;
    d.life = 0; d.maxLife = 0.8;
    d.puddleOk = false;
  }

  spawnSteam(x: number, y: number, z: number, vy: number, size = 1.2, spread = 0.6): void {
    const s = this.steams[this.nextSteam];
    this.nextSteam = (this.nextSteam + 1) % CFG.MAX_STEAM;
    s.active = true;
    s.x = x + (this.rng() - 0.5) * spread;
    s.y = y + (this.rng() - 0.5) * spread * 0.3;
    s.z = z + (this.rng() - 0.5) * spread;
    s.vx = (this.rng() - 0.5) * 0.9;
    s.vy = vy * (0.8 + this.rng() * 0.4);
    s.vz = (this.rng() - 0.5) * 0.9;
    s.life = 0; s.maxLife = 1.4 + this.rng() * 0.7;
    s.size = size * (0.8 + this.rng() * 0.4);
  }

  burstParticles(x: number, y: number, z: number, count: number, power: number, colorPalette: number[], upBias = 0.5): void {
    for (let i = 0; i < count; i++) {
      const s = this.sparks[this.nextSpark];
      this.nextSpark = (this.nextSpark + 1) % CFG.MAX_SPARKS;
      s.active = true;
      s.x = x; s.y = y; s.z = z;
      const a = this.rng() * Math.PI * 2;
      const sp = power * (0.35 + this.rng() * 0.65);
      s.vx = Math.cos(a) * sp;
      s.vz = Math.sin(a) * sp;
      s.vy = power * upBias * (0.4 + this.rng());
      s.life = 0; s.maxLife = 0.55 + this.rng() * 0.55;
      s.size = 0.7 + this.rng() * 0.9;
      s.color = colorPalette[i % colorPalette.length];
    }
  }

  confettiRain(x: number, y: number, z: number): void {
    const palette = [0xff5d73, 0xffbe3b, 0x3ec6b8, 0x6a9bff, 0xb37feb, 0xfff2d8];
    for (let i = 0; i < 90; i++) {
      const s = this.sparks[this.nextSpark];
      this.nextSpark = (this.nextSpark + 1) % CFG.MAX_SPARKS;
      s.active = true;
      s.x = x + (this.rng() - 0.5) * 8;
      s.y = y + this.rng() * 4;
      s.z = z + (this.rng() - 0.5) * 8;
      s.vx = (this.rng() - 0.5) * 8;
      s.vy = 5 + this.rng() * 11;
      s.vz = (this.rng() - 0.5) * 8;
      s.life = 0; s.maxLife = 2.2 + this.rng() * 1.4;
      s.size = 0.9 + this.rng() * 1.2;
      s.color = palette[i % palette.length];
    }
  }

  addPuddle(x: number, y: number, z: number, radius: number, kind: "soup" | "egg", permanent = false): Puddle | null {
    // 优先合并附近同类汤洼
    for (let i = 0; i < this.puddles.length; i++) {
      const p = this.puddles[i];
      if (!p.active || p.kind !== kind) continue;
      const dx = p.x - x, dz = p.z - z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < (p.r + radius) * 0.72 && Math.abs(p.y - y) < 0.45) {
        p.r = Math.min(p.maxR, p.r + radius * 0.2);
        if (!permanent && p.life !== Infinity) p.life = Math.max(p.life, kind === "egg" ? 3.6 : 2.8);
        return p;
      }
    }
    // 找空位，找不到回收最老的一个
    let chosen: Puddle | null = null;
    for (let i = 0; i < this.puddles.length; i++) {
      const idx = (this.nextPuddle + i) % this.puddles.length;
      if (!this.puddles[idx].active) { chosen = this.puddles[idx]; break; }
    }
    if (!chosen) {
      chosen = this.puddles[this.nextPuddle];
      this.nextPuddle = (this.nextPuddle + 1) % this.puddles.length;
    }
    chosen.active = true;
    chosen.x = x; chosen.y = y + 0.03; chosen.z = z;
    chosen.maxR = kind === "egg" ? 3.6 : 2.7;
    chosen.r = Math.min(chosen.maxR, radius);
    chosen.kind = kind;
    chosen.life = permanent ? Infinity : kind === "egg" ? 5.0 : 3.8;
    chosen.seedRot = this.rng() * Math.PI * 2;
    return chosen;
  }

  shrinkPuddleNear(x: number, y: number, z: number, maxDist: number, dt: number, shrinkRate: number): number {
    let best: Puddle | null = null;
    let bestD = maxDist;
    for (const p of this.puddles) {
      if (!p.active || p.life === Infinity) continue;
      const dx = p.x - x, dz = p.z - z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < maxDist && d < bestD && Math.abs(p.y - y) < 2.2) { best = p; bestD = d; }
    }
    if (!best) return 0;
    best.r -= shrinkRate * dt;
    if (best.r < 0.32) best.active = false;
    return 1;
  }

  /** 查询脚底所在汤洼的滑度与种类 */
  querySlick(x: number, y: number, z: number): { slick: number; puddle: Puddle | null } {
    let best: Puddle | null = null;
    for (const p of this.puddles) {
      if (!p.active) continue;
      const dx = p.x - x, dz = p.z - z;
      const d = Math.sqrt(dx * dx + dz * dz);
      const dryK = p.life !== Infinity && p.life < 1.4 ? 0.3 + 0.7 * (p.life / 1.4) : 1;
      if (d < p.r * dryK * 0.94 && y >= p.y - 0.6 && y <= p.y + 0.75) {
        if (!best || p.r > best.r) best = p;
      }
    }
    if (!best) return { slick: 0, puddle: null };
    return { slick: best.kind === "egg" ? 1 : 0.88, puddle: best };
  }

  /** 汤洼滑到机械障碍时查询（给小车打滑用） */
  findPuddleAt(x: number, y: number, z: number): Puddle | null {
    return this.querySlick(x, y, z).puddle;
  }

  clearPuddles(): void {
    // 关卡预设的永久热汤滑泊保留，只清玩家/机关临时产生的汤洼
    for (const p of this.puddles) if (p.life !== Infinity) p.active = false;
  }

  update(dt: number, playerX: number, playerY: number, playerZ: number): void {
    this.elapsed += dt;

    for (const r of this.shockRings) {
      if (!r.active) continue;
      r.t += dt;
      if (r.t >= r.life) { r.active = false; r.mesh.visible = false; continue; }
      const k = r.t / r.life;
      const ease = 1 - Math.pow(1 - k, 2.4);
      r.mesh.scale.setScalar(Math.max(0.05, r.maxR * ease));
      r.mat.opacity = (1 - k) * 0.85;
    }

    // 1) 液滴更新
    for (const d of this.drops) {
      if (!d.active) continue;
      d.life += dt;
      if (d.life >= d.maxLife) { d.active = false; continue; }
      if (d.mode === 1) {
        // 吸汤：飞向角色
        d.tx = playerX; d.ty = playerY + 0.3; d.tz = playerZ;
        const dx = d.tx - d.x, dy = d.ty - d.y, dz = d.tz - d.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist < 0.55) { d.active = false; continue; }
        const speed = 18;
        d.vx = (dx / dist) * speed; d.vy = (dy / dist) * speed + Math.sin(d.life * 18) * 1.6; d.vz = (dz / dist) * speed;
        d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
        continue;
      }
      // 弹道：先上抛后受重力
      const prevX = d.x, prevY = d.y, prevZ = d.z;
      d.vy -= 26 * dt;
      d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      // 汤河液面碰撞
      const segLen = Math.sqrt((d.x - prevX) ** 2 + (d.y - prevY) ** 2 + (d.z - prevZ) ** 2);
      if (segLen > 0.0001 && (d.puddleOk || d.mode === 0)) {
        const ray = new RAPIER.Ray(
          { x: prevX, y: prevY, z: prevZ },
          { x: (d.x - prevX) / segLen, y: (d.y - prevY) / segLen, z: (d.z - prevZ) / segLen },
        );
        const hit = this.world.castRay(ray, segLen, false, undefined, undefined, undefined, this.playerBody ?? undefined);
        if (hit) {
          if (d.puddleOk && (d.vy < 0 || d.mode === 2)) {
            const hx = prevX + ((d.x - prevX) / segLen) * hit.timeOfImpact;
            const hy = prevY + ((d.y - prevY) / segLen) * hit.timeOfImpact;
            const hz = prevZ + ((d.z - prevZ) / segLen) * hit.timeOfImpact;
            this.addPuddle(hx, hy, hz, d.mode === 2 ? 0.95 : 0.85, "soup");
            if (this.rng() < 0.35) {
              this.burstParticles(hx, hy + 0.08, hz, 2, 3.2, [0xffc857, 0xffe08a], 0.7);
            }
          }
          d.active = false; // 碰任何表面立即消失（不成汁、不穿地）
        }
      }
    }

    // 2) 蒸汽更新
    for (const s of this.steams) {
      if (!s.active) continue;
      s.life += dt;
      if (s.life >= s.maxLife) { s.active = false; continue; }
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
    }

    // 3) 火花/彩纸更新
    for (const s of this.sparks) {
      if (!s.active) continue;
      s.life += dt;
      if (s.life >= s.maxLife) { s.active = false; continue; }
      s.vy -= 14 * dt;
      s.vx *= 1 - 0.8 * dt;
      s.vz *= 1 - 0.8 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
    }

    // 3.5) 喷射热雾流粒子：空中金雾射流；撞地/撞墙即刻化作贴地奶白蒸汽花翻滚蒸发（绝不钻地）
    for (const p of this.sprays) {
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) { p.active = false; continue; }
      if (!p.hitGround) {
        const nx = p.x + p.vx * dt, ny = p.y + p.vy * dt, nz = p.z + p.vz * dt;
        const segLen = Math.hypot(nx - p.x, ny - p.y, nz - p.z);
        let collided = false;
        if (segLen > 0.0001) {
          const ray = new RAPIER.Ray({ x: p.x, y: p.y, z: p.z }, { x: (nx - p.x) / segLen, y: (ny - p.y) / segLen, z: (nz - p.z) / segLen });
          const hit = this.world.castRay(ray, segLen, true, undefined, undefined, undefined, this.playerBody ?? undefined);
          if (hit) {
            const toi = Math.max(0, hit.timeOfImpact - 0.04);
            p.x += (nx - p.x) * (toi / segLen);
            p.y += (ny - p.y) * (toi / segLen) + 0.1;
            p.z += (nz - p.z) * (toi / segLen);
            collided = true;
          }
        }
        if (collided) {
          p.hitGround = true;
          p.vx = p.vx * 0.16; p.vz = p.vz * 0.16; p.vy = 1.2;
          p.maxLife = Math.min(p.maxLife, p.life + 0.34);
          continue;
        }
        const damp = Math.exp(-1.3 * dt);
        p.vx *= damp; p.vz *= damp;
        p.vy = p.vy * damp + 2.4 * dt;
        p.x = nx; p.y = ny; p.z = nz;
      } else {
        // 贴地蒸汽花：缓慢水平散开并轻轻上浮蒸发
        p.vx *= Math.exp(-3 * dt); p.vz *= Math.exp(-3 * dt);
        p.vy = p.vy * 0.9 + 0.8 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      }
    }

    // 4) 汤洼寿命与渲染矩阵
    for (const p of this.puddles) {
      if (!p.active) continue;
      if (p.life !== Infinity) {
        p.life -= dt;
        if (p.life <= 0) { p.active = false; continue; }
      }
    }
    this.renderInstances();
  }

  private renderInstances(): void {
    // Drops
    let dn = 0;
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      if (!d.active) continue;
      const fade = 1 - (d.life / d.maxLife) * 0.35;
      const s = (d.mode === 1 ? 0.95 : 1.05) * fade;
      this._pos.set(d.x, d.y, d.z);
      this._scale.set(s, s, s);
      this._m4.compose(this._pos, this._quat.identity(), this._scale);
      this.dropMesh.setMatrixAt(dn++, this._m4);
    }
    this.dropMesh.count = dn;
    this.dropMesh.instanceMatrix.needsUpdate = true;

    // Spray Jet 软雾喷流
    let spn = 0;
    for (let i = 0; i < this.sprays.length; i++) {
      const p = this.sprays[i];
      if (!p.active) continue;
      const t = p.life / p.maxLife;
      const sz = p.hitGround ? p.size * (1.3 + (p.life / p.maxLife) * 1.6) : p.steam ? p.size * (0.9 + t * 1.8) : p.size * (0.9 + t * 1.7);
      this._pos.set(p.x, p.y, p.z);
      this._scale.set(sz, sz, 1);
      this._qz.setFromAxisAngle(this._zAxis, i * 1.37 + p.life * 3);
      this._quat.copy(this.cameraQuat).multiply(this._qz);
      this._m4.compose(this._pos, this._quat, this._scale);
      this.sprayMesh.setMatrixAt(spn, this._m4);
      // 颜色：浓金 (0xffad24) → 浅金雾 (0xffdc7a) → 乳白蒸汽 (0xfff8ec)
      if (p.hitGround) {
        this._col.setHex(0xfff0cc);
      } else if (p.steam) {
        this._col.setHex(0xffe2a6);
      } else if (t < 0.35) {
        this._col.setHex(0xffa512).lerp(this._colMid.setHex(0xffbf3f), t / 0.3);
      } else {
        this._colB.setHex(0xffb82e).lerp(this._col.setHex(0xffdf8e), (t - 0.3) / 0.7);
        this._col.copy(this._colB);
      }
      this.sprayMesh.setColorAt(spn, this._col);
      spn++;
    }
    this.sprayMesh.count = spn;
    this.sprayMesh.instanceMatrix.needsUpdate = true;
    if (this.sprayMesh.instanceColor) this.sprayMesh.instanceColor.needsUpdate = true;

    // Steam
    let sn = 0;
    for (let i = 0; i < this.steams.length; i++) {
      const s = this.steams[i];
      if (!s.active) continue;
      const t = s.life / s.maxLife;
      const grow = t < 0.18 ? Math.max(0.08, t / 0.18) : Math.max(0.06, 1 - (t - 0.18) / 0.82);
      const sz = s.size * (1.2 + t * 2.2) * grow;
      this._pos.set(s.x, s.y, s.z);
      this._scale.set(sz * 1.35, sz * 1.35, 1);
      this._qz.setFromAxisAngle(this._zAxis, s.life * 0.45 + i * 1.7);
      this._quat.copy(this.cameraQuat).multiply(this._qz);
      this._m4.compose(this._pos, this._quat, this._scale);
      this.steamMesh.setMatrixAt(sn++, this._m4);
    }
    this.steamMesh.count = sn;
    this.steamMesh.instanceMatrix.needsUpdate = true;

    // Sparks
    let kn = 0;
    for (let i = 0; i < this.sparks.length; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      const t = s.life / s.maxLife;
      const sz = s.size * (1 - t * 0.7);
      this._pos.set(s.x, s.y, s.z);
      this._scale.set(sz, sz * 0.55, sz);
      this._euler.set(s.life * 7, s.life * 5 + i, 0);
      this._quat.setFromEuler(this._euler);
      this._m4.compose(this._pos, this._quat, this._scale);
      this.sparkMesh.setMatrixAt(kn, this._m4);
      this._col.setHex(s.color);
      this.sparkMesh.setColorAt(kn, this._col);
      kn++;
    }
    this.sparkMesh.count = kn;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;

    // Puddles
    let pn = 0;
    for (const p of this.puddles) {
      if (!p.active) continue;
      const m = this.puddleMeshes[pn];
      m.visible = true;
      m.material = p.kind === "egg" ? this.eggPuddleMat : this.soupPuddleMat;
      m.position.set(p.x, p.y, p.z);
      m.rotation.y = p.seedRot;
      const pulse = 1 + Math.sin(this.elapsed * 2 + p.slot) * 0.02;
      const dryK = p.life !== Infinity && p.life < 1.4 ? 0.3 + 0.7 * (p.life / 1.4) : 1;
      m.scale.set(p.r * dryK * pulse, 1, p.r * dryK * pulse);
      // 亮边提示环
      this._pos.set(p.x, p.y + 0.01, p.z);
      this._scale.set(p.r, 1, p.r);
      this._m4.compose(this._pos, this._quat.identity(), this._scale);
      this.puddleRing.setMatrixAt(pn, this._m4);
      pn++;
    }
    // 隐藏未使用的池槽
    for (let i = pn; i < CFG.MAX_PUDDLES; i++) {
      this.puddleMeshes[i].visible = false;
    }
    this.puddleRing.count = pn;
    this.puddleRing.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          const std = mat as THREE.MeshStandardMaterial;
          if (std.map) std.map.dispose();
          mat.dispose();
        }
      }
    });
    this.group.removeFromParent();
  }
}
