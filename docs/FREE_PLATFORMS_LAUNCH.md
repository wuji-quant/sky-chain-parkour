# 云链浮迹（Sky Chain Parkour）零成本多平台上线与提审指南

本文档面向 **itch.io**、**CrazyGames**、**Discord Activities**、**TapTap 国内 H5 小游戏（纯广告变现 IAA）** 四大免费发行平台，以及主站 **Official Web PWA（`https://play.wzdong.xyz`）**，提供从本地打包、参数配置、合规前置条件到提审验收的完整操作手册。

---

## 0. 发行产物与构建总览

| 平台 | 分发方式 | 构建命令 | 本地产物 / 线上入口 | 默认线路 | 外部链接 | 自定义全屏 | 广告 / 忠告 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Web 主站 + PWA** | 在线访问 / 可安装桌面与移动端 PWA | `npm run build` | `https://play.wzdong.xyz` | `cn` / `cf` 可切换 | 允许 | 允许 | 关闭 |
| **itch.io** | HTML5 ZIP 上传 | `npm run build:itch` | `release/sky-chain-parkour-itch.zip` | `cf`（全球） | 允许 | 允许 | 关闭 |
| **CrazyGames** | HTML5 ZIP 上传 + SDK v3 | `npm run build:crazygames` | `release/sky-chain-parkour-crazygames.zip` | `cf`（全球） | 禁止（内置 `LegalModal`） | 禁止（由宿主托管） | CrazyGames 宿主管理 |
| **Discord Activities** | 语音频道内嵌 Activity | 复用线上 Worker 部署 | `https://play.wzdong.xyz`（URL Mapping `/`） | `cf`（同源代理） | 禁止（内置 `LegalModal`） | 禁止（由 Discord 托管） | 关闭 |
| **TapTap CN H5 小游戏** | H5 小游戏 ZIP 上传（纯 IAA） | `npm run build:taptap` | `release/sky-chain-parkour-taptap-h5.zip` | `cn`（四川直连） | 禁止（内置 `LegalModal`） | 移动端自适应 | 开启（IAA + 健康忠告） |

> **重要说明**：
> - `release/`、`dist/`、`.build-itch/`、`.build-crazygames/`、`.build-taptap/` 均已加入 `.gitignore`，ZIP 包仅保存在本地 `release/` 目录供上传使用，绝不提交至 Git 仓库。
> - 三个 ZIP 构建脚本均自动校验：`index.html` 位于压缩包根目录、总大小 `< 35 MB`、无绝对路径 `/assets/` 或 `/draco/` 死链。
> - 本地开发与 QA 可通过 URL 参数模拟任意平台：`?platform=itch`、`?platform=crazygames`、`?platform=taptap`、`?platform=discord&frame_id=qa&instance_id=voice-001`。

### 通用构建与质检命令

```powershell
# 1. 类型检查、核心物理与关卡数学可达性校验、房间服务单元测试
npm run typecheck
npm run verify:physics
npm run verify:level
node room-hub/generate-route.mjs --check
cd room-hub; npm test; cd ..

# 2. 主站构建 + 三平台独立 ZIP 打包
npm run build
npm run build:itch
npm run build:crazygames
npm run build:taptap
```

> **最新实测构建产物规格（均已通过根目录 `index.html`、CRC 完整性、零绝对路径 `/assets/` 死链、`< 35 MB` 体积审计及 Playwright 实机验证）**：
> - `release/sky-chain-parkour-itch.zip`：**13.04 MB**（`13,676,417` 字节 / 原始 `16.63 MB`，67 个文件，0 条 `sdk.crazygames.com` 引用）
> - `release/sky-chain-parkour-crazygames.zip`：**13.04 MB**（`13,677,151` 字节 / 原始 `16.63 MB`，67 个文件，含按需 SDK v3 桥接）
> - `release/sky-chain-parkour-taptap-h5.zip`：**13.02 MB**（`13,655,442` 字节 / 原始 `16.63 MB`，67 个文件，零外链/零海外阻塞 CDN/零硬编码 `adUnitId`）

---

## 1. itch.io（HTML5 网页端免费发行）

