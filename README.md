# 云链浮迹 · Sky Chain Parkour (v6 上线生产版 · 60 FPS 架构 + 立体草海 + 柔性披风 + 全链路防穿模)

一款对标吉卜力 / 塞尔达动画质感的 3D 垂直锁链跑酷网页游戏。基于 Vite 6 + React 19 + TypeScript + R3F + Rapier3D 构建，融合 **60 FPS 实例化低 Draw Call 渲染架构**、**单 Draw Call GPU 实例化立体草海**、**25 骨骼四阶段人体力学步态 + 6 段柔性弹簧披风**、**三层探针 + Capsule ShapeCast 边缘抓握攀爬**、**SphereCast 镜头防穿模**、**160 级 6 生态关卡（0m → 663.4m）+ 无尽攀爬（663m → ∞）**与 **1–4 人实时动态串链**。

## 快速运行与全量自检

```bash
npm install
npm run typecheck      # TypeScript 严格校验
npm run verify:physics # 平地 vs 25°/35°/45° 斜坡奔跑移速与起跳高度一致性自检
npm run verify:level   # 160 核心关 + 24 无尽样关数学可达性校验
npm run build          # 生产拆包构建（0 报错、0 警告）
npm run preview -- --port 5173
```

## 操作说明

| 操作 | 按键 / 交互 | 说明 |
| :--- | :--- | :--- |
| **FPS 自由视角** | 单击游戏画布锁定鼠标 | 360° 丝滑鼠标转向，滚轮调距；Rapier **SphereCast (`r=0.34m`)** + `near=0.12` 全场景防镜头穿模 |
| **奔跑与跳跃** | `W A S D` + `Space` | 零摩擦斜坡投影（上坡与平地 100% 同速）、`0.15s` 脱离/土狼/缓冲、`0.35m` 自动跨坎、四阶段步态与急停刹脚缓冲 |
| **边缘抓握与攀爬** | 跳向台沿自动扒边 → `空格 / W` 翻爬 | 悬挂后支持 **`A / D` 沿边横移（Shimmy）**、**`S / Ctrl` 松手**、**`空格 / W` 节律翻爬**；落地前强制执行 Capsule ShapeCast 净空校验 |
| **主动拉起悬空队友** | 按住 `F` 或 `鼠标右键` | 扎马防滑锚定、平稳绞紧锁链（`5.0m → 1.65m`）拽回队友，靠近台沿自动顺势抓边上岸 |
| **1–4 人实时增减** | 右上角 `+` / `−` 或 `[` / `]` | 随时 1–4 人动态增减，出生点自动执行 ShapeCast 净空检测防塞进树干/石头 |
| **画质与性能监控** | `ESC` 设置 / `F3` 监控 | 三档画质切换（**流畅 / 高清[默认稳 60 FPS] / 极致**）；按 **`F3`** 呼出实时 FPS / Draw Calls / 三角面监控浮窗 |
| **切换主控 / 双控 / 传送** | `Q` / `Tab` / `1`–`7` | `Q` 切主控队员；`Tab` 切 AI 协同 / 本地双控；`1`–`7` 直达 6 大生态区段与 663m 神殿 |
| **复位 / 静音** | `R` / `M` | `R` 回当前存档点（`Shift+R` 硬重置回 0m）；`M` 开关 Web Audio 音效 |

## v6 上线级性能与体验重构亮点

1. **60 FPS 低 Draw Call 生产渲染架构**：
   - `useFrame` 零 React 重渲染（HUD 与 `F3` 监控以 10Hz 直改 DOM `ref`，Zustand 仅在离散事件变更时触发）+ 全链路零 GC 对象复用池；
   - 桥梁/跷跷板/风车/横风桥多零件几何体合并（单座悬索木桥由 ~120 Draw Calls 降至 **3 Draw Calls**）；浮岛底崖、石柱、森林树木、灌木、包边苔岩与远景剪影全部 `InstancedMesh` 实例化渲染；
   - `dpr` 按档位锁定 `[1, 1.35]`（极致 `[1, 1.5]`），默认“高清”档以 1536px 动态紧致阴影 + 半分辨率轻 Bloom 替代重型 SSAO；15 个核心海拔区块预挂载以 `.visible` + `setEnabled` 切换并配合启动 `gl.compile` 预热进度条，彻底消除切换瞬卡。
2. **塞尔达 / 吉卜力级单 Draw Call GPU 立体草海（`LushGrassSea.tsx`）**：
   - 3 段弯曲尖梢草叶实例化数千根合并为单次 Draw Call，Shader 采样同坐标地表与泥土/苔藓变色实现草根 100% 无缝融色，叠加 Simplex 风浪波纹、1–4 人实时踩踏弯折与 `38m–58m` 距离平滑淡出。
3. **四阶段人体力学步态 + 6 段柔性弹簧披风（`HumanoidAnimator.ts` / `SoftCape.ts`）**：
   - 完整实现 `Contact 触地 → Down 承重下压 → Passing 迈腿收膝 → Up 蹬地腾空` 步态曲线、膝关节时间差滞后、骨盆-胸腔反向平衡扭转、加速前倾与急停刹脚反冲；
   - 替换僵硬旧披风为挂接于 `Chest` 骨骼的 7×5（6 垂直段）弹簧链柔性织物披风，实时响应奔跑迎风、跃起拖拽、急坠鼓风与转弯离心摆动，并带背部与背包防穿模包络。
4. **全场景防穿模链路（`clearanceCheck.ts` + `FollowCamera.tsx`）**：
   - 补齐树干、琉璃凉亭（扩大至贴合檐柱）、古拱门/过梁、风车塔、终点神庙与木桥护栏的平滑隐形碰撞体；包边苔岩精准下沉至踏面下 `2–3cm` 防陷脚；
   - 翻爬落点、拉人上岸、动态增人出生点统一经过 Rapier `Capsule` ShapeCast 净空检测；第三人称相机升级为 `Ball(0.34)` `world.castShape` 球体扫描。

## 部署上线（Cloudflare Pages / Vercel）

- **构建命令**：`npm run build`
- **输出目录**：`dist`
- **Node 版本**：`20.x`
- 已清理 33 个废弃历史资产（减重 `6.24 MB`），`vite.config.ts` 按 `vendor-three` / `vendor-rapier` / `vendor-r3f` / `vendor-postfx` / `vendor-react` 精细拆包，可直接静态部署至 Cloudflare Pages、Vercel 或任意 CDN。
