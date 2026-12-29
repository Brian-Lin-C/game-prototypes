/**
 * player.ts — 《别蒸我！》灌汤小笼包角色 v2（确定性运动学积分 + 精确贴合碰撞的褶皱模型 + 丰富 Q 弹动效）。
 *
 * 核心原则：
 * 1. 刚体 gravityScale = 0，所有竖直重力/跳跃/喷射推力由代码按固定步长单一积分，绝无双重积分。
 * 2. 视觉外皮局部坐标底面固定在 y=0，总高=2r、最大水平半径=r，挤压拉伸只缩 wrapperGroup（不缩碰撞体），
 *    且绕 y=0 脚底基点缩放 → 无论怎么拉伸/压扁，底部始终贴在台面上，绝不陷地或悬空。
 * 3. 五官、啾啾、手臂锚点全部通过 evalSkinPoint() 从同一套外皮函数取值并沿法线贴合 → 喝汤变胖也不穿模。
 */

import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-compat";
import { CFG } from "./config";
import type { Level, Jelly } from "./level";
import type { Effects } from "./effects";
import type { Input } from "./input";
import type { SoundFX } from "./audio";
import { clamp, lerp } from "./utils";

export interface RunStats {
  bounces: number;
  maxCombo: number;
  sprayTime: number;
  soupLost: number;
  bursts: number;
  falls: number;
  drinks: number;
}

export interface PlayerEvents {
  onBounce?: (combo: number, vy: number) => void;
  onBurst?: () => void;
  onEggCrack?: () => void;
  onToast?: (text: string, color?: string) => void;
  onCheckpoint?: (name: string) => void;
  onCandyBreak?: () => void;
}

interface SkinMeta { u: number; theta: number }

const SKIN_RINGS = 36;
const SKIN_RADIAL = 96;
const N_PLEATS = 16;

export class BunPlayer {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  readonly root = new THREE.Group();        // 位置 = 台面接触参考点（pos.y - radius）
  readonly tiltGroup = new THREE.Group();   // 前倾/侧倾/团身滚
  readonly wrapperGroup = new THREE.Group();// 挤压拉伸（绕 y=0 脚底基点）
  readonly legsRoot = new THREE.Group();

  private bunMesh!: THREE.Mesh;
  private topKnot!: THREE.Mesh;
  private skinMat!: THREE.MeshPhysicalMaterial;
  private knotMat!: THREE.MeshPhysicalMaterial;
  private shadowGroup = new THREE.Group();
  private shadowBlob!: THREE.Mesh;
  private shadowBlobMat!: THREE.MeshBasicMaterial;
  private landRingMat!: THREE.MeshBasicMaterial;
  private shadowAttached = false;
  private iceShell!: THREE.Mesh;
  private spaceHeldNow = false;
  flightAssist = false; // 远喷滑翔辅助（仅第 2 关等指定关卡开启，第 1 关默认 false 原手感不变）
  private boostTimer = 0;
  private boostSpeed = 22;
  private boostDirX = 0; private boostDirY = 0; private boostDirZ = -1;
  private bowTie = new THREE.Group();
  private flightPack = new THREE.Group();
  private packNozzleTip = new THREE.Object3D();
  private capeL = new THREE.Group();
  private capeR = new THREE.Group();
  private glideOpen = 0;
  private garnish: THREE.Group | null = null;
  private landSquashT = -1;      // >=0 表示正在播放落地「先扁后弹」包络（秒）
  private landSquashDur = 0.38;
  private landSquashDepth = 0.38;
  private landSquashSplay = 0;   // 压扁时小短腿外八撇开系数
  private sprayCore: THREE.Mesh | null = null;
  private sprayCoreInner: THREE.Mesh | null = null;
  private sprayCoreAdded = false;
  private lastAimDir = new THREE.Vector3(0, 0, -1);
  private visualJetDir = new THREE.Vector3(0, -0.1, -1);
  private skinGeo!: THREE.BufferGeometry;
  private skinMeta: SkinMeta[] = [];

  private eyeLGroup!: THREE.Group;
  private eyeRGroup!: THREE.Group;
  private eyeLMesh!: THREE.Mesh;
  private eyeRMesh!: THREE.Mesh;
  private blushL!: THREE.Mesh;
  private blushR!: THREE.Mesh;
  private browL!: THREE.Group;
  private browR!: THREE.Group;
  private mouthSmile!: THREE.Object3D;
  private mouthO!: THREE.Object3D;
  private mouthSlurp!: THREE.Object3D;

  private armL!: THREE.Group;
  private armR!: THREE.Group;
  private legL!: THREE.Group;
  private legR!: THREE.Group;

  // 物理状态
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  soup: number = CFG.SOUP_START;
  temp = 0;
  radius = 0.51;
  grounded = false;
  groundY = 0;
  groundKind = "normal";
  groundTag = "";
  private slopeZ = 0;
  private groundMeta: import("./level").ColliderMeta | null = null;
  private expectedSlideHs = 0;
  private steamRiding = false;
  coyote = 0;
  jumpBuffer = 0;
  slamming = false;
  inRiver = false;
  slickAmount = 0;
  spraying = false;
  drinking = false;
  drinkTargetPos = new THREE.Vector3();
  rolling = false;
  burstTimer = 0;
  private burstPushX = 0;
  private burstPushZ = 0;
  strain = 0;
  combo = 0;
  comboTimer = 0;
  shake = 0;

  // 事件/教学观察标记
  simTime = 0;
  lastJumpAt = -99;
  lastBounceAt = -99;
  lastBounceWasSlam = false;
  lastBouncePeakVy = 0;
  lastSprayLiftGain = 0; // 一次持续喷射中累计的上升高度（教学判断“喷汤飞起来”）

  stats: RunStats = { bounces: 0, maxCombo: 0, sprayTime: 0, soupLost: 0, bursts: 0, falls: 0, drinks: 0 };
  checkpoint = { x: 0, y: 1.5, z: 5.5, index: 0, name: "案板起点" };

  private world: RAPIER.World;
  private level: Level;
  private effects: Effects;
  private sfx: SoundFX;
  private events: PlayerEvents;
  private seeded: number;

  private groundedFrameStart = false;
  private preStepVy = 0;
  private prevSpaceHeld = false;
  private jumpCutAvailable = false;
  private slamCooldown = 0;
  private bounceCooldown = 0;
  private prevStepGrounded = false;
  private knockGraceTimer = 0;
  private squashSpring = 0;
  private squashVel = 0;
  private tiltXSpring = 0;
  private tiltXVel = 0;
  private waddlePhase = 0;
  private modelYaw = 0;
  private faceYawAngle = 0;
  private lastSoupMesh = -999;
  private stepTimer = 0;
  private steamEmitTimer = 0;
  private blinkTimer = 2.4;
  private blinkLeft = 0;
  private happyTimer = 0;
  private sprayStartY = 0;
  private prevSpraying = false;
  private dryHeatAmount = 0;

  private readonly _tmpP = new THREE.Vector3();
  private readonly _jetOrigin = new THREE.Vector3();
  private readonly _jetDir = new THREE.Vector3();
  private readonly _tmpN = new THREE.Vector3();
  private readonly _tmpU = new THREE.Vector3();
  private readonly _tmpT = new THREE.Vector3();
  private readonly _zAxis = new THREE.Vector3(0, 0, 1);

  constructor(world: RAPIER.World, level: Level, effects: Effects, sfx: SoundFX, events: PlayerEvents, seed = 9917) {
    this.world = world;
    this.level = level;
    this.effects = effects;
    this.sfx = sfx;
    this.events = events;
    this.seeded = seed;
    this.radius = this.radiusForSoup(this.soup);

    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(level.startPos.x, level.startPos.y, level.startPos.z)
        .lockRotations()
        .setCcdEnabled(true)
        .setLinearDamping(0)
        .setGravityScale(0),
    );
    this.body.setGravityScale(0, true);
    this.body.setLinearDamping(0);

    this.collider = world.createCollider(
      RAPIER.ColliderDesc.ball(this.radius)
        .setFriction(0)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setRestitution(0),
      this.body,
    );