### 1.1 打包产物
- 运行 `npm run build:itch` 生成 `release/sky-chain-parkour-itch.zip`。
- 该包使用 `VITE_RELATIVE_BASE=1` 与 `VITE_TARGET_PLATFORM=itch` 构建，全部 3D 模型（`.glb`）、贴图（`.webp`）、音频（`.mp3`）、Draco 解码器与 Rapier WASM 均采用相对路径 `./`，确保在 itch.io CDN 子路径（如 `https://html-classic.itch.zone/html/12345678/`）下 **0 个 404**。

### 1.2 itch.io Dashboard 上传参数
在 [itch.io Creator Dashboard](https://itch.io/dashboard) 新建项目（**Create new project**）并按如下参数配置：

1. **基本资料**：
   - **Title**：`Sky Chain Parkour`（或 `Sky Chain Parkour · 云链浮迹`）
   - **Classification**：`Games`
   - **Kind of project**：`HTML`
   - **Pricing**：`$0 or donate`（免费，可自由选择是否开启赞赏）
2. **Uploads**：
   - 点击 **Upload files** 上传 `release/sky-chain-parkour-itch.zip`。
   - 勾选 **`This file will be played in the browser`**。
3. **Embed options（关键参数）**：
   - **Viewport dimensions**：`1280` × `720`（推荐 16:9，游戏画布通过 `ResizeObserver` 自适应缩放）
   - **Frame options**：
     - ✅ 勾选 **Mobile friendly**（内置触屏虚拟摇杆 + 右半屏视角拖拽 + 横屏安全区）
     - ✅ 勾选 **Automatically start on page load**（可选，推荐勾选以减少一次点击）
     - ✅ 勾选 **Fullscreen button**（允许玩家切换全屏）
     - ✅ 勾选 **Enable scrollbars**：**不勾选**（内置 `iframeHardening` 已拦截方向键/空格防止外层页面滚动）
     - ⬜ **SharedArrayBuffer support**：**无需勾选**（Rapier WASM 单线程运行，兼容性最好）
4. **视觉素材与商店页**：
   - 封面图 / 横幅 / 截图可直接复用 `store-assets/steam/` 与 `store-assets/google-play/` 中已生成的官方素材：
     - 封面缩略图：`store-assets/steam/main-capsule-616x353.png`
     - 宽屏 Banner：`store-assets/google-play/feature-graphic-1024x500.png`
     - 游戏截图：`store-assets/steam/screenshot-desktop-01.png` ~ `05.png`
5. **联机说明**：
   - `itch` 平台默认偏好 `cf`（`wss://play.wzdong.xyz`）全球节点，并开启免登录壁垒游客直入；同时支持账号系统与跨平台联机房间。

---

## 2. CrazyGames（全球头部 HTML5 游戏门户）

### 2.1 打包产物与已集成的 SDK v3 能力
- 运行 `npm run build:crazygames` 生成 `release/sky-chain-parkour-crazygames.zip`。
- **按需动态加载 SDK v3**：仅当运行环境判定为 `crazygames` 时动态注入 `https://sdk.crazygames.com/crazygames-sdk-v3.js`，绝不污染其他平台构建包。
- **生命周期与宿主静音同步**：
  - 启动资源加载阶段自动上报 `CrazyGames.SDK.game.loadingStart()` / `loadingStop()`。
  - 进入游玩自动上报 `gameplayStart()`；打开暂停菜单、返回主菜单或局末结算自动上报 `gameplayStop()`。
  - 登顶神殿（679m）或追逐成功逃脱时触发 `CrazyGames.SDK.game.happytime()` 庆祝事件。
  - 监听 `CrazyGames.SDK.game.settings.addChangeListener` 并与 `gameStore.muted` 双向同步，确保宿主一键静音/恢复时立即生效。
- **CrazyGames 审核合规项（已全部代码级满足）**：
  - ✅ **零外链跳出**：`allowExternalLinks = false`，点击隐私政策 / 服务条款 / 账号注销时直接在游戏内弹出 `LegalModal`（中英双语），绝不打开新标签页离开 CrazyGames。
  - ✅ **隐藏自定义全屏按钮**：`allowCustomFullscreen = false`，全屏由 CrazyGames 宿主外壳统一提供。
  - ✅ **无登录门槛一键畅玩**：`instantGuestEntry = true`，玩家进入主菜单即可直接开玩（支持 Solo / AI 追逐 / 联机）。
  - ✅ **非中文浏览器默认英文**：`defaultLocaleHint = 'en'`，海外玩家首次打开即为英文界面，仍可在右上角自由切换简/繁/英/日。
  - ✅ **无 Service Worker / 无外站跳转 / 无内购弹窗**。

### 2.2 CrazyGames Developer Portal 提审参数
登录 [CrazyGames Developer Portal](https://developer.crazygames.com/) 创建新游戏并按如下步骤提审：

1. **Game Build**：
   - 上传 `release/sky-chain-parkour-crazygames.zip`（根目录包含 `index.html`，无 Service Worker）。
2. **Display & Controls**：
   - **Orientation**：`Landscape`（横屏，支持桌面键鼠/手柄及移动端触屏）
   - **Aspect Ratio**：`16:9`（自适应全容器）
   - **Supported Platforms**：Desktop Web + Mobile Web
   - **Controls**：Keyboard + Mouse（Pointer Lock 自动降级拖拽）、Gamepad、Touch
3. **Multiplayer & Privacy**：
   - 勾选支持 Online Multiplayer（后端走 `https://play.wzdong.xyz` HTTPS/WSS 443 端口，无明文 `http://` 或非标端口）。
   - 若审核人员测试登录与排行榜，可使用已有审测账号或直接游客体验（无邮箱验证码或付费墙阻塞）。
4. **QA Tool 自检**：
   - 使用 CrazyGames 官方 QA Tool 加载上传包，确认 `loadingStart/Stop`、`gameplayStart/Stop`、`happytime`、`muteAudio` 回调事件全部绿灯且控制台零报错。

---

## 3. Discord Activities（语音频道内嵌多人开黑）

### 3.1 架构与核心特性
- **零额外打包，复用线上 Worker**：Discord Activity 直接指向生产站点 `https://play.wzdong.xyz`，由 Cloudflare Worker 统一承载静态资源、`/api/*` 与 `/ws`。
- **同源 CSP 代理兼容**：在 `discord` 环境下，所有 API（`authClient.ts`）与 WebSocket（`syncProtocol.ts`）严格走当前页同源（自动兼容根映射 `/` 与 `/.proxy` 前缀），绝不请求被 Discord CSP 拦截的跨源或非标端口地址。
- **语音频道一键自动同房**：
  - 通过 `deriveDiscordRoomId(instanceId)` 将语音频道实例 ID 确定性哈希为 12 位 CF 房间号（`cd` + 10 位 base36）。
  - 同语音频道内的好友进入 Activity 后自动通过 `action=join_or_create` 原子建房/入房，零房间码输入成本。
  - 进入语音频道大厅后，房主可一键在 **经典铁链合作（Co-op）** 与 **多人猫鼠追逐（Chase）** 模式间自由切换。
- **无密钥平滑降级**：即使尚未配置 Discord OAuth Secret，Worker 的 `POST /api/discord/token` 也会返回 `200 OK { configured: false, fallback: true }`，前端无缝回退为访客昵称并保持联机大厅 100% 可用。

### 3.2 Discord Developer Portal 配置步骤
1. 访问 [Discord Developer Portal](https://discord.com/developers/applications) → 点击 **New Application** 创建应用（如 `Sky Chain Parkour`）。
2. 在 **General Information** 记录 `Application ID`（即 `DISCORD_CLIENT_ID`）；在 **OAuth2** 生成并记录 `Client Secret`（即 `DISCORD_CLIENT_SECRET`）。
3. 在 **OAuth2 → Redirects** 添加 Activity 回调（按 Discord 文档配置默认或 `https://play.wzdong.xyz`），确认 `identify` 权限可用。
4. 在左侧进入 **Activities → Settings**：
   - 开启 **Enable Activities**。
   - **Supported Platforms**：勾选 Desktop / Web / iOS / Android（按需）。
   - **Orientation**：`Landscape`（横屏优先）。
5. 在 **Activities → URL Mappings** 添加根路径映射（核心）：
   - **Prefix**：`/`
   - **Target**：`play.wzdong.xyz`
   - （Worker 同样自动兼容 `/.proxy/api/*` 与 `/.proxy/ws` 前缀，并已放行 `https://*.discordsays.com` Origin。）

### 3.3 Cloudflare Worker Secrets 与前端构建配置
在本地仓库根目录执行以下两条 Wrangler 命令注入线上 OAuth 密钥（**切勿写入代码或提交至 Git**）：

```powershell
npx wrangler secret put DISCORD_CLIENT_ID
npx wrangler secret put DISCORD_CLIENT_SECRET
```

如需在生产前端启用真实 Discord 昵称/头像授权（OAuth2 `authorize` + `authenticate`），构建主站时额外传入公开的 `VITE_DISCORD_CLIENT_ID` 后重新部署即可：

```powershell
$env:VITE_DISCORD_CLIENT_ID="<你的 Discord Application ID>"
npm run build
npx wrangler deploy
```

> 注：未设置 `VITE_DISCORD_CLIENT_ID` 时，Activity 仍可在 Discord 语音频道中以自动房号 + 游客昵称直接联机游玩。

---

## 4. TapTap 国内 H5 小游戏（纯广告变现 IAA）

### 4.1 个人开发者入驻与前置合规要求
在提交 TapTap 国内 H5 小游戏前，请提前完成以下平台前置资质准备（具体口径以 TapTap 开发者中心最新公告为准）：

1. **TapTap 开发者账号与实名认证**：
   - 前往 [TapTap 开发者中心](https://developer.taptap.cn/) 注册开发者账号。
   - **个人开发者**需完成个人身份实名认证及联系方式核验（若未来计划接入内购 IAP，则需升级企业主体并持有对应游戏版号）。
2. **小游戏备案 / ICP 备案前置说明**：
   - 根据国家互联网信息办公室及工信部移动互联网应用程序（含小游戏/快应用/H5 容器）备案要求，国内上线小游戏通常需在 TapTap 开发者后台或对应宿主渠道完成 **小游戏备案 / ICP 备案信息填报** 及 **软著/权属声明**（个人开发者可按 TapTap 后台引导提交个人原创声明或著作权登记证书）。
   - 游戏内如使用自有联机后端域名（`ws.wzdong.xyz` / `play.wzdong.xyz`），须确保国内直连节点域名合规可用，且 H5 包内零违规海外外链或被拦截的海外 CDN。
3. **纯广告变现（IAA）合规边界**：
   - 本构建包严格定位为 **100% 纯广告变现（IAA）免费小游戏**：无内购、无付费墙、无充值弹窗、无第三方导流外链。
   - 游戏启动/主菜单底部已常驻展示标准 **《健康游戏忠告》**（*抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。*）。
   - 所有隐私政策、用户协议、账号注销入口均在游戏内通过 `LegalModal` 展示，不跳出 TapTap 容器。

### 4.2 TapTap IAA 广告控制台配置（零硬编码 `adUnitId`）
- 本项目 TapTap 广告桥（`src/platform/tapTapAds.ts`）采用 **零硬编码 `adUnitId`** 策略，由 TapTap H5 小游戏宿主容器统一托管广告位，自动适配宿主全局接口（`TapTapH5Ads` / `TapTapSDK.ad` / `TapMinigame.ad` / `tt.createRewardedVideoAd` / `taptap.ad`）。
- 在 TapTap 开发者中心开启 **小游戏广告变现（IAA）** 时，按平台引导勾选启用以下两类广告能力即可，无需回写任何广告位 ID 到前端源码：
  1. **激励视频广告（Rewarded Video）**
  2. **插屏广告（Interstitial）**

### 4.3 游戏内 4 个克制广告点位设计（均经过实测防打扰）
每次展示广告前均强制暂停 3D 物理步进（`<Physics paused={... || adPlaying} />`）并静默 BGM/SFX，关闭或出错后在 `finally` 中 100% 还原静音状态与游戏状态：

| 点位 | 类型 | 触发条件 | 收益与防污染规则 |
| :--- | :--- | :--- | :--- |
| **点位 1：高空安全复活** | 激励视频（自愿） | 单人攀爬跌落 `>= 15m` 或 AI 追逐被抓时弹出 | 每局最多 **2 次**；观看后安全传送回最近安全高台；同时标记 `usedReviveInRun = true`，不污染纯速通登顶榜 |
| **点位 2：60 秒落点甜区 3D 引导** | 激励视频（自愿） | 同一海拔区间（±6m）连续失败 `>= 3` 次后出现轻提示胶囊 | 观看后开启 **60 秒** 3D 方向箭头与下一平台中心落点光环（基于既有路线只读计算，零物理数值改动） |
| **点位 3：结算双倍成长经验** | 激励视频（自愿） | 登顶或 AI 追逐结算卡弹出，每局最多 1 次 | 本局披风成长 XP 翻倍（2×），更快解锁全部 6 款预设行者披风配色 |
| **点位 4：结算极克制插屏** | 插屏广告 | 仅在局末结算自然停顿点尝试触发 | 硬性铁律：**首局永不弹**（`completedRunsCount < 1` 跳过）、**120 秒冷却**内绝不重复弹、**绝不在跑酷/跳跃过程中打断** |

### 4.4 TapTap H5 打包与上传参数
1. 运行 `npm run build:taptap` 生成 `release/sky-chain-parkour-taptap-h5.zip`。
2. 打包脚本自动完成以下审计：
   - 确认 `index.html` 位于 ZIP 根目录，剔除 `sw.js` 与 `manifest.webmanifest`；
   - 校验零 `/assets/`、`/draco/` 绝对路径死链；
   - 校验零海外阻塞脚本（如 `sdk.crazygames.com`、`discordsays.com`、`googleapis.com`）；
   - 校验总包体 `< 35 MB`。
3. 在 TapTap 开发者中心上传 `release/sky-chain-parkour-taptap-h5.zip`：
   - **屏幕方向**：横屏（Landscape）
   - **默认语言 / 线路 / 画质**：自动锁定 `zh-CN`、国内四川直连 `cn`、移动端流畅高帧率预设（可于设置内调整）
   - **图标与宣传图**：可直接使用 `store-assets/google-play/icon-512x512.png`、`store-assets/google-play/feature-graphic-1024x500.png` 及 `store-assets/google-play/screenshot-mobile-01.png` ~ `04.png`。

---

## 5. Official Web PWA（`https://play.wzdong.xyz`）

- 生产主站已配置标准 `public/manifest.webmanifest`（含 192×192 与 512×512 图标，`display: standalone`，`orientation: landscape`）及版本化静态资源缓存 Service Worker（`public/sw.js`）。
- Service Worker **严格放行** `/api/*`、`/ws`、非 GET 请求与跨源请求，仅在 Web / PWA 模式注册，绝不在 itch.io / CrazyGames / TapTap / Discord / Steam / Android 容器中启用。
- 部署主站只需执行：
  ```powershell
  npm run build
  npx wrangler deploy
  ```

---

## 6. 上线前快速验收清单

- [ ] `npm run typecheck`、`npm run verify:physics`、`npm run verify:level`、`node room-hub/generate-route.mjs --check`、`cd room-hub; npm test` 全绿。
- [ ] `release/sky-chain-parkour-itch.zip`、`release/sky-chain-parkour-crazygames.zip`、`release/sky-chain-parkour-taptap-h5.zip` 均存在、根目录为 `index.html`、包体均 `< 35 MB`、且 `git status` 不追踪 `release/`。
- [ ] 主站 `https://play.wzdong.xyz` PWA manifest 与 SW 注册正常、0 控制台报错、`/healthz` & `/api/discord/token` 正常响应。
- [ ] 四平台端到端模拟（itch 子目录、CrazyGames SDK 桩、TapTap 844×390 横屏 IAA 全点位、Discord 同源双开自动同房）全部通过。
