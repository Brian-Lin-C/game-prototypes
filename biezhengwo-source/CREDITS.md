# Credits / 素材与版权说明

《别蒸我！》原型全部视觉与听觉资产均为项目内程序化原创生成，未使用任何第三方图片、模型、贴图、字体文件或音频文件：

- **3D 模型**：`src/game/level.ts` 与 `src/game/player.ts` 中使用 Three.js 基础几何体、Lathe 车削轮廓与参数化褶皱网格建模（青花瓷碗、蒸笼、果冻、菜刀、滚筒、生鸡蛋、铜铃、面粉袋、灯笼与灯笼金盖/吊绳/流苏、角色褶皱皮/五官/眉毛/小短腿红鞋等）。
- **贴图**：`src/game/level.ts` 与 `src/game/effects.ts` 使用 Canvas 2D 运行时绘制的程序化纹理（花阶砖、青花瓷纹、木纹、拉丝不锈钢、字牌、汤洼油圈与蛋黄心、蒸汽径向渐变 alpha 贴图、窗外城市背景画）。环境反射来自 Three.js 内置示例 `RoomEnvironment` 实时 PMREM 生成，无外部 HDR 文件。
- **粒子与彩纸**：`src/game/effects.ts` 使用 InstancedMesh 对象池渲染汤滴、蒸汽公告板与彩纸碎片。
- **音频**：`src/game/audio.ts` 使用 Web Audio API 实时振荡器与程序生成的白噪声 Buffer 合成全部音效与木琴配乐，无外部音频采样。
- **UI 字体**：使用系统自带中文字体栈（PingFang SC / Microsoft YaHei / Noto Sans SC 等）与系统 emoji 符号，不打包第三方字体文件。
- **开源依赖**：Three.js、@dimforge/rapier3d-compat、React、Vite（均为各自开源许可证）。
