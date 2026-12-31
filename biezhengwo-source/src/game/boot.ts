/**
 * boot.ts — 《别蒸我！》v2 主装配：Three.js 场景与灯光、Rapier 物理世界、镜头球体投射防穿墙、流程与测试探针。
 * 契约保留：startGame(canvas, overlay?)、stopGame()、#game-canvas、__GAME_READY__、__gameProbe()、Space 从标题开始。
 */

import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import RAPIER from "@dimforge/rapier3d-compat";
import { GameLoop } from "./engine";
import { Input } from "./input";
import { SoundFX } from "./audio";
import { Level } from "./level";
import { Effects } from "./effects";
import { BunPlayer } from "./player";
import { CFG } from "./config";
import { Hud, type GameMode, type GamePhase, type HudSnapshot } from "./hud";
import { clamp, lerp } from "./utils";
import { storage } from "./storage";

declare global {
  interface Window {
    __gameProbe?: () => { x: number; y: number; z: number };
    __GAME_READY__?: boolean;
    __gameDebug?: Record<string, unknown>;
  }
}

const BEST_KEY = "bunrun.bestTime";
const bestKeyFor = (ch: number) => (ch === 1 ? BEST_KEY : `bunrun.bestTime.ch${ch}`);
const loadBestFor = (ch: number) => storage.get<number | null>(bestKeyFor(ch), null);
const medalKeyFor = (ch: number) => `bunrun.medal.ch${ch}`;
const loadMedals = (): Record<number, number> => ({
  1: storage.get<number>(medalKeyFor(1), 0) || 0,
  2: storage.get<number>(medalKeyFor(2), 0) || 0,
  3: storage.get<number>(medalKeyFor(3), 0) || 0,
});
let activeStop: (() => void) | null = null;
let rapierInitPromise: Promise<void> | null = null; // WASM 兼容包只允许初始化一次，重复 init 会破坏现有世界内存
let sessionGeneration = 0;

export function stopGame(): void {
  const fn = activeStop;
  activeStop = null;
  if (fn) fn();
}

