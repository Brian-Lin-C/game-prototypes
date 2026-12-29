/**
 * level.ts — 《别蒸我！》微缩后厨关卡 v2（调研后重做：起承转合四段教学 + 图标/葱花圈零文字引导 + 精细建模与 1:1 碰撞）。
 *
 * 所有平台区间沿 Z 精确首尾相接，绝不共面重叠（消除闪面），不留意外缝隙；
 * 果冻/汤碗/瓶子/蒸笼/菜刀/滚筒的视觉外包围与 Rapier 碰撞体一一对应；
 * 机关击退仅由精确球形重叠接触触发并带冷却，绝不隔空弹人。
 */

import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-compat";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { SurfaceKind } from "./config";
import { CFG } from "./config";
import { mulberry32 } from "./utils";

export interface ColliderMeta {
  kind: SurfaceKind;
  jellyId?: number;
  tag?: string;
  slopeDydz?: number;
}

export interface Jelly {
  id: number;
  x: number; baseY: number; z: number;
  hx: number; hy: number; hz: number;
  topY: number;
  group: THREE.Group;
  body: THREE.Mesh;
  squash: number;
  squashVel: number;
  phase: number;
  colorHex: number;
  isGold?: boolean;
  superBounce?: boolean;
}

export interface SoupSource {
  x: number; y: number; z: number;
  radius: number;
  surfaceY: number;
  label: string;
  kind: "bowl" | "river";
}

export interface SteamVent {
  x: number; y: number; z: number;
  radius: number;
  topY: number;
  liftAccel: number;
  dry?: boolean;
  noLift?: boolean;
}

export interface Checkpoint {
  index: number;
  x: number; y: number; z: number;
  respawnX: number; respawnY: number; respawnZ: number;
  name: string;
  flagMat: THREE.MeshStandardMaterial;
  reached: boolean;
}

export interface LessonPromptInfo {
  grounded: boolean;
  soup: number;
  lastJumpAt: number;
  lastBounceAt: number;
  lastBounceWasSlam: boolean;
  lastSprayLiftGain: number;
  spraying: boolean;
  simTime: number;
  temp: number;
}

export interface ActiveLessonPrompt {
  keys: string[];
  label: string;
  mouseKind?: "left" | "right" | null;
  x: number; y: number; z: number;
}

interface CleaverRig {
  group: THREE.Group;
  body: RAPIER.RigidBody;
  warnMat: THREE.MeshBasicMaterial;
  z: number;
  phaseOffset: number;
  topY: number;
  curY: number;
}

interface RollerRig {
  group: THREE.Group;
  body: RAPIER.RigidBody;
  x: number; baseX: number; y: number; z: number;
  halfLen: number; radius: number;
  phase: number;
  sweepAmp: number;
  velX: number;
}

interface FloatTray {
  body: RAPIER.RigidBody;
  mesh: THREE.Object3D;
  x: number; baseZ: number; baseY: number; phase: number;
}

export type IconKind = "jump" | "drink" | "slam" | "spray" | "fatDoor" | "rhythm" | "bell" | "steam" | "ice" | "slide";

export interface CandyBlock {
  id: number;
  x: number; y: number; z: number;
  hx: number; hy: number; hz: number;
  broken: boolean;
  mesh: THREE.Mesh;
  body: RAPIER.RigidBody | null;
  collider: RAPIER.Collider | null;
}

interface GeyserRig {
  puffs?: THREE.Sprite[];
  vent: SteamVent;
  period: number;
  onTime: number;
  phaseOffset: number;
  cylOuter: THREE.Mesh;
  cylInner: THREE.Mesh;
  matOuter: THREE.MeshBasicMaterial;
  matInner: THREE.MeshBasicMaterial;
  holeGlow: THREE.Mesh;
  glowMat: THREE.Material;
  baseY: number;
  height: number;
  active: boolean;
  strength: number;
}

interface KinematicMover {
  body: RAPIER.RigidBody;
  colliders: RAPIER.Collider[];
  group: THREE.Object3D;
  lastPos: { x: number; y: number; z: number };
  evalPos: (t: number) => { x: number; y: number; z: number };
}

interface CoinItem { x: number; y: number; z: number; got: boolean; phase: number }

export class Level {
  readonly group = new THREE.Group();
  readonly metaMap = new Map<number, ColliderMeta>();
  readonly jellies: Jelly[] = [];
  readonly soupSources: SoupSource[] = [];
  readonly steamVents: SteamVent[] = [];
  readonly checkpoints: Checkpoint[] = [];
  readonly iceZones: Array<{ x: number; y: number; z: number; r: number; h: number }> = [];

  readonly soupRiver = { minX: 2.0, maxX: 26.0, minZ: -265.0, maxZ: -245.0, surfaceY: 11.2 };
  readonly goalPos = new THREE.Vector3(14.0, 18.4, -285.5);
  readonly goalBellPos = new THREE.Vector3(14.0, 21.4, -285.5);
  readonly startPos = new THREE.Vector3(0, 1.3, 5.6);
  readonly candyPos = new THREE.Vector3(14.0, 28.55, -137.5);

  eggSpots: Array<{ x: number; y: number; z: number; broken: boolean; mesh?: THREE.Mesh }> = [];
  candyBroken = false;
  coinsCollected = 0;
  totalCoins = 0;
  cameraPos: THREE.Vector3 | null = null;

  onChopSound?: (x: number, y: number, z: number) => void;
  onCollectCoin?: (x: number, y: number, z: number) => void;

