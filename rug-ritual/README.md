# 净毯事务所 · P0 手感原型

在线试玩（GitHub Pages）：https://brian-lin-c.github.io/game-prototypes/rug-ritual/

## 玩法与按键

- 鼠标左键按住 / 手机单指按住拖动：使用当前工具清洁地毯
- `1` 硬毛刷：快速刷泥；对油渍干刷很慢，但油渍带泡沫时效率大幅提升
- `2` 泡沫枪：溶解少量油并给区域附上 5.5 秒泡沫
- `3` 刮水器：沿拖动方向推出宽干痕；洁净度 100% 且湿度 ≤10% 即可交付
- `Space`：交付后进入下一张地毯；`R`：立即换一张新地毯

右侧“自动示范”会用真实工具路径自动演示一套洗法，不直接修改污渍血量。

## 本地运行

```bash
npm run dev -- --port 7100 --host 127.0.0.1
```

无需安装依赖（Node 18+ 原生静态服务器）。

## 相关设计文档

- `docs/GDD_净毯事务所_MVP.md`：完整 GDD 存档
- `docs/净毯事务所_MVP数值表.xlsx`：带公式的数值配置工作簿（工具、材质、污渍、订单、评分、离线、转生天赋与前 30 分钟节奏）

## 持续同步到 GitHub

本项目的远端仓库为 `Brian-Lin-C/game-prototypes` 的 `rug-ritual/` 目录（自动发布到 GitHub Pages）。后续每次修改完成后运行：

```bash
python scripts/sync_github.py "本次更新说明"
```

脚本通过本机 Git 凭据管理器鉴权，自动同步源码、BRIEF 与本地 docs 到远端 `main`（非强制推送，遇到并发提交会自动重试）。