export function startGame(canvas: HTMLCanvasElement, overlay?: HTMLElement | null): void {
  stopGame();
  const gen = ++sessionGeneration;
  window.__GAME_READY__ = false;

  const uiRoot = overlay ?? document.getElementById("ui-overlay");
  const cleanups: Array<() => void> = [];
  let disposed = false;

  activeStop = () => {
    if (disposed) return;
    disposed = true;
    for (let i = cleanups.length - 1; i >= 0; i--) {
      try { cleanups[i](); } catch { /* 释放容错 */ }
    }
    cleanups.length = 0;
    // 只有当前最新会话才清理全局探针，避免旧会话 dispose 误删新会话探针
    if (gen === sessionGeneration) {
      delete window.__gameProbe;
      delete window.__gameDebug;
      window.__GAME_READY__ = false;
    }
  };

  void (async () => {
    if (!rapierInitPromise) rapierInitPromise = RAPIER.init();
    await rapierInitPromise;
    if (disposed || gen !== sessionGeneration) return;

    // ---------------- 渲染器、光影与环境 ----------------
    const renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.48;
    roomEnv.dispose();
    pmrem.dispose();
    cleanups.push(() => { envRT.dispose(); });
    scene.background = new THREE.Color(0xf6dfc0);
    scene.fog = new THREE.Fog(0xf6dfc0, 68, 185);

    const camera = new THREE.PerspectiveCamera(CFG.CAM_FOV_BASE, window.innerWidth / window.innerHeight, 0.08, 260);
    camera.position.set(0, 6, 14);

    const hemi = new THREE.HemisphereLight(0xfff6e8, 0xbd8350, 0.85);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff0d6, 2.85);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -24; sun.shadow.camera.right = 24;
    sun.shadow.camera.top = 24; sun.shadow.camera.bottom = -24;
    sun.shadow.camera.near = 1; sun.shadow.camera.far = 100;
    sun.shadow.bias = -0.00035;
    sun.shadow.normalBias = 0.04;
    scene.add(sun, sun.target);
    const rim = new THREE.DirectionalLight(0xffe2c0, 0.4);
    rim.position.set(-18, 20, -30);
    scene.add(rim);
    const bounceFill = new THREE.DirectionalLight(0xffd09a, 0.2);
    bounceFill.position.set(8, -6, 14);
    scene.add(bounceFill);

    // ---------------- 物理、关卡、角色 ----------------
    const savedCh = storage.get<number>("bunrun.lastChapter", 1);
    let chapterId = savedCh >= 1 && savedCh <= 3 ? Math.round(savedCh) : 1;
    let world = new RAPIER.World({ x: 0, y: CFG.GRAVITY, z: 0 });
    world.timestep = CFG.TIMESTEP;

    let level = new Level(scene, RAPIER, world, chapterId);
    level.cameraPos = camera.position;
    const effects = new Effects(scene, world);
    const sfx = new SoundFX();

    let phase: GamePhase = "title";
    let mode: GameMode = storage.get<string>("bunrun.lastMode", "casual") === "challenge" ? "challenge" : "casual";
    let runTime = 0;
    let bestTime = loadBestFor(chapterId);
    let confettiTimer = 0;
    let camYaw = 0;
    let camPitch = 0.32;
    let camYawSm = 0;
    let camPitchSm = 0.32;
    let camSnap = true;
    let inStepFrames = false;
    let lastPointerLockReqAt = -10000;
    let curCamDist: number = CFG.CAM_DIST;
    let camShake = 0;
    let camOccluded = false;
    let fpsAvg = 60;
    const maxPixelRatio = renderer.getPixelRatio();
    let qualityCheckTimer = 0, goodFpsStreak = 0;
    let lastRenderNow = performance.now();
    let steamTimer = 0;
    let inFixedStep = false;

    let hudRef: Hud | null = null;
    const player = new BunPlayer(world, level, effects, sfx, {
      onToast: (text, color) => hudRef?.toast(text, color),
      onCandyBreak: () => hudRef?.toast("咔嚓！冰糖碎啦", "#ffb63b"),
      onBounce: (_combo, vy) => {
        camShake = Math.max(camShake, Math.min(0.22, vy * 0.009));
      },
    });
    effects.setPlayerBody(player.body);
    scene.add(player.root);

    function bindLevelCallbacks(lv: Level): void {
      lv.onCollectCoin = (x, y, z) => {
        effects.burstParticles(x, y, z, 4, 4.0, [0x7bf0a4, 0xffd25a], 0.45);
      };
      lv.onCollectSoup = (x, y, z, amount) => {
        player.addSoup(amount);
        sfx.sfx("coin", 3);
        effects.burstParticles(x, y, z, 12, 5.5, [0xffcf40, 0xffe89a, 0xffffff], 0.45);
      };
      lv.onBoostRing = (_x, _y, _z, dx, dy, dz) => {
        player.applyBoost(dx, dy, dz, 22);
        effects.burstParticles(player.pos.x, player.pos.y, player.pos.z, 22, 9, [0xffd25a, 0xffffff, 0x7bf0a4], 0.35);
        camShake = Math.max(camShake, 0.12);
      };
    }
    bindLevelCallbacks(level);

    const hud = new Hud(uiRoot ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "ui-overlay" })), {
      onStart: (m) => startRun(m),
      onResume: () => resumeGame(),
      onPause: () => pauseGame(),
      onRespawn: () => { respawnAtCheckpoint(); if (phase === "paused") resumeGame(); },
      onRestart: () => startRun(mode),
      onMenu: () => goToTitle(),
      onToggleMute: () => { sfx.toggleMute(); },
      onModeChange: (m) => { mode = m; storage.set("bunrun.lastMode", m); },
      onSelectChapter: (id) => { switchChapter(id); },
      onNextChapter: () => { if (chapterId < 3) startRun(mode, chapterId + 1); },
    });
    hudRef = hud;
    (window as unknown as { __chBestCache?: Record<number, number | null> }).__chBestCache = { 1: loadBestFor(1), 2: loadBestFor(2), 3: loadBestFor(3) };
    hud.setMode(mode);
    hud.setMedals(loadMedals());
    hud.setChapterSelection(chapterId, bestTime);
    hud.setBest(bestTime);
    hud.setPhase("title");

    const tryLockPointer = () => {
      try {
        lastPointerLockReqAt = performance.now();
        const r = canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
        if (r && typeof r.catch === "function") r.catch(() => { /* 浏览器限制时静默 */ });
      } catch { /* ignore */ }
    };
    const exitLock = () => {
      try { if (document.pointerLockElement) document.exitPointerLock(); } catch { /* ignore */ }
    };

    function resetRunWorld(): void {
      level.resetLevel();
      effects.clearPuddles();
      runTime = 0;
      confettiTimer = 0;
      camShake = 0;
      camYaw = level.startCamYaw;
      camPitch = 0.32;
      camYawSm = camYaw;
      camPitchSm = camPitch;
      player.flightAssist = level.flightAssist;
      if (level.skyBackground !== undefined) {
        (scene.background as THREE.Color).setHex(level.skyBackground);
        if (scene.fog) scene.fog.color.setHex(level.skyBackground);
      }
      player.boostReset();
      player.checkpoint = { x: level.startPos.x, y: level.startPos.y, z: level.startPos.z, index: 0, name: level.chapterName };
      player.respawnAt(level.startPos.x, level.startPos.y, level.startPos.z);
      player.setSoup(level.startSoup ?? CFG.SOUP_START);
      player.temp = 0;
      player.stats = { bounces: 0, maxCombo: 0, sprayTime: 0, soupLost: 0, bursts: 0, falls: 0, drinks: 0 };
      player.combo = 0;
      camSnap = true;
      curCamDist = CFG.CAM_DIST;
    }

    function switchChapter(id: number): void {
      if (id < 1 || id > 3 || id === chapterId) return;
      const oldWorld = world;
      const oldLevel = level;
      const nw = new RAPIER.World({ x: 0, y: CFG.GRAVITY, z: 0 });
      nw.timestep = CFG.TIMESTEP;
      const nl = new Level(scene, RAPIER, nw, id);
      nl.cameraPos = camera.position;
      // 玩家迁移到新世界（旧 body 随旧 world.free 一起释放）
      player.migrateToWorld(nw, nl);
      effects.rebindWorld(nw);
      effects.setPlayerBody(player.body);
      oldLevel.dispose();
      try { oldWorld.free(); } catch { /* ignore */ }
      world = nw;
      level = nl;
      chapterId = id;
      storage.set("bunrun.lastChapter", id);
      hud.setMedals(loadMedals());
      bindLevelCallbacks(level);
      bestTime = loadBestFor(chapterId);
      resetRunWorld();
      renderer.compileAsync(scene, camera).catch(() => { /* 预编译失败不影响正常首帧渲染 */ });
      sfx.setLoops(0, 0, 0);
      hud.setBest(bestTime);
    }

    function startRun(m: GameMode = mode, targetChapter?: number): void {
      if (targetChapter !== undefined && targetChapter !== chapterId) switchChapter(targetChapter);
      mode = m;
      storage.set("bunrun.lastChapter", chapterId);
      storage.set("bunrun.lastMode", m);
      hud.setMode(m);
      resetRunWorld();
      phase = "playing";
      hud.setPhase("playing");
      input.clearAllInput();
      sfx.startMusic();
      sfx.sfx("ui");
      camSnap = true;
      tryLockPointer();
    }

    function pauseGame(): void {
      if (phase !== "playing") return;
      phase = "paused";
      hud.setPhase("paused");
      input.clearAllInput();
      sfx.setLoops(0, 0, 0);
      exitLock();
    }

    function resumeGame(): void {
      if (phase !== "paused") return;
      phase = "playing";
      hud.setPhase("playing");
      input.clearAllInput();
      camSnap = true;
      tryLockPointer();
    }

    function respawnAtCheckpoint(): void {
      const cp = player.checkpoint;
      player.respawnAt(cp.x, cp.y, cp.z);
      camSnap = true;
      curCamDist = CFG.CAM_DIST;
      sfx.setLoops(0, 0, 0);
    }

    function goToTitle(): void {
      exitLock();
      resetRunWorld();
      phase = "title";
      hud.setBest(bestTime);
      hud.setPhase("title");
      input.clearAllInput();
      sfx.setLoops(0, 0, 0);
      sfx.stopMusic();
      camSnap = true;
    }

    function completeRun(): void {
      if (phase !== "playing") return;
      phase = "victory";
      exitLock();
      sfx.setLoops(0, 0, 0);
      sfx.sfx("bell");
      window.setTimeout(() => { if (!disposed && phase === "victory") sfx.sfx("win"); }, 180);
      const gp = level.goalPos;
      effects.confettiRain(gp.x, gp.y + 3, gp.z);
      effects.burstParticles(gp.x, gp.y + 1.5, gp.z, 36, 11, [0xffd23f, 0xff6fa5, 0x62c370, 0xffffff], 0.8);
      let isNewBest = false;
      if (bestTime === null || runTime < bestTime) {
        bestTime = runTime;
        isNewBest = true;
        storage.set(bestKeyFor(chapterId), runTime);
        const cache = (window as unknown as { __chBestCache?: Record<number, number | null> }).__chBestCache;
        if (cache) cache[chapterId] = runTime;
      }
      const medalRank = runTime <= level.goldTime ? 3 : runTime <= level.silverTime ? 2 : 1;
      const prevMedal = storage.get<number>(medalKeyFor(chapterId), 0) || 0;
      if (medalRank > prevMedal) storage.set(medalKeyFor(chapterId), medalRank);
      storage.set("bunrun.lastChapter", chapterId);
      hud.setMedals(loadMedals());
      hud.showVictory(runTime, bestTime, isNewBest, player.stats, level.goldTime, level.silverTime, chapterId < 3, level.chapterName);
    }

    function failChallenge(): void {
      if (phase !== "playing") return;
      phase = "gameover";
      exitLock();
      sfx.setLoops(0, 0, 0);
      sfx.sfx("lose");
      hud.showGameOver(runTime, player.stats);
    }

    level.onChopSound = (_x, _y, z) => {
      if (phase === "playing" && Math.abs(player.pos.z - z) < 32) sfx.sfx("chop");
    };

    // ---------------- 键盘流程 ----------------
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === "KeyM") {
        const muted = sfx.toggleMute();
        hud.toast(muted ? "已静音" : "音效开启", "#ffd58a");
        return;
      }
      if (phase === "title" && e.code === "Space") {
        e.preventDefault();
        startRun(mode);
      } else if (phase === "title" && (e.code === "Digit1" || e.code === "Digit2" || e.code === "Digit3")) {
        switchChapter(Number(e.code.slice(-1)));
      } else if (phase === "playing") {
        if (e.code === "Escape" || e.code === "KeyP") { e.preventDefault(); pauseGame(); }
        else if (e.code === "KeyR") respawnAtCheckpoint();
        else if (e.code === "KeyT") startRun(mode);
      } else if (phase === "paused") {
        if (e.code === "Escape" || e.code === "KeyP" || e.code === "Space") { e.preventDefault(); resumeGame(); }
        else if (e.code === "KeyR") { respawnAtCheckpoint(); resumeGame(); }
        else if (e.code === "KeyT") startRun(mode);
      } else if (phase === "victory") {
        if (e.code === "Space") { e.preventDefault(); if (chapterId < 3) startRun(mode, chapterId + 1); else startRun(mode); }
        else if (e.code === "KeyR") { e.preventDefault(); startRun(mode); }
      } else if (phase === "gameover") {
        if (e.code === "Space") { e.preventDefault(); startRun(mode); }
      }
    };
    window.addEventListener("keydown", onKeyDown);

    const onPointerLockChange = () => {
      // 锁请求后 450ms 内的浏览器锁竞争闪断不弹暂停；玩家正常按 Esc 退出锁（早已超过窗口期）依然正常暂停
      if (!document.pointerLockElement && phase === "playing" && !inFixedStep && performance.now() - lastPointerLockReqAt > 450) {
        pauseGame();
      }
    };
    document.addEventListener("pointerlockchange", onPointerLockChange);

    const onCanvasDown = () => {
      if (phase === "playing" && !document.pointerLockElement) tryLockPointer();
    };
    canvas.addEventListener("mousedown", onCanvasDown);

    const onResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight, false);
    };
    window.addEventListener("resize", onResize);

    const input = new Input(canvas);

    // ---------------- 镜头（纯球坐标环绕 + 最短角差平滑 + 渲染帧率驱动 + 细杆过滤 + 无累积震动） ----------------
    const camTarget = new THREE.Vector3().copy(player.pos).add(new THREE.Vector3(0, 1.5, 0));
    const desiredCam = new THREE.Vector3();
    const aimDir = new THREE.Vector3(0, -0.3, -1);
    const camDirTmp = new THREE.Vector3();
    const camBall = new RAPIER.Ball(0.28);
    const goalT = new THREE.Vector3();
    const identityQ = { x: 0, y: 0, z: 0, w: 1 };

    // 镜头防穿墙过滤：排除玩家自身、果冻、汤碗，以及细灯柱/旗杆/导轨细杆（这些细杆不该把镜头猛拉走）
    function camFilterPredicate(col: RAPIER.Collider): boolean {
      const meta = level.getMeta(col.handle);
      if (meta?.kind === "jelly" || meta?.tag === "bowl") return false;
      const shape = col.shape as unknown as { halfExtents?: { x: number; z: number } };
      if (shape && shape.halfExtents && Math.min(shape.halfExtents.x, shape.halfExtents.z) < 0.32) return false;
      return true;
    }

    function syncAimFromAngles(): void {
      const cp = Math.cos(camPitchSm);
      aimDir.set(-Math.sin(camYawSm) * cp, -Math.sin(camPitchSm), -Math.cos(camYawSm) * cp).normalize();
    }

    function updateCamera(dtReal: number): void {
      const rdt = clamp(dtReal, 0.001, 0.06);
      const look = input.consumeLook();
      if (phase === "playing") {
        camYaw += look.yaw;
        camPitch = clamp(camPitch - look.pitch, -0.12, 1.25);
      }

      const pitchForCam = phase === "title" ? 0.14 : camPitchSm;
      const D = phase === "title" ? 7.4 : CFG.CAM_DIST;

      const targetPos = player.pos;
      goalT.set(targetPos.x, targetPos.y + (phase === "title" ? 0.55 : 1.5), targetPos.z);

      // 角度平滑：对 yaw 用最短角差（支持无限圈 360° 连续旋转，永不因 ±π 回绕跳变）
      if (camSnap) {
        camYawSm = camYaw;
        camPitchSm = phase === "title" ? 0.14 : camPitch;
        camTarget.copy(goalT);
      } else {
        const dyaw = Math.atan2(Math.sin(camYaw - camYawSm), Math.cos(camYaw - camYawSm));
        camYawSm += dyaw * (1 - Math.exp(-34 * rdt));
        const tp = phase === "title" ? camPitchSm : camPitch;
        camPitchSm += (tp - camPitchSm) * (1 - Math.exp(-32 * rdt));
        // 注视点平滑跟随（水平快、垂直略柔和，跳跃/下落不甩头也不钻进地面）
        camTarget.x += (goalT.x - camTarget.x) * (1 - Math.exp(-26 * rdt));
        camTarget.z += (goalT.z - camTarget.z) * (1 - Math.exp(-26 * rdt));
        camTarget.y += (goalT.y - camTarget.y) * (1 - Math.exp(-30 * rdt));
      }

      const yawUse = phase === "title" ? 0.42 + Math.sin(performance.now() * 0.00028) * 0.38 : camYawSm;
      const pitchUse = phase === "title" ? 0.14 : camPitchSm;
      const cp = Math.cos(pitchUse), sp = Math.sin(pitchUse);
      // 纯球坐标：相机在 camTarget + D*(sin(yaw)cos(p), sin(p), cos(yaw)cos(p))，朝向严格为 (-sin(yaw)cos(p), -sin(p), -cos(yaw)cos(p))
      desiredCam.set(
        camTarget.x + Math.sin(yawUse) * cp * D,
        camTarget.y + sp * D,
        camTarget.z + Math.cos(yawUse) * cp * D,
      );

      camDirTmp.set(Math.sin(yawUse) * cp, sp, Math.cos(yawUse) * cp).normalize(); // 从注视点指向相机的单位向量
      const rayLen = phase === "title" ? D : D + 0.5;

      // 球体投射防穿墙（stopAtPenetration=false：起点轻微接触不会瞬间返回 toi=0 把相机拉到脸上）
      let allowedDist = D;
      const hit = world.castShape(
        { x: camTarget.x, y: camTarget.y, z: camTarget.z },
        identityQ,
        { x: camDirTmp.x, y: camDirTmp.y, z: camDirTmp.z },
        camBall, 0, rayLen, false,
        undefined, undefined, player.collider, player.body,
        camFilterPredicate,
      );
      const minCamDist = 1.85;
      if (hit && hit.time_of_impact >= 0) {
        allowedDist = Math.max(minCamDist, Math.min(D, hit.time_of_impact - 0.2));
      } else {
        allowedDist = D;
      }

      if (camSnap) {
        curCamDist = allowedDist;
        camSnap = false; // 一次性瞬移标志用完即清（修复原代码永远为 true 导致全程无平滑硬跳的问题）
      } else {
        // 速度限制 + 指数缓动：即便射线与长墙平行导致碰撞距离阶跃，相机距离也只按每秒限速平滑滑过去，绝不瞬跳
        const diff = allowedDist - curCamDist;
        const rate = diff < 0 ? 18 : 6.5;
        const maxStep = (diff < 0 ? 28 : 10) * rdt; // 拉近最快 28m/s（60Hz 下单帧距离变化 ≤0.47m），拉远最快 10m/s
        const stepDelta = clamp(diff * (1 - Math.exp(-rate * rdt)), -maxStep, maxStep);
        curCamDist = clamp(curCamDist + stepDelta, minCamDist, D);
      }

      const camX = camTarget.x + camDirTmp.x * curCamDist;
      const camY = camTarget.y + camDirTmp.y * curCamDist;
      const camZ = camTarget.z + camDirTmp.z * curCamDist;

      camera.position.set(camX, camY, camZ);
      camera.lookAt(camTarget);
      camera.getWorldDirection(aimDir);
      syncAimFromAngles(); // 纯球坐标下解析方向与 lookAt 严格一致，保证多物理子步与渲染帧一致

      const verifyRay = new RAPIER.Ray({ x: camTarget.x, y: camTarget.y, z: camTarget.z }, { x: camDirTmp.x, y: camDirTmp.y, z: camDirTmp.z });
      const checkHit = world.castRay(verifyRay, Math.max(0.1, curCamDist - 0.15), false, undefined, undefined, player.collider, player.body, camFilterPredicate);
      camOccluded = !!checkHit;

      // 距离极近保护（最小距离 1.85m 下正常永远不会触发隐藏）
      player.root.visible = camera.position.distanceTo(player.pos) > 0.95;
      camShake = Math.max(0, camShake - rdt * 1.8);
      void pitchForCam;
    }

    function zoneInfo(z: number): { name: string } {
      return { name: level.getZoneName(z) };
    }

    // ---------------- 固定步长逻辑（主循环与测试步进共用同一函数，完全确定） ----------------
    function fixedUpdate(dt: number): void {
      if ((window as unknown as { __freezePhysics?: boolean }).__freezePhysics) return;
      inFixedStep = true;
      try {
        if (phase !== "paused") {
          steamTimer -= dt;
          if (steamTimer <= 0) {
            steamTimer = 0.14;
            const b = level.soupSources.find((s) => s.kind === "bowl");
            if (b && Math.abs(b.z - player.pos.z) < 36) {
              effects.spawnSteam(b.x, b.surfaceY + 0.3, b.z, 2.6, 1.2, 2.2);
            }
          }
          level.update(dt, player.pos.x, player.pos.y, player.pos.z);
        }

        if (phase === "playing") {
          runTime += dt;
          if (inStepFrames) updateCamera(dt); // 手动确定性步进测试时同步驱动镜头与瞄准向量
          else syncAimFromAngles();

          player.update(dt, input, camYaw, aimDir, true);
          world.timestep = dt;
          world.step();
          player.postPhysicsStep(dt);

          // 真实接触后的机关击退（隔空绝不弹人）
          const hk = level.checkHazardKnock(player.pos.x, player.pos.y, player.pos.z, player.radius);
          if (hk && player.burstTimer <= 0) player.applyKnockback(hk.kx, hk.ky, hk.kz);

          const ev = level.consumeEvents();
          if (ev.steamCaught) {
            respawnAtCheckpoint();
            effects.burstParticles(player.pos.x, player.pos.y, player.pos.z, 24, 8, [0xffffff, 0xffe6bd, 0xffd166], 0.7);
            sfx.sfx("burst");
            hud.toast("被蒸汽卷回啦 · 快往前冲", "#ff9d3b");
          }
          if (ev.egg) {
            effects.addPuddle(ev.egg.x, ev.egg.y, ev.egg.z, 2.5, "egg");
            sfx.sfx("egg");
            effects.burstParticles(ev.egg.x, ev.egg.y + 0.5, ev.egg.z, 16, 6, [0xfff6dc, 0xffd25a], 0.6);
            player.shake = Math.max(player.shake, 0.12);
          }
          if (ev.checkpoint) {
            const c = ev.checkpoint;
            player.checkpoint = { x: c.respawnX, y: c.respawnY, z: c.respawnZ, index: c.index, name: c.name };
            if (player.soup < 45) player.setSoup(45);
            sfx.sfx("checkpoint");
            effects.spawnShockRing(c.x, c.y + 0.1, c.z, 0x3ec6b8, 4.5, 0.55);
            effects.burstParticles(c.x, c.y + 1.5, c.z, 18, 7, [0x3ec6b8, 0xffffff, 0xffd166], 0.8);
            hud.toast(`检查点 · ${c.name}`, "#3ec6b8");
          }
          if (ev.coin > 0) {
            sfx.sfx("coin", level.consumeCoinComboStep());
          }

          if (player.pos.distanceTo(level.goalPos) < (level.goalRadius || 2.9)) completeRun();
          else if (mode === "challenge" && runTime >= CFG.CHALLENGE_LIMIT) failChallenge();
          player.shake = Math.max(0, player.shake - dt * 2.4);
          input.endFrame();
        } else if (phase === "title" || phase === "victory" || phase === "gameover") {
          if (inStepFrames) updateCamera(dt);
          else if (phase !== "title") syncAimFromAngles();
          player.update(dt, input, camYaw, aimDir, false);
          world.timestep = dt;
          world.step();
          player.postPhysicsStep(dt);
          if (phase === "victory") {
            confettiTimer -= dt;
            if (confettiTimer <= 0) {
              confettiTimer = 1.2;
              effects.confettiRain(level.goalPos.x, level.goalPos.y + 5, level.goalPos.z);
            }
          }
          input.endFrame();
        } else {
          input.endFrame();
        }
      } finally {
        inFixedStep = false;
      }
    }

    const loop = new GameLoop({
      update: (dt) => { fixedUpdate(dt); },
      render: () => {
        const now = performance.now();
        const rawDelta = Math.max(0.0005, (now - lastRenderNow) / 1000);
        const rdt = clamp(rawDelta, 0.001, 0.05);
        lastRenderNow = now;
        if (!(window as unknown as { __freezePhysics?: boolean }).__freezePhysics) updateCamera(rdt);
        fpsAvg = fpsAvg * 0.92 + (1 / rawDelta) * 0.08;

        // 自适应像素比：默认高清（上限 1.75），持续掉帧时按 0.25 步微调最低 1.0，恢复流畅后再升回（后台标签页不触发）
        if (phase === "playing" && !document.hidden) {
          qualityCheckTimer += rdt;
          if (qualityCheckTimer >= 2.0) {
            qualityCheckTimer = 0;
            const curPR = renderer.getPixelRatio();
            if (fpsAvg < 46 && curPR > 1.0) {
              renderer.setPixelRatio(Math.max(1.0, Math.round((curPR - 0.25) * 100) / 100));
              goodFpsStreak = 0;
            } else if (fpsAvg > 57 && curPR < maxPixelRatio - 0.05) {
              goodFpsStreak++;
              if (goodFpsStreak >= 3) {
                renderer.setPixelRatio(Math.min(maxPixelRatio, Math.round((curPR + 0.25) * 100) / 100));
                goodFpsStreak = 0;
              }
            } else {
              goodFpsStreak = 0;
            }
          }
        }

        // 动态 FOV 强化速度感
        const hs = Math.hypot(player.vel.x, player.vel.z);
        const speedFactor = clamp((hs - 9) / 14 + Math.max(0, player.vel.y) / 28, 0, 1);
        const targetFov = CFG.CAM_FOV_BASE + speedFactor * CFG.CAM_FOV_SPEED_ADD;
        if (Math.abs(camera.fov - targetFov) > 0.02) {
          camera.fov = lerp(camera.fov, targetFov, 0.08);
          camera.updateProjectionMatrix();
        }

        // 主光随玩家移动保证阴影清晰
        sun.position.set(player.pos.x + 16, player.pos.y + 32, player.pos.z + 16);
        sun.target.position.set(player.pos.x, player.pos.y, player.pos.z - 4);
        sun.target.updateMatrixWorld();

        // 轻震动：局部相机坐标系正弦微偏移（camera.position 每帧由 updateCamera 干净重算，绝不跨帧累积）
        const totalShake = Math.min(0.16, player.shake + camShake);
        if (totalShake > 0.002) {
          camera.translateX(Math.sin(now * 0.083) * totalShake * 0.55);
          camera.translateY(Math.cos(now * 0.097) * totalShake * 0.55);
        }

        const zi = zoneInfo(player.pos.z);
        if (phase === "playing") {
          const snap: HudSnapshot = {
            phase, mode, time: runTime, bestTime, soup: player.soup, temp: player.temp, radius: player.radius,
            zoneName: zi.name, checkpointIndex: player.checkpoint.index, checkpointCount: level.checkpoints.length + 1,
            coinsGot: level.coinsCollected, coinsTotal: level.totalCoins, stats: player.stats, muted: sfx.muted,
            chaseActive: level.getChaseHud().active, chaseGap: level.getChaseHud().gap01,
          };
          hud.update(snap);

          const pr = level.getLessonPrompt(player.pos, {
            grounded: player.grounded, soup: player.soup,
            lastJumpAt: player.lastJumpAt, lastBounceAt: player.lastBounceAt,
            lastBounceWasSlam: player.lastBounceWasSlam, lastSprayLiftGain: player.lastSprayLiftGain,
            spraying: player.spraying, simTime: player.simTime, temp: player.temp,
          });
          if (pr) {
            const v = new THREE.Vector3(pr.x, pr.y, pr.z).project(camera);
            // 目标在相机后方时隐藏气泡
            if (v.z > 1) hud.updateWorldPrompt(null);
            else hud.updateWorldPrompt({
              x: (v.x * 0.5 + 0.5) * window.innerWidth,
              y: (-v.y * 0.5 + 0.5) * window.innerHeight,
              keys: pr.keys, label: pr.label, mouseKind: pr.mouseKind ?? null,
            });
          } else hud.updateWorldPrompt(null);
        }

        effects.cameraQuat.copy(camera.quaternion);
        renderer.render(scene, camera);
        window.__GAME_READY__ = true;
        const splash = document.getElementById("boot-splash");
        if (splash) {
          splash.style.opacity = "0";
          window.setTimeout(() => splash.remove(), 450);
          renderer.compileAsync(scene, camera).catch(() => { /* ignore */ });
        }
      },
    });
    loop.start();

    // ---------------- 探针与测试调试接口 ----------------
    const testHeldKeys = new Set<string>();
    const dispatchKey = (type: "keydown" | "keyup", code: string) => {
      window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
    };

    window.__gameProbe = () => ({ x: player.pos.x, y: player.pos.y, z: player.pos.z });
    window.__gameDebug = {
      getState: () => ({
        chapter: chapterId, phase, mode, time: runTime,
        pos: { x: player.pos.x, y: player.pos.y, z: player.pos.z },
        vel: { x: player.vel.x, y: player.vel.y, z: player.vel.z },
        camPos: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
        modelVisible: player.root.visible,
        camOccluded,
        soup: player.soup, temp: player.temp, radius: player.radius,
        grounded: player.grounded, groundY: player.groundY, slamming: player.slamming, spraying: player.spraying,
        drinking: player.drinking, inRiver: player.inRiver, slickAmount: player.slickAmount,
        rolling: player.rolling, burstTimer: player.burstTimer, combo: player.combo,
        lastBounceVy: player.lastBouncePeakVy, lastBounceWasSlam: player.lastBounceWasSlam, lastBounceAt: player.lastBounceAt,
        stats: { ...player.stats },
        coins: level.coinsCollected, totalCoins: level.totalCoins,
        candyBroken: level.candyBroken,
        candiesBroken: level.candyBlocks.filter((c) => c.broken).length,
        candyTotal: level.candyBlocks.length,
        chase: level.getChaseHud(),
        tempExact: player.temp,
        groundTag: player.groundTag,
        squashSy: player.wrapperGroup.scale.y,
        slick: player.slickAmount,
        steamLiftNow: level.sampleZones(player.pos.x, player.pos.y, player.pos.z).steamLift,
        checkpoint: { ...player.checkpoint },
        goalPos: { x: level.goalPos.x, y: level.goalPos.y, z: level.goalPos.z },
        puddles: effects.puddles.filter((p) => p.active).length,
        eggsBroken: level.eggSpots.filter((e) => e.broken).length,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        fps: Math.round(fpsAvg),
        glRenderer: (() => {
          try {
            const gl = renderer.getContext();
            const ext = gl.getExtension("WEBGL_debug_renderer_info");
            return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
          } catch { return "unknown"; }
        })(),
        muted: sfx.muted,
        camYaw, camPitch, camYawSm, camPitchSm, camDist: curCamDist,
        pixelRatio: renderer.getPixelRatio(),
      }),
      start: (m?: GameMode, ch?: number) => startRun(m ?? mode, ch),
      switchChapter: (id: number) => { switchChapter(id); },
      pause: () => pauseGame(),
      resume: () => resumeGame(),
      /** 确定性同步推进 n 个 60Hz 物理帧（不依赖渲染帧率，供自动化物理/通关测试） */
      stepFrames: (n: number) => {
        inStepFrames = true;
        try {
          for (let i = 0; i < n; i++) {
            fixedUpdate(CFG.TIMESTEP);
            if (phase !== "playing") break;
          }
        } finally {
          inStepFrames = false;
        }
      },
      /** 测试用按键注入（直接驱动真实 Input 监听） */
      holdKeys: (codes: string[]) => {
        // 真实键盘边沿语义：只有新按下的键派发 keydown，松开的派发 keyup（持续按住不重复触发 jump）
        const next = new Set(codes);
        for (const c of Array.from(testHeldKeys)) {
          if (!next.has(c)) { dispatchKey("keyup", c); testHeldKeys.delete(c); }
        }
        for (const c of next) {
          if (!testHeldKeys.has(c)) { dispatchKey("keydown", c); testHeldKeys.add(c); }
        }
      },
      mouseHold: (button: number, down: boolean) => {
        const evt = new MouseEvent(down ? "mousedown" : "mouseup", { button, bubbles: true });
        if (down) canvas.dispatchEvent(evt); else window.dispatchEvent(evt);
      },
      clearKeys: () => {
        for (const c of Array.from(testHeldKeys)) { dispatchKey("keyup", c); testHeldKeys.delete(c); }
        for (const btn of [0, 1, 2]) window.dispatchEvent(new MouseEvent("mouseup", { button: btn, bubbles: true }));
        input.clearAllInput();
      },
      teleport: (x: number, y: number, z: number) => {
        player.body.setTranslation({ x, y, z }, true);
        player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        player.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        player.pos.set(x, y, z);
        player.vel.set(0, 0, 0);
        player.burstTimer = 0;
        player.slamming = false;
        player.coyote = 0;
        player.jumpBuffer = 0;
        camSnap = true;
        curCamDist = CFG.CAM_DIST;
      },
      setSoup: (n: number) => player.setSoup(n),
      setTemp: (n: number) => { player.temp = n; },
      setCam: (yaw: number, pitch: number) => { camYaw = yaw; camPitch = pitch; camYawSm = yaw; camPitchSm = pitch; },
      setTime: (sec: number) => { runTime = sec; },
      setMode: (m: GameMode) => { mode = m; },
      resetRun: () => startRun(mode),
      bestTime: () => bestTime,
      levelInfo: () => ({
        jellies: level.jellies.map((j) => ({ x: j.x, topY: j.topY, z: j.z, hx: j.hx, hz: j.hz, isGold: !!j.isGold })),
        bowls: level.soupSources.filter((s) => s.kind === "bowl").map((b) => ({ x: b.x, y: b.surfaceY, z: b.z })),
        goal: { x: level.goalPos.x, y: level.goalPos.y, z: level.goalPos.z },
        start: { x: level.startPos.x, y: level.startPos.y, z: level.startPos.z },
        checkpoints: level.checkpoints.map((c) => ({ x: c.respawnX, y: c.respawnY, z: c.respawnZ })),
        geysers: level.geysers.map((g) => ({ x: g.vent.x, y: g.vent.y, z: g.vent.z, radius: g.vent.radius, topY: g.vent.topY, active: g.vent.liftAccel > 0 })),
        candyBlocks: level.candyBlocks.map((c) => ({ x: c.x, y: c.y, z: c.z, hx: c.hx, hy: c.hy, hz: c.hz, broken: c.broken })),
        iceZones: level.iceZones.map((z) => ({ ...z })),
        soupRiver: { ...level.soupRiver },
        movers: level.getMoverInfo(),
      }),
    };

    cleanups.push(() => {
      loop.stop();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("pointerlockchange", onPointerLockChange);
      canvas.removeEventListener("mousedown", onCanvasDown);
      try { if (document.pointerLockElement === canvas) document.exitPointerLock(); } catch { /* ignore */ }
      input.dispose();
      sfx.dispose();
      hud.dispose();
      player.dispose();
      effects.dispose();
      level.dispose();
      try { world.free(); } catch { /* ignore */ }
      renderer.dispose();
    });
  })().catch((err) => {
    console.error("游戏初始化失败：", err);
    window.__GAME_READY__ = false;
  });
}