  private world: RAPIER.World;
  private R: typeof RAPIER;
  private trays: FloatTray[] = [];
  private cleavers: CleaverRig[] = [];
  private rollers: RollerRig[] = [];
  private candyGlass!: THREE.Mesh;
  private candyBody: RAPIER.RigidBody | null = null;
  private candyCollider: RAPIER.Collider | null = null;
  private iconBadges: Array<{ obj: THREE.Object3D; baseY: number; phase: number }> = [];
  private sizeMatCache = new Map<string, THREE.Material>();
  private steamEmitters: Array<{ x: number; y: number; z: number; r: number }> = [];
  private steamPoints: THREE.Points | null = null;
  private steamMeta: Array<{ ex: number; ey: number; ez: number; r: number; seed: number }> = [];
  private hazardStripeTex!: THREE.CanvasTexture;
  private readonly _upAxis = new THREE.Vector3(0, 1, 0);
  private coins: CoinItem[] = [];
  private coinMesh!: THREE.InstancedMesh;
  private coinCoreMesh!: THREE.InstancedMesh;
  private time = 0;
  private lastCoinTime = -10;
  private eggJustBroke: { x: number; y: number; z: number } | null = null;
  private checkpointJustReached: Checkpoint | null = null;
  private coinsJustGot = 0;
  private lastChopIdx = new Array(3).fill(-1);
  private lessonDone = new Set<string>();
  private goalBellMesh!: THREE.Mesh;
  private goalRingMesh!: THREE.Mesh;
  private soupRiverMesh!: THREE.Mesh;
  readonly candyBlocks: CandyBlock[] = [];
  readonly geysers: GeyserRig[] = [];
  private movers: KinematicMover[] = [];
  private platDeltaMap = new Map<number, { dx: number; dy: number; dz: number }>();
  private chase = { active: false, done: false, z: -241.5, startZ: -241.5, speed: 4.5, triggerZ: -245.2, endZ: -266.0, group: null as THREE.Group | null, blobs: [] as THREE.Sprite[] };
  private chasePuffTex: THREE.CanvasTexture | null = null;
  private steamCaughtFlag = false;
  private fanBlades: THREE.Group | null = null;
  private candyShards: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3; life: number; active: boolean; floorY: number }> = [];
  private shardSeed = 12345;
  private lastPlayerZForChase = 5.6;
  private steamColTex!: THREE.CanvasTexture;

  // ================= 多关卡通用扩展字段 =================
  readonly chapterId: number;
  chapterName = "后厨大逃亡";
  startCamYaw = 0;
  goldTime: number = CFG.GOLD_TIME;
  silverTime: number = CFG.SILVER_TIME;
  flightAssist = false;
  startSoup?: number;
  goalRadius = 2.9;
  skyBackground?: number;
  readonly windZones: Array<{ x: number; z: number; hx: number; hz: number; y0: number; y1: number; ax: number; az: number }> = [];
  private windFanRotors: THREE.Group[] = [];
  private windStreaks: Array<{ mesh: THREE.Mesh; zoneIdx: number; ox: number; oz: number; offLatX: number; offLatZ: number; y: number; t: number; speed: number; seed: number }> = [];
  private cloudSeeds: Array<{ x: number; y: number; z: number; seed: number }> = [];
  private cloudPoints: THREE.Points | null = null;
  hasSoupRiver = false;
  readonly soupOrbs: Array<{ x: number; y: number; z: number; got: boolean }> = [];
  private soupOrbMesh: THREE.InstancedMesh | null = null;
  onCollectSoup?: (x: number, y: number, z: number, amount: number) => void;
  readonly boostRings: Array<{ x: number; y: number; z: number; r: number; nx: number; ny: number; nz: number; cooldown: number; group: THREE.Group; glowMat: THREE.MeshBasicMaterial }> = [];
  onBoostRing?: (x: number, y: number, z: number, dx: number, dy: number, dz: number) => void;
  private prevPlayerPos = new THREE.Vector3(0, 0, 0);

  private mats: Record<string, THREE.Material> = {};
  private _m4 = new THREE.Matrix4();
  private _q = new THREE.Quaternion();
  private _p = new THREE.Vector3();
  private _s = new THREE.Vector3();

  constructor(scene: THREE.Scene, R: typeof RAPIER, world: RAPIER.World, chapterId = 1) {
    this.R = R;
    this.world = world;
    this.chapterId = chapterId;
    this.buildMaterials();
    if (chapterId === 1) {
      this.hasSoupRiver = true;
      this.chapterName = "后厨大逃亡";
      this.goldTime = 85; this.silverTime = 125;
      this.skyBackground = 0xf6dfc0;
      this.buildKitchenShell();
      this.buildStage1Start();
      this.buildStage2JellySteamers();
      this.buildStage3SteamTower();
      this.buildStage4IceSlide();
      this.buildStage5SoupSlide();
      this.buildStage6RiverGoal();
      this.buildScenery();
    } else if (chapterId === 2) {
      this.buildChapter2();
    } else {
      this.buildChapter3();
    }
    this.initCandyShardPool();
    this.buildCoinsMeshes();
    this.layoutCoins();
    this.buildSoupOrbMesh();
    this.buildSteam();
    this.buildCloudSeaPoints();
    this.prevPlayerPos.copy(this.startPos);
    scene.add(this.group);
  }

  getMeta(handle: number): ColliderMeta | undefined {
    return this.metaMap.get(handle);
  }

  // ================= 材质与纹理 =================
  private canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, rx = 1, ry = 1, srgb = true): THREE.CanvasTexture {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    draw(c.getContext("2d")!, w, h);
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = 8;
    return t;
  }

  private buildMaterials(): void {
    const tileDraw = (bump: boolean) => (g: CanvasRenderingContext2D, w: number, h: number) => {
      g.fillStyle = bump ? "#777" : "#e8f4ee"; g.fillRect(0, 0, w, h);
      const cell = 64;
      for (let y = 0; y < h; y += cell) {
        for (let x = 0; x < w; x += cell) {
          const odd = ((x / cell + y / cell) % 2) === 0;
          g.fillStyle = bump ? "#c8c8c8" : (odd ? "#bfe6d2" : "#f2fbf5");
          g.fillRect(x + 3, y + 3, cell - 6, cell - 6);
          g.fillStyle = bump ? "#999" : "rgba(38,138,112,0.22)";
          g.beginPath(); g.arc(x + cell / 2, y + cell / 2, 13, 0, Math.PI * 2); g.fill();
        }
      }
    };
    const tileTex = this.canvasTex(256, 256, tileDraw(false), 12, 5);
    const tileBump = this.canvasTex(256, 256, tileDraw(true), 12, 5, false);

    const porcTex = this.canvasTex(512, 256, (g, w, h) => {
      g.fillStyle = "#f7fbff"; g.fillRect(0, 0, w, h);
      g.strokeStyle = "#1f4fa3"; g.fillStyle = "#1f4fa3"; g.lineWidth = 5;
      g.beginPath(); g.moveTo(0, 22); g.lineTo(w, 22); g.moveTo(0, 32); g.lineTo(w, 32);
      g.moveTo(0, h - 22); g.lineTo(w, h - 22); g.stroke();
      for (let x = 32; x < w; x += 64) {
        g.save(); g.translate(x, h / 2);
        for (let p = 0; p < 6; p++) {
          g.save(); g.rotate((p / 6) * Math.PI * 2);
          g.beginPath(); g.ellipse(0, -22, 8, 16, 0, 0, Math.PI * 2); g.fill(); g.restore();
        }
        g.beginPath(); g.arc(0, 0, 9, 0, Math.PI * 2); g.fill(); g.restore();
      }
    }, 3, 1);

    const bambooTex = this.canvasTex(256, 128, (g, w, h) => {
      for (let x = 0; x < w; x += 16) {
        g.fillStyle = (x / 16) % 2 === 0 ? "#dfb06b" : "#cf9d55";
        g.fillRect(x, 0, 15, h);
        g.fillStyle = "rgba(255,236,190,0.25)"; g.fillRect(x + 2, 0, 3, h);
      }
      g.fillStyle = "#9c6829"; g.fillRect(0, 6, w, 7); g.fillRect(0, h - 13, w, 7);
    }, 6, 1);
    const bambooBump = this.canvasTex(256, 128, (g, w, h) => {
      g.fillStyle = "#777"; g.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 16) { g.fillStyle = "#bbb"; g.fillRect(x + 1, 0, 13, h); }
    }, 6, 1, false);
    const weaveTopTex = this.canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#d8a860"; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 16) {
        for (let x = 0; x < w; x += 16) {
          g.fillStyle = ((x / 16 + y / 16) % 2 === 0) ? "#e6ba75" : "#c9974d";
          g.fillRect(x + 1, y + 1, 14, 14);
        }
      }
      g.strokeStyle = "#9a6728"; g.lineWidth = 10;
      g.beginPath(); g.arc(w / 2, h / 2, w / 2 - 6, 0, Math.PI * 2); g.stroke();
    }, 1, 1);

    const woodTex = this.canvasTex(256, 256, (g, w, h) => {
      for (let row = 0; row < 4; row++) {
        const y0 = row * 64;
        g.fillStyle = ["#e4b272", "#dca566", "#e9b87b", "#d69e5e"][row];
        g.fillRect(0, y0, w, 64);
        g.fillStyle = "rgba(120,66,22,0.42)"; g.fillRect(0, y0, w, 2);
        g.fillStyle = "rgba(255,236,196,0.3)"; g.fillRect(0, y0 + 2, w, 2);
      }
      for (let y = 0; y < h; y += 3) {
        g.strokeStyle = `rgba(126,68,24,${0.11 + (y % 9 === 0 ? 0.13 : 0)})`;
        g.lineWidth = 1.2;
        g.beginPath();
        for (let x = 0; x <= w; x += 16) {
          const yy = y + Math.sin(x * 0.04 + y * 0.6) * 1.8;
          if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
        }
        g.stroke();
      }
    }, 1, 1);
    const woodBump = this.canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#888"; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 5) {
        g.strokeStyle = y % 10 === 0 ? "#666" : "#999"; g.lineWidth = 2;
        g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
      }
    }, 1, 1, false);

    const steelTex = this.canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#e4ecf2"; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 2) {
        g.fillStyle = y % 4 === 0 ? "rgba(255,255,255,0.22)" : "rgba(130,150,165,0.12)";
        g.fillRect(0, y, w, 1);
      }
    }, 3, 3);

    this.mats.tile = new THREE.MeshStandardMaterial({ map: tileTex, bumpMap: tileBump, bumpScale: 0.06, roughness: 0.32 });
    this.mats.porcelain = new THREE.MeshPhysicalMaterial({ map: porcTex, roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.08 });
    this.mats.porcelainPlain = new THREE.MeshPhysicalMaterial({ color: 0xf8fcff, roughness: 0.16, clearcoat: 0.9 });
    this.mats.bamboo = new THREE.MeshStandardMaterial({ map: bambooTex, bumpMap: bambooBump, bumpScale: 0.05, roughness: 0.58 });
    this.mats.bambooTop = new THREE.MeshStandardMaterial({ map: weaveTopTex, roughness: 0.62 });
    this.mats.bambooDark = new THREE.MeshStandardMaterial({ color: 0xa47133, roughness: 0.58 });
    this.mats.steel = new THREE.MeshStandardMaterial({ map: steelTex, roughness: 0.32, metalness: 0.45 });
    this.mats.steelPlain = new THREE.MeshPhysicalMaterial({ color: 0xe8f0f6, roughness: 0.24, metalness: 0.62 });
    this.mats.wood = new THREE.MeshStandardMaterial({ map: woodTex, bumpMap: woodBump, bumpScale: 0.05, roughness: 0.56 });
    const walnutTex = this.canvasTex(256, 128, (g, w, h) => {
      g.fillStyle = "#7c4926"; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 2) {
        g.strokeStyle = `rgba(48,24,10,${0.12 + (y % 6 === 0 ? 0.16 : 0)})`;
        g.lineWidth = 1.1;
        g.beginPath();
        for (let x = 0; x <= w; x += 16) {
          const yy = y + Math.sin(x * 0.05 + y * 0.4) * 1.5;
          if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
        }
        g.stroke();
      }
    }, 1, 1);
    this.mats.darkWood = new THREE.MeshStandardMaterial({ map: walnutTex, roughness: 0.56 });
    this.mats.cabinet = new THREE.MeshStandardMaterial({ color: 0xe6d4b5, roughness: 0.68 });
    this.mats.cabinetTrim = new THREE.MeshStandardMaterial({ color: 0xc59a67, roughness: 0.62 });
    this.mats.soup = new THREE.MeshStandardMaterial({ color: 0xf8bd42, emissive: 0x9a5200, emissiveIntensity: 0.3, roughness: 0.12 });
    this.mats.ice = new THREE.MeshPhysicalMaterial({ color: 0xaaeaff, emissive: 0x2d92b8, emissiveIntensity: 0.25, roughness: 0.1, transparent: true, opacity: 0.9 });
    this.mats.red = new THREE.MeshPhysicalMaterial({ color: 0xc92a21, roughness: 0.26, clearcoat: 0.85, clearcoatRoughness: 0.12 });
    this.mats.gold = new THREE.MeshPhysicalMaterial({ color: 0xf5bc42, metalness: 0.8, roughness: 0.22, clearcoat: 0.6 });
    this.mats.white = new THREE.MeshStandardMaterial({ color: 0xfff8ec, roughness: 0.45 });
    this.mats.stoneDark = new THREE.MeshStandardMaterial({ color: 0x4f535e, roughness: 0.55, metalness: 0.25 });
    this.mats.darkMetalStove = new THREE.MeshStandardMaterial({ color: 0x4c4038, roughness: 0.52, metalness: 0.32 });

    // 操作台暖色釉面小方砖（1.2m 网格提供清晰距离标尺）
    const counterDraw = (bump: boolean) => (g: CanvasRenderingContext2D, w: number, h: number) => {
      g.fillStyle = bump ? "#666" : "#cbb497"; g.fillRect(0, 0, w, h);
      const c = 128;
      for (let y = 0; y < h; y += c) {
        for (let x = 0; x < w; x += c) {
          const odd = ((x / c + y / c) % 2) === 0;
          g.fillStyle = bump ? "#ccc" : (odd ? "#f7e8ce" : "#f0dbb7");
          g.fillRect(x + 5, y + 5, c - 10, c - 10);
          if (!bump) {
            g.fillStyle = "rgba(255,255,255,0.5)"; g.fillRect(x + 5, y + 5, c - 10, 5); g.fillRect(x + 5, y + 5, 5, c - 10);
            g.fillStyle = "rgba(150,100,50,0.12)"; g.fillRect(x + 5, y + c - 10, c - 10, 5); g.fillRect(x + c - 10, y + 5, 5, c - 10);
          }
        }
      }
    };
    const counterTex = this.canvasTex(256, 256, counterDraw(false), 1, 1);
    const counterBump = this.canvasTex(256, 256, counterDraw(true), 1, 1, false);
    this.mats.counter = new THREE.MeshStandardMaterial({ map: counterTex, bumpMap: counterBump, bumpScale: 0.045, roughness: 0.3 });

    // 屏风深青釉面砖（与浅绿厨房墙拉开强对比，窄门轮廓一眼可见）
    const screenTex = this.canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#d9e8df"; g.fillRect(0, 0, w, h);
      const c = 64;
      for (let y = 0; y < h; y += c) {
        for (let x = 0; x < w; x += c) {
          const odd = ((x / c + y / c) % 2) === 0;
          g.fillStyle = odd ? "#2f8f80" : "#267d6f";
          g.fillRect(x + 3, y + 3, c - 6, c - 6);
          g.fillStyle = "rgba(255,255,255,0.2)"; g.fillRect(x + 3, y + 3, c - 6, 4);
        }
      }
    }, 1, 1);
    this.mats.screenTile = new THREE.MeshPhysicalMaterial({ map: screenTex, roughness: 0.2, clearcoat: 0.85, clearcoatRoughness: 0.14 });

    // 辣椒砖酱釉墙（红油砖块 + 奶白砖缝，不再是大红占位板）
    const chiliTex = this.canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#f2d2a2"; g.fillRect(0, 0, w, h);
      const bw = 64, bh = 32;
      for (let row = 0; row < 8; row++) {
        const off = (row % 2) * 32;
        for (let x = -64; x < w + 64; x += bw) {
          const px = x + off;
          const shade = (row * 7 + x / 32) % 3;
          g.fillStyle = shade === 0 ? "#cf2a20" : shade === 1 ? "#d93327" : "#bf221b";
          g.fillRect(px + 3, row * bh + 3, bw - 6, bh - 6);
          g.fillStyle = "rgba(255,190,150,0.24)"; g.fillRect(px + 4, row * bh + 4, bw - 8, 3);
        }
      }
    }, 1, 1);
    this.mats.chiliWall = new THREE.MeshPhysicalMaterial({ map: chiliTex, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.1 });

    // 菜刀拉丝钢纹理 + 刀柄背刃深色钢脊
    const bladeTex = this.canvasTex(256, 128, (g, w, h) => {
      const gr = g.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#9aa8b5"); gr.addColorStop(0.16, "#d8e2ea"); gr.addColorStop(0.65, "#eef4f8"); gr.addColorStop(0.88, "#c7d3dd"); gr.addColorStop(1, "#ffffff");
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 2) {
        g.fillStyle = y % 4 === 0 ? "rgba(255,255,255,0.18)" : "rgba(110,128,145,0.1)";
        g.fillRect(0, y, w, 1);
      }
      g.fillStyle = "#8492a0"; g.fillRect(0, 0, w, 7);
    }, 1, 1);
    this.mats.cleaverBlade = new THREE.MeshPhysicalMaterial({ map: bladeTex, metalness: 0.42, roughness: 0.24, clearcoat: 0.5 });

    // 橱柜木纹烤漆门板纹理
    const cabinetTex = this.canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#e8d5b4"; g.fillRect(0, 0, w, h);
      g.strokeStyle = "#c7a779"; g.lineWidth = 10; g.strokeRect(14, 14, w - 28, h - 28);
      g.strokeStyle = "#f7ebd2"; g.lineWidth = 4; g.strokeRect(24, 24, w - 48, h - 48);
      g.fillStyle = "#d8b98a"; g.fillRect(36, 36, w - 72, h - 72);
      g.fillStyle = "#ead8b8"; g.fillRect(40, 40, w - 80, h - 80);
      g.fillStyle = "#c99845"; g.beginPath(); g.arc(w - 44, h / 2, 8, 0, Math.PI * 2); g.fill();
    }, 1, 1);
    this.mats.cabinetPanel = new THREE.MeshStandardMaterial({ map: cabinetTex, roughness: 0.58 });

    this.hazardStripeTex = this.canvasTex(128, 128, (g, w, h) => {
      g.fillStyle = "#ffffff"; g.fillRect(0, 0, w, h);
      g.fillStyle = "#222222";
      for (let i = -h; i < w + h; i += 32) {
        g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 14, 0); g.lineTo(i + 14 + h, h); g.lineTo(i + h, h); g.closePath(); g.fill();
      }
    }, 6, 1);

    // 蒸汽喷泉半透明渐变贴图（底浓顶淡 + 上升流纹）
    const steamColC = document.createElement("canvas");
    steamColC.width = 128; steamColC.height = 256;
    const sg2 = steamColC.getContext("2d")!;
    const gr2 = sg2.createLinearGradient(0, 0, 0, 256);
    gr2.addColorStop(0, "rgba(255,255,255,0)");
    gr2.addColorStop(0.45, "rgba(255,253,248,0.42)");
    gr2.addColorStop(1, "rgba(255,253,248,0.92)");
    sg2.fillStyle = gr2; sg2.fillRect(0, 0, 128, 256);
    sg2.strokeStyle = "rgba(255,255,255,0.25)"; sg2.lineWidth = 6;
    for (let i = 0; i < 6; i++) {
      sg2.beginPath();
      const bx = 10 + i * 22;
      sg2.moveTo(bx, 256);
      sg2.bezierCurveTo(bx + 12, 180, bx - 12, 90, bx + 4, 0);
      sg2.stroke();
    }
    this.steamColTex = new THREE.CanvasTexture(steamColC);
    this.steamColTex.colorSpace = THREE.SRGBColorSpace;
    this.steamColTex.wrapS = THREE.RepeatWrapping;
    this.steamColTex.wrapT = THREE.ClampToEdgeWrapping;

    // 金色热汤覆膜滑面（油亮波纹高光）
    const soupSlideTex = this.canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#f2ad34"; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 32) {
        g.fillStyle = "rgba(255, 222, 120, 0.42)";
        g.beginPath();
        g.moveTo(0, y);
        for (let x = 0; x <= w; x += 16) g.lineTo(x, y + Math.sin(x * 0.05 + y) * 5);
        g.lineTo(w, y + 14);
        for (let x = w; x >= 0; x -= 16) g.lineTo(x, y + 14 + Math.sin(x * 0.05 + y) * 5);
        g.closePath(); g.fill();
      }
      g.strokeStyle = "rgba(255,250,220,0.6)"; g.lineWidth = 2.5;
      for (let i = 0; i < 8; i++) {
        g.beginPath();
        const y = 16 + i * 31;
        g.moveTo(18 + (i % 3) * 12, y);
        g.quadraticCurveTo(70, y - 6, 110, y);
        g.stroke();
      }
    }, 1, 1);
    this.mats.soupSlide = new THREE.MeshPhysicalMaterial({ map: soupSlideTex, roughness: 0.09, clearcoat: 1, clearcoatRoughness: 0.05, emissive: 0x8a4a00, emissiveIntensity: 0.08 });

    // 冰蓝冰面砖
    const iceFloorTex = this.canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#8acbe8"; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 128) {
        for (let x = 0; x < w; x += 128) {
          g.fillStyle = ((x + y) / 128) % 2 === 0 ? "#c2eeff" : "#b2e6fc";
          g.fillRect(x + 4, y + 4, 120, 120);
          g.fillStyle = "rgba(255,255,255,0.45)"; g.fillRect(x + 4, y + 4, 120, 8);
          g.strokeStyle = "rgba(255,255,255,0.6)"; g.lineWidth = 2;
          g.beginPath(); g.moveTo(x + 24, y + 36); g.lineTo(x + 60, y + 62); g.lineTo(x + 50, y + 94); g.stroke();
        }
      }
    }, 1, 1);
    this.mats.iceFloor = new THREE.MeshPhysicalMaterial({ map: iceFloorTex, roughness: 0.09, clearcoat: 1, clearcoatRoughness: 0.05, emissive: 0x2b86b5, emissiveIntensity: 0.08 });

    // 琥珀冰糖结晶砖面
    const candyTex = this.canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#f5ad2c"; g.fillRect(0, 0, w, h);
      const rng = mulberry32(9182);
      const cols = ["#ffd260", "#f7b838", "#e89920", "#ffcf52", "#e58c18"];
      for (let i = 0; i < 26; i++) {
        const cx = rng() * w, cy = rng() * h, r = 22 + rng() * 34;
        g.fillStyle = cols[i % cols.length];
        g.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2 + rng() * 0.3;
          const rr = r * (0.7 + rng() * 0.4);
          if (k === 0) g.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
          else g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
        }
        g.closePath(); g.fill();
        g.strokeStyle = "rgba(255,248,214,0.7)"; g.lineWidth = 2.5; g.stroke();
      }
      g.strokeStyle = "#d88718"; g.lineWidth = 10; g.strokeRect(5, 5, w - 10, h - 10);
    }, 1, 1);
    this.mats.candyAmber = new THREE.MeshPhysicalMaterial({ map: candyTex, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.06, emissive: 0xd97700, emissiveIntensity: 0.14 });
    this.mats.candyShard = new THREE.MeshPhysicalMaterial({ color: 0xffc93c, roughness: 0.12, clearcoat: 1, emissive: 0xd98200, emissiveIntensity: 0.2, transparent: true, opacity: 0.92 });
  }

  private matWithRepeat(base: THREE.Material, rx: number, ry: number): THREE.Material {
    const key = `${base.uuid}_${rx.toFixed(2)}_${ry.toFixed(2)}`;
    const hit = this.sizeMatCache.get(key);
    if (hit) return hit;
    const m = base.clone() as THREE.MeshStandardMaterial;
    const std = base as THREE.MeshStandardMaterial;
    if (std.map) {
      const t = std.map.clone();
      t.repeat.set(Math.max(0.25, rx), Math.max(0.25, ry));
      t.needsUpdate = true;
      m.map = t;
    }
    if (std.bumpMap) {
      const bt = std.bumpMap.clone();
      bt.repeat.set(Math.max(0.25, rx), Math.max(0.25, ry));
      bt.needsUpdate = true;
      m.bumpMap = bt;
    }
    this.sizeMatCache.set(key, m);
    return m;
  }

  // ================= 基础构件（视觉与碰撞 1:1） =================
  private roundedBoxMesh(cx: number, cy: number, cz: number, w: number, h: number, d: number, r: number, mat: THREE.Material): THREE.Mesh {
    const geo = new RoundedBoxGeometry(w, h, d, 3, Math.max(0.01, Math.min(r, w / 2.1, h / 2.1, d / 2.1)));
    const m = new THREE.Mesh(geo, mat);
    m.position.set(cx, cy, cz);
    // 0.35m 以下的薄包边/收边条大多嵌在台子阴影内，关投影可砍掉大量阴影 Pass DrawCall 且肉眼看不出差别
    m.castShadow = h >= 0.35;
    m.receiveShadow = true;
    this.group.add(m);
    return m;
  }

  private addPlatform(cx: number, topY: number, cz: number, hx: number, height: number, hz: number, mat: THREE.Material, kind: SurfaceKind = "normal", bevel = 0.12, tag?: string): { mesh: THREE.Mesh; collider: RAPIER.Collider } {
    const cy = topY - height / 2;
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(cx, cy, cz));
    const col = this.world.createCollider(
      this.R.ColliderDesc.cuboid(hx, height / 2, hz).setFriction(kind === "ice" ? 0.02 : 0.75).setFrictionCombineRule(this.R.CoefficientCombineRule.Min),
      body,
    );
    this.metaMap.set(col.handle, { kind, tag });
    const w = hx * 2, d = hz * 2;
    let useMat = mat;
    if (mat === this.mats.wood) useMat = this.matWithRepeat(mat, w / 3.4, d / 3.4);
    else if (mat === this.mats.counter) useMat = this.matWithRepeat(mat, w / 2.4, d / 2.4);
    else if (mat === this.mats.screenTile) useMat = this.matWithRepeat(mat, w / 1.8, height / 1.8);
    else if (mat === this.mats.chiliWall) useMat = this.matWithRepeat(mat, w / 3.6, height / 2.4);
    const mesh = this.roundedBoxMesh(cx, cy, cz, w, height, d, bevel, useMat);
    // 台面四周下沿贴一圈深木收边条（位于台面顶面以下 0.02m，不增加台阶高度、不影响碰撞）
    if ((mat === this.mats.wood || mat === this.mats.counter) && w > 3 && d > 2) {
      const trimH = Math.min(0.18, height * 0.3), trimT = 0.08;
      const ty = topY - trimH / 2 - 0.02;
      this.roundedBoxMesh(cx, ty, cz - hz + trimT / 2 - 0.01, w - 0.08, trimH, trimT, 0.02, this.mats.darkWood);
      this.roundedBoxMesh(cx, ty, cz + hz - trimT / 2 + 0.01, w - 0.08, trimH, trimT, 0.02, this.mats.darkWood);
      this.roundedBoxMesh(cx - hx + trimT / 2 - 0.01, ty, cz, trimT, trimH, d - 0.08, 0.02, this.mats.darkWood);
      this.roundedBoxMesh(cx + hx - trimT / 2 + 0.01, ty, cz, trimT, trimH, d - 0.08, 0.02, this.mats.darkWood);
    }
    return { mesh, collider: col };
  }

  private addSupportBase(cx: number, topSurfaceY: number, cz: number, w: number, bottomY: number, d: number): void {
    const h = topSurfaceY - bottomY;
    if (h <= 0.05) return;
    // 内缩橱柜柜身：比台面四周各内退 0.9m 形成真实挑檐，并配 1:1 实体碰撞（绝不穿进柜子内部）
    const bw = Math.max(0.6, w - 1.8), bd = Math.max(0.6, d - 1.8);
    const cy = bottomY + h / 2;
    const mat = this.matWithRepeat(this.mats.cabinetPanel, Math.max(1, Math.round(bw / 2.8)), Math.max(1, Math.round(h / 3.2)));
    this.roundedBoxMesh(cx, cy, cz, bw, h, bd, 0.08, mat);
    if (h > 1.4) {
      this.roundedBoxMesh(cx, bottomY + 0.22, cz, bw, 0.44, bd, 0.04, this.mats.darkWood);
    }
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(cx, cy, cz));
    this.world.createCollider(this.R.ColliderDesc.cuboid(bw / 2, h / 2, bd / 2).setFriction(0.7), body);
  }

  private addSteamer(cx: number, topY: number, cz: number, radius: number, bottomY: number): void {
    const h = topY - bottomY;
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(cx, bottomY + h / 2, cz));
    const col = this.world.createCollider(
      this.R.ColliderDesc.roundCylinder(h / 2 - 0.08, radius - 0.05, 0.08).setFriction(0.8),
      body,
    );
    this.metaMap.set(col.handle, { kind: "bamboo" });

    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, h, 56, 1, true), this.mats.bamboo);
    cyl.position.set(cx, bottomY + h / 2, cz);
    cyl.castShadow = true; cyl.receiveShadow = true;
    this.group.add(cyl);

    const topMat = this.mats.bambooTop;
    const topCap = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.14, 56), [this.mats.bamboo, topMat, this.mats.bamboo]);
    topCap.position.set(cx, topY - 0.07, cz);
    topCap.receiveShadow = true;
    this.group.add(topCap);

    for (const frac of [0.94, 0.55, 0.1]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(radius + 0.012, radius + 0.012, 0.16, 56, 1, true), this.mats.bambooDark);
      band.position.set(cx, bottomY + h * frac, cz);
      this.group.add(band);
    }
    const stoveRing = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.92, 0.2, 10, 48), this.mats.darkMetalStove);
    stoveRing.rotation.x = Math.PI / 2;
    stoveRing.position.set(cx, bottomY - 0.1, cz);
    this.group.add(stoveRing);
    // 圆形砖砌炉灶身（半径 0.88R 收在蒸笼圆 footprint 内，绝无方盒角戳出；配精确圆柱碰撞）
    const stoveTopY = bottomY - 0.05;
    const stoveH = stoveTopY - (-12);
    if (stoveH > 0.1) {
      const sr = radius * 0.88;
      const stove = new THREE.Mesh(new THREE.CylinderGeometry(sr, sr * 1.05, stoveH, 48), this.mats.darkMetalStove);
      stove.position.set(cx, -12 + stoveH / 2, cz);
      stove.castShadow = true; stove.receiveShadow = true;
      this.group.add(stove);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(sr, 0.1, 8, 48), this.mats.bambooDark);
      rim.rotation.x = Math.PI / 2; rim.position.set(cx, stoveTopY - 0.05, cz);
      this.group.add(rim);
      const sBody = this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(cx, -12 + stoveH / 2, cz));
      this.world.createCollider(this.R.ColliderDesc.cylinder(stoveH / 2, sr).setFriction(0.7), sBody);
    }
    this.steamEmitters.push({ x: cx, y: topY + 0.05, z: cz, r: radius * 0.55 });
  }

  private addJelly(x: number, floorTopY: number, z: number, w: number, h: number, d: number, colorHex: number, beanHex?: number, isGold = false, superBounce = false): Jelly {
    const id = this.jellies.length;
    const matCanvas = document.createElement("canvas");
    matCanvas.width = 128; matCanvas.height = 128;
    const mg = matCanvas.getContext("2d")!;
    mg.fillStyle = "#fff8ee"; mg.fillRect(0, 0, 128, 128);
    mg.fillStyle = isGold ? "rgba(235,170,40,0.34)" : "rgba(220,60,85,0.26)";
    for (let y = 0; y < 128; y += 32) {
      for (let xx = 0; xx < 128; xx += 32) if (((xx + y) / 32) % 2 === 0) mg.fillRect(xx, y, 32, 32);
    }
    const matTex = new THREE.CanvasTexture(matCanvas);
    matTex.colorSpace = THREE.SRGBColorSpace;
    const coaster = new THREE.Mesh(new RoundedBoxGeometry(w + 0.7, 0.08, d + 0.7, 2, 0.035), new THREE.MeshStandardMaterial({ map: matTex, roughness: 0.65 }));
    coaster.position.set(x, floorTopY + 0.04, z);
    coaster.receiveShadow = true;
    this.group.add(coaster);

    const baseY = floorTopY + 0.08;
    const group = new THREE.Group();
    group.position.set(x, baseY, z);
    const mat = new THREE.MeshPhysicalMaterial({
      color: superBounce ? 0xff2b62 : isGold ? 0xf5820d : colorHex, roughness: superBounce ? 0.09 : 0.11, clearcoat: 1, clearcoatRoughness: 0.06,
      emissive: superBounce ? 0xc9143c : isGold ? 0xb85300 : colorHex, emissiveIntensity: superBounce ? 0.22 : isGold ? 0.1 : 0.12, transparent: false, opacity: 1,
    });
    const body = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 4, 0.18), mat);
    body.position.y = h / 2;
    body.castShadow = true; body.receiveShadow = true;
    group.add(body);

    void beanHex; // 不透明高光果冻内不再放不可见果粒（省 32 次 draw call，表面纯净油润）

    // 顶面平贴的星花印章贴花（polygonOffset 防闪面，不悬浮）
    const stampC = document.createElement("canvas");
    stampC.width = 128; stampC.height = 128;
    const sg = stampC.getContext("2d")!;
    sg.translate(64, 64);
    sg.fillStyle = superBounce ? "rgba(255,244,190,0.96)" : isGold ? "rgba(255,250,215,0.92)" : "rgba(255,248,238,0.85)";
    if (superBounce) {
      // 居中双层大向上箭头印章（已 translate(64,64) 到原点，必须用相对坐标！一眼看出超级高弹）
      const drawChevron = (cy: number, sc: number) => {
        sg.save(); sg.translate(0, cy); sg.scale(sc, sc);
        sg.beginPath(); sg.moveTo(0, -34); sg.lineTo(42, 8); sg.lineTo(24, 8); sg.lineTo(24, 28); sg.lineTo(-24, 28); sg.lineTo(-24, 8); sg.lineTo(-42, 8); sg.closePath(); sg.fill();
        sg.restore();
      };
      drawChevron(-16, 1.15);
      drawChevron(24, 0.86);
    } else if (isGold) {
      sg.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 52 : 23;
        const a = -Math.PI / 2 + (i / 10) * Math.PI * 2;
        if (i === 0) sg.moveTo(Math.cos(a) * r, Math.sin(a) * r); else sg.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      sg.closePath(); sg.fill();
    } else {
      for (let i = 0; i < 5; i++) {
        sg.save(); sg.rotate((i / 5) * Math.PI * 2);
        sg.beginPath(); sg.ellipse(0, -24, 13, 22, 0, 0, Math.PI * 2); sg.fill(); sg.restore();
      }
      sg.fillStyle = "rgba(255,205,90,0.95)"; sg.beginPath(); sg.arc(0, 0, 13, 0, Math.PI * 2); sg.fill();
    }
    const stampTex = new THREE.CanvasTexture(stampC);
    stampTex.colorSpace = THREE.SRGBColorSpace;
    const stampSize = Math.min(w, d) * (superBounce ? 0.68 : 0.46);
    const stampMesh = new THREE.Mesh(new THREE.PlaneGeometry(stampSize, stampSize), new THREE.MeshBasicMaterial({ map: stampTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    stampMesh.rotation.x = -Math.PI / 2;
    stampMesh.position.y = h / 2 + 0.012;
    body.add(stampMesh);
    this.group.add(group);

    const bodyR = this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(x, baseY + h / 2, z));
    const col = this.world.createCollider(this.R.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setFriction(0.4), bodyR);
    const j: Jelly = { id, x, baseY, z, hx: w / 2, hy: h / 2, hz: d / 2, topY: baseY + h, group, body, squash: 0, squashVel: 0, phase: id * 1.3, colorHex: superBounce ? 0xff2b62 : colorHex, isGold, superBounce };
    if (superBounce) mat.color.setHex(0xff2b62);
    this.metaMap.set(col.handle, { kind: "jelly", jellyId: id });
    this.jellies.push(j);
    return j;
  }

  compressJelly(id: number, strength = 1): void {
    const j = this.jellies[id];
    if (j) j.squashVel = -17 * strength;
  }

  private addSoupBowl(x: number, floorY: number, z: number, label: string): void {
    const baseLift = 0.04;
    const saucer = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.08, baseLift, 36), this.mats.porcelainPlain);
    saucer.position.set(x, floorY + baseLift / 2, z);
    saucer.receiveShadow = true;
    this.group.add(saucer);

    const pts = [
      new THREE.Vector2(0.0, 0.0), new THREE.Vector2(1.4, 0.0), new THREE.Vector2(2.3, 0.45),
      new THREE.Vector2(2.9, 1.2), new THREE.Vector2(3.02, 1.5), new THREE.Vector2(2.84, 1.52),
      new THREE.Vector2(2.62, 1.1), new THREE.Vector2(1.4, 0.24), new THREE.Vector2(0, 0.2),
    ];
    const bowl = new THREE.Mesh(new THREE.LatheGeometry(pts, 56), this.mats.porcelain);
    bowl.position.set(x, floorY + baseLift, z);
    bowl.castShadow = true; bowl.receiveShadow = true;
    this.group.add(bowl);

    const soupSurf = new THREE.Mesh(new THREE.CircleGeometry(2.68, 48), this.mats.soup);
    soupSurf.rotation.x = -Math.PI / 2;
    soupSurf.position.set(x, floorY + baseLift + 1.3, z);
    this.group.add(soupSurf);

    const hullPts: number[] = [];
    for (const [r, py] of [[0, 0], [1.4, 0], [2.3, 0.45], [2.9, 1.2], [3.02, 1.5]]) {
      for (let s = 0; s < 24; s++) {
        const a = (s / 24) * Math.PI * 2;
        hullPts.push(Math.cos(a) * r, py, Math.sin(a) * r);
      }
    }
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(x, floorY + baseLift, z));
    const hullDesc = this.R.ColliderDesc.convexHull(new Float32Array(hullPts));
    if (hullDesc) {
      const col = this.world.createCollider(hullDesc.setFriction(0.7), body);
      this.metaMap.set(col.handle, { kind: "normal", tag: "bowl" });
    }
    this.soupSources.push({ x, y: floorY + baseLift + 1.3, z, radius: 3.6, surfaceY: floorY + baseLift + 1.3, label, kind: "bowl" });
    this.steamEmitters.push({ x, y: floorY + baseLift + 1.32, z, r: 1.6 });
  }

  // ================= 图形图标牌与地面导向（无文字墙） =================
  private drawIconCanvas(kind: IconKind): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 256;
    const g = c.getContext("2d")!;
    g.fillStyle = "rgba(255, 249, 236, 0.96)";
    this.roundRectPath(g, 12, 12, 232, 232, 48); g.fill();
    g.lineWidth = 10; g.strokeStyle = "#e55338";
    this.roundRectPath(g, 17, 17, 222, 222, 42); g.stroke();

    const drawBun = (x: number, y: number, r: number, col = "#fff2d6") => {
      g.save(); g.fillStyle = col; g.strokeStyle = "#b96f32"; g.lineWidth = 4;
      g.beginPath(); g.ellipse(x, y, r, r * 0.86, 0, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = "#2e1a10";
      g.beginPath(); g.arc(x - r * 0.32, y - r * 0.05, r * 0.11, 0, Math.PI * 2); g.arc(x + r * 0.32, y - r * 0.05, r * 0.11, 0, Math.PI * 2); g.fill();
      g.restore();
    };
    const arrow = (x0: number, y0: number, x1: number, y1: number, col: string, w = 12) => {
      const a = Math.atan2(y1 - y0, x1 - x0);
      g.save(); g.strokeStyle = col; g.fillStyle = col; g.lineWidth = w; g.lineCap = "round";
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      g.beginPath(); g.moveTo(x1, y1);
      g.lineTo(x1 - Math.cos(a - 0.5) * 26, y1 - Math.sin(a - 0.5) * 26);
      g.lineTo(x1 - Math.cos(a + 0.5) * 26, y1 - Math.sin(a + 0.5) * 26);
      g.closePath(); g.fill(); g.restore();
    };

    if (kind === "jump") {
      g.fillStyle = "#c99b62"; g.fillRect(130, 160, 70, 46);
      g.setLineDash([10, 9]); g.strokeStyle = "#e55338"; g.lineWidth = 9; g.lineCap = "round";
      g.beginPath(); g.moveTo(56, 182); g.quadraticCurveTo(110, 78, 172, 148); g.stroke();
      g.setLineDash([]); arrow(146, 112, 174, 148, "#e55338", 9); drawBun(62, 164, 24);
    } else if (kind === "drink") {
      g.fillStyle = "#2a5cad";
      g.beginPath(); g.moveTo(34, 142); g.lineTo(114, 142); g.quadraticCurveTo(104, 196, 74, 198); g.quadraticCurveTo(44, 196, 34, 142); g.fill();
      g.fillStyle = "#ffb93b"; g.beginPath(); g.ellipse(74, 144, 36, 8, 0, 0, Math.PI * 2); g.fill();
      arrow(120, 160, 156, 112, "#e55338", 11); drawBun(178, 118, 46, "#ffe6b8");
    } else if (kind === "slam") {
      g.fillStyle = "#ee4260"; this.roundRectPath(g, 54, 172, 148, 46, 14); g.fill();
      arrow(128, 62, 128, 154, "#e55338", 16);
      g.setLineDash([8, 8]); g.strokeStyle = "#2eb38f"; g.lineWidth = 8;
      g.beginPath(); g.arc(128, 120, 86, Math.PI * 1.2, Math.PI * 1.8); g.stroke();
      g.setLineDash([]); arrow(190, 54, 210, 74, "#2eb38f", 9);
    } else if (kind === "spray") {
      drawBun(128, 74, 32);
      g.fillStyle = "rgba(255, 179, 59, 0.88)";
      g.beginPath(); g.moveTo(112, 112); g.lineTo(144, 112); g.lineTo(172, 206); g.lineTo(84, 206); g.closePath(); g.fill();
      arrow(54, 186, 54, 96, "#2eb38f", 12); arrow(202, 186, 202, 96, "#2eb38f", 12);
    } else if (kind === "fatDoor") {
      g.strokeStyle = "#7a4a24"; g.lineWidth = 12; g.strokeRect(62, 44, 132, 168);
      drawBun(88, 146, 28, "#ffd5b8");
      g.strokeStyle = "#e03030"; g.lineWidth = 9; g.lineCap = "round";
      g.beginPath(); g.moveTo(64, 120); g.lineTo(112, 172); g.moveTo(112, 120); g.lineTo(64, 172); g.stroke();
      drawBun(154, 136, 19, "#fff2d6");
      arrow(138, 186, 178, 186, "#2eb38f", 9);
    } else if (kind === "rhythm") {
      g.fillStyle = "#dfe8ee"; g.strokeStyle = "#6d7c88"; g.lineWidth = 4;
      g.fillRect(44, 58, 158, 78); g.strokeRect(44, 58, 158, 78);
      g.fillStyle = "#e04545"; g.fillRect(44, 182, 158, 22);
      arrow(214, 84, 214, 164, "#e04545", 10);
    } else if (kind === "bell") {
      drawBun(128, 150, 40);
      g.strokeStyle = "#e9ae24"; g.lineWidth = 8;
      g.beginPath(); g.arc(128, 138, 66, 0, Math.PI * 2); g.stroke();
    } else if (kind === "steam") {
      // 白云蒸汽 + 包子乘风飞 + 向上绿箭头
      g.fillStyle = "#dff3ff"; g.strokeStyle = "#3596bd"; g.lineWidth = 6;
      for (const [cx, cy, r] of [[84, 178, 28], [122, 166, 36], [164, 178, 28], [104, 190, 24], [146, 190, 24]]) {
        g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
      }
      g.beginPath(); g.ellipse(124, 190, 62, 20, 0, 0, Math.PI * 2); g.fill();
      drawBun(124, 104, 30, "#ffe2c4");
      arrow(44, 192, 44, 92, "#2eb38f", 13);
      arrow(206, 192, 206, 92, "#2eb38f", 13);
    } else if (kind === "ice") {
      // 冰砖冻蓝包子撞碎琥珀冰糖
      g.fillStyle = "#aee9ff"; g.strokeStyle = "#2d8fc2"; g.lineWidth = 6;
      this.roundRectPath(g, 34, 118, 58, 58, 10); g.fill(); g.stroke();
      drawBun(76, 118, 25, "#bfeaff");
      arrow(102, 130, 134, 130, "#2d8fc2", 10);
      g.fillStyle = "#ffbe36"; g.strokeStyle = "#c77912"; g.lineWidth = 5;
      g.beginPath(); g.moveTo(176, 66); g.lineTo(218, 96); g.lineTo(210, 168); g.lineTo(152, 174); g.lineTo(142, 104); g.closePath(); g.fill(); g.stroke();
      g.strokeStyle = "#e03224"; g.lineWidth = 7; g.lineCap = "round";
      g.beginPath(); g.moveTo(172, 90); g.lineTo(184, 118); g.lineTo(166, 146); g.stroke();
      g.beginPath(); g.moveTo(220, 60); g.lineTo(230, 44); g.moveTo(232, 96); g.lineTo(244, 96); g.stroke();
    } else {
      // 热汤滑梯 + 上翘飞跃
      g.strokeStyle = "#e09a26"; g.lineWidth = 22; g.lineCap = "round";
      g.beginPath(); g.moveTo(36, 76); g.lineTo(156, 174); g.lineTo(196, 154); g.stroke();
      g.strokeStyle = "#fff2c2"; g.lineWidth = 6;
      g.beginPath(); g.moveTo(44, 70); g.lineTo(158, 162); g.lineTo(192, 144); g.stroke();
      drawBun(186, 92, 23, "#ffe2b8");
      g.setLineDash([6, 8]); g.strokeStyle = "#e55338"; g.lineWidth = 6;
      g.beginPath(); g.moveTo(120, 128); g.quadraticCurveTo(172, 40, 222, 96); g.stroke();
      g.setLineDash([]);
    }
    return c;
  }

  private roundRectPath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }

  /** 立在台面边缘的竹杆吊旗招牌：落地有底座、木框挂牌、随风轻摆，不再悬空乱飘挡视线 */
  private addBannerSign(kind: IconKind, x: number, floorY: number, z: number, scale = 1.6): void {
    const g = new THREE.Group();
    g.position.set(x, floorY, z);
    const poleH = 4.25;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.095, poleH, 12), this.mats.bambooDark);
    pole.position.y = poleH / 2; pole.castShadow = true;
    const foot = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.12, 0.42, 2, 0.04), this.mats.darkWood);
    foot.position.y = 0.06;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, scale + 0.6, 10), this.mats.darkWood);
    bar.rotation.z = Math.PI / 2; bar.position.y = poleH;
    g.add(pole, foot, bar);
    for (const sx of [-1, 1]) {
      const fin = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), this.mats.gold);
      fin.position.set(sx * (scale + 0.6) / 2, poleH, 0);
      g.add(fin);
    }
    const hang = new THREE.Group();
    hang.position.set(0, poleH - 0.05, 0);
    const tex = new THREE.CanvasTexture(this.drawIconCanvas(kind));
    tex.colorSpace = THREE.SRGBColorSpace;
    const iconMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true });
    const cy = -0.24 - scale / 2;
    for (const sx of [-1, 1]) {
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.26, 6), this.mats.darkWood);
      cord.position.set(sx * scale * 0.3, -0.12, 0);
      hang.add(cord);
    }
    const frame = new THREE.Mesh(new RoundedBoxGeometry(scale + 0.18, scale + 0.18, 0.09, 3, 0.04), this.mats.darkWood);
    frame.position.y = cy; frame.castShadow = true;
    const front = new THREE.Mesh(new THREE.PlaneGeometry(scale, scale), iconMat);
    front.position.set(0, cy, 0.047);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(scale, scale), iconMat);
    back.position.set(0, cy, -0.047); back.rotation.y = Math.PI;
    hang.add(frame, front, back);
    g.add(hang);
    this.group.add(g);
    this.iconBadges.push({ obj: hang, baseY: poleH - 0.05, phase: x * 0.3 + z * 0.1 });
  }

  /** 贴在墙面上的木框图牌（贴面固定不悬浮） */
  private addWallPlaque(kind: IconKind, x: number, y: number, zFace: number, scale = 1.45): void {
    const tex = new THREE.CanvasTexture(this.drawIconCanvas(kind));
    tex.colorSpace = THREE.SRGBColorSpace;
    const backing = new THREE.Mesh(new RoundedBoxGeometry(scale + 0.16, scale + 0.16, 0.06, 3, 0.03), this.mats.darkWood);
    backing.position.set(x, y, zFace + 0.03);
    const p = new THREE.Mesh(new THREE.PlaneGeometry(scale, scale), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
    p.position.set(x, y, zFace + 0.062);
    this.group.add(backing, p);
  }

  private addFloorArrow(x: number, topY: number, z: number, angleRad: number, color = "#ff8a3d"): void {
    const c = document.createElement("canvas");
    c.width = 128; c.height = 128;
    const g = c.getContext("2d")!;
    g.fillStyle = color;
    g.beginPath(); g.moveTo(64, 14); g.lineTo(110, 68); g.lineTo(82, 68); g.lineTo(82, 114);
    g.lineTo(46, 114); g.lineTo(46, 68); g.lineTo(18, 68); g.closePath(); g.fill();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    const p = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, opacity: 0.88, polygonOffset: true, polygonOffsetFactor: -2 }));
    p.rotation.x = -Math.PI / 2;
    p.rotation.z = angleRad;
    p.position.set(x, topY + 0.025, z);
    this.group.add(p);
  }

  private addCheckpoint(index: number, x: number, floorY: number, z: number, name: string): void {
    const ry = floorY + CFG.RADIUS_BASE + 0.9;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.2, 10), this.mats.bambooDark);
    pole.position.set(x, floorY + 1.6, z);
    pole.castShadow = true;
    this.group.add(pole);
    const flagMat = new THREE.MeshStandardMaterial({ color: 0xd8cbb5, emissive: 0x1c1c1c, side: THREE.DoubleSide, roughness: 0.5 });
    const fShape = new THREE.Shape();
    fShape.moveTo(0, 0); fShape.lineTo(1.6, -0.38); fShape.lineTo(0, -0.76); fShape.closePath();
    const flag = new THREE.Mesh(new THREE.ShapeGeometry(fShape), flagMat);
    flag.position.set(x, floorY + 3.1, z);
    this.group.add(flag);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.07, 10, 40), flagMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(x, floorY + 0.05, z);
    this.group.add(ring);
    this.checkpoints.push({ index, x, y: floorY, z, respawnX: x, respawnY: ry, respawnZ: z, name, flagMat, reached: false });
  }

  // ================= 外壳与关卡分段 =================
  private buildKitchenShell(): void {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(220, 460), new THREE.MeshStandardMaterial({ color: 0x9c7350, roughness: 0.88 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(12, -12, -150); floor.receiveShadow = true;
    this.group.add(floor);

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(160, 90, 1.2), this.mats.tile);
    backWall.position.set(12, 26, -338); backWall.receiveShadow = true;
    this.group.add(backWall);
    const frontWall = new THREE.Mesh(new THREE.BoxGeometry(160, 90, 1.2), this.mats.tile);
    frontWall.position.set(12, 26, 32); frontWall.receiveShadow = true;
    this.group.add(frontWall);
    for (const sx of [-38, 62]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(1.2, 90, 380), this.mats.tile);
      w.position.set(sx, 26, -153);
      this.group.add(w);
    }
    // 前侧墙上木隔板与酱瓶（起点回头看的背景，远离跑道）
    this.roundedBoxMesh(12, 14, 30.6, 26, 0.5, 2.2, 0.08, this.mats.darkWood);
    for (let i = 0; i < 6; i++) {
      const px = 2 + i * 4;
      const jarMat = new THREE.MeshPhysicalMaterial({ color: [0xb83224, 0x2b6e4f, 0xd98a1f][i % 3], roughness: 0.2, clearcoat: 0.8 });
      const jar = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 2.2, 20), jarMat);
      jar.position.set(px, 15.35, 30.6); jar.castShadow = true;
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.25, 20), this.mats.gold);
      lid.position.set(px, 16.55, 30.6);
      this.group.add(jar, lid);
    }
  }

  /** 精确斜坡长方体：顶面四角严格为 (zSouth,ySouth) → (zNorth,yNorth)，与平台拼接零台阶零重叠 */
  private addSlopeBox(cx: number, zSouth: number, ySouth: number, zNorth: number, yNorth: number, halfW: number, thickness: number, mat: THREE.Material, kind: SurfaceKind, tag: string, liftAlongNormal = 0, xOffset = 0): THREE.Mesh {
    const dz = zNorth - zSouth, dy = yNorth - ySouth; // dz < 0
    const L = Math.hypot(dz, dy);
    const rx = Math.asin(dy / L); // 负值（下坡）时 sin(rx)<0
    const cosR = Math.cos(rx), sinR = Math.sin(rx);
    const midY = (ySouth + yNorth) / 2, midZ = (zSouth + zNorth) / 2;
    // 刚体/网格中心沿法线 (0, cosR, sinR) 向下偏移 thickness/2，再加 liftAlongNormal
    const normalOffset = -thickness / 2 + liftAlongNormal;
    const cy = midY + normalOffset * cosR;
    const cz = midZ + normalOffset * sinR;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, 0));

    const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(cx + xOffset, cy, cz).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
    const col = this.world.createCollider(this.R.ColliderDesc.cuboid(halfW, thickness / 2, L / 2).setFriction(kind === "ice" ? 0.02 : 0.75).setFrictionCombineRule(this.R.CoefficientCombineRule.Min), body);
    this.metaMap.set(col.handle, { kind, tag, slopeDydz: (yNorth - ySouth) / (zNorth - zSouth) });

    const useMat = mat === this.mats.soupSlide || mat === this.mats.iceFloor ? this.matWithRepeat(mat, (halfW * 2) / 4.0, L / 4.0) : mat;
    const geo = new RoundedBoxGeometry(halfW * 2, thickness, L, 3, Math.min(0.08, thickness * 0.2));
    const m = new THREE.Mesh(geo, useMat);
    m.position.set(cx + xOffset, cy, cz);
    m.rotation.x = rx;
    m.castShadow = true; m.receiveShadow = true;
    this.group.add(m);
    return m;
  }

  /** 定时蒸汽喷泉：间歇喷发白汽柱，开时托举上升并蒸软外皮，快停时闪烁预警 */
  private addSteamGeyser(x: number, floorY: number, z: number, radius: number, topY: number, period: number, onTime: number, phaseOffset: number): void {
    // 蒸孔圆盘贴面与金色蒸孔圈（无碰撞不绊脚）
    const hole = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.96, 40), this.mats.darkMetalStove);
    hole.rotation.x = -Math.PI / 2; hole.position.set(x, floorY + 0.022, z);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.1, 10, 48), this.mats.gold);
    ring.rotation.x = Math.PI / 2; ring.position.set(x, floorY + 0.06, z);
    this.group.add(hole, ring);

    const H = topY - floorY;
    const makeCylMat = () => {
      const t = this.steamColTex.clone();
      t.needsUpdate = true;
      return new THREE.MeshBasicMaterial({ map: t, color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
    };
    const matOuter = makeCylMat();
    const matInner = makeCylMat();
    const cylOuter = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.96, radius * 0.78, H, 32, 1, true), matOuter);
    const cylInner = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.6, radius * 0.45, H * 0.94, 24, 1, true), matInner);
    cylOuter.position.set(x, floorY + H / 2, z);
    cylInner.position.set(x, floorY + H * 0.47, z);
    this.group.add(cylOuter, cylInner);

    const vent: SteamVent = { x, y: floorY, z, radius, topY, liftAccel: 1 };
    this.steamVents.push(vent);
    const puffTex = this.ensurePuffTexture();
    const puffs: THREE.Sprite[] = [];
    for (let i = 0; i < 10; i++) {
      const pm = new THREE.SpriteMaterial({ map: puffTex, color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false });
      const sp = new THREE.Sprite(pm);
      sp.position.set(x, floorY + (i / 10) * H, z);
      sp.scale.set(3, 3, 1);
      sp.userData = { idx: i };
      this.group.add(sp);
      puffs.push(sp);
    }
    this.geysers.push({ vent, period, onTime, phaseOffset, cylOuter, cylInner, matOuter, matInner, holeGlow: ring, glowMat: this.mats.gold, baseY: floorY, height: H, active: true, strength: 1, puffs });
    this.steamEmitters.push({ x, y: floorY + 0.2, z, r: radius * 0.6 });
  }

  /** 热雾蒸软桑拿区（noLift：只蒸软升温不吹飞，配竹篾热雾盘与持续白汽） */
  private addSteamBath(x: number, floorY: number, z: number, radius: number): void {
    const mat = new THREE.MeshStandardMaterial({ color: 0xdca86a, roughness: 0.5, emissive: 0xff8c2a, emissiveIntensity: 0.14 });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 36), mat);
    disc.rotation.x = -Math.PI / 2; disc.position.set(x, floorY + 0.025, z);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.08, 8, 36), this.mats.bambooDark);
    rim.rotation.x = Math.PI / 2; rim.position.set(x, floorY + 0.05, z);
    const glowRing = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.72, 0.06, 8, 40), new THREE.MeshBasicMaterial({ color: 0xffc466, transparent: true, opacity: 0.85 }));
    glowRing.rotation.x = Math.PI / 2; glowRing.position.set(x, floorY + 0.045, z);
    this.group.add(disc, rim, glowRing);
    this.steamVents.push({ x, y: floorY, z, radius, topY: floorY + 3.2, liftAccel: 0, noLift: true });
    this.steamEmitters.push({ x, y: floorY + 0.1, z, r: radius * 0.75 });
  }

  private addCandyBlock(x: number, y: number, z: number, hx: number, hy: number, hz: number): CandyBlock {
    const tex = this.matWithRepeat(this.mats.candyAmber, 1, 1);
    const mesh = new THREE.Mesh(new RoundedBoxGeometry(hx * 2, hy * 2, hz * 2, 3, 0.1), tex);
    mesh.position.set(x, y, z);
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.group.add(mesh);
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(x, y, z));
    const col = this.world.createCollider(this.R.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.5), body);
    this.metaMap.set(col.handle, { kind: "normal", tag: "candy" });
    const b: CandyBlock = { id: this.candyBlocks.length, x, y, z, hx, hy, hz, broken: false, mesh, body, collider: col };
    this.candyBlocks.push(b);
    return b;
  }

  private initCandyShardPool(): void {
    const geo = new THREE.OctahedronGeometry(0.26, 0);
    for (let i = 0; i < 28; i++) {
      const m = new THREE.Mesh(geo, this.mats.candyShard);
      m.visible = false;
      m.castShadow = true;
      this.group.add(m);
      this.candyShards.push({ mesh: m, vel: new THREE.Vector3(), life: 0, active: false, floorY: 0 });
    }
  }

  private spawnCandyShards(cx: number, cy: number, cz: number, floorY: number): void {
    let spawned = 0;
    for (const s of this.candyShards) {
      if (s.active) continue;
      s.active = true; s.life = 0; s.floorY = floorY;
      s.mesh.visible = true;
      s.mesh.position.set(cx + (this.rand() - 0.5) * 2.6, cy + (this.rand() - 0.5) * 2.2, cz);
      s.mesh.scale.setScalar(0.8 + this.rand() * 1.3);
      s.mesh.rotation.set(this.rand() * 3, this.rand() * 3, this.rand() * 3);
      s.vel.set((this.rand() - 0.5) * 11, 3 + this.rand() * 7, -3 - this.rand() * 9);
      spawned++;
      if (spawned >= 12) break;
    }
  }

  private rand(): number {
    this.shardSeed = (this.shardSeed * 1664525 + 1013904223) >>> 0;
    return this.shardSeed / 4294967296;
  }

  /** 注册运动刚体平台并跟踪每步位移，供站在上面的玩家同步携带 */
  private addMovingPlatform(group: THREE.Group, hx: number, hy: number, hz: number, startPos: { x: number; y: number; z: number }, evalPos: (t: number) => { x: number; y: number; z: number }, kind: SurfaceKind, tag: string, isCylinder = false, radius = 0): THREE.Group {
    group.position.set(startPos.x, startPos.y, startPos.z);
    this.group.add(group);
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.kinematicPositionBased().setTranslation(startPos.x, startPos.y, startPos.z));
    const desc = isCylinder ? this.R.ColliderDesc.cylinder(hy, radius || hx) : this.R.ColliderDesc.cuboid(hx, hy, hz);
    const col = this.world.createCollider(desc.setFriction(0.85), body);
    this.metaMap.set(col.handle, { kind, tag });
    this.movers.push({ body, colliders: [col], group, lastPos: { ...startPos }, evalPos });
    return group;
  }

  private buildStage1Start(): void {
    // 案板 A：z ∈ [-15, 10] top 0
    this.addPlatform(0, 0, -2.5, 8.5, 1.2, 12.5, this.mats.wood, "wood", 0.14);
    this.addSupportBase(0, -1.2, -2.5, 16.4, -12, 24.6);
    // 青花瓷汤碗（左前方，碗右沿 -1.28 让开中线路线；开局干渴吸汤恢复弹力）
    this.addSoupBowl(-4.3, 0, -2.6, "祖传高汤碗");
    this.addBannerSign("drink", -7.3, 0, -0.4, 1.5);
    // 高蒸笼台（高 2.2m，铺满案板全宽不可绕）：干渴跳不上，吸饱汤才跳得上！
    this.addPlatform(0, 2.2, -8.2, 8.5, 2.2, 2.2, this.mats.bambooTop, "bamboo", 0.1, "juiceStep");
    this.addFloorArrow(0, 0, -5.1, 0, "#ff8a3d");

    // 3.0m 小沟下方的安全回弹托盘（z ∈ [-18.0, -15.0]，与两岸精确相接不留缝）
    this.addPlatform(0, -3.2, -16.5, 7.5, 0.8, 1.5, this.mats.wood, "wood", 0.1);
    this.addJelly(0, -3.2, -16.5, 5.5, 1.0, 2.4, 0x62c370, 0xb8f5b0, false);

    // 案板 B：z ∈ [-26, -18.0] top 1.0（高差 1.0m，首次跳跃宽容）
    this.addPlatform(0, 1.0, -22.0, 7.5, 1.4, 4.0, this.mats.wood, "wood", 0.14);
    this.addSupportBase(0, -0.4, -22.0, 14.6, -12, 7.6);
    this.addBannerSign("jump", 7.2, 0, -13.8, 1.5);
    this.addFloorArrow(1.8, 0, -13.2, 0, "#ff8a3d");
  }

  private buildStage2JellySteamers(): void {
    this.addJelly(0, 1.0, -23.5, 5.4, 1.1, 3.8, 0xe8435a, 0xffb3c4, false);
    this.addBannerSign("slam", -6.3, 1.0, -24.2, 1.55);

    // 蒸笼 A：top 5.6, z ∈ [-39.5, -27.5]
    this.addSteamer(0, 5.6, -33.5, 6.0, 1.2);
    this.addJelly(-1.4, 5.6, -35.8, 4.8, 1.05, 3.8, 0xffb92e, 0xffe680, true);

    // 蒸笼 B：top 10.0, z ∈ [-53.2, -40.4]
    this.addSteamer(0.8, 10.0, -46.8, 6.4, -0.6);

    // 露台 P3：z ∈ [-62.4, -53.2] 与蒸笼 B 后缘精确相切（零共面重叠）top 10.0
    this.addPlatform(0, 10.0, -57.8, 8.5, 1.2, 4.6, this.mats.counter, "metal", 0.14);
    this.addSupportBase(0, 8.8, -57.8, 16.4, -12, 8.8);
    // 两侧矮护栏（坐于 P3 顶面 10.0）
    this.addPlatform(-8.25, 11.0, -57.8, 0.25, 1.0, 4.5, this.mats.wood, "wood", 0.08);
    this.addPlatform(8.25, 11.0, -57.8, 0.25, 1.0, 4.5, this.mats.wood, "wood", 0.08);
    this.addFloorArrow(0, 10.0, -58.5, 0, "#ffb43b");

    this.addCheckpoint(1, -3.8, 10.0, -55.5, "蒸笼塔顶");
    this.buildWarmingLamps();
  }

  /** 暖菜烘干灯（后厨出餐保温红灯罩）：烤干包子汤汁 → 皮干没劲，逼出「吸汤补给」需求 */
  private buildWarmingLamps(): void {
    const cz = -59.1, floorY = 10.0;
    this.dryZones.push({ x: 0, z: cz, hx: 7.6, hz: 2.9, y: floorY, h: 3.6, rate: 118 });
    // 地面暖橘烘烤光圈贴花（polygonOffset 防闪面）
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xff9433, transparent: true, opacity: 0.28, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const lx of [-4.6, 0, 4.6]) {
      const spot = new THREE.Mesh(new THREE.CircleGeometry(3.1, 32), glowMat);
      spot.rotation.x = -Math.PI / 2; spot.position.set(lx, floorY + 0.03, cz);
      this.group.add(spot);
      // 暖光锥（纵向渐隐半透明，柔和烘烤光柱）
      const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 2.9, 3.7, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xffa03a, transparent: true, opacity: 0.11, depthWrite: false, side: THREE.DoubleSide }));
      cone.position.set(lx, floorY + 1.95, cz);
      this.group.add(cone);
      // 红铜不锈钢灯罩（上小下大喇叭罩，罩口朝下）
      const shadeMat = new THREE.MeshPhysicalMaterial({ color: 0xc94b2b, roughness: 0.28, metalness: 0.55, clearcoat: 0.5, side: THREE.DoubleSide });
      const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 1.05, 0.85, 24, 1, true), shadeMat);
      shade.position.set(lx, floorY + 4.1, cz); shade.castShadow = true;
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffcf66, toneMapped: false }));
      bulb.position.set(lx, floorY + 3.9, cz);
      this.group.add(shade, bulb);
    }
    // 两根立杆精确立在 P3 两侧护栏顶（护栏顶 y=11.0）上，不占路面不碰玩家
    for (const sx of [-8.25, 8.25]) {
      this.roundedBoxMesh(sx, 11.0 + 2.1, cz, 0.18, 4.2, 0.18, 0.03, this.mats.darkWood);
    }
    this.roundedBoxMesh(0, 15.15, cz, 16.8, 0.22, 0.22, 0.04, this.mats.darkWood);
  }

  /** 迷你青花热汤盅（小罐身 1:1 hull 碰撞 + 4.6m 自动吸汤热汤补给点） */
  private addMiniSoupPot(x: number, floorY: number, z: number): void {
    const pts = [
      new THREE.Vector2(0.0, 0.0), new THREE.Vector2(0.85, 0.0), new THREE.Vector2(1.15, 0.32),
      new THREE.Vector2(1.2, 0.75), new THREE.Vector2(1.12, 1.0), new THREE.Vector2(1.0, 1.02),
      new THREE.Vector2(0.92, 0.75), new THREE.Vector2(0, 0.65),
    ];
    const pot = new THREE.Mesh(new THREE.LatheGeometry(pts, 40), this.mats.porcelain);
    pot.position.set(x, floorY + 0.02, z);
    pot.castShadow = true; pot.receiveShadow = true;
    this.group.add(pot);
    const soupTop = new THREE.Mesh(new THREE.CircleGeometry(0.98, 32), this.mats.soup);
    soupTop.rotation.x = -Math.PI / 2; soupTop.position.set(x, floorY + 0.84, z);
    this.group.add(soupTop);

    const hullPts: number[] = [];
    for (const [r, py] of [[0, 0], [0.85, 0], [1.15, 0.32], [1.2, 0.75], [1.12, 1.0]]) {
      for (let s = 0; s < 20; s++) {
        const a = (s / 20) * Math.PI * 2;
        hullPts.push(Math.cos(a) * r, py, Math.sin(a) * r);
      }
    }
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(x, floorY + 0.02, z));
    const hd = this.R.ColliderDesc.convexHull(new Float32Array(hullPts));
    if (hd) {
      const col = this.world.createCollider(hd.setFriction(0.6), body);
      this.metaMap.set(col.handle, { kind: "normal", tag: "bowl" });
    }
    this.soupSources.push({ x, y: floorY + 0.84, z, radius: 2.0, surfaceY: floorY + 0.84, label: "小热汤盅", kind: "bowl" });
    this.steamEmitters.push({ x, y: floorY + 0.9, z, r: 0.85 });
  }

  private buildStage3SteamTower(): void {
    // 1) 蒸汽喷泉方蒸屉 G1：z ∈ [-74.4, -62.4] top 10.0（南缘与 P3 北缘 -62.4 直线边对边精确相接）
    this.addPlatform(0, 10.0, -68.4, 5.6, 1.2, 6.0, this.mats.bambooTop, "bamboo", 0.1, "steamDeck");
    this.addSupportBase(0, 8.8, -68.4, 10.6, -12, 11.4);
    // 方形蒸屉四周竹箍视觉条（低于台面 0.04，不凸出台面）
    for (const sx of [-5.55, 5.55]) this.roundedBoxMesh(sx, 9.65, -68.4, 0.12, 0.55, 11.7, 0.03, this.mats.bambooDark);
    this.addSteamGeyser(0, 10.0, -68.4, 3.05, 24.0, 5.4, 3.8, 0.8);
    this.addBannerSign("steam", 7.0, 10.0, -58.2, 1.5);
    this.addFloorArrow(0, 10.0, -61.2, 0, "#2eb38f");

    // 2) 高脚热雾蒸屉 H1：top 20.0，x ∈ [-6, 4]，z ∈ [-84.0, -73.2]（与蒸汽柱水平投影完全错开，蒸柱上升不碰 H1 底）
    this.addPlatform(-1.0, 20.0, -78.6, 5.0, 1.2, 5.4, this.mats.bambooTop, "bamboo", 0.1, "h1");
    // 四根高脚竹柱撑起 H1（位置在 H1 四角内缩，不穿下方 G1）
    for (const [px, pz] of [[-5.2, -82.8], [3.2, -82.8], [-5.2, -75.2], [3.2, -75.2]]) {
      const h = 18.8 - (-12);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, h, 16), this.mats.bambooDark);
      leg.position.set(px, -12 + h / 2, pz); leg.castShadow = true;
      this.group.add(leg);
      const b = this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(px, -12 + h / 2, pz));
      this.world.createCollider(this.R.ColliderDesc.cylinder(h / 2, 0.32), b);
    }
    // 落地侧热雾蒸软盘 + 北侧金芒果果冻 + 检查点 2（蒸屉平台落地即存档，果冻挑战重试零压力）
    this.addSteamBath(-1.0, 20.0, -75.8, 2.45);
    this.addCheckpoint(2, -4.4, 20.0, -77.5, "热雾蒸屉台");
    this.addJelly(-1.0, 20.0, -81.2, 3.8, 1.05, 3.4, 0xffb92e, 0xffe680, true);
    this.addMiniSoupPot(-4.7, 20.0, -82.2); // 小热汤盅在 H1 西北角：刻意走过去吸汤，活动区蹭不到
    this.addFloorArrow(0.6, 20.0, -76.2, 0, "#ffb43b");

    // 3) 高层大蒸笼 H2：top 27.8，圆心 (0.5, -94.2)，半径 6.8（蒸软高弹/下坐弹可达，常温普通弹差一截）
    this.addSteamer(0.5, 27.8, -94.2, 6.8, 13.0);
    this.addBannerSign("jump", -5.8, 27.8, -97.5, 1.3);
    this.addFloorArrow(1.6, 27.8, -99.0, 0, "#2eb38f");

    // 4) 横向摆渡蒸笼盖 M1：top 26.4，中心 z=-105.8，沿 X 在 [-3.0, +5.8] 往返（站上去被带着走！）
    const capGroup = new THREE.Group();
    const capBody = new THREE.Mesh(new RoundedBoxGeometry(5.0, 0.8, 5.6, 3, 0.12), this.mats.bambooTop);
    capBody.castShadow = true; capBody.receiveShadow = true;
    capGroup.add(capBody);
    for (const sx of [-2.44, 2.44]) {
      const rim = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.5, 5.56), this.mats.bambooDark);
      rim.position.set(sx, 0, 0); capGroup.add(rim);
    }
    // 竹盖把手在顶面略偏（低于不挡脚？把手凸出 0.12m 无碰撞不挡脚）
    const handleBar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.6, 10), this.mats.darkWood);
    handleBar.rotation.z = Math.PI / 2; handleBar.position.set(0, 0.44, 2.25);
    capGroup.add(handleBar);
    // 渡轮航线：t=0 起点在 H2 正北 (0.5, -104.2)（与 H2 边仅 0.4m 缝），东行至 T1 正南 (11.5, -105.3)（与 T1 仅 0.5m 缝）
    this.addMovingPlatform(
      capGroup, 2.5, 0.4, 2.8,
      { x: 0.5, y: 26.0, z: -104.2 },
      (t) => {
        const u = 0.5 - 0.5 * Math.cos(t * 0.95); // 0 → 1 → 0 平滑往返（两端减速停稳方便上下船）
        return { x: 0.5 + u * 11.0, y: 26.0, z: -104.2 - u * 1.1 };
      },
      "bamboo", "mover",
    );

    // 5) 东岸高台 T1：top 26.4，x ∈ [9, 19]，z ∈ [-122.5, -108.6]（与 M1 永不相撞：M1 最大东缘 8.3 < 9.0）
    this.addPlatform(14.0, 26.4, -115.55, 5.0, 1.4, 6.95, this.mats.counter, "normal", 0.14);
    this.addSupportBase(14.0, 25.0, -115.55, 9.4, -12, 13.3);
    this.addCheckpoint(3, 12.6, 26.4, -112.5, "蒸汽塔东台");
    this.addFloorArrow(13.0, 26.4, -120.0, 0, "#ff8a3d");
    this.addBannerSign("ice", 17.6, 26.4, -121.0, 1.45);
  }

  private buildStage4IceSlide(): void {
    // 1) 冰鲜大托盘 I1：top 26.4，x ∈ [6, 22]，z ∈ [-143.5, -122.5]（南缘接 T1 北缘 -122.5）
    this.addPlatform(14.0, 26.4, -133.0, 8.0, 1.4, 10.5, this.mats.iceFloor, "ice", 0.1, "iceFloor");
    this.addSupportBase(14.0, 25.0, -133.0, 15.4, -12, 20.4);
    this.iceZones.push({ x: 14.0, y: 26.4, z: -130.5, r: 8.6, h: 3.5 });
    // 碎冰块点缀在冰台两侧角落（纯装饰冰块，不挡主跑道）
    for (const [ix, iz] of [[7.6, -126.2], [20.4, -126.5], [7.4, -132.0]] as Array<[number, number]>) {
      const cube = new THREE.Mesh(new RoundedBoxGeometry(1.2, 1.0, 1.2, 2, 0.12), this.mats.ice);
      cube.position.set(ix, 26.4 + 0.5, iz); cube.rotation.y = ix * 0.7; cube.castShadow = true;
      this.group.add(cube);
    }

    // 2) 16m 宽琥珀冰糖晶墙（4 块晶砖铺满 x∈[6,22] 无法绕边，冻硬撞碎任意块开洞！）
    const zC = -137.5, wallH = 4.3, hy = wallH / 2, cy = 26.4 + hy;
    for (const bx of [8.0, 12.0, 16.0, 20.0]) this.addCandyBlock(bx, cy, zC, 2.0, hy, 0.45);
    this.candyPos.set(14.0, cy, zC);
    this.candyGlass = this.candyBlocks[0].mesh;
    // 两侧冰柱门框（贴在 x=6 / 22 边界外，不占冰台净宽）
    this.roundedBoxMesh(5.7, 28.7, zC, 0.6, 4.6, 1.1, 0.1, this.mats.ice);
    this.roundedBoxMesh(22.3, 28.7, zC, 0.6, 4.6, 1.1, 0.1, this.mats.ice);

    // 3) 冰滑梯：从冰台北缘 (z=-143.5, y=26.4) 斜降到 (z=-165.5, y=17.5)，两侧冰护栏骑在槽沿
    this.addSlopeBox(14.0, -143.5, 26.4, -165.5, 17.5, 6.0, 1.2, this.mats.iceFloor, "ice", "soupSlide");
    // 护栏中心放在净宽外侧 x = 14 ± (6.0 + 0.22)，内缘正好在 ±6.0 不侵占滑道宽
    for (const side of [-1, 1]) {
      this.addSlopeBox(14.0, -143.5, 26.4, -165.5, 17.5, 0.22, 1.0, this.mats.porcelainPlain, "ice", "iceRail", 0.55, side * 6.22);
    }
    this.addBannerSign("ice", 20.6, 26.4, -142.2, 1.35);

    // 4) 暖汤回暖台 W1：top 17.2，x ∈ [7, 21]，z ∈ [-181.5, -165.5]（南缘接冰滑梯北端 -165.5，低 0.3m 顺滑落台）
    this.addPlatform(14.0, 17.2, -173.5, 7.0, 1.4, 8.0, this.mats.wood, "wood", 0.14);
    this.addSupportBase(14.0, 15.8, -173.5, 13.4, -12, 15.4);
    this.addSoupBowl(17.8, 17.2, -169.2, "暖身热高汤");
    this.addCheckpoint(4, 14.6, 17.2, -168.6, "热汤回暖台");
    this.addBannerSign("slide", 19.2, 17.2, -178.6, 1.4);
    this.addFloorArrow(13.2, 17.2, -179.8, 0, "#ffb43b");
  }

  private buildStage5SoupSlide(): void {
    // 1) 热汤助滑大滑梯（金色热汤覆膜不锈钢斜盘）：(z=-181.5, y=17.2) → (z=-199.5, y=9.2)，南缘接 W1 北缘
    this.addSlopeBox(14.0, -181.5, 17.2, -199.5, 9.2, 5.0, 1.4, this.mats.soupSlide, "metal", "soupSlide");
    // 2) 末端上翘滑雪跳台唇（仰角约 26.6°）：(z=-199.5, y=9.2) → (z=-202.5, y=10.7)
    this.addSlopeBox(14.0, -199.5, 9.2, -202.5, 10.7, 5.0, 1.4, this.mats.soupSlide, "metal", "soupSlide");
    // 两侧不锈钢低护栏（在滑道净宽 [9,19] 外侧，不侵宽度）
    for (const side of [-1, 1]) {
      this.addSlopeBox(14.0, -181.5, 17.2, -199.5, 9.2, 0.2, 1.1, this.mats.porcelainPlain, "metal", "rail", 0.48, side * 5.2);
      this.addSlopeBox(14.0, -199.5, 9.2, -202.5, 10.7, 0.2, 1.1, this.mats.porcelainPlain, "metal", "rail", 0.48, side * 5.2);
    }

    // 3) 大峡谷（唇尖 -202.5 到对岸前沿 -215.5，净跨 13.0m）：谷底热汤视觉液面 y=-5.2（低于重生线 -4.2 不接触穿模）
    const chasmSoup = new THREE.Mesh(new THREE.PlaneGeometry(28, 13.4), this.mats.soup);
    chasmSoup.rotation.x = -Math.PI / 2; chasmSoup.position.set(14, -5.2, -209.0);
    this.group.add(chasmSoup);
    for (let i = 0; i < 5; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.8 + (i % 3) * 0.4, 0.06, 8, 24), new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.5 }));
      ring.rotation.x = Math.PI / 2; ring.position.set(7 + i * 3.5, -5.16, -209 + (i % 2 ? 2 : -2));
      this.group.add(ring);
    }
    // 峡谷两侧挡壁延伸（外侧厨房深沟侧壁视觉，防止从侧面看像纸片悬空）
    for (const sx of [3.2, 24.8]) {
      this.roundedBoxMesh(sx, 0, -209.0, 1.2, 24, 13.2, 0.1, this.mats.cabinetPanel);
    }

    // 4) 对岸着陆台 L1：拆成南段热汤缓冲滑毯 + 北段木案板，边对边拼接零重叠
    // 南段滑毯：z ∈ [-223.5, -215.5]，top 8.0（tag soupSlide 平地低摩擦滑过峡谷余势！）
    this.addPlatform(14.0, 8.0, -219.5, 8.0, 1.6, 4.0, this.mats.soupSlide, "wood", 0.12, "soupCarpet");
    // 北段干案板：z ∈ [-236.5, -223.5]，top 8.0
    this.addPlatform(14.0, 8.0, -230.0, 8.0, 1.6, 6.5, this.mats.wood, "wood", 0.14);
    this.addSupportBase(14.0, 6.4, -226.5, 15.4, -12, 20.4);

    // 5) 胖瘦双门屏风（z=-234.0，铺满 x∈[6,22] 不可绕；两门靠近中线一目了然）：左窄门（需汤≤60） vs 右宽门（门前跨小滚筒）
    const zD = -234.0, wallTop = 13.6, wallH = wallTop - 8.0, zHalfD = 0.4;
    this.addPlatform(8.4, wallTop, zD, 2.4, wallH, zHalfD, this.mats.screenTile, "normal", 0.06); // [6.0,10.8]
    this.addPlatform(13.35, wallTop, zD, 1.35, wallH, zHalfD, this.mats.screenTile, "normal", 0.06); // [12.0,14.7]
    this.addPlatform(20.05, wallTop, zD, 1.95, wallH, zHalfD, this.mats.screenTile, "normal", 0.06); // [18.1,22.0]
    // 左窄门净宽 1.2（x∈[10.8,12.0]）、净高 2.9（楣底 10.9）
    const dH = CFG.DOOR_CLEAR_W / 2;
    this.addPlatform(11.4, wallTop, zD, dH, wallTop - 10.9, zHalfD, this.mats.red, "wood", 0.05);
    for (const sx of [11.4 - dH - 0.06, 11.4 + dH + 0.06]) this.roundedBoxMesh(sx, 9.45, zD + 0.42, 0.12, 2.9, 0.12, 0.03, this.mats.red);
    // 右宽门净宽 3.4（x∈[14.7,18.1]）、净高 3.5（楣底 11.5），金色门框
    this.addPlatform(16.4, wallTop, zD, 1.7, wallTop - 11.5, zHalfD, this.mats.gold, "metal", 0.05);
    for (const sx of [14.64, 18.16]) this.roundedBoxMesh(sx, 9.75, zD + 0.42, 0.12, 3.5, 0.12, 0.03, this.mats.gold);
    this.addWallPlaque("fatDoor", 8.7, 11.4, zD + 0.4, 1.3);
    this.addWallPlaque("slam", 20.0, 11.4, zD + 0.4, 1.2);
    this.addFloorArrow(11.4, 8.0, -227.2, 0, "#2eb38f");
    this.addFloorArrow(16.4, 8.0, -226.4, 0, "#ffb43b");

    // 右宽门前的往复小擀面杖（含手柄 x∈[13.75,19.05]，不碰左门中心 11.4 通道、不碰屏风与墙）
    this.addRoller(-229.8, 8.0, 0.5, 16.4, 1.0, 1.05, 0.82);
  }
  private buildStage6RiverGoal(): void {
    // 1) 三级实木踏步从 L1（-236.5, top 8.0）上到 P5 观景台（top 12.0）：边对边精确拼接、落地实体无悬空
    this.addPlatform(14.0, 9.33, -237.4, 6.0, 9.33 - (-12), 0.9, this.mats.wood, "wood", 0.08);
    this.addPlatform(14.0, 10.67, -239.2, 6.0, 10.67 - (-12), 0.9, this.mats.wood, "wood", 0.08);
    this.addPlatform(14.0, 12.0, -242.55, 8.0, 1.6, 2.45, this.mats.wood, "wood", 0.14);
    this.addSupportBase(14.0, 10.4, -242.55, 15.4, -12, 4.3);
    this.addCheckpoint(5, 10.5, 12.0, -242.3, "面汤河观景台");
    this.addSoupBowl(18.4, 12.0, -242.6, "观汤小酌碗");
    this.addBannerSign("steam", 6.9, 12.0, -243.5, 1.3);

    // 2) 面汤大河：z ∈ [-265, -245]，内宽 x ∈ [2, 26]，液面 11.2
    this.addPlatform(14.0, 6.5, -255.0, 12.4, 2.0, 10.0, this.mats.tile, "normal", 0.05); // 河床顶 6.5
    this.addPlatform(1.6, 12.0, -255.0, 0.4, 5.5, 10.0, this.mats.porcelainPlain, "normal", 0.04); // 左池壁 [1.2,2.0]
    this.addPlatform(26.4, 12.0, -255.0, 0.4, 5.5, 10.0, this.mats.porcelainPlain, "normal", 0.04); // 右池壁 [26,26.8]
    // 左外岸道 x ∈ [-2.8, 1.2] 与右外岸道 x ∈ [26.8, 30.8]（与池壁外缘/北岸精确边对边）
    this.addPlatform(-0.8, 12.0, -261.0, 2.0, 2.0, 16.0, this.mats.tile, "normal", 0.06);
    this.addPlatform(28.8, 12.0, -261.0, 2.0, 2.0, 16.0, this.mats.tile, "normal", 0.06);

    this.soupRiverMesh = new THREE.Mesh(new THREE.PlaneGeometry(24.0, 20.0), new THREE.MeshStandardMaterial({
      color: 0xf6b33c, emissive: 0xa85a00, emissiveIntensity: 0.28, roughness: 0.14, metalness: 0.05,
    }));
    this.soupRiverMesh.rotation.x = -Math.PI / 2;
    this.soupRiverMesh.position.set(14.0, this.soupRiver.surfaceY, -255.0);
    this.group.add(this.soupRiverMesh);
    this.soupSources.push({ x: 14, y: this.soupRiver.surfaceY, z: -255, radius: 12, surfaceY: this.soupRiver.surfaceY, label: "沸腾面汤河", kind: "river" });
    // 河面漂浮葱花与油花圈（平贴液面 +0.02，不挡游动）
    for (let i = 0; i < 10; i++) {
      const px = 4.5 + (i * 2.3) % 19, pz = -247.5 - ((i * 3.7) % 15);
      const scallion = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.09, 8, 16), new THREE.MeshStandardMaterial({ color: 0x4ec96b, roughness: 0.4 }));
      scallion.rotation.x = Math.PI / 2; scallion.position.set(px, this.soupRiver.surfaceY + 0.02, pz);
      this.group.add(scallion);
    }

    // 3) 三块会带着人漂的移动竹排（movers 注册位移携带；彼此 Z 间距 6m 永不相撞）
    const makeRaftGroup = (r: number) => {
      const g = new THREE.Group();
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.36, 36), this.mats.bambooTop);
      disc.castShadow = true; disc.receiveShadow = true;
      g.add(disc);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(r - 0.02, 0.08, 8, 36), this.mats.bambooDark);
      rim.rotation.x = Math.PI / 2; rim.position.y = 0.14;
      g.add(rim);
      return g;
    };
    this.addMovingPlatform(makeRaftGroup(2.6), 2.6, 0.18, 2.6, { x: 9.5, y: 11.87, z: -248.8 }, (t) => ({ x: 9.5 + Math.sin(t * 1.25) * 3.2, y: 11.87 + Math.sin(t * 1.8) * 0.04, z: -248.8 }), "bamboo", "raft", true, 2.6);
    this.addMovingPlatform(makeRaftGroup(2.6), 2.6, 0.18, 2.6, { x: 18.0, y: 11.87, z: -254.8 }, (t) => ({ x: 18.0 + Math.sin(t * 1.25 + Math.PI) * 3.2, y: 11.87 + Math.cos(t * 1.7) * 0.04, z: -254.8 }), "bamboo", "raft", true, 2.6);
    this.addMovingPlatform(makeRaftGroup(2.6), 2.6, 0.18, 2.6, { x: 14.0, y: 11.87, z: -260.8 }, (t) => ({ x: 14.0 + Math.sin(t * 1.05 + 1.2) * 2.4, y: 11.87 + Math.sin(t * 1.9) * 0.04, z: -260.8 }), "bamboo", "raft", true, 2.6);

    // 4) 北岸高台 E：top 12.0，x ∈ [1.2, 26.8]，z ∈ [-277, -265]（与河 minZ -265、两侧外岸精确相接）
    this.addPlatform(14.0, 12.0, -271.0, 12.8, 1.6, 6.0, this.mats.wood, "wood", 0.14);
    // E 后方背景厨房大台面（填实窗台后方视野，略低 0.2m 分出层次）
    this.addPlatform(14.0, 11.8, -302.0, 16.8, 2.0, 25.0, this.mats.tile, "normal", 0.08);

    // 大排油烟机（吸走蒸汽潮的现实解释；底部 y=29 高于一切跳跃轨迹，纯高空装饰）
    this.addRangeHood(14.0, 32.5, -271.0);

    // 5) 蒸汽潮云墙组（初始隐藏）
    this.buildChaseCloud();

    // 6) 终点金芒果大果冻与窗台金铃圣地
    this.addJelly(14.0, 12.0, -272.0, 5.6, 1.2, 4.4, 0xffb92e, 0xffe680, true);
    this.addFloorArrow(14.0, 12.0, -267.5, 0, "#ffb43b");
    this.addPlatform(14.0, 17.2, -285.25, 7.0, 1.6, 5.75, this.mats.wood, "wood", 0.14);
    this.addSupportBase(14.0, 15.6, -285.25, 13.4, 11.8, 10.9);

    // 铜铃拱门（位于窗台北侧不挡光圈）
    this.addPlatform(9.6, 23.6, -287.4, 0.22, 6.4, 0.22, this.mats.darkWood, "wood", 0.04);
    this.addPlatform(18.4, 23.6, -287.4, 0.22, 6.4, 0.22, this.mats.darkWood, "wood", 0.04);
    this.roundedBoxMesh(14.0, 23.75, -287.4, 9.6, 0.45, 0.45, 0.08, this.mats.darkWood);

    const bellPts = [
      new THREE.Vector2(0.0, 1.6), new THREE.Vector2(0.45, 1.55), new THREE.Vector2(0.85, 1.1),
      new THREE.Vector2(1.15, 0.3), new THREE.Vector2(1.42, 0.0), new THREE.Vector2(1.28, -0.05),
      new THREE.Vector2(1.0, 0.3), new THREE.Vector2(0.0, 0.6),
    ];
    this.goalBellMesh = new THREE.Mesh(new THREE.LatheGeometry(bellPts, 40), this.mats.gold);
    this.goalBellMesh.position.set(14.0, this.goalBellPos.y - 2.1, -287.4);
    this.goalBellMesh.castShadow = true;
    this.group.add(this.goalBellMesh);
    // 铃锤小红穗
    const clapper = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), this.mats.red);
    clapper.position.set(0, 0.12, 0);
    this.goalBellMesh.add(clapper);

    this.goalRingMesh = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 0.05, 48), new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.72 }));
    this.goalRingMesh.position.set(14.0, 17.24, -285.5);
    this.group.add(this.goalRingMesh);
    this.goalPos.set(14.0, 18.4, -285.5);
    this.goalBellPos.set(14.0, 21.4, -285.5);

    // 小花盆在窗台远角
    for (const px of [8.2, 19.8]) {
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.68, 0.9, 24), new THREE.MeshStandardMaterial({ color: 0xd9774a, roughness: 0.6 }));
      pot.position.set(px, 17.65, -289.4); pot.castShadow = true;
      this.group.add(pot);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const petal = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), new THREE.MeshStandardMaterial({ color: i % 2 ? 0xff7fa8 : 0xffb347 }));
        petal.position.set(px + Math.cos(a) * 0.34, 18.28, -289.4 + Math.sin(a) * 0.34);
        this.group.add(petal);
      }
    }

    // 后墙大圆拱花窗 + 窗外阳光城市（中心 x=14，挂在后墙 -338 前）
    this.buildFloralWindow(14.0, 27.5, -336.8);
  }

  private buildFloralWindow(cx: number, cy: number, wz: number): void {
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x2f7c67, roughness: 0.42 });
    const W = 26, H = 23;
    this.roundedBoxMesh(cx - W / 2, cy, wz, 0.9, H, 0.7, 0.1, frameMat);
    this.roundedBoxMesh(cx + W / 2, cy, wz, 0.9, H, 0.7, 0.1, frameMat);
    this.roundedBoxMesh(cx, cy + H / 2, wz, W + 0.9, 0.9, 0.7, 0.1, frameMat);
    this.roundedBoxMesh(cx, cy - H / 2, wz, W + 1.4, 0.7, 1.4, 0.1, frameMat);
    // 窗棂十字格
    this.roundedBoxMesh(cx, cy, wz - 0.05, 0.32, H, 0.3, 0.05, frameMat);
    this.roundedBoxMesh(cx, cy + 2, wz - 0.05, W, 0.32, 0.3, 0.05, frameMat);

    const skyTex = this.canvasTex(512, 512, (g, w, h) => {
      const gr = g.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "#5eb9ff"); gr.addColorStop(0.65, "#bfe8ff"); gr.addColorStop(1, "#ffe9b8");
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      g.fillStyle = "#fff6cc"; g.beginPath(); g.arc(385, 110, 46, 0, Math.PI * 2); g.fill();
      g.fillStyle = "rgba(255,250,230,0.85)";
      for (const [sx, sy, sr] of [[100, 90, 26], [130, 84, 34], [162, 94, 24], [290, 150, 22], [318, 144, 28]]) {
        g.beginPath(); g.arc(sx, sy, sr, 0, Math.PI * 2); g.fill();
      }
      const rng = mulberry32(77);
      for (let x = 0; x < 512; x += 34) {
        const bh = 70 + rng() * 150;
        g.fillStyle = ["#f4a988", "#a6d8c8", "#f7d38a", "#b6c8ef", "#f2b6c6"][Math.floor(rng() * 5)];
        g.fillRect(x, 512 - bh, 32, bh);
        g.fillStyle = "rgba(40,60,90,0.24)";
        for (let wy = 512 - bh + 12; wy < 496; wy += 20) g.fillRect(x + 8, wy, 7, 9);
      }
    }, 1, 1);
    skyTex.wrapS = skyTex.wrapT = THREE.ClampToEdgeWrapping;
    const skyPlane = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.5, H - 0.5), new THREE.MeshBasicMaterial({ map: skyTex }));
    skyPlane.position.set(cx, cy, wz - 0.42);
    this.group.add(skyPlane);
  }

  private addRangeHood(cx: number, topY: number, cz: number): void {
    const steelMat = new THREE.MeshStandardMaterial({ color: 0xdde5ec, roughness: 0.26, metalness: 0.6 });
    const darkIn = new THREE.MeshStandardMaterial({ color: 0x39434c, roughness: 0.5, metalness: 0.4 });
    // 四棱台方喇叭罩（CylinderGeometry 4 段旋转 45° 即成方锥台）
    const hoodGeo = new THREE.CylinderGeometry(2.8, 8.2, 4.6, 4, 1, false);
    const hood = new THREE.Mesh(hoodGeo, steelMat);
    hood.rotation.y = Math.PI / 4;
    hood.position.set(cx, topY, cz);
    hood.castShadow = true;
    this.group.add(hood);
    const duct = new THREE.Mesh(new THREE.BoxGeometry(4.2, 26, 4.2), steelMat);
    duct.position.set(cx, topY + 14, cz);
    this.group.add(duct);
    // 底口深色滤网与暖黄灯圈
    const filter = new THREE.Mesh(new THREE.BoxGeometry(11.2, 0.2, 11.2), darkIn);
    filter.position.set(cx, topY - 2.25, cz);
    this.group.add(filter);
    this.fanBlades = new THREE.Group();
    this.fanBlades.position.set(cx, topY - 2.38, cz);
    for (let i = 0; i < 4; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.08, 0.9), steelMat);
      blade.rotation.y = (i / 4) * Math.PI * 2;
      blade.position.set(Math.cos((i / 4) * Math.PI * 2) * 2.2, 0, -Math.sin((i / 4) * Math.PI * 2) * 2.2);
      this.fanBlades.add(blade);
    }
    this.group.add(this.fanBlades);
    const lightRing = new THREE.Mesh(new THREE.TorusGeometry(6.8, 0.12, 8, 32), new THREE.MeshBasicMaterial({ color: 0xffe9a8 }));
    lightRing.rotation.x = Math.PI / 2;
    lightRing.position.set(cx, topY - 2.36, cz);
    this.group.add(lightRing);
  }

  private ensurePuffTexture(): THREE.CanvasTexture {
    if (this.chasePuffTex) return this.chasePuffTex;
    const c = document.createElement("canvas");
    c.width = 128; c.height = 128;
    const ctx = c.getContext("2d")!;
    const gr = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    gr.addColorStop(0, "rgba(255,253,248,0.95)");
    gr.addColorStop(0.45, "rgba(255,250,240,0.62)");
    gr.addColorStop(0.8, "rgba(255,248,236,0.2)");
    gr.addColorStop(1, "rgba(255,248,236,0)");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, 128, 128);
    this.chasePuffTex = new THREE.CanvasTexture(c);
    this.chasePuffTex.colorSpace = THREE.SRGBColorSpace;
    return this.chasePuffTex;
  }

  private buildChaseCloud(): void {
    const g = new THREE.Group();
    // 软径向渐变雾团贴图（没有硬圆边，像真正蓬松蒸汽云）
    const sharedPuff = this.ensurePuffTexture();
    for (let i = 0; i < 22; i++) {
      const mat = new THREE.SpriteMaterial({ map: sharedPuff, color: 0xffffff, transparent: true, opacity: 0.62, depthWrite: false });
      const sp = new THREE.Sprite(mat);
      const col = i % 11;
      const row = Math.floor(i / 11);
      const bx = (col - 5) * 2.7 + (row % 2 ? 1.3 : 0); // 局部以 0 为中心 → 世界 x ∈ [-1.5, 29.5] 覆盖河面
      const by = 14.5 + ((col * 5) % 4) * 1.5 + row * 4.5;
      const s = (row === 0 ? 8.5 : 7.0) + ((i * 7) % 4) * 0.9;
      sp.position.set(bx, by, (row - 0.5) * 2.2);
      sp.scale.set(s, s, 1);
      sp.userData = { baseS: s, baseY: by, baseX: bx, baseOp: 0.62 };
      g.add(sp);
      this.chase.blobs.push(sp);
    }
    // 底部地面滚烫推进锋线（局部 x=0 居中于河道！清晰告诉玩家潮的推进线在哪）
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xffb04d, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(28, 2.2), glowMat);
    glow.rotation.x = -Math.PI / 2;
    glow.position.set(0, 12.12, -0.8);
    g.add(glow);
    g.position.set(14, 0, this.chase.startZ);
    g.visible = false;
    this.group.add(g);
    this.chase.group = g;
  }

  private addRoller(z: number, topY: number, phase: number, baseX = 0, sweepAmp = 2.6, halfLen = 2.8, radius = 1.0): void {
    const g = new THREE.Group();
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, halfLen * 2, 32), this.mats.wood);
    cyl.rotation.z = Math.PI / 2;
    cyl.castShadow = true; cyl.receiveShadow = true;
    g.add(cyl);
    // 防滑纹圈（随滚动旋转的视觉细节）
    for (const fx of [-0.6, 0, 0.6]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.002, 0.025, 6, 28), this.mats.bambooDark);
      ring.rotation.y = Math.PI / 2;
      ring.position.x = fx * halfLen;
      g.add(ring);
    }
    for (const sx of [-1, 1]) {
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.26, radius * 0.3, 0.7, 16), this.mats.darkWood);
      grip.rotation.z = Math.PI / 2;
      grip.position.x = sx * (halfLen + 0.3);
      g.add(grip);
    }
    g.position.set(baseX, topY + radius, z);
    this.group.add(g);

    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.kinematicPositionBased().setTranslation(baseX, topY + radius, z));
    const col = this.world.createCollider(this.R.ColliderDesc.cylinder(halfLen, radius).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }).setFriction(0.6), body);
    this.metaMap.set(col.handle, { kind: "wood", tag: "roller" });
    for (const sx of [-1, 1]) {
      const hc = this.world.createCollider(
        this.R.ColliderDesc.cylinder(0.32, 0.28).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }).setTranslation(sx * (halfLen + 0.3), 0, 0),
        body,
      );
      this.metaMap.set(hc.handle, { kind: "wood", tag: "roller" });
    }
    this.rollers.push({ group: g, body, x: baseX, baseX, y: topY + radius, z, halfLen, radius, phase, velX: 0, sweepAmp });
  }

  private buildScenery(): void {
    // 两侧远处悬挂红灯笼（x=-24 / 48，完全在跑道外）
    const lanternGeo = new THREE.SphereGeometry(1.3, 18, 14);
    lanternGeo.scale(1, 0.82, 1);
    const lanternMat = new THREE.MeshStandardMaterial({ color: 0xe8403a, emissive: 0xb32218, emissiveIntensity: 0.4, roughness: 0.45 });
    const lanterns = new THREE.InstancedMesh(lanternGeo, lanternMat, 32);
    const m4 = new THREE.Matrix4();
    let li = 0;
    for (let i = 0; i < 16; i++) {
      const z = 6 - i * 21;
      for (const x of [-24, 48]) {
        m4.makeTranslation(x, 32 + Math.sin(i * 1.7) * 1.4, z);
        lanterns.setMatrixAt(li++, m4);
      }
    }
    lanterns.count = li;
    this.group.add(lanterns);
    const cordGeo = new THREE.CylinderGeometry(0.035, 0.035, 22, 6);
    const cordMat = new THREE.MeshBasicMaterial({ color: 0x4a2c1a });
    const cords = new THREE.InstancedMesh(cordGeo, cordMat, li);
    for (let i = 0; i < li; i++) {
      lanterns.getMatrixAt(i, m4);
      const px = m4.elements[12], py = m4.elements[13], pz = m4.elements[14];
      m4.makeTranslation(px, py + 11.2, pz);
      cords.setMatrixAt(i, m4);
    }
    this.group.add(cords);

    // 地面远处的酱醋大坛与面粉袋堆（在 y=-12 地面，远离支撑结构 x=-22 / x=46）
    for (const [bx, bz, col] of [[-22, -20, 0x2b1810], [48, -32, 0x6e2412], [-22, -110, 0x2b1810], [48, -140, 0x6e2412], [-20, -230, 0x6e2412], [46, -255, 0x2b1810]] as Array<[number, number, number]>) {
      const bm = new THREE.MeshPhysicalMaterial({ color: col, roughness: 0.16, clearcoat: 1 });
      const b = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 3.2, 11, 28), bm);
      b.position.set(bx, -6.5, bz); b.castShadow = true;
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 2.0, 3.0, 24), bm);
      neck.position.set(bx, 0.2, bz);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.35, 0.6, 24), this.mats.red);
      cap.position.set(bx, 2.0, bz);
      this.group.add(b, neck, cap);
    }
    // 面粉麻袋堆（圆角软包造型，摆在两侧远处地面）
    for (const [sx, sz] of [[-16, -60], [-15, -65], [34, -170], [35, -176], [34, -214]]) {
      const bag = new THREE.Mesh(new RoundedBoxGeometry(3.4, 2.4, 2.4, 4, 0.7), new THREE.MeshStandardMaterial({ color: 0xefe2c4, roughness: 0.85 }));
      bag.position.set(sx, -12 + 1.2, sz); bag.rotation.y = sz * 0.3; bag.castShadow = true;
      this.group.add(bag);
    }
  }

  private lineCoins(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, n: number): void {
    for (let i = 0; i < n; i++) {
      const t = n <= 1 ? 0 : i / (n - 1);
      this.coins.push({ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, z: z0 + (z1 - z0) * t, got: false, phase: i * 0.4 });
    }
  }

  private arcCoins(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, peakExtra: number, n: number): void {
    for (let i = 0; i < n; i++) {
      const t = n <= 1 ? 0 : i / (n - 1);
      const y = y0 + (y1 - y0) * t + 4 * peakExtra * t * (1 - t);
      this.coins.push({ x: x0 + (x1 - x0) * t, y, z: z0 + (z1 - z0) * t, got: false, phase: i * 0.4 });
    }
  }

  private buildCoinsMeshes(): void {
    // 小巧葱花圈（外径约 0.47m，绿环金心），不再是大绿泳圈
    const geo = new THREE.TorusGeometry(0.18, 0.05, 10, 20);
    const mat = new THREE.MeshStandardMaterial({ color: 0x4fd67a, emissive: 0x1f9a48, emissiveIntensity: 0.32, roughness: 0.28 });
    const coreGeo = new THREE.SphereGeometry(0.078, 10, 8);
    const coreMat = new THREE.MeshStandardMaterial({ color: 0xffd45e, emissive: 0xd98a00, emissiveIntensity: 0.35, roughness: 0.22 });
    this.coinMesh = new THREE.InstancedMesh(geo, mat, 160);
    this.coinCoreMesh = new THREE.InstancedMesh(coreGeo, coreMat, 160);
    this.coinMesh.frustumCulled = false;
    this.coinCoreMesh.frustumCulled = false;
    this.group.add(this.coinMesh, this.coinCoreMesh);
  }

  /** 通用终点金铃拱门与光圈（创建 goalBellMesh/goalRingMesh 与 goalPos） */
  private buildGoalShrine(cx: number, floorY: number, cz: number, archMat: THREE.Material | null = null): void {
    const mat = archMat ?? this.mats.darkWood;
    this.addPlatform(cx - 4.4, floorY + 6.4, cz - 1.6, 0.24, 6.4, 0.24, mat, "wood", 0.04);
    this.addPlatform(cx + 4.4, floorY + 6.4, cz - 1.6, 0.24, 6.4, 0.24, mat, "wood", 0.04);
    this.roundedBoxMesh(cx, floorY + 6.5, cz - 1.6, 9.8, 0.45, 0.45, 0.08, mat);
    const bellPts = [
      new THREE.Vector2(0.0, 1.6), new THREE.Vector2(0.45, 1.55), new THREE.Vector2(0.85, 1.1),
      new THREE.Vector2(1.15, 0.3), new THREE.Vector2(1.42, 0.0), new THREE.Vector2(1.28, -0.05),
      new THREE.Vector2(1.0, 0.3), new THREE.Vector2(0.0, 0.6),
    ];
    this.goalBellMesh = new THREE.Mesh(new THREE.LatheGeometry(bellPts, 40), this.mats.gold);
    this.goalBellMesh.position.set(cx, floorY + 4.4, cz - 1.6);
    this.goalBellMesh.castShadow = true;
    this.group.add(this.goalBellMesh);
    this.goalRingMesh = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 0.05, 48), new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.75 }));
    this.goalRingMesh.position.set(cx, floorY + 0.04, cz);
    this.group.add(this.goalRingMesh);
    // 柔和终点光柱信标（无碰撞，从低处远眺即可定位金铃）
    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(1.3, 2.1, 22, 32, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffd75e, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }),
    );
    beacon.position.set(cx, floorY + 11.2, cz);
    const goldRing = new THREE.Mesh(new THREE.TorusGeometry(2.55, 0.1, 10, 48), new THREE.MeshStandardMaterial({ color: 0xffd24d, emissive: 0xd98a00, emissiveIntensity: 0.45, roughness: 0.25 }));
    goldRing.rotation.x = Math.PI / 2;
    goldRing.position.set(cx, floorY + 0.08, cz);
    this.group.add(beacon, goldRing);
    this.goalPos.set(cx, floorY + 1.2, cz);
    this.goalBellPos.set(cx, floorY + 5.6, cz);
  }

  /** 后厨大风扇（纯视觉风机 + 扇叶高速旋转，吹出的风由 windZones 提供真实推力） */
  private addWindFanVisual(x: number, floorY: number, z: number, faceYaw: number): void {
    const g = new THREE.Group();
    g.position.set(x, floorY, z);
    g.rotation.y = faceYaw;
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.28, 1.5, 12), this.mats.darkMetalStove);
    stand.position.y = 0.75;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 0.18, 20), this.mats.darkMetalStove);
    base.position.y = 0.09;
    g.add(stand, base);
    const cage = new THREE.Mesh(new THREE.TorusGeometry(1.9, 0.12, 10, 32), this.mats.steelPlain);
    cage.position.set(0, 2.6, 0);
    const backCage = new THREE.Mesh(new THREE.TorusGeometry(1.65, 0.08, 8, 28), this.mats.steelPlain);
    backCage.position.set(0, 2.6, -0.28);
    g.add(cage, backCage);
    const rotor = new THREE.Group();
    rotor.position.set(0, 2.6, 0.05);
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Mesh(new THREE.SphereGeometry(0.85, 12, 8), new THREE.MeshStandardMaterial({ color: 0x9fd8ef, roughness: 0.3, metalness: 0.3 }));
      blade.scale.set(0.65, 1.0, 0.08);
      blade.position.set(Math.sin((i / 3) * Math.PI * 2) * 0.75, Math.cos((i / 3) * Math.PI * 2) * 0.75, 0);
      blade.rotation.z = -(i / 3) * Math.PI * 2;
      rotor.add(blade);
    }
    const hub = new THREE.Mesh(new THREE.SphereGeometry(0.32, 14, 10), this.mats.red);
    rotor.add(hub);
    g.add(rotor);
    this.windFanRotors.push(rotor);
    this.group.add(g);
  }

  /** 蒸汽加速环（竖立圆环，法线 nx,ny,nz 指向推进方向；穿过环内触发 onBoostRing） */
  private addBoostRing(x: number, y: number, z: number, nx = 0, ny = 0, nz = -1, radius = 2.5): void {
    const l = Math.hypot(nx, ny, nz) || 1;
    const ux = nx / l, uy = ny / l, uz = nz / l;
    const group = new THREE.Group();
    group.position.set(x, y, z);
    // 圆环默认在 XY 平面（法线 +Z），旋转对齐到 (ux,uy,uz)
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(ux, uy, uz));
    const holder = new THREE.Group();
    holder.quaternion.copy(q);
    const ringMat = new THREE.MeshStandardMaterial({ color: 0xffbe3b, emissive: 0xb86a00, emissiveIntensity: 0.25, metalness: 0.55, roughness: 0.22 });
    const torus = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.22, 14, 56), ringMat);
    torus.castShadow = true;
    holder.add(torus);
    const innerRim = new THREE.Mesh(new THREE.TorusGeometry(radius - 0.22, 0.05, 8, 56), new THREE.MeshBasicMaterial({ color: 0xfff0a8, toneMapped: false }));
    holder.add(innerRim);
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xffe49a, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(radius - 0.2, 48), glowMat);
    holder.add(disc);
    // 外圈旋转金珠挂饰（转动 holder 外圈的小珠子组体现风感：用独立 rotGroup 挂在 group 下）
    group.add(holder);
    const spinGroup = new THREE.Group();
    spinGroup.quaternion.copy(q);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const bead = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), new THREE.MeshBasicMaterial({ color: 0xfff3b0, toneMapped: false }));
      bead.position.set(Math.cos(a) * (radius + 0.34), Math.sin(a) * (radius + 0.34), 0);
      spinGroup.add(bead);
    }
    group.add(spinGroup);
    this.group.add(group);
    this.boostRings.push({ x, y, z, r: radius - 0.1, nx: ux, ny: uy, nz: uz, cooldown: 0, group: spinGroup, glowMat });
  }

  private buildSoupOrbMesh(): void {
    const count = Math.max(1, this.soupOrbs.length);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffc83d, toneMapped: false });
    this.soupOrbMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.32, 16, 12), mat, count);
    this.soupOrbMesh.frustumCulled = false;
    this.soupOrbMesh.count = 0;
    this.group.add(this.soupOrbMesh);
    this.updateSoupOrbs();
  }

  private updateSoupOrbs(): void {
    if (!this.soupOrbMesh) return;
    let n = 0;
    for (let i = 0; i < this.soupOrbs.length; i++) {
      const o = this.soupOrbs[i];
      if (o.got) continue;
      const bob = Math.sin(this.time * 3.2 + i * 0.7) * 0.12;
      const pulse = 1 + Math.sin(this.time * 6 + i) * 0.12;
      this._p.set(o.x, o.y + bob, o.z);
      this._q.identity();
      this._s.setScalar(pulse);
      this._m4.compose(this._p, this._q, this._s);
      this.soupOrbMesh.setMatrixAt(n++, this._m4);
    }
    this.soupOrbMesh.count = n;
    this.soupOrbMesh.instanceMatrix.needsUpdate = true;
  }

  private orbLine(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, n: number, arcH = 0): void {
    for (let i = 0; i < n; i++) {
      const t = n <= 1 ? 0 : i / (n - 1);
      const y = y0 + (y1 - y0) * t + 4 * arcH * t * (1 - t);
      this.soupOrbs.push({ x: x0 + (x1 - x0) * t, y, z: z0 + (z1 - z0) * t, got: false });
    }
  }

  private addSuperJelly(x: number, floorTopY: number, z: number, w = 5.2, h = 1.5, d = 5.2): Jelly {
    const j = this.addJelly(x, floorTopY, z, w, h, d, 0xff3d6e, undefined, false, true);
    return j;
  }

  // ================= 通用高空装饰与关卡工具 =================

  /** 食盒/托盘叠层浮岛：2m 厚实心台面（1:1 碰撞）+ 下方纯视觉内收缩边食盒叠层（不占路面不碰弹起） */
  private addSkyIsland(cx: number, topY: number, cz: number, hx: number, hz: number, style: "wood" | "porcelain" | "bamboo" = "wood", thick = 2.0): void {
    const mat = style === "wood" ? this.mats.wood : style === "porcelain" ? this.mats.porcelainPlain : this.mats.bambooTop;
    const kind: SurfaceKind = style === "wood" ? "wood" : "normal";
    this.addPlatform(cx, topY, cz, hx, thick, hz, mat, kind, 0.2);
    const w = hx * 2, d = hz * 2;
    if (style === "wood") {
      // 底部两层内收木食盒抽屉装饰（全在台面厚度之下，纯视觉）
      this.roundedBoxMesh(cx, topY - thick - 0.65, cz, w * 0.88, 1.3, d * 0.88, 0.16, this.mats.darkWood);
      this.roundedBoxMesh(cx, topY - thick - 1.85, cz, w * 0.72, 1.1, d * 0.72, 0.16, this.mats.wood);
      this.roundedBoxMesh(cx, topY - thick - 2.5, cz, w * 0.5, 0.35, d * 0.5, 0.08, this.mats.gold);
    } else if (style === "porcelain") {
      // 青花瓷盘底托
      this.roundedBoxMesh(cx, topY - thick - 0.45, cz, w * 0.8, 0.9, d * 0.8, 0.22, this.mats.porcelain);
      this.roundedBoxMesh(cx, topY - thick - 1.2, cz, w * 0.56, 0.6, d * 0.56, 0.2, this.mats.porcelainPlain);
    } else {
      this.roundedBoxMesh(cx, topY - thick - 0.55, cz, w * 0.88, 1.1, d * 0.88, 0.16, this.mats.bamboo);
    }
  }

  /** 灯笼立柱：立柱 1:1 实体碰撞（绝不穿模），灯笼挂在悬挑臂外端（高 2.9m 且在台沿外侧悬空处） */
  private addLanternPost(x: number, floorY: number, z: number, outSignX: number): void {
    this.addPlatform(x, floorY + 3.1, z, 0.1, 3.1, 0.1, this.mats.red, "wood", 0.03);
    const armLen = 0.78;
    this.roundedBoxMesh(x + outSignX * armLen * 0.5, floorY + 3.0, z, armLen, 0.09, 0.09, 0.02, this.mats.darkWood);
    const lx = x + outSignX * (armLen - 0.08), ly = floorY + 2.52;
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.32, 20, 14), new THREE.MeshPhysicalMaterial({
      color: 0xe83a2c, emissive: 0xff4d1a, emissiveIntensity: 0.36, roughness: 0.3, clearcoat: 0.6,
    }));
    body.scale.set(1, 0.84, 1);
    body.position.set(lx, ly, z);
    const capT = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.08, 12), this.mats.gold);
    capT.position.set(lx, ly + 0.27, z);
    const capB = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.13, 0.08, 12), this.mats.gold);
    capB.position.set(lx, ly - 0.27, z);
    this.group.add(body, capT, capB);
  }

  /** 带实体细杆碰撞的图标吊旗（细杆 1:1 cuboid 碰撞；放在边角不挡主航线） */
  private addSolidBanner(kind: IconKind, x: number, floorY: number, z: number, scale = 1.4): void {
    this.addBannerSign(kind, x, floorY, z, scale);
    this.addPlatform(x, floorY + 4.25, z, 0.09, 4.25, 0.09, this.mats.bambooDark, "wood", 0.02);
  }

  /** 金边蒸汽环强化：环中心放一颗发光小风车星，提示这是加速环而非普通装饰 */
  private decorateBoostRing(x: number, y: number, z: number, nx = 0, ny = 0, nz = -1): void {
    this.addBoostRing(x, y, z, nx, ny, nz, 2.75);
    const l = Math.hypot(nx, ny, nz) || 1;
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(nx / l, ny / l, nz / l));
    for (const side of [-1, 1]) {
      const fin = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.8, 4), this.mats.red);
      fin.position.set(side * 3.25, 0, 0);
      fin.rotation.z = side * -Math.PI / 2;
      g.add(fin);
    }
    this.group.add(g);
  }

  /** 为风区生成流动风线与侧向大风扇视觉 */
  private buildWindZoneVisuals(): void {
    const mat = new THREE.MeshBasicMaterial({ color: 0xd8f6ff, transparent: true, opacity: 0.92, depthWrite: false });
    const geo = new THREE.SphereGeometry(1, 10, 8);
    this.windZones.forEach((wz, zi) => {
      const wl = Math.hypot(wz.ax, wz.az) || 1;
      const ux = wz.ax / wl, uz = wz.az / wl;
      const px = -uz, pz = ux;
      const span = Math.abs(wz.hx * ux) + Math.abs(wz.hz * uz);
      for (let i = 0; i < 20; i++) {
        const m = new THREE.Mesh(geo, mat);
        const lat = (this.rand() - 0.5) * 2 * (Math.abs(px * wz.hx) + Math.abs(pz * wz.hz)) * 0.88;
        const y = wz.y0 + 3 + this.rand() * Math.max(4, (wz.y1 - wz.y0) - 10);
        const t0 = (this.rand() - 0.5) * span * 1.8;
        m.rotation.y = Math.atan2(ux, uz);
        m.position.set(wz.x + ux * t0 + px * lat, y, wz.z + uz * t0 + pz * lat);
        this.group.add(m);
        this.windStreaks.push({ mesh: m, zoneIdx: zi, ox: wz.x + px * lat, oz: wz.z + pz * lat, offLatX: px * lat, offLatZ: pz * lat, y, t: t0, speed: wl * 1.65, seed: i * 0.37 + zi });
      }
      // 风机台架：放在来风一侧外侧空中（风机扇叶中心高 standTop+2.6 ≈ 走廊飞行高度 38m，风向与物理推力一致）
      const faceYaw = Math.atan2(ux, uz);
      const fx = wz.x - ux * (wz.hx + 3.6), fz = wz.z - uz * (wz.hz + 0.5);
      const standTop = 35.5;
      this.addPlatform(fx, standTop, fz, 2.6, 2.0, 2.6, this.mats.wood, 'wood', 0.1);
      this.addWindFanVisual(fx, standTop, fz, faceYaw);
    });
  }

  // ================= 第 2 关：喷汁云海（尾喷远飞 + 加速环 + 风廊 + 俯冲） =================
  private buildChapter2(): void {
    this.chapterName = "喷汁云海";
    this.flightAssist = true;
    this.startSoup = 90;
    this.startPos.set(0, 35.4, 7.5);
    this.startCamYaw = 0;
    this.goldTime = 45;
    this.silverTime = 78;
    this.skyBackground = 0xfbe6c8;
    this.goalRadius = 3.3;
    const noodleSpots: Array<{ x: number; y: number; z: number; len: number }> = [];

    // ---- 天空与后厨外壳（远端大瓷砖墙围出巨大空间感，云海在脚下） ----
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(360, 560), new THREE.MeshStandardMaterial({ color: 0xe6c89a, roughness: 0.92 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, -12, -120); floor.receiveShadow = true;
    this.group.add(floor);
    const wallMat = this.matWithRepeat(this.mats.tile, 36, 26);
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(360, 210, 1.2), wallMat);
    backWall.position.set(0, 85, -395); this.group.add(backWall);
    const frontWall = new THREE.Mesh(new THREE.BoxGeometry(360, 210, 1.2), wallMat);
    frontWall.position.set(0, 85, 95); this.group.add(frontWall);
    for (const sx of [-165, 165]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(1.2, 210, 500), wallMat);
      w.position.set(sx, 85, -150); this.group.add(w);
    }
    this.buildFloralWindow(0, 62, -393);

    // 脚下大云海（远离飞行高度，绝不糊镜头） + 两侧高空碎云带
    this.buildCloudLayer(0, 4, -120, 200, 380, 130);
    this.buildCloudLayer(-38, 26, -95, 26, 240, 30);
    this.buildCloudLayer(38, 26, -95, 26, 240, 30);

    // 远处两侧巨型竹蒸笼塔与晾面木架（x=±32 远离航道，烟囱白汽滚滚，超强纵深地标）
    for (const side of [-1, 1]) {
      const bx = side * 32;
      this.addSteamer(bx, 24, -32, 7.5, 14);
      this.addSteamer(bx, 37, -32, 7.5, 24.1);
      this.addSteamer(bx, 27, -125, 8.5, 14);
      this.addSteamer(bx, 42, -125, 8.5, 27.1);
      this.addSteamer(bx, 21, -218, 8.0, 14);
      // 晒面高架（立柱与横梁都在 x=±24 外场，挂面垂在 20~34m 外，不碰航线）
      for (const rz of [-68, -182]) {
        const rx = side * 25;
        for (const px of [rx - 4, rx + 4]) {
          for (const pz of [rz - 9, rz + 9]) {
            const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.35, 34, 12), this.mats.darkWood);
            pole.position.set(px, 17, pz); pole.castShadow = true;
            this.group.add(pole);
          }
        }
        for (const bz of [rz - 9, rz, rz + 9]) {
          this.roundedBoxMesh(rx, 33.5, bz, 9.2, 0.42, 0.42, 0.06, this.mats.wood);
          for (let k = -4; k <= 4; k++) noodleSpots.push({ x: rx + k * 0.95, y: 33.5 - 5.5, z: bz, len: 11 });
        }
      }
    }

    // ---- 1) 起点：高空晾面木台（top 34，z ∈ [-6, 16]） ----
    this.addSkyIsland(0, 34, 5, 7.5, 11, "wood", 2.0);
    // 台面两侧晾面小木架装饰柱（在 x=±6.6 贴边，立柱带 1:1 碰撞，横梁高 5.5m 在跳跃最高处之上）
    for (const sx of [-6.5, 6.5]) {
      this.addPlatform(sx, 34 + 5.4, 11.5, 0.14, 5.4, 0.14, this.mats.darkWood, "wood", 0.03);
      this.addPlatform(sx, 34 + 5.4, -3.5, 0.14, 5.4, 0.14, this.mats.darkWood, "wood", 0.03);
      this.roundedBoxMesh(sx, 39.45, 4.0, 0.24, 0.24, 15.4, 0.04, this.mats.wood);
      for (let k = 0; k < 6; k++) noodleSpots.push({ x: sx, y: 39.3 - 1.2, z: 9.5 - k * 2.1, len: 2.4 });
    }
    // 所有挂面合并为 1 个 InstancedMesh（替代上百个独立 Mesh/Geometry/Material，DrawCall 从 110+ 降到 1，远端细挂面不投影）
    if (noodleSpots.length) {
      const nGeo = new THREE.CylinderGeometry(0.065, 0.04, 1, 6);
      const nMat = new THREE.MeshStandardMaterial({ color: 0xfbe6ad, roughness: 0.62 });
      const inst = new THREE.InstancedMesh(nGeo, nMat, noodleSpots.length);
      inst.frustumCulled = false;
      noodleSpots.forEach((n, i) => {
        this._p.set(n.x, n.y, n.z);
        this._q.identity();
        this._s.set(1, n.len, 1);
        this._m4.compose(this._p, this._q, this._s);
        inst.setMatrixAt(i, this._m4);
      });
      inst.instanceMatrix.needsUpdate = true;
      this.group.add(inst);
    }
    this.addLanternPost(-6.8, 34, 14.5, -1);
    this.addLanternPost(6.8, 34, 14.5, 1);
    this.addLanternPost(-6.8, 34, -5.2, -1);
    this.addLanternPost(6.8, 34, -5.2, 1);
    this.addMiniSoupPot(-4.6, 34, 4.5);
    this.addMiniSoupPot(4.6, 34, 4.5);
    this.addSolidBanner("spray", -5.8, 34, -1.8, 1.45);
    this.addFloorArrow(0, 34, 3.5, 0, "#ff8a2b");
    this.addFloorArrow(0, 34, -2.8, 0, "#ff8a2b");

    // ---- 2) A1 初尝尾喷岛（top 34.5，z ∈ [-34, -20]，与起点隔 14m 纯跳跃过不去） ----
    this.addSkyIsland(0, 34.5, -27, 6.5, 7, "wood", 1.8);
    this.addCheckpoint(1, -3.0, 34.5, -27.0, "初尝尾喷");
    this.addMiniSoupPot(4.3, 34.5, -28);
    this.addLanternPost(-5.8, 34.5, -32.8, -1);
    this.addLanternPost(5.8, 34.5, -32.8, 1);
    this.addFloorArrow(0, 34.5, -31.5, 0, "#ffb43b");

    // ---- 3) B1 双环加速航道（top 35，z ∈ [-78, -64]，距 A1 北沿 -34 跨 30m） ----
    // 两个金边蒸汽加速环串在航线上，中间金汤珠航线补汤
    this.decorateBoostRing(0, 36.6, -44, 0, 0.06, -1);
    this.decorateBoostRing(0, 38.2, -55, 0, 0.1, -1);
    this.orbLine(0, 36.2, -35.5, 0, 38.2, -62.5, 9, 1.8);
    this.addSkyIsland(0, 35, -71, 7, 7, "wood", 1.8);
    this.addCheckpoint(2, 3.3, 35, -70.5, "双环航道");
    this.addMiniSoupPot(-4.5, 35, -70);
    this.addLanternPost(-6.3, 35, -76.5, -1);
    this.addLanternPost(6.3, 35, -76.5, 1);
    this.addSolidBanner("rhythm", -5.8, 35, -65.4, 1.3);
    this.addFloorArrow(0, 35, -76.2, 0, "#ffb43b");

    // ---- 4) 吊碗加油站：C0 可选落碟大碗（top 36，z ∈ [-98, -86]） + C1 加油云台（top 37.5，z ∈ [-124, -108]） ----
    // 直飞可沿高空金汤珠与加速环越过 C0；落 C0 则站上青花大碗旁自动吸满汤，二选一节奏！
    this.addSkyIsland(0, 36, -92, 4.8, 6.2, "porcelain", 1.6);
    this.addSoupBowl(0, 36, -92, "浮空补给大碗");
    this.orbLine(-1.5, 38.5, -79.5, 0, 40.5, -110.5, 11, 3.4);
    this.orbLine(0, 37.8, -97.5, 0, 39.5, -108.5, 5, 1.6);
    this.decorateBoostRing(0, 39.4, -103, 0, 0.08, -1);
    this.addSkyIsland(0, 37.5, -116, 8, 8, "wood", 2.0);
    this.addCheckpoint(3, -3.0, 37.5, -116.0, "加油云台");
    this.addMiniSoupPot(5.2, 37.5, -118.5);
    this.addMiniSoupPot(-5.2, 37.5, -120.5);
    this.addLanternPost(-7.2, 37.5, -122.8, -1);
    this.addLanternPost(7.2, 37.5, -122.8, 1);
    this.addSolidBanner("steam", 6.6, 37.5, -109.6, 1.3);
    this.addFloorArrow(0, 37.5, -121.5, 0, "#3ec6b8");

    // ---- 5) 横风扇风廊（C1 北沿 -124 → D1 南沿 -160）：三段交替强横风 + 金环稳航线 ----
    this.windZones.push(
      { x: 0, z: -130.5, hx: 13, hz: 6.5, y0: 22, y1: 56, ax: 15, az: 0 },     // 向左吹? ax>0 吹向 +X（右）
      { x: 0, z: -142.5, hx: 13, hz: 5.5, y0: 22, y1: 56, ax: -18, az: 0 },    // 反向吹向 -X（左）
      { x: 0, z: -154.0, hx: 13, hz: 5.5, y0: 22, y1: 56, ax: 15, az: 0 },     // 再吹向 +X
    );
    this.buildWindZoneVisuals();
    // 金环连线是风廊里的「定风针」：钻环获得 0.62s 定向冲刺抵消侧风，直接穿风而过！
    this.decorateBoostRing(0, 39.0, -130.5, 0, 0.05, -1);
    this.decorateBoostRing(0, 40.0, -142.5, 0, 0.05, -1);
    this.decorateBoostRing(0, 39.2, -154.0, 0, 0.06, -1);
    // 侧向 S 形金汤珠奖励冒险压风线的玩家
    this.orbLine(-3.2, 38.8, -126, 3.4, 39.5, -137, 5, 1.0);
    this.orbLine(3.4, 39.5, -137, -3.4, 39.8, -148, 5, 1.0);
    this.orbLine(-3.4, 39.8, -148, 0, 38.8, -160, 5, 0.8);

    // ---- 6) D1 风廊出口台（top 38，z ∈ [-174, -160]） ----
    this.addSkyIsland(0, 38, -167, 7, 7, "wood", 1.8);
    this.addCheckpoint(4, 3.0, 38, -167.0, "风廊出口");
    this.addMiniSoupPot(-4.6, 38, -167.5);
    this.addLanternPost(-6.3, 38, -173, -1);
    this.addLanternPost(6.3, 38, -173, 1);
    this.addFloorArrow(0, 38, -171.5, 0, "#ff8a2b");

    // ---- 7) 云海俯冲铃（D1 top 38 → 终点云台 top 22，z ∈ [-232, -208]）：俯冲环三连 + 云顶金铃 ----
    this.decorateBoostRing(0, 36.8, -183, 0, -0.26, -1);
    this.decorateBoostRing(-2.2, 31.5, -192, 0, -0.3, -1);
    this.decorateBoostRing(0, 27.2, -201, 0, -0.26, -1);
    this.orbLine(0, 36.5, -176, 0, 24.5, -210, 12, -2.2);
    this.addSkyIsland(0, 22, -220, 10, 12, "wood", 2.6);
    this.buildGoalShrine(0, 22, -221);
    this.addLanternPost(-9.2, 22, -209.2, -1);
    this.addLanternPost(9.2, 22, -209.2, 1);
    this.addLanternPost(-9.2, 22, -230.8, -1);
    this.addLanternPost(9.2, 22, -230.8, 1);
    this.addFloorArrow(0, 22, -214.5, 0, "#ffbe2e");
  }

  private layoutCoinsCh2(): void {
    // 沿主飞行弧线布葱花（总数 < 130，远小于 160 容量）
    this.arcCoins(0, 35.4, -5.5, 0, 35.8, -20.5, 2.6, 6);
    this.arcCoins(0, 35.8, -34.5, 0, 36.2, -63.5, 4.0, 10);
    this.arcCoins(0, 36.5, -78.5, 0, 38.2, -108.0, 4.4, 10);
    this.arcCoins(0, 38.4, -124.5, 0, 38.6, -159.5, 2.2, 12);
    this.arcCoins(0, 38.2, -174.5, 0, 23.4, -209.5, -1.5, 11);
    this.lineCoins(-2.2, 35.4, 0, 2.2, 35.4, 0, 3);
    this.lineCoins(-2, 35.8, -27, 2, 35.8, -27, 3);
    this.lineCoins(-2, 36.3, -71, 2, 36.3, -71, 3);
    this.lineCoins(-2, 38.8, -116, 2, 38.8, -116, 3);
    this.lineCoins(-2, 39.3, -167, 2, 39.3, -167, 3);
  }

  private getPromptCh2(pos: THREE.Vector3, info: LessonPromptInfo): ActiveLessonPrompt | null {
    // 1) 尾喷起飞（学会后永不再弹）
    if (!this.lessonDone.has("c2_spray")) {
      if (pos.z < -18) { this.lessonDone.add("c2_spray"); return null; }
      return { keys: [], label: "按住左键 · 背包尾喷远飞", mouseKind: "left", x: 0, y: 38.6, z: pos.z > -5 ? -5.5 : -11 };
    }
    // 2) 加速环提示（穿到 B1 后消失）
    if (!this.lessonDone.has("c2_ring")) {
      if (pos.z < -62) { this.lessonDone.add("c2_ring"); return null; }
      if (pos.z <= -20 && pos.z > -58) {
        if (info.soup < 24) return { keys: [], label: "金汤珠补汤 · 钻金环加速", x: 0, y: 41.5, z: -44 };
        return { keys: [], label: "钻金环冲刺 · 吃金珠回汤", x: 0, y: 41.8, z: -44 };
      }
    }
    // 3) 披风滑翔（在 B1 或飞过 B1 后提示一次，学会后消失）
    if (!this.lessonDone.has("c2_glide")) {
      if (pos.z < -84) { this.lessonDone.add("c2_glide"); return null; }
      if (pos.z < -64.5 && pos.z > -80 && info.grounded) {
        return { keys: ["Space"], label: "松开左键按住 Space 滑翔远飘", x: 0, y: 39.2, z: -75 };
      }
    }
    // 4) 风廊提示（穿出 -160 即完成）
    if (!this.lessonDone.has("c2_wind")) {
      if (pos.z < -160) { this.lessonDone.add("c2_wind"); return null; }
      if (pos.z <= -123 && pos.z >= -158) {
        return { keys: [], label: "侧风推人 · 跟白风线顶风钻金环", x: pos.x * 0.3, y: pos.y + 4.6, z: pos.z - 4 };
      }
    }
    // 5) 俯冲段提示（近终点消失）
    if (!this.lessonDone.has("c2_dive") && pos.z < -173.5 && pos.z > -206) {
      return { keys: ["左键"], label: "低头压视角 + 左键俯冲穿环", mouseKind: "left", x: 0, y: 41.5, z: -179 };
    }
    return null;
  }

  // ================= 第 3 关：云上果冻塔（之字叠高爬塔：超级下坐 + 蒸软金冻 + 升降梯 + 双径登顶） =================
  private buildChapter3(): void {
    this.chapterName = "云上果冻塔";
    this.flightAssist = false;
    this.startSoup = 75;
    this.startPos.set(0, 11.3, -4.5);
    this.startCamYaw = 0;
    this.goldTime = 55;
    this.silverTime = 90;
    this.skyBackground = 0xcbe9ff;
    this.goalRadius = 3.2;

    // 外壳：远墙 + 脚底下层云海 + 环绕塔身各层的外侧云带（云团远离中心 x∈[-16,16] 航线）
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(300, 420), new THREE.MeshStandardMaterial({ color: 0xdccbb2, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, -12, -60); floor.receiveShadow = true;
    this.group.add(floor);
    const wallMat = this.matWithRepeat(this.mats.tile, 30, 30);
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(300, 260, 1.2), wallMat);
    backWall.position.set(0, 105, -205); this.group.add(backWall);
    this.buildFloralWindow(0, 92, -203);
    this.buildCloudLayer(0, 3.5, -55, 120, 200, 95);
    for (const [cy, cz] of [[18, -30], [34, -55], [50, -80], [64, -105]] as const) {
      this.buildCloudLayer(-32, cy, cz, 26, 50, 20);
      this.buildCloudLayer(32, cy, cz, 26, 50, 20);
    }

    // 背景地标：右侧巨型「百尺蒸笼宝塔」（圆柱蒸笼叠到 y≈92，x=30 远离塔体；全部视觉体放远侧，无碰撞不干扰）
    for (let i = 0; i < 11; i++) {
      const r = 9.5 - i * 0.32;
      const y0 = -6 + i * 8.6;
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 8.2, 40, 1, true), this.mats.bamboo);
      seg.position.set(31, y0 + 4.1, -62);
      seg.castShadow = true;
      this.group.add(seg);
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.12, r + 0.12, 0.45, 40), this.mats.bambooDark);
      lid.position.set(31, y0 + 8.3, -62);
      this.group.add(lid);
    }
    // 左侧远景晾面灯笼串柱（x=-26 远离台面 hx=7.5）
    for (const z of [-20, -65, -108]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.42, 92, 14), this.mats.darkWood);
      pole.position.set(-26, 38, z); this.group.add(pole);
    }

    // 通用竹编台面（bambooTop 垫面 + 木边收边条位于顶面以下 0.02m 无台阶）
    const addDeck = (topY: number, zS: number, zN: number, hx: number, mat: THREE.Material = this.mats.bambooTop) => {
      const hz = (zS - zN) / 2, cz = (zS + zN) / 2;
      this.addPlatform(0, topY, cz, hx, 2.0, hz, mat, "bamboo", 0.16);
      // 下方竹蒸笼叠圈视觉（内收 0.6m，全在台面 2.0m 厚度以下，零碰撞零穿模）
      this.roundedBoxMesh(0, topY - 2.7, cz, hx * 2 - 1.2, 1.4, (zS - zN) - 1.2, 0.18, this.mats.bamboo);
      this.roundedBoxMesh(0, topY - 4.1, cz, hx * 2 - 2.6, 1.2, (zS - zN) - 2.6, 0.16, this.mats.darkWood);
    };

    // ---- T0 塔基广场：top 10，z ∈ [-26, 4]；超级果冻 (0,10,-12) 下坐上 L1 ----
    addDeck(10, 4, -26, 7.5, this.mats.wood);
    this.addSuperJelly(0, 10, -12); // h=1.5 top 11.5, z ∈ [-14.6,-9.4]
    this.addMiniSoupPot(-4.1, 10, -12); // 罐外沿 -2.9 离果冻 -2.6 有 0.3m 净距，吸汤半径 2.0 覆盖果冻左侧条
    this.addMiniSoupPot(4.1, 10, -12);
    this.addLanternPost(-6.8, 10, -3.5, -1);
    this.addLanternPost(6.8, 10, -3.5, 1);
    this.addSolidBanner("slam", -6.1, 10, -8.2, 1.4);
    this.addFloorArrow(0, 10, -6.8, 0, "#ff3d6e");
    // 下坐弹跳引导葱花弧：从果冻顶沿真实飞行弧线到 L1 落区（landD≈11.5~17.3，峰值约在 d=10 处高 14.6）
    this.arcCoins(0, 13.2, -12.8, 0, 23.4, -25.5, 4.6, 9);

    // ---- L1：top 21.8 (=10+11.8)，果冻 z=-12 S=9.2 D=16 → 南沿 -21.2 北沿 -37.2 ----
    addDeck(21.8, -21.2, -37.2, 7.5);
    this.addCheckpoint(1, -3.2, 21.8, -26.2, "蒸软前庭");
    // 热雾蒸软盘 (0, 21.8, -27.2, r=1.8) 与金果冻 (0, 21.8, -32.4, h=1.2, w=d=4.4) 相距 5.2m 净距 1.2m
    this.addSteamBath(0, 21.8, -27.2, 1.8);
    this.addSolidBanner("steam", -6.2, 21.8, -30.4, 1.25);
    this.addJelly(0, 21.8, -32.4, 4.4, 1.2, 4.4, 0xffb92e, undefined, true, false);
    this.addMiniSoupPot(4.1, 21.8, -32.4);
    this.addLanternPost(-6.8, 21.8, -35.8, -1);
    this.addFloorArrow(0, 21.8, -29.0, 0, "#ffb92e");
    // 金果冻蒸透弹跳弧线（S=7.8 南沿，落点 landD≈12~14 → 落到 L2 中段 -45 附近）
    this.arcCoins(0, 24.4, -32.6, 0, 32.5, -45.2, 3.6, 9);

    // ---- L2：top 30.8 (=21.8+9.0 干净门禁：常温峰值低于台面近 1m 碰不到唇角)，金冻 z=-32.4 S=7.8 D=14.5 → 南沿 -40.2 北沿 -54.7 ----
    addDeck(30.8, -40.2, -54.7, 7.5);
    this.addMiniSoupPot(5.0, 30.8, -47.0);
    this.addLanternPost(-6.8, 30.8, -53.2, -1);
    this.addFloorArrow(0, 30.8, -52.8, 0, "#2eb38f");

    // 竹蒸笼升降梯：hx=2.6 hy=0.25 hz=2.35，z=-57.4 → 梯面 z ∈ [-59.75, -55.05]，与 L2 北沿 -54.7 仅隔 0.35m 小缝好上梯
    // 顶面 y = centerY + 0.25，从 30.8 平滑升到 40.0（速度峰值 3.68m/s，平稳托人）
    const liftG = new THREE.Group();
    const liftTop = new THREE.Mesh(new RoundedBoxGeometry(5.2, 0.5, 4.7, 3, 0.12), this.mats.bambooTop);
    liftTop.castShadow = true; liftTop.receiveShadow = true;
    liftG.add(liftTop);
    for (const sx of [-2.5, 2.5]) {
      const rim = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.56, 4.7), this.mats.bambooDark);
      rim.position.set(sx, 0, 0); liftG.add(rim);
    }
    // 底部吊篮红绳装饰（下垂在梯面下方，不碰玩家）
    for (const sx of [-2.1, 2.1]) {
      for (const sz of [-1.9, 1.9]) {
        const tassel = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), this.mats.red);
        tassel.position.set(sx, -0.42, sz); liftG.add(tassel);
      }
    }
    this.addMovingPlatform(
      liftG, 2.6, 0.25, 2.35,
      { x: 0, y: 30.55, z: -57.4 },
      (t) => {
        const u = 0.5 - 0.5 * Math.cos(t * 0.8);
        return { x: 0, y: 30.55 + u * 9.2, z: -57.4 };
      },
      "bamboo", "lift", false, 0,
    );
    // 导轨立柱位于 z=-57.4（在 L2 北沿 -54.7 以北 2.7m 的空中，不占 L2 路面），bottom 22 → top 40.4，视觉与碰撞完全一致
    for (const sx of [-3.1, 3.1]) {
      this.addPlatform(sx, 40.4, -57.4, 0.13, 18.4, 0.13, this.mats.darkWood, "wood", 0.03);
    }

    // ---- L3：top 40.0，z ∈ [-70.6, -60.6]；升降梯北沿 -59.75 与 L3 南沿 -60.6 隔 0.85m 小缝 ----
    addDeck(40.0, -60.6, -70.6, 7.5);
    this.addCheckpoint(2, 3.4, 40.0, -62.2, "云梯中层");
    this.addSuperJelly(0, 40.0, -67.0); // z ∈ [-69.6, -64.4]，落点区 z∈[-63.5,-61] 完全避开
    this.addMiniSoupPot(-4.1, 40.0, -67.0);
    this.addMiniSoupPot(4.1, 40.0, -67.0);
    this.addLanternPost(-6.8, 40.0, -69.6, -1);
    this.addFloorArrow(0, 40.0, -63.2, 0, "#ff3d6e");
    this.arcCoins(0, 43.2, -67.8, 0, 53.4, -80.5, 4.6, 9);

    // ---- L4：top 51.8 (=40+11.8)，超级果冻 z=-67.0 S=9.2 D=16 → 南沿 -76.2 北沿 -92.2 ----
    addDeck(51.8, -76.2, -92.2, 7.5);
    this.addCheckpoint(3, -3.2, 51.8, -80.0, "双径云台");
    this.addMiniSoupPot(5.4, 51.8, -80.0);
    this.addLanternPost(6.8, 51.8, -76.8, 1);

    // 右侧超级果冻直达云顶（x=3.6, z=-89.0，h=1.5，z∈[-91.1,-86.9]，与下层落区 -84.3 净距 2.6m）
    this.addSuperJelly(3.6, 51.8, -89.0, 4.2, 1.5, 4.2);
    this.addFloorArrow(3.6, 51.8, -85.4, 0, "#ff3d6e");
    this.arcCoins(3.6, 55.0, -89.8, 3.0, 64.8, -103.0, 4.6, 8);

    // 左侧乘风路线：L4 西侧大面积平齐重叠的大露台 → 大白汽柱托举上云顶（不依赖下坐的乘风登顶路线）
    // 西侧露台 x ∈ [-13.2, -6.4]（与 L4 x∈[-7.5,7.5] 重叠 1.1m 宽、6m 长平齐衔接），z ∈ [-108.0, -86.0]
    this.addPlatform(-9.8, 51.8, -97.0, 3.4, 2.0, 11.0, this.mats.wood, "wood", 0.14);
    this.roundedBoxMesh(-9.8, 51.8 - 2.55, -97.0, 5.9, 1.1, 20.8, 0.14, this.mats.darkWood);
    this.addFloorArrow(-5.4, 51.8, -87.8, 0, "#3ec6b8");
    this.addFloorArrow(-10.8, 51.8, -93.5, 0, "#3ec6b8");
    this.addFloorArrow(-11.2, 51.8, -99.8, 0, "#3ec6b8");
    this.lineCoins(-9.5, 53.0, -88.5, -11.2, 53.0, -101.0, 6);
    // 大白汽柱：中心 (-11.2, z=-104.0) radius 2.2 → 托举范围 x∈[-13.4,-9.0] 在云顶西沿 x=-8.5 外侧！升到顶后按 D 向右飘进金铃
    this.addSteamGeyser(-11.2, 51.8, -104.0, 2.2, 66.4, 5.0, 4.8, 0);
    this.addLanternPost(-12.5, 51.8, -92.0, -1);
    this.lineCoins(-11.2, 55.5, -104.0, -11.2, 64.8, -104.0, 6);

    // ---- 云顶 Summit：top 63.6 (=51.8+11.8)，右侧超级果冻 z=-89 S=9.2 D=16 → 南沿 -98.2 北沿 -114.2 ----
    // 台面 x ∈ [-8.5, 8.5]（西沿 -8.5 刚好承接左侧汽柱飘出落点，东半覆盖右侧 x=3.6 下坐落区）
    this.addPlatform(0, 63.6, -106.2, 8.5, 2.4, 8.0, this.mats.wood, "wood", 0.2);
    this.roundedBoxMesh(0, 63.6 - 3.1, -106.2, 15.0, 1.4, 13.6, 0.18, this.mats.darkWood);
    this.roundedBoxMesh(0, 63.6 - 4.4, -106.2, 11.5, 1.2, 10.4, 0.16, this.mats.gold);
    this.buildGoalShrine(0, 63.6, -108.5);
    this.addLanternPost(-7.8, 63.6, -99.2, -1);
    this.addLanternPost(7.8, 63.6, -99.2, 1);
    this.addLanternPost(-7.8, 63.6, -113.2, -1);
    this.addLanternPost(7.8, 63.6, -113.2, 1);
    this.addFloorArrow(0, 63.6, -102.5, 0, "#ffbe2e");
  }

  private layoutCoinsCh3(): void {
    // 其余路径奖励葱花（弹跳主弧已在 buildChapter3 用 arcCoins 铺好，总数控制在 125 以内）
    this.lineCoins(0, 11.1, -6.0, 0, 11.1, -8.4, 2);
    this.lineCoins(-3.6, 30.8, -44.0, 3.6, 30.8, -44.0, 5);
    this.lineCoins(0, 31.2, -53.2, 0, 32.4, -55.4, 2);
    this.lineCoins(-2.0, 41.2, -63.0, 2.0, 41.2, -63.0, 3);
    this.arcCoins(0, 64.6, -99.5, 0, 65.0, -106.5, 1.0, 5);
  }

  private getPromptCh3(pos: THREE.Vector3, info: LessonPromptInfo): ActiveLessonPrompt | null {
    // 1) 塔基：跳上红果冻 + 空中右键下坐（到 L1 即永久学会）
    if (!this.lessonDone.has("c3_slam0")) {
      if (pos.y > 20.0) { this.lessonDone.add("c3_slam0"); }
      else if (pos.z > -26 && pos.y > 7) {
        if (pos.z > -8.8 && info.grounded && pos.y < 12) {
          return { keys: ["Space"], label: "跳上红粉超级果冻", x: 0, y: 14.4, z: -12 };
        }
        return { keys: ["右键"], label: "碰果冻瞬间右键下坐！", mouseKind: "right", x: 0, y: 15.8, z: -12 };
      }
    }
    // 2) L1：蒸软 + 饱汤才能弹上 L2（到 L2 即永久学会）
    if (!this.lessonDone.has("c3_steam1")) {
      if (pos.y > 29.9 && pos.z < -39.9) { this.lessonDone.add("c3_steam1"); }
      else if (pos.y > 18.5 && pos.y < 30.0 && pos.z < -20.8 && pos.z > -40.4) {
        if (info.soup < 58) {
          return { keys: [], label: "汤少皮干弹不高 · 去右侧小汤盅吸汤", x: 3.4, y: 25.4, z: -32.4 };
        }
        if (info.temp < 0.42) {
          return { keys: [], label: "蒸透金冻才弹得上 · 站进热雾盘", x: 0, y: 25.2, z: -27.2 };
        }
        return { keys: ["Space"], label: "蒸透啦！跳上金果冻高高弹", x: 0, y: 26.2, z: -32.4 };
      }
    }
    // 3) 升降梯提示（到 L3 高度即消失）
    if (!this.lessonDone.has("c3_lift")) {
      if (pos.y > 38.8) { this.lessonDone.add("c3_lift"); }
      else if (pos.y > 29.5 && pos.y < 38.5 && pos.z < -47 && pos.z > -61) {
        const m = this.movers[0]?.lastPos;
        return { keys: ["W"], label: "跳上蒸笼升降梯 · 升高后按 W 上高台", x: m ? m.x : 0, y: m ? m.y + 3.8 : 34, z: m ? m.z : -57.4 };
      }
    }
    // 4) L3 超级果冻复习提示（轻提示一次，上 L4 即消失）
    if (!this.lessonDone.has("c3_slam3")) {
      if (pos.y > 50.2) { this.lessonDone.add("c3_slam3"); }
      else if (pos.y > 38.5 && pos.z < -61.5) {
        return { keys: ["右键"], label: "红果冻 + 右键下坐上高层", mouseKind: "right", x: 0, y: 44.6, z: -67 };
      }
    }
    // 5) L4 双路线自由选择（两条路殊途同归到云顶）
    if (!this.lessonDone.has("c3_final") && pos.y > 50.5 && pos.y < 61.5) {
      if (pos.x < -6.2) {
        return { keys: ["D"], label: "乘大白汽柱升到顶 · 按 D 飘进金铃", x: -11.2, y: 58.5, z: -103.0 };
      }
      if (pos.z < -80) {
        return { keys: ["右键"], label: "右果冻下坐直达云顶 · 或走左边乘风", mouseKind: "right", x: 3.6, y: 56.4, z: -89 };
      }
      return { keys: [], label: "左乘风柱 · 右下坐超级果冻", x: 0, y: 55.8, z: -85.5 };
    }
    if (!this.lessonDone.has("c3_final") && pos.y >= 61.5) this.lessonDone.add("c3_final");
    return null;
  }

  private layoutCoins(): void {
    if (this.chapterId === 2) this.layoutCoinsCh2();
    else if (this.chapterId === 3) this.layoutCoinsCh3();
    else this.layoutCoinsCh1();
    this.totalCoins = this.coins.length;
    for (const c of [this.coinMesh, this.coinCoreMesh]) {
      c.count = this.coins.length;
    }
  }

  private layoutCoinsCh1(): void {
    // 前两段保留的验证轨迹
    // 起点：先引到汤碗右侧 → 碗口上方尝鲜弧 → 跳上 2.2m 高蒸笼台 → 从高台顶飞跨小沟
    this.lineCoins(0, 1.05, 5.4, -0.4, 1.05, 0.4, 4);
    this.arcCoins(-0.8, 2.2, -1.2, -3.4, 2.9, -2.6, 0.5, 3);
    this.arcCoins(0, 1.3, -4.6, 0, 3.35, -8.2, 0.95, 5);
    this.lineCoins(0, 3.2, -7.2, 0, 3.2, -9.7, 3);
    this.arcCoins(0, 2.9, -10.6, 0, 2.5, -19.8, 1.0, 7);
    this.arcCoins(0, 3.6, -23.5, 0, 6.8, -33.0, 2.6, 8);
    this.arcCoins(-1.4, 8.0, -35.8, 0.8, 11.2, -46.0, 3.0, 8);
    // 蒸汽塔：进蒸孔 → 竖直乘风串 → 飘进 H1 → 蒸软金果冻弹 H2 → 摆渡车跳 T1
    this.lineCoins(0, 11.3, -61.0, 0, 11.5, -66.5, 3);
    this.lineCoins(0, 13.5, -68.4, 0, 22.6, -68.4, 6);
    this.arcCoins(0, 23.2, -69.0, -1.0, 21.2, -75.8, 0.6, 5);
    this.arcCoins(-1.0, 22.2, -81.2, 0.5, 29.2, -93.2, 3.2, 7);
    this.arcCoins(1.2, 28.0, -100.0, 2.5, 27.4, -105.6, 0.8, 3);
    this.arcCoins(6.5, 27.4, -106.5, 12.5, 27.4, -112.5, 1.2, 5);
    // 冰鲜冻硬 → 撞碎冰糖 → 冰滑梯连吃串
    this.lineCoins(13.0, 27.3, -124.0, 14.0, 27.3, -135.5, 5);
    this.lineCoins(14.0, 27.4, -144.5, 14.0, 18.6, -164.0, 10);
    // 热汤滑道飞跃大峡谷抛物线金串
    this.lineCoins(14.0, 18.4, -183.0, 14.0, 10.4, -198.0, 5);
    this.arcCoins(14.0, 11.8, -202.8, 14.0, 9.4, -217.5, 4.2, 9);
    // 双门双路各自葱花奖励
    this.lineCoins(11.4, 8.9, -226.5, 11.4, 8.9, -235.8, 4);
    this.arcCoins(16.4, 9.0, -225.5, 16.4, 9.0, -235.8, 1.8, 5);
    // 面汤河竹排跳跃弧 + 终点金果冻
    this.lineCoins(14.0, 13.2, -239.0, 14.0, 13.2, -244.0, 3);
    this.arcCoins(11.0, 13.2, -245.2, 9.5, 13.2, -248.8, 0.8, 3);
    this.arcCoins(11.5, 13.2, -249.5, 16.5, 13.2, -254.8, 1.0, 4);
    this.arcCoins(16.5, 13.2, -255.5, 14.0, 13.2, -260.5, 1.0, 4);
    this.arcCoins(14.0, 15.0, -272.0, 14.0, 18.6, -285.0, 3.4, 8);

  }

  private updateCoinInstances(): void {
    if (!this.coinMesh) return;
    let n = 0;
    const cam = this.cameraPos;
    for (let i = 0; i < this.coins.length; i++) {
      const c = this.coins[i];
      if (c.got) continue;
      let sc = 1;
      if (cam) {
        const dc = Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z);
        sc = clamp((dc - 1.6) / 2.4, 0, 1); // 靠近镜头自动缩小隐去，绝不出现大绿圈糊脸挡门
        if (sc < 0.02) continue;
      }
      const bob = Math.sin(this.time * 3.2 + c.phase) * 0.11;
      this._p.set(c.x, c.y + bob, c.z);
      const yaw = cam ? Math.atan2(cam.x - c.x, cam.z - c.z) + Math.sin(this.time * 2.2 + c.phase) * 0.4 : this.time * 2.0 + c.phase;
      this._q.setFromAxisAngle(this._upAxis, yaw);
      this._s.set(sc, sc, sc);
      this._m4.compose(this._p, this._q, this._s);
      this.coinMesh.setMatrixAt(n, this._m4);
      this.coinCoreMesh.setMatrixAt(n, this._m4);
      n++;
    }
    this.coinMesh.count = n;
    this.coinCoreMesh.count = n;
    this.coinMesh.instanceMatrix.needsUpdate = true;
    this.coinCoreMesh.instanceMatrix.needsUpdate = true;
  }

  /** 高空蒸汽云海（多个区域共享单个 Points，单次 draw call，无硬边） */
  private buildCloudLayer(cx: number, cy: number, cz: number, spanX: number, spanZ: number, count: number): void {
    const rng = mulberry32(Math.floor(cx * 13 + cy * 7 + cz) >>> 0);
    for (let i = 0; i < count; i++) {
      this.cloudSeeds.push({ x: cx + (rng() - 0.5) * spanX, y: cy + (rng() - 0.5) * 3.0, z: cz + (rng() - 0.5) * spanZ, seed: rng() });
    }
  }

  private buildCloudSeaPoints(): void {
    if (!this.cloudSeeds.length) return;
    const c = document.createElement("canvas");
    c.width = 128; c.height = 128;
    const g = c.getContext("2d")!;
    const gr = g.createRadialGradient(64, 64, 6, 64, 64, 62);
    gr.addColorStop(0, "rgba(255,253,248,0.9)");
    gr.addColorStop(0.5, "rgba(255,251,244,0.5)");
    gr.addColorStop(1, "rgba(255,250,240,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const geo = new THREE.BufferGeometry();
    const arr = new Float32Array(this.cloudSeeds.length * 3);
    this.cloudSeeds.forEach((cs, i) => { arr[i * 3] = cs.x; arr[i * 3 + 1] = cs.y; arr[i * 3 + 2] = cs.z; });
    geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    const mat = new THREE.PointsMaterial({ size: 17, map: tex, transparent: true, opacity: 0.78, depthWrite: false, color: 0xfffdf8 });
    this.cloudPoints = new THREE.Points(geo, mat);
    this.cloudPoints.frustumCulled = false;
    this.group.add(this.cloudPoints);
  }

  private buildSteam(): void {
    const per = 8;
    const total = this.steamEmitters.length * per;
    if (!total) return;
    const c = document.createElement("canvas");
    c.width = 64; c.height = 64;
    const g = c.getContext("2d")!;
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 31);
    gr.addColorStop(0, "rgba(255,252,244,0.55)");
    gr.addColorStop(0.5, "rgba(255,252,244,0.24)");
    gr.addColorStop(1, "rgba(255,252,244,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const geo = new THREE.BufferGeometry();
    const arr = new Float32Array(total * 3);
    let idx = 0;
    const rng = mulberry32(4242);
    for (const em of this.steamEmitters) {
      for (let k = 0; k < per; k++) {
        const seed = rng();
        this.steamMeta.push({ ex: em.x, ey: em.y, ez: em.z, r: em.r, seed });
        arr[idx++] = em.x; arr[idx++] = em.y; arr[idx++] = em.z;
      }
    }
    geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    const mat = new THREE.PointsMaterial({ size: 2.2, map: tex, transparent: true, opacity: 0.4, depthWrite: false, color: 0xfffaf2 });
    this.steamPoints = new THREE.Points(geo, mat);
    this.steamPoints.frustumCulled = false;
    this.group.add(this.steamPoints);
  }

  // ================= 主更新与碰撞后机关接触 =================
  update(dt: number, playerX: number, playerY: number, playerZ: number): void {
    this.time += dt;
    this.platDeltaMap.clear();

    // 果冻纯视觉弹簧（挤压底部保持在台座上）
    for (const j of this.jellies) {
      const acc = -250 * j.squash - 13 * j.squashVel;
      j.squashVel += acc * dt;
      j.squash += j.squashVel * dt;
      const sy = clamp(1 + j.squash * 0.42 + Math.sin(this.time * 2.4 + j.phase) * 0.025, 0.36, 1.45);
      const sxz = 1 / Math.sqrt(Math.max(0.4, sy));
      j.body.scale.set(sxz, sy, sxz);
      j.body.position.y = j.hy * sy;
    }

    // 竹杆吊旗微摆
    for (const b of this.iconBadges) {
      b.obj.rotation.z = Math.sin(this.time * 1.8 + b.phase) * 0.045;
    }

    // 汤碗/蒸屉热雾/喷泉底口袅袅蒸汽（单次 Points draw call）
    if (this.steamPoints) {
      const posAttr = this.steamPoints.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < this.steamMeta.length; i++) {
        const m = this.steamMeta[i];
        const life = (this.time * 0.26 + m.seed) % 1;
        const ang = m.seed * 39.7 + life * 2.4;
        const spread = (0.2 + life * 0.8) * m.r * 0.55;
        posAttr.setXYZ(
          i,
          m.ex + Math.cos(ang) * spread + Math.sin(this.time * 0.8 + i) * 0.14,
          m.ey + life * 4.4,
          m.ez + Math.sin(ang) * spread,
        );
      }
      posAttr.needsUpdate = true;
    }

    // 定时蒸汽喷泉开关与气柱视觉
    for (const g of this.geysers) {
      const ph = (this.time + g.phaseOffset) % g.period;
      const on = ph < g.onTime;
      g.active = on;
      g.vent.liftAccel = on ? 1 : 0;
      const target = on ? 1 : 0;
      const k = dt === 0 ? 1 : Math.min(1, dt * 10);
      g.strength += (target - g.strength) * k;
      const warn = (on && dt > 0 && ph > g.onTime - 0.65) ? (Math.sin(this.time * 30) > 0 ? 0.5 : 1) : 1;
      const vis = clamp(g.strength * warn, 0, 1.2);
      g.matOuter.opacity = 0.5 * vis + 0.03;
      g.matInner.opacity = 0.36 * vis + 0.02;
      const sy = Math.max(0.06, Math.min(1.05, g.strength * (on ? 1 : 0.5)));
      g.cylOuter.scale.set(1, sy, 1);
      g.cylOuter.position.y = g.baseY + (g.height * sy) / 2;
      g.cylInner.scale.set(1, sy, 1);
      g.cylInner.position.y = g.baseY + (g.height * 0.94 * sy) / 2;
      g.cylOuter.rotation.y += dt * 1.8;
      g.cylInner.rotation.y -= dt * 2.6;
      const puffs = g.puffs || [];
      for (let i = 0; i < puffs.length; i++) {
        const sp = puffs[i];
        const cycle = ((this.time * 0.55 + i / puffs.length) % 1 + 1) % 1;
        const px = g.vent.x + Math.sin(cycle * 9 + i) * g.vent.radius * 0.24;
        const pz = g.vent.z + Math.cos(cycle * 7 + i * 1.7) * g.vent.radius * 0.24;
        sp.position.set(px, g.baseY + cycle * g.height * 0.95, pz);
        const sc = (2.4 + cycle * 3.8) * Math.max(0.12, g.strength);
        const fade = Math.sin(cycle * Math.PI);
        sp.scale.set(sc, sc, 1);
        (sp.material as THREE.SpriteMaterial).opacity = (0.12 + 0.58 * fade) * g.strength * warn;
      }
    }

    // 菜刀节拍（保留兼容；本关未放菜刀时数组为空）
    for (let i = 0; i < this.cleavers.length; i++) {
      const c = this.cleavers[i];
      const period = 3.2;
      const p = (this.time + c.phaseOffset) % period;
      const pPrev = (this.time - dt + c.phaseOffset) % period;
      const downY = c.topY + 1.2, upY = c.topY + 5.0;
      let y: number;
      if (p < 0.18) { const k = p / 0.18; y = upY - (upY - downY) * (k * k); }
      else if (p < 1.05) y = downY;
      else if (p < 1.4) { const k = (p - 1.05) / 0.35; y = downY + (upY - downY) * (k * (2 - k)); }
      else y = upY;
      c.curY = y;
      c.group.position.set(0, y, c.z);
      c.body.setNextKinematicTranslation({ x: 0, y, z: c.z });
      if (pPrev < 1.05 && p >= 1.05) this.onChopSound?.(0, y, c.z);
      if (p >= 1.4 && p < 2.65) { c.warnMat.color.setHex(0x35d89b); c.warnMat.opacity = 0.26; }
      else if (p >= 2.65 && p < 3.2) {
        const flash = Math.sin((p - 2.65) * 32) > 0;
        c.warnMat.color.setHex(flash ? 0xff2a2a : 0xff9d2e); c.warnMat.opacity = flash ? 0.78 : 0.48;
      } else { c.warnMat.color.setHex(0xe82c2c); c.warnMat.opacity = 0.58; }
    }

    // 擀面滚筒：按各自 sweepAmp 往复滚动
    for (const r of this.rollers) {
      const prevX = r.x;
      r.x = r.baseX + Math.sin(this.time * 1.4 + r.phase) * r.sweepAmp;
      r.velX = dt > 0 ? (r.x - prevX) / dt : 0;
      r.group.position.set(r.x, r.y, r.z);
      r.group.rotation.x -= dt * 3.0;
      r.body.setNextKinematicTranslation({ x: r.x, y: r.y, z: r.z });
    }

    // 风扇扇叶高速旋转（所有 addWindFanVisual 注册的转子）
    for (const r of this.windFanRotors) r.rotation.z += dt * 17;

    // 风廊可见风线：沿各自风区风向流动， wrap 回风区上游
    if (this.windStreaks.length) {
      for (const ws of this.windStreaks) {
        const wz = this.windZones[ws.zoneIdx];
        if (!wz) continue;
        const wl = Math.hypot(wz.ax, wz.az) || 1;
        const ux = wz.ax / wl, uz = wz.az / wl;
        ws.t += dt * ws.speed;
        let px = ws.ox + ux * ws.t, pz = ws.oz + uz * ws.t;
        // 循环回绕到风区入口上游
        const relX = px - wz.x, relZ = pz - wz.z;
        const along = relX * ux + relZ * uz;
        const span = Math.abs(wz.hx * ux) + Math.abs(wz.hz * uz);
        if (along > span) {
          ws.t = -span;
          px = wz.x + ux * ws.t + ws.offLatX;
          pz = wz.z + uz * ws.t + ws.offLatZ;
        }
        ws.mesh.position.set(px, ws.y, pz);
        const pulse = 0.7 + 0.3 * Math.sin(this.time * 8 + ws.seed * 9);
        ws.mesh.scale.set(0.13 * pulse, 0.13 * pulse, 2.6 + wl * 0.08);
      }
    }

    // 运动平台（移动蒸笼盖与漂浮竹排）：计算本帧位移并记录给站在上面的玩家携带
    for (const m of this.movers) {
      const p = m.evalPos(this.time);
      const dx = p.x - m.lastPos.x, dy = p.y - m.lastPos.y, dz = p.z - m.lastPos.z;
      m.lastPos = { x: p.x, y: p.y, z: p.z };
      m.group.position.set(p.x, p.y, p.z);
      m.body.setNextKinematicTranslation({ x: p.x, y: p.y, z: p.z });
      for (const c of m.colliders) this.platDeltaMap.set(c.handle, { dx, dy, dz });
    }

    // 鸡蛋踩碎（保留兼容）
    for (const e of this.eggSpots) {
      if (e.broken) continue;
      const dXZ = Math.hypot(playerX - e.x, playerZ - e.z);
      if (dXZ < 0.72 + 0.45 && Math.abs(playerY - (e.y + 0.5)) < 1.6) {
        e.broken = true;
        if (e.mesh) e.mesh.visible = false;
        this.eggJustBroke = { x: e.x, y: e.y, z: e.z };
      }
    }

    // 检查点触发（3D 距离）
    for (const c of this.checkpoints) {
      if (!c.reached && Math.hypot(playerX - c.x, playerY - (c.y + 1), playerZ - c.z) < 4.8) {
        c.reached = true;
        c.flagMat.color.setHex(0x3ec6b8);
        c.flagMat.emissive.setHex(0x155e54);
        this.checkpointJustReached = c;
      }
    }

    // 葱花圈拾取
    for (const c of this.coins) {
      if (c.got) continue;
      if (Math.hypot(playerX - c.x, playerY - c.y, playerZ - c.z) < 1.45) {
        c.got = true;
        this.coinsCollected++;
        this.coinsJustGot++;
        this.lastCoinTime = this.time;
        this.onCollectCoin?.(c.x, c.y, c.z);
      }
    }
    if (this.time - this.lastCoinTime > 1.1) this.coinComboReset();

    // 金汤珠拾取（飞行中补充汤汁续航）
    for (const o of this.soupOrbs) {
      if (o.got) continue;
      if (Math.hypot(playerX - o.x, playerY - o.y, playerZ - o.z) < 1.65) {
        o.got = true;
        this.onCollectSoup?.(o.x, o.y, o.z, 20);
      }
    }
    if (this.soupOrbMesh) this.updateSoupOrbs();

    // 蒸汽加速环检测（线段跨过环平面且在环内径内触发）
    const movedDist = Math.hypot(playerX - this.prevPlayerPos.x, playerY - this.prevPlayerPos.y, playerZ - this.prevPlayerPos.z);
    for (const r of this.boostRings) {
      r.cooldown = Math.max(0, r.cooldown - dt);
      r.group.rotation.z += dt * 0.8;
      const glowTarget = r.cooldown > 0.75 ? 0.85 : 0.32 + Math.sin(this.time * 5) * 0.08;
      r.glowMat.opacity += (glowTarget - r.glowMat.opacity) * Math.min(1, dt * 12);
      if (r.cooldown > 0 || movedDist > 6 || movedDist < 1e-4 || dt <= 0) continue;
      const ax = this.prevPlayerPos.x - r.x, ay = this.prevPlayerPos.y - r.y, az = this.prevPlayerPos.z - r.z;
      const bx = playerX - r.x, by = playerY - r.y, bz = playerZ - r.z;
      const da = ax * r.nx + ay * r.ny + az * r.nz;
      const db = bx * r.nx + by * r.ny + bz * r.nz;
      if (da * db <= 0 && Math.abs(da - db) > 1e-4) {
        const t = da / (da - db);
        const cx = ax + (bx - ax) * t, cy = ay + (by - ay) * t, cz = az + (bz - az) * t;
        if (Math.hypot(cx, cy, cz) < r.r) {
          r.cooldown = 1.15;
          this.onBoostRing?.(r.x, r.y, r.z, r.nx, r.ny, r.nz);
        }
      }
    }
    this.prevPlayerPos.set(playerX, playerY, playerZ);
    this.updateCoinInstances();

    // 冰糖碎片飞溅与弹跳收束
    for (const s of this.candyShards) {
      if (!s.active) continue;
      s.life += dt;
      if (s.life > 1.35) { s.active = false; s.mesh.visible = false; continue; }
      s.vel.y -= 28 * dt;
      const p = s.mesh.position;
      p.x += s.vel.x * dt; p.y += s.vel.y * dt; p.z += s.vel.z * dt;
      if (p.y < s.floorY + 0.14 && s.vel.y < 0) {
        p.y = s.floorY + 0.14;
        s.vel.y *= -0.35; s.vel.x *= 0.7; s.vel.z *= 0.7;
      }
      s.mesh.rotation.x += dt * 7; s.mesh.rotation.z += dt * 5;
      if (s.life > 0.85) s.mesh.scale.multiplyScalar(Math.max(0.8, 1 - dt * 5));
    }

    // 蒸汽潮逻辑：进入面汤河前沿触发 → 向 -Z 推进 → 上岸或潮抵排油烟机消散 / 追上卷回检查点
    const respawnJump = playerZ > this.lastPlayerZForChase + 14;
    this.lastPlayerZForChase = playerZ;
    if (respawnJump || playerY < -2.5) {
      if (this.chase.active) { this.chase.active = false; this.chase.z = this.chase.startZ; }
    }
    if (!this.chase.active && !this.chase.done && playerZ < this.chase.triggerZ && playerZ > -264.6) {
      this.chase.active = true;
      this.chase.z = this.chase.startZ;
    }
    if (this.chase.active) {
      this.chase.z -= this.chase.speed * dt;
      if (this.chase.z <= this.chase.endZ || playerZ < -264.6) {
        this.chase.active = false;
        this.chase.done = true;
      } else if (playerZ >= this.chase.z - 1.2 && playerY < 27) {
        this.chase.active = false;
        this.chase.z = this.chase.startZ;
        this.steamCaughtFlag = true;
      }
    }
    if (this.chase.group) {
      this.chase.group.visible = this.chase.active;
      this.chase.group.position.z = this.chase.z;
      const shrink = clamp((this.chase.z - this.chase.endZ) / 4.5, 0.1, 1);
      this.chase.group.scale.set(1, shrink, 1);
      if (this.chase.active) {
        for (let i = 0; i < this.chase.blobs.length; i++) {
          const sp = this.chase.blobs[i];
          const ud = sp.userData as { baseS: number; baseY: number };
          const s = ud.baseS * (1 + Math.sin(this.time * 5.2 + i * 1.1) * 0.09);
          // 相机距离小于 7m 的雾团自动缩小，绝不出现大面片糊脸
          let nearK = 1;
          if (this.cameraPos) {
            const wp = sp.getWorldPosition(this._p);
            const dc = Math.hypot(wp.x - this.cameraPos.x, wp.y - this.cameraPos.y, wp.z - this.cameraPos.z);
            nearK = clamp((dc - 2.8) / 5.2, 0.06, 1);
          }
          sp.scale.set(s * nearK, s * nearK, 1);
          sp.position.y = (sp.userData as { baseY: number }).baseY + Math.sin(this.time * 3.6 + i * 2.1) * 0.9;
        }
      }
    }
    if (this.fanBlades) this.fanBlades.rotation.y += dt * (this.chase.active ? 16 : 5);
    for (const r of this.windFanRotors) r.rotation.z += dt * 11;
    if (this.cloudPoints) {
      const ca = this.cloudPoints.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < this.cloudSeeds.length; i++) {
        const cs = this.cloudSeeds[i];
        ca.setX(i, cs.x + Math.sin(this.time * 0.12 + cs.seed * 12) * 4.5);
        ca.setY(i, cs.y + Math.sin(this.time * 0.4 + cs.seed * 30) * 0.6);
      }
      ca.needsUpdate = true;
    }

    // 终点铜铃与光圈动效
    if (this.goalBellMesh) this.goalBellMesh.rotation.z = Math.sin(this.time * 1.6) * (this.chase.done ? 0.22 : 0.06);
    if (this.goalRingMesh) {
      const gs = 1 + Math.sin(this.time * 4) * 0.06;
      this.goalRingMesh.scale.set(gs, 1, gs);
    }
  }

  private coinComboIdx = 0;
  private coinComboReset(): void { this.coinComboIdx = 0; }

  /** 物理步进之后调用：精确球形重叠检测机关接触（绝无隔空弹人） */
  checkHazardKnock(px: number, py: number, pz: number, bodyR: number): { kx: number; ky: number; kz: number } | null {
    // 菜刀：刀身盒 [-5.2,5.2]×[curY-1.2,curY+1.2]×[z-0.16,z+0.16] + 手柄盒 [-4.07,-3.53]×[curY+1.2,curY+3.6]
    for (const c of this.cleavers) {
      const boxes = [
        { x0: -5.2, x1: 5.2, y0: c.curY - 1.2, y1: c.curY + 1.2, z0: c.z - 0.16, z1: c.z + 0.16 },
        { x0: -4.07, x1: -3.53, y0: c.curY + 1.2, y1: c.curY + 3.6, z0: c.z - 0.21, z1: c.z + 0.21 },
      ];
      for (const b of boxes) {
        const cx = clamp(px, b.x0, b.x1), cy = clamp(py, b.y0, b.y1), cz = clamp(pz, b.z0, b.z1);
        if (Math.hypot(px - cx, py - cy, pz - cz) < bodyR * 0.92) {
          const dirZ = pz >= c.z ? 1 : -1;
          return { kx: clamp((px - 0) * 1.2, -6, 6), ky: 8.5, kz: dirZ * 10.5 };
        }
      }
    }
    // 滚筒：X 轴圆柱（轴心 rx, ry, z，半径 1.0，半长 2.8）
    for (const rl of this.rollers) {
      if (Math.abs(px - rl.x) < rl.halfLen + bodyR - 0.02) {
        const dy = py - rl.y, dz = pz - rl.z;
        const d = Math.hypot(dy, dz);
        if (d < rl.radius + bodyR * 0.92) {
          const ny = dy / (d || 1), nz = dz / (d || 1);
          return { kx: clamp(rl.velX * 0.7, -6, 6), ky: Math.max(7.5, ny * 10), kz: nz * 10 };
        }
      }
    }
    return null;
  }

  consumeEvents(): { egg: { x: number; y: number; z: number } | null; checkpoint: Checkpoint | null; coin: number; steamCaught: boolean } {
    const r = { egg: this.eggJustBroke, checkpoint: this.checkpointJustReached, coin: this.coinsJustGot, steamCaught: this.steamCaughtFlag };
    this.eggJustBroke = null;
    this.checkpointJustReached = null;
    this.coinsJustGot = 0;
    this.steamCaughtFlag = false;
    return r;
  }

  consumeCoinComboStep(): number {
    if (this.time - this.lastCoinTime < 1.1) {
      const v = this.coinComboIdx;
      this.coinComboIdx = Math.min(10, this.coinComboIdx + 1);
      return v;
    }
    this.coinComboIdx = 0;
    return 0;
  }

  getMoverInfo(): Array<{ x: number; y: number; z: number }> {
    return this.movers.map((m) => ({ x: m.lastPos.x, y: m.lastPos.y, z: m.lastPos.z }));
  }

  getPlatformDelta(handle: number): { dx: number; dy: number; dz: number } | undefined {
    return this.platDeltaMap.get(handle);
  }

  getChaseHud(): { active: boolean; gap01: number } {
    // 玩家与蒸汽潮前锋的距离换算成 0..1（0 = 已被贴脸，1 = 安全距离充足）
    const lead = this.chase.z - this.lastPlayerZForChase - 1.2;
    return { active: this.chase.active, gap01: clamp(lead / 10.8, 0, 1) };
  }

  readonly dryZones: Array<{ x: number; z: number; hx: number; hz: number; y: number; h: number; rate: number }> = [];

  sampleZones(x: number, y: number, z: number): { ice: boolean; steamLift: number; steamRate: number; inSteam: boolean; dryHeat: number; dryRate: number; windX: number; windZ: number; inRiver: boolean; nearBowl: SoupSource | null; bowlDist: number } {
    let steamLift = 0, dryHeat = 0, dryRate = 0, steamRate = 0;
    let inSteam = false;
    for (const v of this.steamVents) {
      if (!v.noLift && v.liftAccel <= 0) continue;
      const d = Math.hypot(x - v.x, z - v.z);
      if (d < v.radius && y > v.y - 0.5 && y < v.topY) {
        if (v.noLift) {
          inSteam = true; steamRate = Math.max(steamRate, 0.45);
        } else {
          steamLift = Math.max(steamLift, v.liftAccel);
          if (v.dry) { dryHeat = Math.max(dryHeat, 1); dryRate = Math.max(dryRate, 26); steamRate = Math.max(steamRate, 0.35); }
          else { inSteam = true; steamRate = Math.max(steamRate, 0.85); }
        }
      }
    }
    let ice = false;
    for (const iz of this.iceZones) {
      if (Math.hypot(x - iz.x, z - iz.z) < iz.r && y > iz.y - 0.4 && y < iz.y + iz.h) ice = true;
    }
    const river = this.soupRiver;
    const inRiver = this.hasSoupRiver && x > river.minX && x < river.maxX && z > river.minZ && z < river.maxZ && y - 0.3 < river.surfaceY;
    let nearBowl: SoupSource | null = null;
    let bowlDist = Infinity;
    for (const s of this.soupSources) {
      if (s.kind !== "bowl") continue;
      const d = Math.hypot(x - s.x, z - s.z);
      if (d < s.radius && d < bowlDist) { nearBowl = s; bowlDist = d; }
    }
    for (const dz of this.dryZones) {
      if (Math.abs(x - dz.x) < dz.hx && Math.abs(z - dz.z) < dz.hz && y > dz.y - 0.5 && y < dz.y + dz.h) {
        dryHeat = Math.max(dryHeat, 1);
        dryRate = Math.max(dryRate, dz.rate);
        steamRate = Math.max(steamRate, 0.3);
      }
    }
    let windX = 0, windZ = 0;
    for (const wz of this.windZones) {
      if (Math.abs(x - wz.x) < wz.hx && Math.abs(z - wz.z) < wz.hz && y > wz.y0 && y < wz.y1) { windX += wz.ax; windZ += wz.az; }
    }
    return { ice, steamLift, steamRate, inSteam, dryHeat, dryRate, windX, windZ, inRiver, nearBowl, bowlDist };
  }

  getZoneName(z: number): string {
    if (this.chapterId === 2) {
      if (z > -16) return "① 起风晾面台";
      if (z > -40) return "② 初尝尾喷岛";
      if (z > -82) return "③ 双环加速航道";
      if (z > -124) return "④ 吊碗加油站";
      if (z > -174) return "⑤ 横风扇风廊";
      return "⑥ 云海俯冲铃";
    }
    if (this.chapterId === 3) {
      if (z > -20) return "① 塔基超级弹";
      if (z > -39) return "② 暖雾蒸软金冻";
      if (z > -54.5) return "③ 云梯升降台";
      if (z > -74) return "④ 中层超级弹";
      if (z > -93) return "⑤ 双径云台";
      return "⑥ 双径冲云顶";
    }
    if (z > -15) return "① 案板起跑";
    if (z > -62.4) return "② 果冻与蒸笼";
    if (z > -122.5) return "③ 蒸汽塔接力";
    if (z > -181.5) return "④ 冰火碎冰糖";
    if (z > -237.5) return "⑤ 热汤跳台峡";
    return "⑥ 面汤大逃亡";
  }

  getLessonPrompt(pos: THREE.Vector3, info: LessonPromptInfo): ActiveLessonPrompt | null {
    if (this.chapterId === 2) return this.getPromptCh2(pos, info);
    if (this.chapterId === 3) return this.getPromptCh3(pos, info);
    // 1) 喝汤恢复弹力教学（汤少跳不高 → 吸饱汤跳上高蒸笼）
    if (!this.lessonDone.has("drink")) {
      if (pos.z < -10.6 || info.soup >= 85) { this.lessonDone.add("drink"); return null; }
      return { keys: [], label: info.soup >= 56 ? "饱汤啦！去跳高蒸笼" : "靠近汤碗自动吸汤", x: -4.3, y: 3.3, z: -2.6 };
    }
    // 2) 跳跃（高蒸笼 + 小沟）
    if (!this.lessonDone.has("jump")) {
      if (pos.z < -18.5) { this.lessonDone.add("jump"); return null; }
      if (pos.z > -5.4) return { keys: ["Space"], label: "蓄力跳上高蒸笼", x: 0, y: 5.3, z: -8.2 };
      if (pos.z >= -10.5) {
        if (pos.y < 2.4 && info.soup < 52) return { keys: [], label: "汤少跳不高 · 先吸汤", x: 0, y: 5.2, z: -5.6 };
        if (pos.y < 2.4) return { keys: ["Space"], label: "跳上高蒸笼", x: 0, y: 5.3, z: -8.2 };
        return { keys: [], label: "往前跨小沟", x: 2.0, y: 4.6, z: -12.0 };
      }
      if (pos.z >= -14.9) return { keys: ["Space"], label: "跳过小沟", x: 2.2, y: 3.4, z: -16.5 };
      return null;
    }
    // 3) 果冻下坐压弹
    if (!this.lessonDone.has("slam")) {
      if ((info.lastBounceWasSlam && info.simTime - info.lastBounceAt < 2.5) || pos.z < -28) { this.lessonDone.add("slam"); return null; }
      if (pos.z < -18.5 && pos.z > -28) return { keys: ["右键"], label: "空中下坐弹更高", mouseKind: "right", x: 0, y: 5.6, z: -23.5 };
      return null;
    }
    // 3.5) 暖菜灯烤干提示（穿过即消失）
    if (!this.lessonDone.has("dryLamp")) {
      if (pos.z < -62.2 || pos.z > -53) { this.lessonDone.add("dryLamp"); }
      else if (pos.z > -62.1) return { keys: [], label: "暖灯烤干汤 · 快跑过去", x: 0, y: 16.3, z: -59.1 };
    }
    // 4) 蒸汽喷泉乘风
    if (!this.lessonDone.has("geyser")) {
      if (pos.z < -72.5 || pos.y > 23.0) { this.lessonDone.add("geyser"); return null; }
      if (pos.z < -51 && pos.z >= -72.5) {
        if (pos.y > 12.5) return { keys: ["W"], label: "往前飘落到高蒸屉", x: 3.6, y: pos.y + 2.2, z: pos.z - 2.5 };
        return { keys: ["Space"], label: "跳上白汽孔乘风飞", x: 3.8, y: 14.8, z: -68.4 };
      }
      return null;
    }
    // 5) 热雾蒸软再弹金果冻
    if (!this.lessonDone.has("steamSoft")) {
      if (pos.z < -87) { this.lessonDone.add("steamSoft"); return null; }
      if (pos.z < -72.5 && pos.z >= -87 && pos.y < 22.0) {
        if (info.soup < 62) return { keys: [], label: "汤少弹不高 · 去西北角吸汤", x: -4.7, y: 23.4, z: -82.2 };
        if (info.temp < 0.45) return { keys: [], label: "站进热雾里蒸软皮", x: -1.0, y: 23.0, z: -75.8 };
        return { keys: ["Space"], label: "蒸软啦！弹金果冻", x: -1.0, y: 23.4, z: -80.5 };
      }
      return null;
    }
    // 6) 移动蒸笼盖摆渡
    if (!this.lessonDone.has("mover")) {
      if (pos.z < -108.4 || pos.x > 8.8) { this.lessonDone.add("mover"); return null; }
      if (pos.z < -99.0 && pos.z >= -108.5) return { keys: [], label: "跳上蒸笼渡轮 · 坐到对岸", x: 4.5, y: 30.2, z: -105.0 };
      return null;
    }
    // 7) 冻硬碎冰糖
    if (!this.lessonDone.has("iceCandy")) {
      if (pos.z < -139.5) { this.lessonDone.add("iceCandy"); return null; }
      if (pos.z <= -122.0 && pos.z >= -139.5) {
        if (info.temp < -0.6) return { keys: ["W"], label: "冻硬啦！冲碎冰糖", x: 14.0, y: 31.8, z: -136.5 };
        return { keys: [], label: "在冰面跑一跑冻硬", x: 14.0, y: 30.4, z: -128.5 };
      }
      return null;
    }
    // 8) 热汤滑道冲坡飞跃
    if (!this.lessonDone.has("slide")) {
      if (pos.z < -213) { this.lessonDone.add("slide"); return null; }
      if (pos.z <= -178.0 && pos.z > -197.0) {
        return { keys: ["W"], label: "顺热汤滑梯加速冲", x: 18.6, y: 19.6, z: -187.0 };
      }
      return null;
    }
    // 9) 胖瘦双门二选一
    if (!this.lessonDone.has("doubleDoor")) {
      if (pos.z < -235.2) { this.lessonDone.add("doubleDoor"); return null; }
      if (pos.z <= -221.0 && pos.z >= -235.2) {
        if (info.soup > CFG.DOOR_SOUP_LIMIT) return { keys: ["左键"], label: "左窄门先喷瘦 · 或走右宽门", mouseKind: "left", x: 14.0, y: 13.9, z: -232.8 };
        return { keys: ["W"], label: "左钻窄门 · 或跨右宽门", x: 14.0, y: 13.9, z: -232.8 };
      }
      return null;
    }
    // 10) 面汤河逃亡
    if (!this.lessonDone.has("river")) {
      if (pos.z < -265) { this.lessonDone.add("river"); return null; }
      if (pos.z <= -240.5 && pos.z > -245.2 && pos.y > 12.5) {
        return { keys: ["Space"], label: "跳竹排或直接下河游", x: 14.0, y: 16.0, z: -244.0 };
      }
      return null;
    }
    return null;
  }

  breakCandyBlock(b: CandyBlock): void {
    if (b.broken) return;
    b.broken = true;
    b.mesh.visible = false;
    this.candyBroken = true;
    if (b.collider) { this.metaMap.delete(b.collider.handle); b.collider = null; }
    if (b.body) { this.world.removeRigidBody(b.body); b.body = null; }
    this.spawnCandyShards(b.x, b.y, b.z, b.y - b.hy);
  }

  /** 兼容旧接口：全部碎掉（测试或外部调用） */
  breakCandy(): void {
    for (const b of this.candyBlocks) this.breakCandyBlock(b);
  }

  resetLevel(): void {
    this.time = 0;
    for (const b of this.candyBlocks) {
      if (!b.body) {
        const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(b.x, b.y, b.z));
        const col = this.world.createCollider(this.R.ColliderDesc.cuboid(b.hx, b.hy, b.hz).setFriction(0.5), body);
        this.metaMap.set(col.handle, { kind: "normal", tag: "candy" });
        b.body = body; b.collider = col;
      }
      b.broken = false;
      b.mesh.visible = true;
    }
    this.candyBroken = false;
    for (const s of this.candyShards) { s.active = false; s.mesh.visible = false; }
    this.chase.active = false; this.chase.done = false; this.chase.z = this.chase.startZ;
    if (this.chase.group) this.chase.group.visible = false;
    this.steamCaughtFlag = false;
    for (const e of this.eggSpots) {
      e.broken = false;
      if (e.mesh) e.mesh.visible = true;
    }
    for (const c of this.checkpoints) {
      c.reached = false;
      c.flagMat.color.setHex(0xd8cbb5);
      c.flagMat.emissive.setHex(0x1c1c1c);
    }
    for (const o of this.soupOrbs) o.got = false;
    if (this.soupOrbMesh) this.updateSoupOrbs();
    for (const r of this.boostRings) r.cooldown = 0;
    this.prevPlayerPos.copy(this.startPos);
    for (const c of this.coins) c.got = false;
    this.coinsCollected = 0;
    this.coinsJustGot = 0;
    this.coinComboIdx = 0;
    this.eggJustBroke = null;
    this.checkpointJustReached = null;
    this.lessonDone.clear();
    // 让时间=0 的全部机关先对齐初始相位，再清空平台位移增量（防首帧拉扯）
    this.update(0, this.startPos.x, this.startPos.y, this.startPos.z);
    this.platDeltaMap.clear();
    this.lastPlayerZForChase = this.startPos.z;
    this.prevPlayerPos.copy(this.startPos);
    this.updateCoinInstances();
  }

  dispose(): void {
    this.group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          const std = mat as THREE.MeshStandardMaterial;
          if (std.map) std.map.dispose();
          if (std.bumpMap) std.bumpMap.dispose();
          mat.dispose();
        }
      }
    });
    this.group.removeFromParent();
  }
}

function clamp(v: number, a: number, b: number): number { return v < a ? a : v > b ? b : v; }
