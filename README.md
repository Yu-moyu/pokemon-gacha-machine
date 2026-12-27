# 宝可梦扭蛋机 · Pokemon Gacha Machine

一个纯前端 Three.js 的 3D 扭蛋机网页：转动把手出货精灵球 → 开球抽出宝可梦 → 收藏成全息 3D 卡牌 → 收进卡牌包 → 图鉴翻卡。带 Rapier 真实物理、深空背景、丁达尔光与湿地反射。

线上演示：<https://0oz96jhwajdmh.space.mcode.cn>

## 特性

- **扭蛋机链路**：传送带送出精灵球 → 管道滑行 → 顶部排队 → 掉进出货口，点击开球动画放出宝可梦。
- **真实物理**：Rapier 刚体，传送带摩擦、管道碰撞、出货口滚动、精灵球可被鼠标拨动。
- **真实比例**：1 单位 = 1 米，宝可梦按全国图鉴身高设定（小磁怪 0.3 m、雷公 1.9 m）。
- **12 种 / 15 只宝可梦**：各有待机、行走、飞行、围观、放电等状态机行为（含雷公 12 段放电状态机与金色闪电）。
- **全息卡牌**：收藏后生成可旋转的 3D 视差卡牌，收进卡牌包，图鉴可翻卡查看。
- **氛围**：深空背景 + 丁达尔光 + 湿地反射 + Bloom / 景深。
- **离线可用**：Three.js 与 Rapier 均已 vendor 到本地，无需 CDN。

## 目录结构

```
Html/                     主站（网页本体）
  index.html              入口页面
  src/                    业务代码（约 1.1 万行，ES Module，无打包器）
    main.js               启动与主循环
    scene.js              场景装配
    physics.js            Rapier 物理世界
    conveyor.js           传送带与管道
    machine.js            扭蛋机主体
    props.js              道具与精灵球刚体
    details.js            建模细节（螺丝 / 印字 / 环箍 / 把手）
    focus.js              开球聚焦与卡牌视图
    companions/           宝可梦行为模块（12 个）
    holo/                 全息卡牌系统
    pokedex/              图鉴系统
    dreamscape/           深空氛围 / 丁达尔 / 湿地
  assets/                 glb 模型、贴图、卡牌缩略图、字体
  vendor/                 three + rapier 本地副本
  dev/                    独立调试页（companions / props / pokedex）
  tools/                  导出与自动化回归脚本
  serve.py / start.bat    本地服务器
Kapian/                  独立卡牌子站（自带 index.html 与 serve.mjs）
Blender/JianMo/           建模源（扭蛋机 / 精灵球 / 精灵 / 自制卡牌）
textures/                手绘贴图
参考/                    卡牌参考图与参考视频
report.pdf               升级评估报告
```

## 本地运行

```bash
cd Html
python serve.py          # 或 Windows 下双击 start.bat
```

浏览器打开提示的地址即可。首次加载需要解析 glb 模型，耐心等进度条走完。

## 技术栈

- [Three.js](https://threejs.org) 0.170（本地 vendor）
- [Rapier](https://rapier.rs) 物理引擎（本地 vendor）
- 原生 ES Module，无构建步骤
- Python：场景拼装与 GLB 导出（`Html/tools/`）
- Node + Puppeteer：端到端回归与截图
- Blender：3D 建模源文件

## 说明

宝可梦相关名称与形象素材仅用于个人学习与交流，版权归其各自权利人所有。
