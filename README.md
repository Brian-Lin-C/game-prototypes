# 独立游戏试玩版合集（game-prototypes）

用于存放与同步本工作区产出的单人网页试玩原型。每个试玩版放在独立子目录中，均为自包含网页，可直接浏览器打开。

## 在线试玩

GitHub Pages 根地址：`https://brian-lin-c.github.io/game-prototypes/`

| 试玩版 | 目录 | 核心机制 | 操作 |
| --- | --- | --- | --- |
| 弹弹团子（Dandan Tuanzi） | [`dandan-tuanzi/`](./dandan-tuanzi/) | 松手软糯吸震不反弹，按住硬弹借地形与鼓面反弹；没有跳跃键，控制碰撞时的软硬来决定起跳、变向与落地急停 | 空格 / 鼠标左键 / 触屏：按住硬弹，松开软糯；R 重开；M 静音 |

## 本地运行

直接用浏览器双击打开对应子目录里的 `index.html`（零外部依赖），或在仓库根目录启动预览服务器：

```bash
npm run dev                 # 默认 http://localhost:7100 并直达主试玩
npm run dev -- --port 8080  # 支持转发 --port / --host 参数
```

## 更新约定

每次新出试玩版或修改已有试玩版时，同步更新本仓库（及对应目录 `index.html`），确保在线 Pages 链接保持最新可玩状态。
