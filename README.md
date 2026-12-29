# game-prototypes（独立游戏试玩版合集）

本仓库用于持续收录单人独立游戏试玩原型，每个子目录为一个可直接在线运行的试玩版。

## 当前收录

### 《别蒸我！灌汤包跑酷》v0.3（三关完整版）

- **在线大厅**：[https://brian-lin-c.github.io/game-prototypes/](https://brian-lin-c.github.io/game-prototypes/)
- **直达试玩**：[https://brian-lin-c.github.io/game-prototypes/biezhengwo/](https://brian-lin-c.github.io/game-prototypes/biezhengwo/)
- **完整源码**：[`biezhengwo-source/`](./biezhengwo-source/)（TypeScript + Three.js + Rapier，构建说明见其中 `README.md`）
- **Pages 静态产物**：[`biezhengwo/`](./biezhengwo/)（由源码 `npm run build` 生成，`base: './'` 相对路径托管）

#### 三关概览
1. **后厨大逃亡**：吸汤恢复 Q 弹、果冻下坐、蒸汽乘风、蒸软金冻、冰面冻硬碎冰糖、热汤滑道、胖瘦双门、面汤河冲铃。
2. **喷汁云海**：背着竹蒸笼喷气背包长距离尾喷飞行，配合披风滑翔、金环加速、金汤珠补汤、三段交替横风风廊与三连俯冲环直落终点。
3. **云上果冻塔**：垂直果冻爬塔——超级果冻必须右键下坐才能弹上高层，蒸透金冻需要「热雾蒸软 + 饱汤」双条件，配竹蒸笼升降梯与「下坐快线 / 汽柱乘风」双路线登顶。

#### 操作
- `W A S D` 移动（第 2 关控制飞行方向、风廊中顶风修正）
- `Space` 跳跃（第 2 关空中按住张开披风滑翔）
- 鼠标左键 呲汤反推（第 1、3 关）/ 背包尾喷飞行（第 2 关）
- 鼠标右键 / Shift 果冻下坐（第 3 关超级果冻核心操作）
- 靠近汤碗或小汤盅自动吸汤；`R` 回检查点，`Esc` 暂停

## 本地预览本仓库静态页面

```bash
npm install
npm run dev -- --port 7100 --host 127.0.0.1
```

---

### 《净毯事务所》P0 手感验证原型

- **在线试玩**：https://brian-lin-c.github.io/game-prototypes/rug-ritual/
- **原型目录**：[`rug-ritual/`](./rug-ritual/)（纯 Canvas + Web Audio，零构建依赖，`npm run dev` 可本地预览）
- **验证简报**：[`rug-ritual/BRIEF.md`](./rug-ritual/BRIEF.md)
- **GDD 存档**：[`rug-ritual/docs/GDD_净毯事务所_MVP.md`](./rug-ritual/docs/GDD_净毯事务所_MVP.md)
- **数值工作簿**：[`rug-ritual/docs/净毯事务所_MVP数值表.xlsx`](./rug-ritual/docs/净毯事务所_MVP数值表.xlsx)

操作：鼠标左键或单指拖动清洁；`1` 硬毛刷、`2` 泡沫枪、`3` 刮水器、`Space` 下一张、`R` 换毯。
