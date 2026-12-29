/**
 * config.ts — 《别蒸我！》核心调参 v2（调研版：Kyle Pittman「由目标跳跃高度与时间反推重力」+ Celeste 辅助手感）。
 * 物理原则：玩家刚体关闭引擎自带重力（gravityScale=0），所有竖直速度与加速度由代码单一积分，
 * 保证跳跃高度、滞空时间、弹跳峰值与喷射上升速度全部可预测、可按包络线设计关卡。
 */
const JUMP_H = 2.75;       // 满蓄跳跃目标峰值高度（米）
const T_APEX = 0.38;       // 上升到最高点目标时间（秒）
const G_RISE = (2 * JUMP_H) / (T_APEX * T_APEX); // ≈ 38.06 m/s²
const JUMP_V = (2 * JUMP_H) / T_APEX;            // ≈ 14.47 m/s

export const CFG = {
  GRAVITY: -G_RISE,          // 对外兼容显示用（玩家自身由代码积分）
  G_RISE,
  G_FALL: 54,                // 下落重力 ≈ 1.42 倍上升重力（干脆落地不飘）
  APEX_VEL_WINDOW: 2.4,      // 尖峰悬浮窗口 |vy| < 2.4
  APEX_GRAV_MULT: 0.5,       // 按住跳跃键在最高点附近重力减半（Celeste HalfGrav）
  MAX_FALL_SPEED: 28,
  TIMESTEP: 1 / 60,

  // 基础跑跳（平地满跳射程 ≈ 7.6m，轻点小跳 ≈ 3.1m / 高 0.55m）
  BASE_SPEED: 10.5,
  ROLL_SPEED: 15.5,
  GROUND_ACCEL: 96,          // 0.11s 提到全速，起步干脆
  GROUND_DECEL: 88,          // 松键 0.12s 刹停，不再滑出几米
  TURN_ACCEL_MULT: 1.65,     // 反向转向加速倍率
  SLICK_ACCEL: 26,           // 汤洼上有溜冰感但可转向
  SLICK_DECEL: 12,           // 汤洼松键减速（溜冰惯性滑行）
  SLICK_MAX_SPEED: 22,        // 滑面/冰面持续按住方向可达的最高速度（加速溜冰）
  SLIDE_MAX_SPEED: 23,        // 热汤跳台滑道最大水平滑速
  AIR_ACCEL: 46,
  AIR_MAX_FREE_SPEED: 13.5,  // 非喷射/弹跳自由态空中水平限速

  JUMP_VEL: JUMP_V,
  MIN_JUMP_VEL: 7.0,         // 松开跳跃键截断到的最小上升速度（变高跳）
  COYOTE_TIME: 0.11,
  JUMP_BUFFER: 0.13,

  // 汤与皮（胖瘦半径 r = 0.42 + 0.26 * soup/100：soup=0 时 r=0.42，soup=100 时 r=0.68）
  SOUP_MAX: 100,
  SOUP_START: 26,            // 开局汤偏少皮干，先吸汤恢复 Q 弹
  RADIUS_BASE: 0.42,
  RADIUS_SPAN: 0.26,
  DOOR_CLEAR_W: 1.2,        // 窄门净宽（soup ≤ 60 时直径 ≤ 1.152 可过；>60 被卡）
  DOOR_SOUP_LIMIT: 60,       // HUD 汤量条刻度线位置（60%）
  DRINK_RATE: 58,            // 吸汤速率（约 0.5~1 秒补进饱满甜区，爽快不站桩）
  AUTO_DRINK_RADIUS: 4.6,    // 自动吸汤触发半径
  PUDDLE_DRINK_RATE: 24,
  PUDDLE_SHRINK_RATE: 18,

  // 呲汤反推喷射（带推力节流：沿喷射方向速度接近上限时推力自动减小 → 匀速可控飞行）
  SPRAY_COST: 25,            // 每秒耗汤量
  SPRAY_THRUST: 58,          // 喷射加速度（推重比约 1.95，起步有力）
  SPRAY_MAX_UP_VEL: 19,      // 沿反推方向最大速度（匀速收敛上限，绝不火箭失控）
  SPRAY_MAX_HSPEED: 17.5,    // 喷射时水平速度上限

  // 下坐（Ground Pound：指哪砸哪，锁水平不乱飘）
  SLAM_VEL: -36,
  SLAM_HORIZ_KEEP: 0.28,     // 进入下坐瞬间保留水平速度比例
  SLAM_AIR_SPEED: 3.2,       // 下坐中最大水平速度（垂直砸落为主）
  HARD_SLAM_SOUP_LOSS: 10,
  HARD_SLAM_POP_VY: 8.5,     // 砸硬台面小弹起

  // 果冻弹跳（高度窄带可控：普通弹约 4m 高、下坐弹约 6.4m 高、金芒果高弹约 6.4m；水平速度限幅 12.5m/s）
  BOUNCE_NORMAL_VY: 17.6,
  BOUNCE_GOLD_VY: 21.4,      // 金色高弹果冻：不按下坐也有高弹
  BOUNCE_SLAM_VY: 21.8,      // 下坐压弹
  BOUNCE_SOUP_BONUS: 0.022,  // 汤量对弹跳速度的小幅加成（±1.1 m/s）
  BOUNCE_MIN_VY: 14.8,
  BOUNCE_MAX_VY: 23.6,
  BOUNCE_SPEED_KEEP: 0.45,   // 保留原水平速度比例（收敛不滚雪球）
  BOUNCE_INPUT_PUSH: 7.8,    // 按住方向键给弹跳的定向推力
  BOUNCE_MAX_HSPEED: 12.5,   // 弹起后水平速度硬上限（防飞半个地图）

  // 热软冷硬
  TEMP_RATE: 0.85,
  STEAMED_BOUNCE_MULT: 1.1,
  FROZEN_BOUNCE_MULT: 0.86,

  // 面汤浮力
  SOUP_SWIM_VY: 6,
  SOUP_SWIM_SPEED: 7.2,
  SOUP_SOAK_RATE: 9,

  // 失控喷射（仅在极热重摔/高应变撞击时触发，时长温和）
  BURST_DURATION: 1.25,
  BURST_THRUST: 46,
  TENSION_LIMIT_STEAMED: 76,
  TENSION_LIMIT_NORMAL: 105,

  // 镜头
  CAM_DIST: 8.8,
  CAM_HEIGHT: 4.4,
  CAM_SENS: 0.0026,
  CAM_FOV_BASE: 58,
  CAM_FOV_SPEED_ADD: 9,

  // 奖牌线与限时挑战
  GOLD_TIME: 85,
  SILVER_TIME: 125,
  CHALLENGE_LIMIT: 180,

  // 性能与对象池预算
  MAX_PUDDLES: 28,
  MAX_DROPS: 260,
  MAX_STEAM: 320,
  MAX_SPARKS: 240,
} as const;

export type SurfaceKind = "normal" | "jelly" | "metal" | "wood" | "ice" | "bamboo";
