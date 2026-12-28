# 独立游戏试玩版合集（game-prototypes）

用于存放与同步本工作区产出的单人网页试玩原型。每个试玩版放在独立子目录中，均为自包含单文件网页，可直接浏览器打开。

## 在线试玩

- **Kimi 公开直玩（最新主游戏《果冻冲冲冲》）**：https://jelly-rush.ok.kimi.link
- **GitHub Pages 大厅**：https://brian-lin-c.github.io/game-prototypes/

| 试玩版 | 目录 | 核心机制 | 操作 |
| --- | --- | --- | --- |
| **果冻冲冲冲（最新）** | [`jelly-rush/`](./jelly-rush/) | 喷果冻改造地形 → 潜入果冻变液体（钻 22px 窄管、游墙膜、包住/漫过地刺、回满汁）→ 液里蓄力弹射远跳（带抛物线预览），四关完整闯关 + 樱桃三星存档 | `WASD`/方向键移动游动 · `空格`跳/蓄力弹 · 左键/`J`喷果冻 · `Shift`/右键/`S`/`E`潜液或浮出 |
| 弹弹团子（旧草稿） | [`dandan-tuanzi/`](./dandan-tuanzi/) | 早期弹性碰撞跑酷草稿 | 空格/鼠标左键 |

## 本地运行

直接双击对应子目录里的 `index.html`，或在仓库根目录启动预览服务器：

```bash
npm run dev                 # 默认 http://localhost:7100 并直达《果冻冲冲冲》
npm run dev -- --port 8080  # 支持转发 --port / --host 参数
```

## 更新约定

每次新出试玩版或修改已有试玩版时，同步更新本仓库（GitHub Pages）及对应的 Kimi 固定公开链接（见工作区 `deploy-links.json` 中记录的 website_id）。