    this.buildBunMesh();
    this.updateSkinGeometry(true);
    this.syncVisual(1 / 60);
  }

  /** 切关时迁移到新物理世界（旧 world 由外层整体 free 释放，本方法只在新 world 建 body） */
  migrateToWorld(world: RAPIER.World, level: Level): void {
    this.world = world;
    this.level = level;
    this.radius = this.radiusForSoup(this.soup);
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(level.startPos.x, level.startPos.y, level.startPos.z)
        .lockRotations()
        .setCcdEnabled(true)
        .setLinearDamping(0)
        .setGravityScale(0),
    );
    this.body.setGravityScale(0, true);
    this.body.setLinearDamping(0);
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.ball(this.radius)
        .setFriction(0)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setRestitution(0),
      this.body,
    );
  }

  boostReset(): void { this.boostTimer = 0; }

  /** 金汤珠/补给回汤 */
  addSoup(amount: number): void {
    this.setSoup(this.soup + amount);
    this.happyTimer = 0.45;
  }

  /** 蒸汽加速环冲刺：短时保持定向高速冲刺，不被普通空中限速立即吃掉 */
  applyBoost(dx: number, dy: number, dz: number, speed = 22): void {
    const l = Math.hypot(dx, dy, dz) || 1;
    this.boostDirX = dx / l; this.boostDirY = dy / l; this.boostDirZ = dz / l;
    this.boostSpeed = speed;
    this.boostTimer = 0.62;
    this.slamming = false;
    this.vel.set(this.boostDirX * speed, this.boostDirY * speed + 2.0, this.boostDirZ * speed);
    this.body.setLinvel({ x: this.vel.x, y: this.vel.y, z: this.vel.z }, true);
    this.happyTimer = 0.6;
    this.squashSpring = 0; this.squashVel = 14;
    this.sfx.sfx("boost");
  }

  radiusForSoup(s: number): number {
    return CFG.RADIUS_BASE + CFG.RADIUS_SPAN * clamp(s, 0, CFG.SOUP_MAX) / CFG.SOUP_MAX;
  }

  /** 跳跃筋道系数：汤饱满 ≥55 恒为 1（原满跳包络不变），汤少皮干跳不高 */
  jumpJuiceMult(): number {
    const s = clamp(this.soup, 0, 60);
    if (s >= 60) return 1.0;
    return 0.55 + 0.45 * Math.pow(s / 60, 1.4);
  }

  private rand(): number {
    this.seeded = (this.seeded * 1664525 + 1013904223) >>> 0;
    return this.seeded / 4294967296;
  }

  /**
   * 外皮轮廓（归一化 u ∈ [0,1] → 局部 y ∈ [0, 2r]，半径相对 r）。
   * 外形：微平底 → 鼓圆肚 → 上部收拢成褶，u=1 在收口啾啾底。
   */
  private profileRadius(u: number): number {
    // 控制点插值（平滑阶梯余弦插值）
    const pts: Array<[number, number]> = [
      [0.0, 0.0], [0.05, 0.66], [0.14, 0.9], [0.3, 0.99], [0.44, 1.0],
      [0.62, 0.94], [0.78, 0.78], [0.9, 0.5], [0.97, 0.22], [1.0, 0.08],
    ];
    for (let i = 0; i < pts.length - 1; i++) {
      const [u0, r0] = pts[i], [u1, r1] = pts[i + 1];
      if (u >= u0 && u <= u1) {
        const t = (u - u0) / (u1 - u0);
        const s = t * t * (3 - 2 * t);
        return r0 + (r1 - r0) * s;
      }
    }
    return 0.08;
  }

  private evalSkinUnit(u: number, theta: number, out: THREE.Vector3): void {
    const r = this.radius;
    const fullness = this.soup / CFG.SOUP_MAX;
    // 汤越满越鼓圆、褶越浅；汤少时肚子略瘪、褶子明显（最大半径仍贴合 r 比例，底部 1.2% 内收保证不越界）
    const bellyFill = 0.9 + fullness * 0.1;
    const baseR = this.profileRadius(u) * bellyFill;
    // 最大水平半径归一到恰好 = radius（collider 赤道半径），绝不超出碰撞球
    const norm = 1 / 0.98;
    const w = Math.pow(Math.sin(clamp((u - 0.06) / 0.94, 0, 1) * Math.PI), 0.85);
    const pleatDepth = (0.115 - fullness * 0.075) * (0.55 + u * 0.75);
    const twist = theta * N_PLEATS + u * 2.2;
    const pleat = 1 + Math.cos(twist) * pleatDepth * w;
    const rad = baseR * norm * r * pleat;
    const y = u * 2 * r;
    out.set(Math.cos(theta) * rad, y, Math.sin(theta) * rad);
  }

  /** 求外皮点与法线（有限差分），用于五官/啾啾/手臂严丝合缝贴皮 */
  private evalSkinWithNormal(u: number, theta: number, outP: THREE.Vector3, outN: THREE.Vector3): void {
    const e = 0.004;
    this.evalSkinUnit(u, theta, outP);
    this.evalSkinUnit(clamp(u + e, 0, 1), theta, this._tmpU);
    this.evalSkinUnit(u, theta + e, this._tmpT);
    const duX = this._tmpU.x - outP.x, duY = this._tmpU.y - outP.y, duZ = this._tmpU.z - outP.z;
    const dtX = this._tmpT.x - outP.x, dtY = this._tmpT.y - outP.y, dtZ = this._tmpT.z - outP.z;
    // 法线 = dP/du × dP/dtheta（方向朝外：theta 增大逆时针，du 向上 → 交叉积朝外）
    outN.set(duY * dtZ - duZ * dtY, duZ * dtX - duX * dtZ, duX * dtY - duY * dtX);
    if (outN.lengthSq() < 1e-10) outN.set(Math.cos(theta), 0.3, Math.sin(theta));
    outN.normalize();
    // 确保朝外（法线点积径向量为正）
    if (outN.x * Math.cos(theta) + outN.z * Math.sin(theta) < 0) outN.negate();
  }

  private placeOnSkin(obj: THREE.Object3D, u: number, theta: number, outwardOffset: number): THREE.Vector3 {
    const p = new THREE.Vector3(), n = new THREE.Vector3();
    this.evalSkinWithNormal(u, theta, p, n);
    obj.position.copy(p).addScaledVector(n, outwardOffset);
    obj.quaternion.setFromUnitVectors(this._zAxis, n);
    return p;
  }

  private makeSoftTexture(draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
    const c = document.createElement("canvas");
    c.width = 128; c.height = 128;
    draw(c.getContext("2d")!);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private buildBunMesh(): void {
    // 1) 带 16 道旋转褶皱的参数化旋转网格（底在 y=0）
    const count = (SKIN_RINGS + 1) * (SKIN_RADIAL + 1);
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const indices: number[] = [];
    let vi = 0;
    for (let i = 0; i <= SKIN_RINGS; i++) {
      const u = i / SKIN_RINGS;
      for (let s = 0; s <= SKIN_RADIAL; s++) {
        const theta = (s / SKIN_RADIAL) * Math.PI * 2;
        this.skinMeta.push({ u, theta });
        // 奶皮暖色渐变 + 烘焙褶皱沟槽 AO（沟壑柔暗、褶脊饱满，从背后也清晰看出 16 道褶）
        const warm = Math.max(0, 1 - u * 1.6);
        const wEnv = Math.pow(Math.sin(clamp((u - 0.04) / 0.96, 0, 1) * Math.PI), 0.7);
        const crease = (0.5 - 0.5 * Math.cos(theta * N_PLEATS + u * 2.2)) * wEnv;
        const ao = 1.0 - crease * 0.25;
        colors[vi++] = ao * 1.0;
        colors[vi++] = ao * (0.945 - warm * 0.045);
        colors[vi++] = ao * (0.85 - warm * 0.12);
      }
    }
    for (let r = 0; r < SKIN_RINGS; r++) {
      for (let s = 0; s < SKIN_RADIAL; s++) {
        const a = r * (SKIN_RADIAL + 1) + s;
        const b = a + SKIN_RADIAL + 1;
        indices.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    this.skinGeo = new THREE.BufferGeometry();
    this.skinGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.skinGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    this.skinGeo.setIndex(indices);

    this.skinMat = new THREE.MeshPhysicalMaterial({
      color: 0xffe8c6, vertexColors: true,
      roughness: 0.38, metalness: 0.0,
      clearcoat: 0.35, clearcoatRoughness: 0.26,
      sheen: 0.55, sheenColor: new THREE.Color(0xffcfa8),
      envMapIntensity: 0.5,
    });
    this.bunMesh = new THREE.Mesh(this.skinGeo, this.skinMat);
    this.bunMesh.castShadow = true;
    this.bunMesh.receiveShadow = true;
    this.wrapperGroup.add(this.bunMesh);

    // 冻硬冰晶外壳（共享外皮几何体外扩 5.5%，温度降低渐显，零碰撞影响）
    this.iceShell = new THREE.Mesh(this.skinGeo, new THREE.MeshPhysicalMaterial({
      color: 0x9fe8ff, roughness: 0.08, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05,
      transparent: true, opacity: 0, depthWrite: false, emissive: 0x2d92b8, emissiveIntensity: 0.25,
    }));
    this.iceShell.scale.setScalar(1.055);
    this.iceShell.visible = false;
    this.wrapperGroup.add(this.iceShell);

    // 顶部收口啾啾（独立材质 vertexColors=false，避免无 color 属性被渲成黑色；底座嵌进褶颈自然收口）
    this.knotMat = new THREE.MeshPhysicalMaterial({
      color: 0xffe8c6, roughness: 0.42, metalness: 0,
      clearcoat: 0.3, clearcoatRoughness: 0.3, sheen: 0.4, sheenColor: new THREE.Color(0xffc896), envMapIntensity: 0.5,
    });
    const knotPts = [
      new THREE.Vector2(0.0, 0.0), new THREE.Vector2(0.23, 0.0), new THREE.Vector2(0.25, 0.045),
      new THREE.Vector2(0.19, 0.12), new THREE.Vector2(0.1, 0.19), new THREE.Vector2(0.035, 0.24), new THREE.Vector2(0.0, 0.255),
    ];
    const knotGeo = new THREE.LatheGeometry(knotPts, 48);
    const kp = knotGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < kp.count; i++) {
      const kx = kp.getX(i), ky = kp.getY(i), kz = kp.getZ(i);
      const rr = Math.hypot(kx, kz);
      if (rr > 1e-4 && ky > 0.02) {
        const ang = Math.atan2(kz, kx);
        const twistK = 1 + 0.1 * Math.cos(ang * 8 + ky * 22);
        kp.setX(i, (kx / rr) * rr * twistK);
        kp.setZ(i, (kz / rr) * rr * twistK);
      }
    }
    knotGeo.computeVertexNormals();
    this.topKnot = new THREE.Mesh(knotGeo, this.knotMat);
    this.topKnot.castShadow = true;
    this.wrapperGroup.add(this.topKnot);

    // 啾啾顶点缀一小根弯弯绿葱花（小笼包灵魂点缀，挂 topKnot 子级随啾啾动）
    const garnish = new THREE.Group();
    const scallionMat = new THREE.MeshPhysicalMaterial({ color: 0x58cf5c, roughness: 0.3, clearcoat: 0.6, emissive: 0x1c5e20, emissiveIntensity: 0.12 });
    const stemCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.06, 0, 0), new THREE.Vector3(0.02, 0.06, 0.02), new THREE.Vector3(0.11, 0.09, 0.03), new THREE.Vector3(0.17, 0.06, 0.05),
    ]);
    const stem = new THREE.Mesh(new THREE.TubeGeometry(stemCurve, 12, 0.032, 8, false), scallionMat);
    stem.castShadow = true;
    const ringBit = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.022, 8, 16), scallionMat);
    ringBit.rotation.x = Math.PI / 2; ringBit.position.set(-0.06, 0.01, 0.04);
    garnish.add(stem, ringBit);
    garnish.position.set(0.02, 0.235, 0);
    garnish.rotation.z = -0.25;
    this.topKnot.add(garnish);
    this.garnish = garnish;

    // 2) 五官（精致圆润立体件）
    const eyeWhiteMat = new THREE.MeshPhysicalMaterial({ color: 0xfffdf8, roughness: 0.12, clearcoat: 1 });
    const eyeMat = new THREE.MeshPhysicalMaterial({ color: 0x24130e, roughness: 0.1, clearcoat: 1 });
    const hlMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const amberGlintMat = new THREE.MeshBasicMaterial({ color: 0x8c4a22 });
    const makeEye = () => {
      const g = new THREE.Group();
      const white = new THREE.Mesh(new THREE.SphereGeometry(0.166, 24, 18), eyeWhiteMat);
      white.scale.set(1.0, 1.14, 0.42);
      white.position.z = -0.012;
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 18), eyeMat);
      pupil.scale.set(1.0, 1.16, 0.5);
      pupil.position.z = 0.026;
      const amber = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 8), amberGlintMat);
      amber.scale.set(1.2, 0.7, 0.5); amber.position.set(0.005, -0.062, 0.088);
      const hl1 = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10), hlMat);
      hl1.position.set(-0.044, 0.055, 0.095);
      const hl2 = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 8), hlMat);
      hl2.position.set(0.05, -0.038, 0.094);
      g.add(white, pupil, amber, hl1, hl2);
      return { group: g, eyeMesh: white };
    };
    const eL = makeEye(), eR = makeEye();
    this.eyeLGroup = eL.group; this.eyeLMesh = eL.eyeMesh;
    this.eyeRGroup = eR.group; this.eyeRMesh = eR.eyeMesh;
    this.wrapperGroup.add(this.eyeLGroup, this.eyeRGroup);

    // 柔边腮红（Canvas 径向渐变贴图，无硬边）
    const blushTex = this.makeSoftTexture((g) => {
      const gr = g.createRadialGradient(64, 64, 4, 64, 64, 60);
      gr.addColorStop(0, "rgba(255, 105, 138, 0.8)");
      gr.addColorStop(0.55, "rgba(255, 120, 152, 0.42)");
      gr.addColorStop(1, "rgba(255, 140, 165, 0)");
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    });
    const blushMat = new THREE.MeshBasicMaterial({ map: blushTex, transparent: true, depthWrite: false });
    this.blushL = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.3), blushMat);
    this.blushR = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.3), blushMat.clone());
    this.wrapperGroup.add(this.blushL, this.blushR);

    // 弯弯眉毛（细管圆头）
    const browMat = new THREE.MeshStandardMaterial({ color: 0x4a2a18, roughness: 0.45 });
    const makeBrow = (dir: number) => {
      const g = new THREE.Group();
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(-0.09 * dir, -0.01, 0), new THREE.Vector3(0, 0.042, 0.012), new THREE.Vector3(0.09 * dir, 0.0, 0),
      );
      const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.019, 8, false), browMat);
      g.add(m);
      return g;
    };
    this.browL = makeBrow(-1);
    this.browR = makeBrow(1);
    this.wrapperGroup.add(this.browL, this.browR);

    // 三种嘴型切换（微笑弧 / 喷汤 O 嘴含小舌头 / 喝汤嘟嘴圈）
    const mouthDarkMat = new THREE.MeshStandardMaterial({ color: 0x6e221c, roughness: 0.45 });
    const mouthTongueMat = new THREE.MeshStandardMaterial({ color: 0xff7c8e, roughness: 0.5 });
    const ms = new THREE.Group();
    const smileCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-0.085, 0.02, 0), new THREE.Vector3(0, -0.045, 0.01), new THREE.Vector3(0.085, 0.02, 0),
    );
    ms.add(new THREE.Mesh(new THREE.TubeGeometry(smileCurve, 12, 0.018, 8, false), browMat));
    this.mouthSmile = ms;

    const mo = new THREE.Group();
    const oOuter = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 12), mouthDarkMat);
    oOuter.scale.set(1, 1.2, 0.45);
    const oTongue = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 8), mouthTongueMat);
    oTongue.position.set(0, -0.035, 0.04);
    oTongue.scale.set(1, 0.7, 0.5);
    mo.add(oOuter, oTongue);
    this.mouthO = mo;

    const msl = new THREE.Group();
    const slRing = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.018, 8, 18), mouthDarkMat);
    msl.add(slRing);
    this.mouthSlurp = msl;

    this.wrapperGroup.add(this.mouthSmile, this.mouthO, this.mouthSlurp);

    // 下巴小红领结（圆润双翅 + 中心小结，贴皮随胖瘦挤压贴合）
    const bowMat = new THREE.MeshPhysicalMaterial({ color: 0xe33229, roughness: 0.26, clearcoat: 0.85 });
    const bowCenterMat = new THREE.MeshPhysicalMaterial({ color: 0xc9261e, roughness: 0.3, clearcoat: 0.8 });
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.SphereGeometry(0.105, 18, 14), bowMat);
      wing.scale.set(1.15, 0.82, 0.48);
      wing.position.set(side * 0.105, 0, 0);
      wing.rotation.z = side * 0.42;
      wing.castShadow = true;
      this.bowTie.add(wing);
    }
    const knotB = new THREE.Mesh(new THREE.SphereGeometry(0.062, 14, 10), bowCenterMat);
    knotB.scale.set(1, 1, 0.85); knotB.position.z = 0.03;
    this.bowTie.add(knotB);
    this.wrapperGroup.add(this.bowTie);

    // 第 2 关专属：竹编小蒸笼喷气背包 + 黄铜尾喷口 + 褶皱饺子皮滑翔披风（第 1、3 关隐藏）
    this.flightPack.visible = false;
    const packBody = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.17, 0.28, 24), new THREE.MeshStandardMaterial({ color: 0xe2b46d, roughness: 0.5 }));
    packBody.rotation.x = Math.PI / 2;
    packBody.castShadow = true;
    this.flightPack.add(packBody);
    const packBand = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.022, 8, 24), new THREE.MeshStandardMaterial({ color: 0x9c6829, roughness: 0.55 }));
    packBand.position.z = 0.09;
    this.flightPack.add(packBand);
    const packLid = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.195, 0.035, 24), new THREE.MeshStandardMaterial({ color: 0xc99348, roughness: 0.5 }));
    packLid.rotation.x = Math.PI / 2;
    packLid.position.z = 0.145;
    this.flightPack.add(packLid);
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xf3bf4a, metalness: 0.72, roughness: 0.24 });
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.045, 0.16, 16), brassMat);
    nozzle.rotation.x = Math.PI / 2 - 0.42;
    nozzle.position.set(0, -0.045, 0.24);
    this.flightPack.add(nozzle);
    this.packNozzleTip.position.set(0, -0.085, 0.31);
    this.flightPack.add(this.packNozzleTip);
    // 小背带两条（装饰，贴背）
    for (const sx of [-1, 1]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.32, 0.025), new THREE.MeshStandardMaterial({ color: 0xc92a21, roughness: 0.4 }));
      strap.position.set(sx * 0.12, 0.02, -0.12);
      this.flightPack.add(strap);
    }
    // 饺子皮褶皱披风翼（左右各一扇，收起时缩进背包两侧）
    const capeMat = new THREE.MeshPhysicalMaterial({ color: 0xfff3dc, roughness: 0.42, clearcoat: 0.35, side: THREE.DoubleSide });
    const makeCape = (side: number, holder: THREE.Group) => {
      const sh = new THREE.Shape();
      sh.moveTo(0, 0);
      sh.quadraticCurveTo(side * 0.34, 0.14, side * 0.56, -0.08);
      sh.quadraticCurveTo(side * 0.48, -0.24, side * 0.34, -0.2);
      sh.quadraticCurveTo(side * 0.2, -0.26, 0, -0.16);
      sh.closePath();
      const m = new THREE.Mesh(new THREE.ShapeGeometry(sh, 12), capeMat);
      m.rotation.x = -0.25;
      m.castShadow = true;
      holder.add(m);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.012, 6, 16, Math.PI * 0.8), new THREE.MeshStandardMaterial({ color: 0xf2c179, roughness: 0.45 }));
      rim.position.set(side * 0.26, -0.12, 0.005);
      rim.rotation.z = side > 0 ? -0.5 : Math.PI + 0.5;
      holder.add(rim);
      holder.position.set(side * 0.16, 0.08, 0.04);
      this.flightPack.add(holder);
    };
    makeCape(-1, this.capeL);
    makeCape(1, this.capeR);
    this.wrapperGroup.add(this.flightPack);

    // 3) 小短腿 + 红布鞋（挂 root 上不随身体挤压缩放；髋部原点高 0.25，鞋底精确在髋下 0.25 → 贴地不埋鞋）
    const legMat = new THREE.MeshStandardMaterial({ color: 0xffe2b8, roughness: 0.5 });
    const shoeMat = new THREE.MeshPhysicalMaterial({ color: 0xe0352b, roughness: 0.26, clearcoat: 0.85 });
    const soleMat = new THREE.MeshStandardMaterial({ color: 0x7d1a15, roughness: 0.65 });
    const makeLeg = (side: number) => {
      const g = new THREE.Group();
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.064, 0.15, 12), legMat);
      leg.position.y = -0.08;
      const shoe = new THREE.Mesh(new THREE.SphereGeometry(0.135, 20, 14), shoeMat);
      shoe.scale.set(1.06, 0.72, 1.5);
      shoe.position.set(0, -0.126, 0.04);
      shoe.castShadow = true;
      const sole = new THREE.Mesh(new THREE.CylinderGeometry(0.132, 0.132, 0.026, 18), soleMat);
      sole.scale.set(1.06, 1, 1.5);
      sole.position.set(0, -0.237, 0.04);
      const button = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 6), new THREE.MeshStandardMaterial({ color: 0xffcf55, metalness: 0.6, roughness: 0.3 }));
      button.position.set(0, -0.07, 0.19);
      const toeCap = new THREE.Mesh(new THREE.SphereGeometry(0.068, 14, 10), new THREE.MeshPhysicalMaterial({ color: 0xfff6e8, roughness: 0.32, clearcoat: 0.5 }));
      toeCap.scale.set(1.45, 0.85, 0.75); toeCap.position.set(0, -0.128, 0.215);
      g.add(leg, shoe, sole, button, toeCap);
      g.userData.side = side;
      this.legsRoot.add(g);
      return g;
    };
    this.legL = makeLeg(-1);
    this.legR = makeLeg(1);

    // 4) 小圆手臂（外皮内侧挂载随身体挤压，锚点贴皮表面）
    const armMat = new THREE.MeshStandardMaterial({ color: 0xfff0d5, roughness: 0.42 });
    const handMat = new THREE.MeshPhysicalMaterial({ color: 0xffe3be, roughness: 0.32, clearcoat: 0.5 });
    const makeArm = () => {
      const g = new THREE.Group();
      const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.14, 6, 12), armMat);
      sleeve.position.y = -0.09;
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.088, 16, 12), handMat);
      hand.position.y = -0.2;
      hand.castShadow = true;
      g.add(sleeve, hand);
      this.wrapperGroup.add(g);
      return g;
    };
    this.armL = makeArm();
    this.armR = makeArm();

    // 腿脚挂在 root（不随身体倾斜插地），上身倾斜支点抬高到髋部以上
    this.tiltGroup.add(this.wrapperGroup);
    this.root.add(this.tiltGroup, this.legsRoot);

    // 落点软阴影 + 空中落点指示圈（Mario Odyssey 式着陆可读性）
    const shTex = this.makeSoftTexture((g) => {
      const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
      gr.addColorStop(0, "rgba(56,28,10,0.62)");
      gr.addColorStop(0.55, "rgba(56,28,10,0.3)");
      gr.addColorStop(1, "rgba(56,28,10,0)");
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    });
    this.shadowBlobMat = new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false, opacity: 0.85 });
    this.shadowBlob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.shadowBlobMat);
    this.shadowBlob.rotation.x = -Math.PI / 2;
    this.shadowBlob.renderOrder = 2;
    this.landRingMat = new THREE.MeshBasicMaterial({ color: 0xfff4d6, transparent: true, opacity: 0.65, depthWrite: false });
    const lring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.0, 40), this.landRingMat);
    lring.rotation.x = -Math.PI / 2;
    lring.position.y = 0.014;
    this.shadowGroup.add(this.shadowBlob, lring);
  }

  private updateSkinGeometry(force = false): void {
    if (!force && Math.abs(this.soup - this.lastSoupMesh) < 0.4) return;
    this.lastSoupMesh = this.soup;
    const pos = this.skinGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < this.skinMeta.length; i++) {
      const m = this.skinMeta[i];
      // 外皮径向轻微收 0.5% 留出描边/皮肤厚度余量，确保永远不超出碰撞球
      this.evalSkinUnit(m.u, m.theta, this._tmpP);
      pos.setXYZ(i, this._tmpP.x, this._tmpP.y, this._tmpP.z);
    }
    pos.needsUpdate = true;
    this.skinGeo.computeVertexNormals();
    this.skinGeo.computeBoundingSphere();

    // 五官/啾啾/手臂锚点全部重新贴合外皮
    this.placeOnSkin(this.eyeLGroup, 0.455, Math.PI / 2 + 0.35, 0.02);
    this.placeOnSkin(this.eyeRGroup, 0.455, Math.PI / 2 - 0.35, 0.02);
    this.placeOnSkin(this.browL, 0.585, Math.PI / 2 + 0.34, 0.024);
    this.placeOnSkin(this.browR, 0.585, Math.PI / 2 - 0.34, 0.024);
    this.placeOnSkin(this.blushL, 0.38, Math.PI / 2 + 0.58, 0.014);
    this.placeOnSkin(this.blushR, 0.38, Math.PI / 2 - 0.58, 0.014);
    this.placeOnSkin(this.bowTie, 0.235, Math.PI / 2, 0.045);
    this.placeOnSkin(this.flightPack, 0.38, -Math.PI / 2, 0.14);
    const mouthP = this.placeOnSkin(this.mouthSmile, 0.36, Math.PI / 2, 0.014);
    this.mouthO.position.copy(this.mouthSmile.position);
    this.mouthO.quaternion.copy(this.mouthSmile.quaternion);
    this.mouthSlurp.position.copy(this.mouthSmile.position);
    this.mouthSlurp.quaternion.copy(this.mouthSmile.quaternion);
    void mouthP;

    // 啾啾底座嵌在 u=0.875 收褶颈部内，旋褶向上收成小尖（绝不悬空/浮盘）
    this.topKnot.position.set(0, this.radius * 2.0 * 0.875, 0);
    const ks = this.radius / 0.51;
    this.topKnot.scale.set(ks, ks, ks);

    // 手臂肩部锚点：贴在身体两侧偏前表面
    this.placeOnSkin(this.armL, 0.44, Math.PI / 2 + 1.18, -0.01);
    this.placeOnSkin(this.armR, 0.44, Math.PI / 2 - 1.18, -0.01);
  }

  respawnAt(x: number, y: number, z: number): void {
    this.body.setTranslation({ x, y, z }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.slamming = false;
    this.burstTimer = 0;
    this.temp = 0;
    this.groundTag = "";
    this.slopeZ = 0;
    this.inRiver = false;
    this.spraying = false;
    this.prevSpraying = false;
    this.steamRiding = false;
    this.landSquashT = -1;
    this.landSquashSplay = 0;
    this.strain = 0;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.jumpCutAvailable = false;
    this.slamCooldown = 0.15;
    this.bounceCooldown = 0.1;
    this.prevStepGrounded = false;
    this.knockGraceTimer = 0.6;
    this.prevSpaceHeld = false;
    this.grounded = false;
    if (this.soup < (this.level.flightAssist ? 70 : 30)) this.setSoup(this.level.flightAssist ? 85 : 35);
    this.updateSkinGeometry(true);
    this.effects.burstParticles(x, y, z, 14, 6, [0xfff3d6, 0xffd166], 0.7);
    this.effects.spawnShockRing(x, y - this.radius + 0.05, z, 0xfff0cc, 2.6, 0.45);
  }

  setSoup(v: number): void {
    this.soup = clamp(v, 0, CFG.SOUP_MAX);
    this.updateSkinGeometry(true);
  }

  /** 机关撞击（只有真实接触后才调用；单次温和击退，不连环爆浆） */
  applyKnockback(kx: number, ky: number, kz: number): void {
    if (this.knockGraceTimer > 0) return;
    this.knockGraceTimer = 0.65;
    if (this.temp < -0.6) {
      // 冻硬抗揍：几乎不后退
      this.body.setLinvel({ x: this.vel.x * 0.7 + kx * 0.25, y: Math.max(this.vel.y, ky * 0.4), z: this.vel.z * 0.7 + kz * 0.25 }, true);
      this.sfx.sfx("pop");
      return;
    }
    this.slamming = false;
    this.loseSoup(8, kx, kz, 6);
    this.strain += 24;
    this.body.setLinvel({ x: kx, y: ky, z: kz }, true);
    this.vel.set(kx, ky, kz);
    this.squashVel = -16;
    this.shake = Math.max(this.shake, 0.2);
    this.sfx.sfx("splat");
    // 只有蒸软或高应变才偶发爆浆，普通撞击不再频繁失控
    if ((this.temp > 0.65 && this.strain > 60) || this.strain > 95) {
      this.triggerBurst(kx, kz);
    }
  }

  private loseSoup(amount: number, dirX = 0, dirZ = 0, droplets = 6): void {
    const actual = Math.min(this.soup, Math.max(0, amount));
    if (actual <= 0) return;
    this.soup -= actual;
    this.stats.soupLost += actual;
    const len = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / len, nz = dirZ / len;
    for (let i = 0; i < droplets; i++) {
      const spreadA = (this.rand() - 0.5) * 1.5;
      const ca = Math.cos(spreadA), sa = Math.sin(spreadA);
      const dx = nx * ca - nz * sa, dz = nx * sa + nz * ca;
      const speed = 4 + this.rand() * 5;
      this.effects.spawnDrop(
        this.pos.x + dx * this.radius * 0.7, this.pos.y, this.pos.z + dz * this.radius * 0.7,
        dx * speed, 2.5 + this.rand() * 4, dz * speed, 2, 1.3, true,
      );
    }
    this.updateSkinGeometry();
  }

  triggerBurst(pushX: number, pushZ: number): void {
    const len = Math.hypot(pushX, pushZ) || 1;
    this.burstPushX = pushX / len;
    this.burstPushZ = pushZ / len;
    this.burstTimer = CFG.BURST_DURATION;
    this.strain = 0;
    this.slamming = false;
    this.stats.bursts++;
    this.sfx.sfx("burst");
    this.events.onBurst?.();
    this.effects.burstParticles(this.pos.x, this.pos.y, this.pos.z, 18, 8, [0xffb83b, 0xffe29a], 0.6);
    this.shake = 0.3;
  }

  /** 5 条短向下射线求最稳地面高度（排除自身刚体），返回距离球心长度与碰撞体 */
  private probeGround(outPos: { x: number; y: number; z: number }, r: number, extraLen: number): { dist: number; collider: RAPIER.Collider | null } {
    const offsets = [[0, 0], [-0.5 * r, 0], [0.5 * r, 0], [0, -0.5 * r], [0, 0.5 * r]];
    let bestToi = Infinity;
    let bestCol: RAPIER.Collider | null = null;
    const maxLen = r + extraLen;
    for (const [ox, oz] of offsets) {
      const ray = new RAPIER.Ray({ x: outPos.x + ox, y: outPos.y, z: outPos.z + oz }, { x: 0, y: -1, z: 0 });
      const hit = this.world.castRay(ray, maxLen, true, undefined, undefined, undefined, this.body);
      if (hit && hit.timeOfImpact < bestToi) {
        bestToi = hit.timeOfImpact;
        bestCol = hit.collider;
      }
    }
    return { dist: bestToi, collider: bestCol };
  }

  update(dt: number, input: Input, camYaw: number, aimDir: THREE.Vector3, active: boolean): void {
    this.lastAimDir.copy(aimDir);
    this.simTime += dt;
    const t = this.body.translation();
    this.pos.set(t.x, t.y, t.z);
    const lv = this.body.linvel();
    this.vel.set(lv.x, lv.y, lv.z);

    const zones = this.level.sampleZones(this.pos.x, this.pos.y, this.pos.z);
    this.inRiver = zones.inRiver && this.pos.y - this.radius * 0.3 < this.level.soupRiver.surfaceY;

    // 碰撞半径与汤量同步
    const newRadius = this.radiusForSoup(this.soup);
    if (Math.abs(newRadius - this.radius) > 0.006) {
      this.radius = newRadius;
      this.collider.setRadius(newRadius);
      this.updateSkinGeometry(true);
    }

    this.knockGraceTimer = Math.max(0, this.knockGraceTimer - dt);
    this.slamCooldown = Math.max(0, this.slamCooldown - dt);
    this.happyTimer = Math.max(0, this.happyTimer - dt);

    if (!active) {
      this.spraying = false; this.drinking = false;
      this.vel.y = Math.max(-CFG.MAX_FALL_SPEED, this.vel.y - CFG.G_FALL * dt);
      if (this.grounded) { this.vel.x *= 0.85; this.vel.z *= 0.85; this.vel.y = Math.min(this.vel.y, -1.0); }
      this.body.setLinvel({ x: this.vel.x, y: this.vel.y, z: this.vel.z }, true);
      this.sfx.setLoops(0, 0, 0);
      this.effects.update(dt, this.pos.x, this.pos.y, this.pos.z);
      this.syncVisual(dt);
      return;
    }

    // grounded / groundY 只由 postPhysicsStep（物理步进后）统一计算与更新，这里只读取结果
    let moveGrounded = this.grounded && !this.inRiver;
    this.bounceCooldown = Math.max(0, this.bounceCooldown - dt);
    if (moveGrounded) {
      this.coyote = CFG.COYOTE_TIME;
      this.combo = 0;
      this.jumpCutAvailable = true;
    } else {
      this.coyote = Math.max(0, this.coyote - dt);
    }

    // 跳跃输入（缓冲 + 松开截断变高跳）
    if (input.consumeAction("Space")) this.jumpBuffer = CFG.JUMP_BUFFER;
    else this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);

    const spaceHeld = input.isDown("Space");
    this.spaceHeldNow = spaceHeld;
    if (!spaceHeld && this.prevSpaceHeld && this.jumpCutAvailable && !moveGrounded && this.vel.y > CFG.MIN_JUMP_VEL) {
      this.vel.y = CFG.MIN_JUMP_VEL;
      this.jumpCutAvailable = false;
    }
    this.prevSpaceHeld = spaceHeld;

    // 移动方向（相对镜头水平方向）
    const sinY = Math.sin(camYaw), cosY = Math.cos(camYaw);
    const fwdX = -sinY, fwdZ = -cosY;
    const rightX = cosY, rightZ = -sinY;
    let mx = input.moveX, mz = input.moveZ;
    const mLenRaw = Math.hypot(mx, mz);
    if (mLenRaw > 1) { mx /= mLenRaw; mz /= mLenRaw; }
    const inDirX = fwdX * mz + rightX * mx;
    const inDirZ = fwdZ * mz + rightZ * mx;
    const hasInput = Math.hypot(inDirX, inDirZ) > 0.05;
    this.lastInDirX = inDirX;
    this.lastInDirZ = inDirZ;
    this.lastInMag = Math.hypot(inDirX, inDirZ);

    // 温区与干燥（冰面地板也冻硬；冻硬后常温回温放缓给足冲冰糖时间；蒸汽熏皮快速蒸软）
    const onIceFloor = this.groundKind === "ice" && moveGrounded && !zones.inSteam;
    if (zones.ice || onIceFloor) this.temp = Math.max(-1, this.temp - CFG.TEMP_RATE * 2.8 * dt);
    else if (zones.inSteam) this.temp = Math.min(1, this.temp + CFG.TEMP_RATE * 2.2 * dt);
    else if (this.temp < 0) this.temp = Math.min(0, this.temp + 0.085 * dt);
    else this.temp *= Math.exp(-0.14 * dt);
    this.steamRiding = zones.steamLift > 0 && !moveGrounded;
    if (zones.dryHeat > 0) {
      this.temp = Math.min(0, this.temp + dt * 0.35);
      const rate = zones.dryRate || 24;
      if (this.soup > 10) this.setSoup(Math.max(10, this.soup - rate * dt)); // 暖灯把汤汁烤干 → 皮干跳不动
      this.dryHeatAmount += dt;
    } else this.dryHeatAmount = 0;

    // 蒸汽风洞：平滑电梯式托举（匀速上升 9.5m/s，不猛冲）
    if (zones.steamLift > 0 && !this.slamming && this.burstTimer <= 0) {
      this.vel.y += (9.8 - this.vel.y) * Math.min(1, dt * 7.2);
      this.steamEmitTimer -= dt;
      if (this.steamEmitTimer <= 0) {
        this.steamEmitTimer = 0.06;
        for (const v of this.level.steamVents) {
          if ((v as unknown as { dry?: boolean }).dry) continue;
          if (Math.hypot(this.pos.x - v.x, this.pos.z - v.z) < v.radius + 0.5) {
            this.effects.spawnSteam(v.x, v.y + 0.3, v.z, 9, 1.4, v.radius * 1.3);
          }
        }
      }
    }

    // 自动喝汤（靠近青花大碗自动吸汤；E 键作为加速备选，无需教学）
    this.drinking = false;
    const wantSlurp = (input.isDown("KeyE") || zones.nearBowl !== null) && !this.spraying; // 贴近碗/罐口才吸得到
    if (wantSlurp && this.soup < CFG.SOUP_MAX - 0.2) {
      let src = zones.nearBowl;
      if (!src || zones.bowlDist > src.radius + 0.2) {
        if (input.isDown("KeyE") && zones.nearBowl) src = zones.nearBowl;
        else src = null;
      }
      if (src && Math.abs(this.pos.y - src.surfaceY) < 3.4) {
        const rate = CFG.DRINK_RATE * (input.isDown("KeyE") ? 1.25 : 1);
        this.soup = Math.min(CFG.SOUP_MAX, this.soup + rate * dt);
        this.stats.drinks += rate * dt;
        this.drinking = true;
        this.temp = Math.min(1, this.temp + 1.6 * dt); // 喝热汤快速化冰回暖
        this.drinkTargetPos.set(src.x, src.surfaceY, src.z);
        this.faceYawAngle = Math.atan2(src.x - this.pos.x, src.z - this.pos.z);
        this.updateSkinGeometry();
        if (this.rand() < 0.85) {
          this.effects.spawnDrinkStream(src.x + (this.rand() - 0.5) * 1.6, src.surfaceY + 0.15, src.z + (this.rand() - 0.5) * 1.6, this.pos.x, this.pos.y, this.pos.z);
        }
        this.squashVel += Math.sin(this.simTime * 18) * 2.2; // 肚皮吸汤一鼓一鼓
      }
    }

    if (this.inRiver) this.setSoup(Math.min(CFG.SOUP_MAX, this.soup + CFG.SOUP_SOAK_RATE * dt));

    // 下坐键：空中右键 / Shift
    const airSlamKey = input.mouseIsDown(2) || input.isDown("ShiftLeft") || input.isDown("ShiftRight");
    const groundRollKey = input.isDown("KeyC") || input.isDown("ControlLeft");
    this.rolling = moveGrounded && groundRollKey && !this.slamming;

    if (moveGrounded || this.inRiver) {
      this.slamming = false;
      if (this.jumpBuffer > 0 && this.coyote > 0 && this.burstTimer <= 0) {
        this.jumpBuffer = 0;
        this.coyote = 0;
        this.vel.y = CFG.JUMP_VEL * this.jumpJuiceMult() * (this.temp < -0.6 ? 0.88 : 1.0);
        moveGrounded = false;
        this.jumpCutAvailable = true;
        this.lastJumpAt = this.simTime;
        this.squashSpring = -0.3;
        this.squashVel = 18; // 起跳拉伸
        this.sfx.sfx("jump");
        this.effects.burstParticles(this.pos.x, this.pos.y - this.radius + 0.1, this.pos.z, 7, 3.5, [0xfff6e8, 0xf3e3cb], 0.3);
      }
    } else if (airSlamKey && !this.slamming && this.slamCooldown <= 0 && this.vel.y < 10.5 && this.burstTimer <= 0) {
      // 进入下坐：锁掉大部分水平速度 → 指哪砸哪
      this.slamming = true;
      this.vel.x *= CFG.SLAM_HORIZ_KEEP;
      this.vel.z *= CFG.SLAM_HORIZ_KEEP;
      this.vel.y = Math.min(this.vel.y, -12);
      this.sfx.sfx("slam");
      this.squashSpring = -0.5;
      this.squashVel = -8;
    }

    // Q 原地液压自弹（保留彩蛋键，不放进教学）
    if (input.consumeAction("KeyQ") && moveGrounded && this.soup >= 8 && this.burstTimer <= 0) {
      this.loseSoup(7, 0, 0, 2);
      this.vel.y = 15.5;
      moveGrounded = false;
      this.jumpCutAvailable = false;
      this.squashVel = 20;
      this.sfx.sfx("boing", 1);
    }

    // 失控喷射（被动）与主动呲汤
    if (this.burstTimer > 0) {
      this.burstTimer = Math.max(0, this.burstTimer - dt);
      const cost = Math.min(Math.max(0, this.soup - 14), 16 * dt);
      this.soup -= cost;
      this.updateSkinGeometry();
      this.vel.x += this.burstPushX * CFG.BURST_THRUST * dt;
      this.vel.z += this.burstPushZ * CFG.BURST_THRUST * dt;
      this.vel.y = Math.max(this.vel.y, 6.5);
      this.spawnSprayStream(-this.burstPushX, -0.1, -this.burstPushZ);
      this.spraying = true;
    } else this.spraying = false;

    if (!this.spraying && input.mouseIsDown(0) && this.soup > 0.3) {
      this.spraying = true;
      if (!this.prevSpraying) { this.sprayStartY = this.pos.y; this.lastSprayLiftGain = 0; }
      this.stats.sprayTime += dt;
      const cost = Math.min(this.soup, CFG.SPRAY_COST * dt);
      this.soup -= cost;
      this.stats.soupLost += cost;
      this.slamming = false;
      this.updateSkinGeometry();

      if (this.flightAssist) {
        // 竹蒸笼背包尾喷（第 2 关专属）：小包子面朝飞行方向，背包喷口往身后下方喷金蒸汽，反作用力往前推！
        const il = Math.hypot(inDirX, inDirZ);
        const fx = il > 0.1 ? inDirX / il : fwdX;
        const fz = il > 0.1 ? inDirZ / il : fwdZ;
        this.faceYawAngle = Math.atan2(fx, fz);
        // 镜头默认俯角 0.32 对应平飞微升；抬头爬升、低头俯冲；同时按住 Space 强拉升
        const pitchOffset = aimDir.y + 0.3146; // 纯球坐标下 camPitch=0.32 时 aimDir.y = -sin(0.32) = -0.3146 → pitchOffset=0 平飞微升 +2.4m/s
        const targetVy = clamp(pitchOffset * 42 + (spaceHeld ? 9.5 : 2.4), -18, 18.5);
        this.vel.y += clamp(targetVy - this.vel.y, -48 * dt, 48 * dt);
        // 水平节流巡航：沿目标水平方向收敛到 22.5m/s，允许侧风产生可感的侧漂
        const vAlongH = this.vel.x * fx + this.vel.z * fz;
        const throttleH = clamp(1 - vAlongH / 22.5, -0.5, 1);
        const accF = 82 * throttleH;
        this.vel.x += fx * accF * dt;
        this.vel.z += fz * accF * dt;
        const perpX = -fz, perpZ = fx;
        const latV = this.vel.x * perpX + this.vel.z * perpZ;
        this.vel.x -= perpX * latV * Math.min(1, dt * 1.4);
        this.vel.z -= perpZ * latV * Math.min(1, dt * 1.4);
        const jd = -clamp(0.32 + pitchOffset * 0.65, 0.1, 0.85);
        this.visualJetDir.set(-fx, jd, -fz).normalize();
        this.lastSprayYaw = Math.atan2(-fx, -fz);
        if (Math.abs(this.vel.y) > 1.2 || !this.grounded) { moveGrounded = false; this.coyote = 0; }
        this.spawnSprayStream(this.visualJetDir.x, this.visualJetDir.y, this.visualJetDir.z);
      } else {
      const pressure = 0.88 + 0.2 * (this.soup / CFG.SOUP_MAX);
      const dirLen = Math.hypot(aimDir.x, aimDir.y, aimDir.z) || 1;
      const ax = aimDir.x / dirLen, ay = aimDir.y / dirLen, az = aimDir.z / dirLen;
      // 反推方向 push = -aim
      const px = -ax, py = -ay, pz = -az;
      const vAlong = this.vel.x * px + this.vel.y * py + this.vel.z * pz;
      // 推力节流阀：沿推方向速度越接近上限推力越小 → 稳定匀速推进
      const throttle = clamp(1 - vAlong / CFG.SPRAY_MAX_UP_VEL, 0, 1);
      const acc = CFG.SPRAY_THRUST * pressure * throttle;
      this.vel.x += px * acc * dt;
      this.vel.y += py * acc * dt;
      this.vel.z += pz * acc * dt;
      // 喷射中仍叠加少量上升/下落重力（在下方统一重力段处理）
      const hsNow = Math.hypot(this.vel.x, this.vel.z);
      const maxSprayHs = CFG.SPRAY_MAX_HSPEED;
      if (hsNow > maxSprayHs) {
        this.vel.x = (this.vel.x / hsNow) * maxSprayHs;
        this.vel.z = (this.vel.z / hsNow) * maxSprayHs;
      }
      this.vel.y = clamp(this.vel.y, -20, CFG.SPRAY_MAX_UP_VEL);
      this.slamming = false;
      this.lastSprayYaw = Math.atan2(-px, -pz);
      this.lastSprayYaw = Math.atan2(ax, az);
      if (py > 0.2) { moveGrounded = false; this.coyote = 0; }
      this.visualJetDir.set(ax, clamp(ay * 0.5, -0.75, 0.95), az).normalize();
      this.spawnSprayStream(this.visualJetDir.x, this.visualJetDir.y, this.visualJetDir.z);
      }
    }
    if (this.spraying) this.lastSprayLiftGain = Math.max(this.lastSprayLiftGain, this.pos.y - this.sprayStartY);
    this.prevSpraying = this.spraying;

    // 滑地值（在水平控制前计算，当前帧生效）
    const slickInfo = this.effects.querySlick(this.pos.x, this.groundY, this.pos.z);
    const onSlideTagPre = moveGrounded && this.groundTag === "soupSlide";
    const onSlick = moveGrounded && (slickInfo.slick > 0 || this.groundKind === "ice" || onSlideTagPre || this.groundTag === "soupCarpet");
    this.slickAmount = onSlick ? Math.max(0.85, slickInfo.slick) : 0;

    // 水平速度控制（加速度与减速度分离；滑面保持动量加速溜冰不往回拉速）
    if (this.boostTimer > 0) {
      this.boostTimer = Math.max(0, this.boostTimer - dt);
      // 加速环冲刺期间保持直线冲刺动量（保留玩家轻微方向微调）
      this.vel.x = this.boostDirX * this.boostSpeed + inDirX * 1.5;
      this.vel.z = this.boostDirZ * this.boostSpeed + inDirZ * 1.5;
    } else if (this.burstTimer <= 0) {
      if (this.inRiver) {
        const k = 1 - Math.exp(-6 * dt);
        this.vel.x = lerp(this.vel.x, inDirX * CFG.SOUP_SWIM_SPEED, k);
        this.vel.z = lerp(this.vel.z, inDirZ * CFG.SOUP_SWIM_SPEED, k);
      } else if (this.slamming && !moveGrounded) {
        // 下坐期间只允许极轻微空中微调 → 落点精准
        const k = Math.min(1, 14 * dt);
        this.vel.x = lerp(this.vel.x, inDirX * CFG.SLAM_AIR_SPEED, k);
        this.vel.z = lerp(this.vel.z, inDirZ * CFG.SLAM_AIR_SPEED, k);
      } else if (moveGrounded) {
        const onSlideTag = this.groundTag === "soupSlide";
        const slickSurf = this.slickAmount > 0 || onSlideTag || this.groundTag === "soupCarpet";
        const maxSp = onSlideTag ? CFG.SLIDE_MAX_SPEED : this.rolling ? CFG.ROLL_SPEED : slickSurf ? CFG.SLICK_MAX_SPEED : CFG.BASE_SPEED;
        if (slickSurf) {
          if (this.spraying && !hasInput && !onSlideTag) {
            this.vel.x *= Math.exp(-3 * dt);
            this.vel.z *= Math.exp(-3 * dt);
          } else if (hasInput) {
            const inLen = Math.hypot(inDirX, inDirZ) || 1;
            const nx = inDirX / inLen, nz = inDirZ / inLen;
            const vAlong = this.vel.x * nx + this.vel.z * nz;
            const push = vAlong < maxSp ? (onSlideTag ? CFG.SLICK_ACCEL + 18 : CFG.SLICK_ACCEL) : 0;
            this.vel.x += nx * push * dt;
            this.vel.z += nz * push * dt;
            // 侧向纠偏（溜冰微转向，不卡死）
            const pxN = -nz, pzN = nx;
            const latV = this.vel.x * pxN + this.vel.z * pzN;
            const latFix = Math.sign(latV) * Math.min(Math.abs(latV), 22 * dt);
            this.vel.x -= pxN * latFix;
            this.vel.z -= pzN * latFix;
          } else if (onSlideTag && this.slopeZ > 0.05) {
            // 热汤下坡滑道：松开方向键也顺坡加速滑下
            const sp = Math.hypot(this.vel.x, this.vel.z);
            const nx = sp > 0.1 ? this.vel.x / sp : 0, nz = sp > 0.1 ? this.vel.z / sp : -1;
            this.vel.x += nx * 24 * dt;
            this.vel.z += nz * 24 * dt;
          } else {
            const sp = Math.hypot(this.vel.x, this.vel.z);
            const decel = onSlideTag ? 4 : CFG.SLICK_DECEL;
            const drop = Math.min(sp, decel * dt);
            if (sp > 1e-4) { this.vel.x -= (this.vel.x / sp) * drop; this.vel.z -= (this.vel.z / sp) * drop; }
          }
          const hsMax = Math.hypot(this.vel.x, this.vel.z);
          const hardCap = onSlideTag ? 30 : 32;
          if (hsMax > hardCap) { this.vel.x *= hardCap / hsMax; this.vel.z *= hardCap / hsMax; }
        } else {
          const targetVx = inDirX * maxSp, targetVz = inDirZ * maxSp;
          if (this.spraying && !hasInput) {
            this.vel.x *= Math.exp(-6 * dt);
            this.vel.z *= Math.exp(-6 * dt);
          } else if (hasInput) {
            const dot = this.vel.x * targetVx + this.vel.z * targetVz;
            const acc = dot < 0 ? CFG.GROUND_ACCEL * CFG.TURN_ACCEL_MULT : CFG.GROUND_ACCEL;
            this.vel.x += clamp(targetVx - this.vel.x, -acc * dt, acc * dt);
            this.vel.z += clamp(targetVz - this.vel.z, -acc * dt, acc * dt);
          } else {
            const sp = Math.hypot(this.vel.x, this.vel.z);
            const drop = Math.min(sp, CFG.GROUND_DECEL * dt);
            if (sp > 1e-4) { this.vel.x -= (this.vel.x / sp) * drop; this.vel.z -= (this.vel.z / sp) * drop; }
          }
        }
      } else {
        // 横风区域风力（空中受风偏吹）
        if (zones.windX !== 0 || zones.windZ !== 0) {
          this.vel.x += zones.windX * dt;
          this.vel.z += zones.windZ * dt;
        }
        // 空中操控（蒸汽风洞里限速轻盈飘移，防止新手一按方向就飞出风柱）
        const inGeyser = zones.steamLift > 0 && !this.slamming && !this.spraying;
        const maxAirSp = inGeyser ? 5.2 : this.spraying ? (this.flightAssist ? 25 : CFG.SPRAY_MAX_HSPEED) : (this.flightAssist ? 23 : CFG.AIR_MAX_FREE_SPEED);
        const targetVx = inDirX * maxAirSp, targetVz = inDirZ * maxAirSp;
        const hs = Math.hypot(this.vel.x, this.vel.z);
        if (this.flightAssist && !this.spraying && this.boostTimer <= 0) {
          // 远喷滑翔关专属空中操控：沿输入方向推拉速度，横向风漂保留并由轻微风阻衰减 → 横风真实吹偏，A/D 可修正
          if (hasInput) {
            const along = this.vel.x * inDirX + this.vel.z * inDirZ;
            const latX = this.vel.x - along * inDirX, latZ = this.vel.z - along * inDirZ;
            const latDamp = Math.min(1, dt * (spaceHeld ? 0.9 : 1.8));
            const newAlong = along + clamp(maxAirSp - along, -CFG.AIR_ACCEL * dt, CFG.AIR_ACCEL * dt);
            this.vel.x = inDirX * newAlong + latX * (1 - latDamp);
            this.vel.z = inDirZ * newAlong + latZ * (1 - latDamp);
          }
        } else if (hasInput && !(this.flightAssist && this.spraying)) {
          const curAlign = hs > 0.01 ? (this.vel.x * inDirX + this.vel.z * inDirZ) / hs : 0;
          if (hs < maxAirSp || curAlign < 0.45 || inGeyser) {
            const acc = inGeyser ? 20 : CFG.AIR_ACCEL;
            this.vel.x += clamp(targetVx - this.vel.x, -acc * dt, acc * dt);
            this.vel.z += clamp(targetVz - this.vel.z, -acc * dt, acc * dt);
          }
        }
        const capSp = inGeyser ? maxAirSp : CFG.AIR_MAX_FREE_SPEED;
        if (!this.spraying && hs > capSp) {
          const decayRate = inGeyser ? 14 : this.flightAssist ? (spaceHeld ? 0.85 : 1.9) : 5.5; // 远喷滑翔关保持惯性长距离飞行
          const k = Math.max(capSp, hs - decayRate * dt) / hs;
          this.vel.x *= k; this.vel.z *= k;
        }
      }
    }

    // 蒸汽风洞水平风阻兜底：无论地面还是空中，一进入上升蒸气流水平速度迅速收敛，绝不冲出风柱
    if (zones.steamLift > 0 && !this.slamming && !this.spraying) {
      const k = Math.exp(-6.5 * dt);
      this.vel.x *= k; this.vel.z *= k;
      const hsS = Math.hypot(this.vel.x, this.vel.z);
      const capS = 4.8;
      if (hsS > capS) { this.vel.x *= capS / hsS; this.vel.z *= capS / hsS; }
    }

    // 竖直重力（代码单一积分！喷射时减小等效重力形成可控爬升/悬浮）
    if (this.inRiver) {
      const river = this.level.soupRiver;
      const targetY = river.surfaceY + this.radius * 0.35;
      let hopAssist = this.vel.y > 6.0 || this.jumpBuffer > 0; // 刚按跳跃键想跳出水面
      // 前方有竹排或岸壁挡住去路且玩家在往前游 → 自动给上跃力爬上竹排/岸沿
      if (!hopAssist && hasInput) {
        const il = Math.hypot(inDirX, inDirZ) || 1;
        const dxN = inDirX / il, dzN = inDirZ / il;
        const sray = new RAPIER.Ray({ x: this.pos.x, y: this.pos.y + 0.1, z: this.pos.z }, { x: dxN, y: 0, z: dzN });
        const sh = this.world.castRay(sray, this.radius + 0.85, true, undefined, undefined, undefined, this.body);
        if (sh) {
          // 障碍物顶面高出水面（竹排/岸沿而非水池底），给一个爬越推力
          const topRay = new RAPIER.Ray({ x: this.pos.x + dxN * (this.radius + 0.5), y: this.pos.y + 2.6, z: this.pos.z + dzN * (this.radius + 0.5) }, { x: 0, y: -1, z: 0 });
          const th = this.world.castRay(topRay, 3.5, true, undefined, undefined, undefined, this.body);
          if (th) {
            const topYHit = this.pos.y + 2.6 - th.timeOfImpact;
            if (topYHit > river.surfaceY - 0.2) hopAssist = true;
          }
        }
      }
      if (hopAssist) {
        this.jumpBuffer = 0;
        this.vel.y = Math.max(this.vel.y, 11.6);
        this.vel.y -= 32 * dt;
        this.vel.y = Math.max(6.0, this.vel.y);
      } else {
        this.vel.y = lerp(this.vel.y, clamp((targetY - this.pos.y) * 10, -4, 6), 1 - Math.exp(-9 * dt));
        // 靠近两岸自动托上岸（北岸 minZ、南岸 maxZ）
        if (this.pos.z < river.minZ + 2.4 && (inDirZ < -0.1 || this.pos.z < river.minZ + 1.2)) this.vel.y = Math.max(this.vel.y, 11.5);
        else if (this.pos.z > river.maxZ - 2.0 && inDirZ > 0.1) this.vel.y = Math.max(this.vel.y, 10.5);
      }
    } else if (this.boostTimer > 0) {
      this.vel.y = this.boostDirY * this.boostSpeed + 2.2;
    } else if (this.slamming && !moveGrounded) {
      this.vel.y = Math.max(CFG.SLAM_VEL, this.vel.y - 190 * dt);
    } else if (zones.steamLift > 0) {
      // 蒸汽托举风洞：不施加重力，保持上方设定的匀速上升（玩家 WASD 仍可自由横向飘移）
      this.vel.y = Math.max(this.vel.y, 2.5);
    } else if (this.spraying && !moveGrounded && !this.flightAssist) {
      // 喷射时受较轻重力 → 持续向下喷就能匀速悬停/上升，松手自然落回（第 2 关尾喷速度已闭环控制不重复加重力）
      this.vel.y -= CFG.G_RISE * 0.46 * dt;
      this.vel.y = Math.min(this.vel.y, CFG.SPRAY_MAX_UP_VEL);
    } else if (!moveGrounded) {
      let g = this.vel.y >= 0 ? CFG.G_RISE : CFG.G_FALL;
      if (this.flightAssist && this.vel.y < 0 && spaceHeld) {
        g = CFG.G_FALL * 0.28; // 张开饺子皮披风滑翔：纯空气动力学缓降不耗汤
        this.vel.y = Math.max(this.vel.y, -6.2);
      }
      if (spaceHeld && Math.abs(this.vel.y) < CFG.APEX_VEL_WINDOW && !this.slamming) g *= CFG.APEX_GRAV_MULT;
      this.vel.y = Math.max(-CFG.MAX_FALL_SPEED, this.vel.y - g * dt);
    } else if (moveGrounded && !this.spraying) {
      if (this.groundTag === "soupSlide") this.vel.y = this.vel.z * (this.groundMeta?.slopeDydz ?? this.slopeZ); // 坡面切向竖直速度（上翘唇给正 vy）
      else this.vel.y = -1.4;
    }

    this.strain = Math.max(Math.max(0, (this.soup - 84) * 1.1), this.strain - 26 * dt);
    if (this.combo > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 0;
    }

    this.preStepVy = this.vel.y;
    this.expectedSlideHs = Math.hypot(this.vel.x, this.vel.z);
    this.body.setLinvel({ x: this.vel.x, y: this.vel.y, z: this.vel.z }, true);

    this.checkCandyBreak();

    if (this.pos.y < -4.2) {
      this.stats.falls++;
      this.respawnAt(this.checkpoint.x, this.checkpoint.y, this.checkpoint.z);
      this.sfx.sfx("splat");
    }

    this.sfx.setLoops(this.spraying ? 1 : 0, this.drinking ? 1 : 0, zones.steamRate * 0.75);
    this.sfx.setIntensity(moveGrounded ? Math.min(1, Math.hypot(this.vel.x, this.vel.z) / 14) : 0.3);

    this.effects.update(dt, this.pos.x, this.pos.y, this.pos.z);
    this.syncVisual(dt);
  }
  lastInDirX = 0;
  lastInDirZ = 0;
  lastInMag = 0;
  private lastSprayYaw: number | null = null;

  capturePreStepVel(): void {
    this.preStepVy = this.body.linvel().y;
  }

  postPhysicsStep(dt: number): void {
    const t = this.body.translation();
    const lv = this.body.linvel();
    this.pos.set(t.x, t.y, t.z);
    this.vel.set(lv.x, lv.y, lv.z);

    const r = this.radius;
    const gp = this.probeGround(this.pos, r, 0.16);
    const prevG = this.prevStepGrounded;
    const onSlideSlope = this.groundTag === "soupSlide";
    const pdProbe = gp.collider ? this.level.getPlatformDelta(gp.collider.handle) : undefined;
    const riseAllow = pdProbe && pdProbe.dy > 0 ? 10 : 0;
    let groundedNow = !this.inRiver && gp.collider !== null && gp.dist <= r + 0.11 && (lv.y <= 2.2 + riseAllow || (onSlideSlope && lv.y <= 15));

    if (gp.collider) {
      this.groundY = this.pos.y - gp.dist;
      const meta = this.level.getMeta(gp.collider.handle);
      if (meta) { this.groundKind = meta.kind; this.groundTag = meta.tag ?? ""; this.groundMeta = meta; }
      else { this.groundTag = ""; this.groundMeta = null; }
    } else {
      this.groundMeta = null;
    }
    this.slopeZ = this.groundMeta?.slopeDydz ?? 0;

    let launchedFromContact = false;
    if (groundedNow && gp.collider && this.bounceCooldown <= 0) {
      const meta = this.level.getMeta(gp.collider.handle);
      const kind = meta?.kind ?? this.groundKind;
      const justLanded = !prevG;
      if (kind === "jelly" && meta?.jellyId !== undefined && (justLanded || lv.y <= 1.2)) {
        // 落到果冻或刚站上果冻都会弹起（弹簧玩具清晰反馈）
        this.doJellyBounce(this.level.jellies[meta.jellyId], this.slamming);
        this.bounceCooldown = 0.18;
        groundedNow = false;
        launchedFromContact = true;
      } else if (justLanded && this.slamming) {
        this.doHardSlam();
        this.bounceCooldown = 0.2;
        groundedNow = false;
        launchedFromContact = true;
      } else if (justLanded) {
        const impact = Math.max(0, -this.preStepVy);
        if (impact > 3.5) {
          this.squashSpring = 0;
          this.squashVel = -clamp(impact * 0.7, 3, 12);
          this.triggerLandSquash(clamp(0.28 + impact * 0.01, 0.3, 0.5), false);
          this.sfx.sfx("land");
          if (impact > 14) {
            this.effects.spawnShockRing(this.pos.x, this.groundY, this.pos.z, 0xffe6bd, clamp(impact * 0.16, 1.5, 4), 0.36);
            this.effects.burstParticles(this.pos.x, this.groundY + 0.08, this.pos.z, Math.round(clamp(impact, 5, 14)), 3.5, [0xfff6e6, 0xf2e2c8], 0.25);
          }
          this.shake = Math.max(this.shake, clamp(impact * 0.008, 0, 0.14));
          if (kind !== "jelly" && impact > 23 && this.soup > 88 && this.temp > 0.5 && this.burstTimer <= 0) {
            this.loseSoup(8, 0, 1, 8);
            this.triggerBurst(0.2, 1);
          }
        }
        this.slamming = false;
      }
    }

    if (this.slamming && (groundedNow || this.vel.y > 4) && !launchedFromContact && gp.collider === null) {
      // 下坐过程中走出平台边缘保持下坐
    }

    this.grounded = launchedFromContact ? false : groundedNow;
    if (this.grounded) {
      this.slamming = false;
      this.jumpCutAvailable = true;
    } else if (launchedFromContact) {
      this.jumpCutAvailable = false;
    }
    // 滑道场凹角动量保持：补偿下坡冲上唇折角被接触解算吃掉的水平速度，保持切线平顺飞出
    if (this.grounded && this.groundTag === "soupSlide" && this.groundMeta?.slopeDydz !== undefined && !launchedFromContact) {
      const lv2 = this.body.linvel();
      const hsNow = Math.hypot(lv2.x, lv2.z);
      if (this.expectedSlideHs > 4 && hsNow < this.expectedSlideHs * 0.96) {
        const scale = this.expectedSlideHs / Math.max(0.1, hsNow);
        const capped = Math.min(scale, 1.6);
        const nx = hsNow > 0.05 ? lv2.x * capped : 0;
        const nz = hsNow > 0.05 ? lv2.z * capped : -this.expectedSlideHs;
        const nhs = Math.hypot(nx, nz);
        const fx = nhs > 0 ? nx / nhs : 0, fz = nhs > 0 ? nz / nhs : -1;
        const outHs = this.expectedSlideHs;
        const outVy = fz * outHs * this.groundMeta.slopeDydz;
        this.body.setLinvel({ x: fx * outHs, y: outVy, z: fz * outHs }, true);
        this.vel.set(fx * outHs, outVy, fz * outHs);
      }
    }

    this.prevStepGrounded = this.grounded;

    // 运动平台水平携带：站在移动竹排/蒸笼盖上，本步随平台平移（世界位移 = 自身位移 + 平台位移）
    if (this.grounded && gp.collider) {
      const pd = this.level.getPlatformDelta(gp.collider.handle);
      if (pd && (Math.abs(pd.dx) > 1e-5 || Math.abs(pd.dy) > 1e-5 || Math.abs(pd.dz) > 1e-5) && Math.abs(pd.dx) < 1.2 && Math.abs(pd.dy) < 1.2 && Math.abs(pd.dz) < 1.2) {
        const cur = this.body.translation();
        this.body.setTranslation({ x: cur.x + pd.dx, y: cur.y + pd.dy, z: cur.z + pd.dz }, true);
        this.pos.x += pd.dx; this.pos.y += pd.dy; this.pos.z += pd.dz;
        this.groundY += pd.dy;
      }
    }
    this.vel.set(this.body.linvel().x, this.body.linvel().y, this.body.linvel().z);
    void dt;
  }

  private measureSlopeZ(): number {
    const rayA = new RAPIER.Ray({ x: this.pos.x, y: this.pos.y + 0.45, z: this.pos.z + 0.7 }, { x: 0, y: -1, z: 0 });
    const rayB = new RAPIER.Ray({ x: this.pos.x, y: this.pos.y + 0.45, z: this.pos.z - 0.7 }, { x: 0, y: -1, z: 0 });
    const hA = this.world.castRay(rayA, 3.2, true, undefined, undefined, undefined, this.body);
    const hB = this.world.castRay(rayB, 3.2, true, undefined, undefined, undefined, this.body);
    if (!hA || !hB) return 0;
    const yA = this.pos.y + 0.45 - hA.timeOfImpact;
    const yB = this.pos.y + 0.45 - hB.timeOfImpact;
    return (yA - yB) / 1.4;
  }

  private doJellyBounce(j: Jelly, isSlam: boolean): void {
    const isGold = (j as Jelly & { isGold?: boolean }).isGold === true || j.colorHex === 0xffb92e;
    const isSuper = (j as Jelly & { superBounce?: boolean }).superBounce === true;
    // 第 3 关专属「蒸透金冻」：金冻皮被蒸汽彻底蒸透后弹力大增（饱汤时 vy 恒 26，与常温 22.5 拉开干净高度门槛；第 1、2 关原公式不变）
    const ch3SteamGold = isGold && !isSuper && this.level.chapterId === 3 && this.temp > 0.45;
    let baseVy = ch3SteamGold ? 26.0 : isSuper ? (isSlam ? 33.5 : 24.5) : isGold ? (isSlam ? CFG.BOUNCE_SLAM_VY + 0.8 : CFG.BOUNCE_GOLD_VY) : (isSlam ? CFG.BOUNCE_SLAM_VY : CFG.BOUNCE_NORMAL_VY);
    const tempMult = ch3SteamGold ? 1 : this.temp > 0.45 ? CFG.STEAMED_BOUNCE_MULT : this.temp < -0.5 ? CFG.FROZEN_BOUNCE_MULT : 1;
    const soupBonus = (this.soup - 50) * CFG.BOUNCE_SOUP_BONUS;
    const baseClamped = isSuper ? clamp(baseVy * (this.temp > 0.45 ? 1.05 : 1), 16, 36) : ch3SteamGold ? 26.0 : clamp((baseVy + soupBonus) * tempMult, CFG.BOUNCE_MIN_VY, CFG.BOUNCE_MAX_VY);
    // 汤量不足皮干弹性差（soup ≥55 时系数恰为 1，饱满区包络完全不变）
    // 甜区陡曲线：汤 ≥60 恒满力 1.0（原包络不变），低于 60 快速衰减，皮干明显弹不高
    const sRatio = clamp(this.soup / 60, 0, 1);
    const juiceMult = isSuper ? Math.max(0.86, this.soup >= 60 ? 1.0 : 0.86 + 0.14 * sRatio) : this.soup >= 60 ? 1.0 : 0.42 + 0.58 * Math.pow(sRatio, 1.5);
    const bounceVy = baseClamped * juiceMult;

    // 水平速度：原动量衰减保留 + 输入定向推 → 可预期、好瞄准、不滚雪球
    let hx: number, hz: number;
    if (this.lastInMag > 0.1) {
      const nx = this.lastInDirX / this.lastInMag, nz = this.lastInDirZ / this.lastInMag;
      hx = this.vel.x * CFG.BOUNCE_SPEED_KEEP + nx * CFG.BOUNCE_INPUT_PUSH;
      hz = this.vel.z * CFG.BOUNCE_SPEED_KEEP + nz * CFG.BOUNCE_INPUT_PUSH;
    } else {
      hx = this.vel.x * 0.38;
      hz = this.vel.z * 0.38;
    }
    // 极轻微向果冻中心的归中辅助（最多 1.2 m/s），防止落边角滑出
    hx += clamp((j.x - this.pos.x) * 0.35, -1.2, 1.2);
    hz += clamp((j.z - this.pos.z) * 0.35, -1.2, 1.2);
    const hs = Math.hypot(hx, hz);
    if (hs > CFG.BOUNCE_MAX_HSPEED) { hx = (hx / hs) * CFG.BOUNCE_MAX_HSPEED; hz = (hz / hs) * CFG.BOUNCE_MAX_HSPEED; }

    // 把球心抬到果冻顶面 + 半径之上一点点，避免下一帧卡在果冻碰撞体里二次触发
    const safeY = j.topY + this.radius + 0.12;
    if (this.pos.y < safeY) {
      this.body.setTranslation({ x: this.pos.x, y: safeY, z: this.pos.z }, true);
      this.pos.y = safeY;
    }

    this.body.setLinvel({ x: hx, y: bounceVy, z: hz }, true);
    this.vel.set(hx, bounceVy, hz);
    this.grounded = false;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.jumpCutAvailable = false;
    this.slamming = false;
    this.slamCooldown = 0.24;

    this.combo++;
    this.comboTimer = 3.2;
    this.stats.bounces++;
    this.stats.maxCombo = Math.max(this.stats.maxCombo, this.combo);
    this.lastBounceAt = this.simTime;
    this.lastBounceWasSlam = isSlam;
    this.lastBouncePeakVy = bounceVy;
    this.happyTimer = 0.7;

    this.level.compressJelly(j.id, isSlam ? 1.35 : 0.95);
    this.sfx.sfx("boing", this.combo);
    this.effects.burstParticles(this.pos.x, j.topY + 0.2, this.pos.z, 12, 7, [j.colorHex, 0xfff6d6, 0xffd166], 0.85);
    this.effects.spawnShockRing(this.pos.x, j.topY, this.pos.z, j.colorHex, isSlam ? 4.6 : 3.4, 0.42);
    // 果冻先压扁蓄力再拉长弹起曲线
    this.squashSpring = 0;
    this.squashVel = 10;
    this.triggerLandSquash(isSlam ? 0.52 : 0.4, true);
    this.shake = Math.max(this.shake, isSlam ? 0.2 : 0.12);
    this.events.onBounce?.(this.combo, bounceVy);
  }

  private doHardSlam(): void {
    this.slamming = false;
    this.slamCooldown = 0.36;
    this.loseSoup(CFG.HARD_SLAM_SOUP_LOSS, 0, 0, 0);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const speed = 5.5 + this.rand() * 3.5;
      this.effects.spawnDrop(
        this.pos.x + Math.cos(a) * this.radius * 0.5, this.groundY + 0.2, this.pos.z + Math.sin(a) * this.radius * 0.5,
        Math.cos(a) * speed, 2.2 + this.rand() * 2.5, Math.sin(a) * speed, 0, 1.3, true,
      );
    }
    this.effects.addPuddle(this.pos.x, this.groundY, this.pos.z, 1.35, "soup");
    this.effects.spawnShockRing(this.pos.x, this.groundY, this.pos.z, 0xffb347, 3.6, 0.42);
    this.effects.burstParticles(this.pos.x, this.groundY + 0.1, this.pos.z, 12, 5, [0xffc145, 0xffe29a], 0.4);

    this.body.setLinvel({ x: this.vel.x * 0.3, y: CFG.HARD_SLAM_POP_VY, z: this.vel.z * 0.3 }, true);
    this.vel.y = CFG.HARD_SLAM_POP_VY;
    this.sfx.sfx("pop");
    this.squashSpring = 0;
    this.squashVel = 12;
    this.triggerLandSquash(0.5, true);
    this.shake = Math.max(this.shake, 0.22);
  }

  private spawnSprayStream(ax: number, ay: number, az: number): void {
    // visualJetDir 是喷射出口方向（第 1、3 关从嘴往准星前方喷；第 2 关从背后蒸笼背包往身后下方喷）
    this.root.updateMatrixWorld(true);
    const mp = this.flightAssist
      ? this.packNozzleTip.getWorldPosition(this._jetOrigin)
      : this.mouthO.getWorldPosition(this._jetOrigin);
    this.effects.spawnSprayJet(mp.x, mp.y, mp.z, ax, ay, az);
  }

  private checkCandyBreak(): void {
    if (this.temp >= -0.6) return;
    for (const c of this.level.candyBlocks) {
      if (c.broken) continue;
      const cx = clamp(this.pos.x, c.x - c.hx, c.x + c.hx);
      const cy = clamp(this.pos.y, c.y - c.hy, c.y + c.hy);
      const cz = clamp(this.pos.z, c.z - c.hz, c.z + c.hz);
      if (Math.hypot(this.pos.x - cx, this.pos.y - cy, this.pos.z - cz) <= this.radius + 0.12) {
        this.level.breakCandyBlock(c);
        this.effects.burstParticles(c.x, c.y, c.z, 34, 11, [0xffc83d, 0xffe89a, 0xffffff, 0xff9d2e], 0.7);
        this.effects.spawnShockRing(c.x, cy - c.hy + 0.1, c.z, 0xffd25a, 4.2, 0.5);
        this.sfx.sfx("candy");
        this.body.setLinvel({ x: this.vel.x * 0.95, y: Math.max(this.vel.y, 1.5), z: this.vel.z * 1.1 }, true);
        this.shake = Math.max(this.shake, 0.2);
        this.events.onCandyBreak?.();
      }
    }
  }

  /** 触发落地/弹跳「先压扁→稍顿蓄力→回弹过冲→柔和回落」卡通曲线 */
  private triggerLandSquash(depth: number, isBounce: boolean): void {
    this.landSquashDepth = depth;
    this.landSquashDur = isBounce ? 0.28 : 0.38;
    this.landSquashT = 0;
  }

  /** 计算当前包络对 sy 的偏移与下坐/外八系数 */
  private evalLandSquash(dt: number): { syOff: number; dip: number; splay: number; fwdPitch: number } {
    if (this.landSquashT < 0) { this.landSquashSplay *= Math.exp(-12 * dt); return { syOff: 0, dip: 0, splay: this.landSquashSplay, fwdPitch: 0 }; }
    this.landSquashT += dt;
    const t = this.landSquashT, D = this.landSquashDepth;
    let syOff = 0, dipK = 0;
    const ss = (x: number) => { const c = clamp(x, 0, 1); return c * c * (3 - 2 * c); };
    if (t < 0.06) {
      const k = ss(t / 0.06); syOff = -D * k; dipK = k;
    } else if (t < 0.11) {
      syOff = -D; dipK = 1; // 底部短促一顿蓄力（卡肉感）
    } else if (t < 0.24) {
      const k = ss((t - 0.11) / 0.13);
      syOff = -D + (D + D * 0.55) * k; dipK = 1 - k; // 弹起过冲拉高到 1 + 0.55D
    } else if (t < this.landSquashDur) {
      const k = (t - 0.24) / Math.max(0.05, this.landSquashDur - 0.24);
      syOff = D * 0.55 * (0.5 + 0.5 * Math.cos(clamp(k, 0, 1) * Math.PI)); dipK = 0;
    } else {
      this.landSquashT = -1;
      return { syOff: 0, dip: 0, splay: 0, fwdPitch: 0 };
    }
    const targetSplay = clamp(dipK, 0, 1);
    this.landSquashSplay = targetSplay;
    return { syOff, dip: -dipK * D * 0.16, splay: targetSplay, fwdPitch: -dipK * 0.16 };
  }

  private syncVisual(dt: number): void {
    this.updateSkinGeometry();
    const r = this.radius;

    // 弹簧挤压拉伸（只作用 wrapperGroup，绕 y=0 脚底基点 → 绝不陷地）
    const acc = -230 * this.squashSpring - 14 * this.squashVel;
    this.squashVel += acc * dt;
    this.squashSpring = clamp(this.squashSpring + this.squashVel * dt, -1.8, 1.8);
    let sy = clamp(1 + this.squashSpring * 0.062, 0.5, 1.5);
    if (!this.grounded && !this.slamming && Math.abs(this.vel.y) > 3) {
      sy += clamp(Math.abs(this.vel.y) * 0.0045, 0, 0.13); // 空中轻微拉伸
    }
    const ls = this.evalLandSquash(dt);
    sy = clamp(sy + ls.syOff, 0.42, 1.58);
    const sxz = 1 / Math.sqrt(Math.max(0.3, sy));
    this.wrapperGroup.scale.set(sxz, sy, sxz);

    const hs = Math.hypot(this.vel.x, this.vel.z);
    const moving = this.grounded && hs > 0.7;
    let walkBob = 0;
    if (moving) {
      this.waddlePhase += hs * dt * 3.0;
      walkBob = Math.abs(Math.sin(this.waddlePhase)) * 0.032;
    }
    this.root.position.set(this.pos.x, this.pos.y - r + walkBob, this.pos.z);

    // 朝向：喝汤朝碗、喷汤朝喷口（水平为主）、平时朝移动方向
    if (this.drinking) {
      // faceYawAngle 已在喝汤逻辑里朝碗
    } else if (this.spraying && !this.flightAssist) {
      // 喷汤时嘴始终正对准星射流方向（原地慢喷也不会嘴朝别处乱喷）
      this.faceYawAngle = Math.atan2(this.visualJetDir.x, this.visualJetDir.z);
    } else if (this.spraying && this.flightAssist) {
      // 尾喷飞行时 faceYawAngle 已在推进段设为飞行朝向

    } else if (hs > 0.7) {
      this.faceYawAngle = Math.atan2(this.vel.x, this.vel.z);
    }
    let diff = this.faceYawAngle - this.modelYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.modelYaw += diff * (1 - Math.exp(-(this.spraying ? 32 : 15) * dt));
    this.root.rotation.y = this.modelYaw;

    // 前倾/侧倾/下坐姿态（弹簧平滑）
    const targetTiltX = this.slamming ? -0.78 : this.rolling && hs > 1 ? this.tiltGroup.rotation.x : clamp(-hs * 0.024, -0.28, 0.05);
    if (this.rolling && hs > 1 && !this.slamming) {
      this.tiltXVel = 0;
      this.tiltGroup.rotation.x += hs * 1.4 * dt;
    } else {
      const ta = -120 * (this.tiltGroup.rotation.x - (targetTiltX + ls.fwdPitch)) - 14 * this.tiltXVel;
      this.tiltXVel += ta * dt;
      this.tiltGroup.rotation.x += this.tiltXVel * dt;
    }
    this.tiltXSpring = this.tiltGroup.rotation.x;
    const leanZ = moving ? Math.sin(this.waddlePhase) * 0.11 : 0;
    this.tiltGroup.rotation.z = lerp(this.tiltGroup.rotation.z, leanZ, Math.min(1, dt * 12));

    // 上身支点与外皮底部抬升（小短腿从裙底露出，鞋底贴地；倾斜时补偿抬升保证下缘永不触地穿模）
    const legScale = r / 0.51;
    const skinBottomLift = 0.2 * legScale;
    const pivotBase = 0.48 * r;
    const curTiltX = this.tiltGroup.rotation.x;
    this.tiltGroup.position.y = pivotBase + Math.abs(Math.sin(curTiltX)) * r * 0.38;
    this.wrapperGroup.position.y = skinBottomLift - this.tiltGroup.position.y + ls.dip * r;

    // 小短腿位置与摆动（压扁时外八撇开更 Q 弹）
    const hipY = (0.27 - ls.splay * 0.05) * legScale;
    const hipX = (0.46 + ls.splay * 0.16) * r;
    this.legL.position.set(-hipX, hipY, 0.04 * r);
    this.legR.position.set(hipX, hipY, 0.04 * r);
    this.legL.scale.setScalar(legScale);
    this.legR.scale.setScalar(legScale);
    if (moving) {
      const swing = Math.sin(this.waddlePhase) * 0.72;
      this.legL.rotation.x = swing;
      this.legR.rotation.x = -swing;
      this.legL.position.y += Math.max(0, -Math.sin(this.waddlePhase)) * 0.045;
      this.legR.position.y += Math.max(0, Math.sin(this.waddlePhase)) * 0.045;
      this.stepTimer -= dt;
      if (this.stepTimer <= 0) { this.stepTimer = 0.2; this.sfx.sfx("step"); }
    } else {
      const targetLegX = this.grounded ? 0 : (this.slamming ? 0.5 : 0.32);
      this.legL.rotation.x = lerp(this.legL.rotation.x, targetLegX, Math.min(1, dt * 14));
      this.legR.rotation.x = lerp(this.legR.rotation.x, -targetLegX * 0.8, Math.min(1, dt * 14));
    }

    // 手臂动作（飞行高举 / 喝汤前捧 / 跑动对摆 / 站立微垂）
    const armS = (r / 0.51) * 0.95;
    this.armL.scale.setScalar(armS);
    this.armR.scale.setScalar(armS);
    if (this.drinking) {
      this.armL.rotation.set(-1.35, 0, -0.55);
      this.armR.rotation.set(-1.35, 0, 0.55);
    } else if (!this.grounded) {
      if (this.flightAssist && !this.spraying && !this.slamming && this.spaceHeldNow) {
        // 远喷滑翔：小翅膀平举张开滑翔
        this.armL.rotation.set(0.25, 0, -1.35);
        this.armR.rotation.set(0.25, 0, 1.35);
      } else {
      const upA = this.slamming ? -0.4 : -2.5;
      this.armL.rotation.set(upA, 0, this.slamming ? -0.2 : -0.35);
      this.armR.rotation.set(upA, 0, this.slamming ? 0.2 : 0.35);
      }
    } else if (moving) {
      const sw = Math.sin(this.waddlePhase) * 0.75;
      this.armL.rotation.set(-sw - 0.2, 0, -0.28);
      this.armR.rotation.set(sw - 0.2, 0, 0.28);
    } else {
      this.armL.rotation.set(-0.15 + Math.sin(this.simTime * 2.4) * 0.06, 0, -0.3);
      this.armR.rotation.set(-0.15 + Math.sin(this.simTime * 2.4 + 1) * 0.06, 0, 0.3);
    }

    // 眨眼 / 开心眯眼
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) { this.blinkLeft = 0.13; this.blinkTimer = 2.2 + this.rand() * 2.4; }
    if (this.blinkLeft > 0) this.blinkLeft -= dt;
    const squint = this.drinking || this.happyTimer > 0;
    const thirstyEye = !squint && this.blinkLeft <= 0 && this.soup < 32 ? 0.68 + 0.32 * clamp((this.soup - 10) / 22, 0, 1) : 1.0;
    const eyeYScale = this.blinkLeft > 0 ? 0.16 : squint ? 0.55 : thirstyEye;
    this.eyeLGroup.scale.set(1, eyeYScale, 1);
    this.eyeRGroup.scale.set(1, eyeYScale, 1);
    (this.blushL.material as THREE.MeshBasicMaterial).opacity = (this.drinking || this.temp > 0.3) ? 1 : 0.8;

    // 领结轻摆
    this.bowTie.rotation.z = (moving ? Math.sin(this.waddlePhase) * 0.12 : Math.sin(this.simTime * 2.2) * 0.05);

    // 第 2 关蒸笼背包与小披风：背包常显，按住 Space 滑翔时披风张开扑动
    this.flightPack.visible = this.flightAssist;
    const wantCape = this.flightAssist && !this.grounded && !this.spraying && !this.slamming && this.spaceHeldNow ? 1 : 0;
    this.glideOpen += (wantCape - this.glideOpen) * Math.min(1, dt * (wantCape ? 16 : 11));
    const flap = wantCape ? Math.sin(this.simTime * 19) * 0.12 : 0;
    for (const [holder, side] of [[this.capeL, -1], [this.capeR, 1]] as const) {
      const sc = 0.08 + 0.92 * this.glideOpen;
      holder.scale.set(sc, Math.max(0.15, 0.2 + 0.8 * this.glideOpen), sc);
      holder.rotation.y = side * (1 - this.glideOpen) * 1.1 + side * flap;
    }

    // 嘴型切换
    this.mouthSmile.visible = !this.spraying && !this.drinking && this.burstTimer <= 0;
    this.mouthO.visible = (this.spraying || this.burstTimer > 0 || this.steamRiding) && !this.drinking;
    this.mouthSlurp.visible = this.drinking;
    if (this.mouthO.visible) {
      const k = 1 + Math.sin(this.simTime * 28) * 0.12;
      this.mouthO.scale.set(k, k, 1);
    }

    // 皮肤温度与饱满色泽（皮薄透汤暖色 / 冻硬冰蓝 / 蒸软红扑扑）
    const targetColor = new THREE.Color(0xffe8c6);
    const fullness = this.soup / CFG.SOUP_MAX;
    targetColor.lerp(new THREE.Color(0xffd09a), fullness * 0.48);
    if (this.temp > 0.2) targetColor.lerp(new THREE.Color(0xffb98c), this.temp * 0.55);
    if (this.temp < -0.2) targetColor.lerp(new THREE.Color(0x9fe4ff), -this.temp * 0.85);
    const dryK = this.temp < -0.5 ? 0 : clamp((46 - this.soup) / 26, 0, 1); // 汤 <46 渐干，≤20 干面黄
    if (dryK > 0) targetColor.lerp(new THREE.Color(0xe4c88e), dryK * 0.72);
    this.skinMat.color.lerp(targetColor, Math.min(1, dt * 8));
    this.skinMat.roughness = this.temp < -0.5 ? 0.14 : 0.42 + dryK * 0.3;
    this.skinMat.clearcoat = 0.3 * (1 - dryK * 0.85);
    const iceA = clamp((-this.temp - 0.35) / 0.35, 0, 1);
    this.iceShell.visible = iceA > 0.01;
    (this.iceShell.material as THREE.MeshPhysicalMaterial).opacity = iceA * 0.46;
    this.knotMat.color.copy(this.skinMat.color);
    this.knotMat.roughness = this.skinMat.roughness;

    // 嘴尖渐变蒸汽内芯（纵向 alpha 渐变：根部亮金、前端透明融进浓雾；局部独立向量，射线防穿地）
    if (!this.sprayCore) {
      const gc = document.createElement("canvas");
      gc.width = 64; gc.height = 128;
      const gg = gc.getContext("2d")!;
      const gr = gg.createLinearGradient(0, 128, 0, 0);
      gr.addColorStop(0, "rgba(255,255,255,0.95)");
      gr.addColorStop(0.35, "rgba(255,255,255,0.8)");
      gr.addColorStop(0.75, "rgba(255,255,255,0.3)");
      gr.addColorStop(1, "rgba(255,255,255,0)");
      gg.fillStyle = gr; gg.fillRect(0, 0, 64, 128);
      const gtex = new THREE.CanvasTexture(gc);
      gtex.colorSpace = THREE.SRGBColorSpace;

      const outerGeo = new THREE.CylinderGeometry(0.30, 0.09, 1, 20, 1, true);
      outerGeo.translate(0, 0.5, 0);
      outerGeo.rotateX(Math.PI / 2);
      // UV v 在 CylinderGeometry 中从底(v=0 近端)到顶(v=1 远端) → 贴图顶端 y=0 对应 v=1 alpha=0 ✔
      const outerMat = new THREE.MeshBasicMaterial({ map: gtex, color: 0xffbe36, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      this.sprayCore = new THREE.Mesh(outerGeo, outerMat);
      this.sprayCore.visible = false;
      this.sprayCore.renderOrder = 6;

      const innerGeo = new THREE.CylinderGeometry(0.16, 0.045, 1, 14, 1, true);
      innerGeo.translate(0, 0.5, 0);
      innerGeo.rotateX(Math.PI / 2);
      const innerMat = new THREE.MeshBasicMaterial({ map: gtex, color: 0xffe89a, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const innerMesh = new THREE.Mesh(innerGeo, innerMat);
      innerMesh.renderOrder = 7;
      this.sprayCoreInner = innerMesh;
      this.sprayCore.add(innerMesh);
    }
    if (!this.sprayCoreAdded && this.root.parent) {
      this.root.parent.add(this.sprayCore);
      this.sprayCoreAdded = true;
    }
    if (this.sprayCore) {
      const showCore = this.spraying && !this.flightAssist && this.burstTimer <= 0;
      this.sprayCore.visible = showCore;
      if (showCore) {
        const dir = this._jetDir.copy(this.visualJetDir);
        const mp = this.mouthO.getWorldPosition(this._jetOrigin);
        const ox = mp.x + dir.x * 0.05, oy = mp.y + dir.y * 0.05, oz = mp.z + dir.z * 0.05;
        const maxCoreLen = 2.6;
        const cray = new RAPIER.Ray({ x: ox, y: oy, z: oz }, { x: dir.x, y: dir.y, z: dir.z });
        const chit = this.world.castRay(cray, maxCoreLen + 0.2, true, undefined, undefined, undefined, this.body);
        const coreLen = chit ? Math.max(0.15, Math.min(maxCoreLen, chit.timeOfImpact - 0.05)) : maxCoreLen;
        this.sprayCore.position.set(ox, oy, oz);
        this.sprayCore.quaternion.setFromUnitVectors(this._zAxis, dir);
        const puls = 1 + Math.sin(this.simTime * 65) * 0.07;
        this.sprayCore.scale.set(puls, puls, coreLen);
        if (this.sprayCoreInner) this.sprayCoreInner.scale.set(1, 1, 0.82);
      }
    }

    // 落点软阴影与空中落点圈（向下射线求真实地面，果冻上也准确）
    if (!this.shadowAttached && this.root.parent) {
      this.root.parent.add(this.shadowGroup);
      this.shadowAttached = true;
    }
    if (this.shadowAttached) {
      const sray = new RAPIER.Ray({ x: this.pos.x, y: this.pos.y, z: this.pos.z }, { x: 0, y: -1, z: 0 });
      const shit = this.world.castRay(sray, 55, true, undefined, undefined, undefined, this.body);
      if (shit) {
        const floorY = this.pos.y - shit.timeOfImpact;
        const hAbove = Math.max(0, this.pos.y - r - floorY);
        this.shadowGroup.visible = this.root.visible !== false;
        this.shadowGroup.position.set(this.pos.x, floorY + 0.035, this.pos.z);
        const s = r * 3.1 * clamp(1 - hAbove / 26, 0.42, 1);
        this.shadowBlob.scale.set(s, s, 1);
        this.shadowBlobMat.opacity = 0.9 * clamp(1 - hAbove / 24, 0.22, 1);
        const ringMesh = this.shadowGroup.children[1] as THREE.Mesh;
        const rs = r * 1.55;
        ringMesh.scale.set(rs, rs, 1);
        ringMesh.visible = hAbove > 0.85;
        this.landRingMat.opacity = 0.55 * clamp(hAbove / 3, 0, 1);
      } else {
        this.shadowGroup.visible = false;
      }
    }
  }

  dispose(): void {
    try { this.world.removeRigidBody(this.body); } catch { /* already freed */ }
    this.shadowGroup.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) (m.material as THREE.Material).dispose();
    });
    this.shadowGroup.removeFromParent();
    if (this.sprayCore) {
      this.sprayCore.removeFromParent();
      this.sprayCore.geometry.dispose();
      (this.sprayCore.material as THREE.Material).dispose();
    }
    this.root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        mats.forEach((mt) => {
          const std = mt as THREE.MeshStandardMaterial;
          if (std.map) std.map.dispose();
          mt.dispose();
        });
      }
    });
    this.root.removeFromParent();
  }
}
