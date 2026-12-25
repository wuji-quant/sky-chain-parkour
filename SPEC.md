# Sky Chain Parkour (`云链浮迹`) — 技术规格书 (SPEC.md)

## 1. 项目概述与视觉方向

- **类型**：3D 第三人称双人锁链垂直跑酷网页游戏（类似《Chained Together》）
- **美术风格**：吉卜力 / 宫崎骏风格化“黄昏云海浮空遗迹”（Low-Poly Stylized），暖金色落日侧逆光、远山剪影、指数高度雾、漂浮云海、轻度 Bloom 辉光。
- **垂直海拔分层（真实 1:1 米制尺度，0m → 154m）**：
  1. **Zone 1 (`0–50m`) 云海浮岛林间**：草地石台、松树、清透浅金暮雾。
  2. **Zone 2 (`50–110m`) 空中石质遗迹**：断壁拱门、木栈桥、缓慢旋转风车横杆、往返移动石板、踩后 `1.5s` 坠落的碎石台、上升气流风柱。
  3. **Zone 3 (`110–154m+`) 金色云巅神庙**：强烈金色逆光氛围、漂浮光粒、圣殿阶梯列柱与 `154m` 终点打卡台。

---

## 2. 核心物理与操控规范 (`src/physics/constants.ts`)

| 参数 | 数值 | 说明 |
| :--- | :--- | :--- |
| `GRAVITY` | `-26.0 m/s²` | 干脆的垂直重力，杜绝漂浮感 |
| `FALL_GRAVITY_MULTIPLIER` | `1.25` | 下落阶段额外重力倍率，落地更扎实 |
| `JUMP_VELOCITY` | `11.8 m/s` | 单次最大跳高约 `2.68m`，安全攀爬裕度 `<= 2.0m` |
| `RUN_SPEED` | `7.2 m/s` | 水平最大奔跑速率 |
| `GROUND_ACCEL` / `GROUND_DECEL` | `44 / 38 m/s²` | 启停干脆 |
| `AIR_ACCEL` | `28 m/s²` | 空中微调（Air Control），允许清晰落点修正 |
| `COYOTE_TIME` | `0.12 s` | 离地后土狼时间窗口 |
| `JUMP_BUFFER_TIME` | `0.12 s` | 落地前预输入跳跃缓冲窗口 |
| `CHAIN_MAX_LENGTH` | `5.0 m` | 锁链额定松弛长度，超过后施加弹性拉扯 |
| `CHAIN_HARD_LIMIT` | `6.6 m` | 极端位置安全钳制阈值，防数值飞出 |
| `CRUMBLE_DELAY` | `1.5 s` | 碎石台受踩后震动预警到坠落的时间 |
| `CRUMBLE_RESPAWN` | `4.0 s` | 碎石台坠落隐藏后重生间隔 |

### 碰撞体隔离原则
- 玩家：动态 `RigidBody`（`lockRotations`，单个 `CapsuleCollider`，`friction = 0` 防侧壁粘连），采用底部 5 点短射线检测着地状态并继承移动平台速度。
- 平台/机关：物理碰撞体严格使用简洁的**隐形 Box / Cylinder / Capsule**，Phase 3 换装精模仅挂载在渲染子树上，**绝不**将高模 Trimesh 用作行走碰撞体。

---

## 3. 双人锁链系统（物理与视觉严格分离）

**禁止使用多刚体铁环物理串联！**

### 3.1 物理层 (`src/physics/chainConstraint.ts`)
- 角色 A 与角色 B 为两个独立动态胶囊刚体。
- 每帧物理同步检查腰部锚点间距 `d = |posB - posA|`：
  - `d <= 5.0m`：无拉扯力，张力 `tension = clamp((d - 3.6) / 1.4, 0, 0.35)`。
  - `d > 5.0m`：按弹性系数 `k_pos` 与阻尼 `k_vel` 计算恢复速度冲量，并根据着地状态分配权重：
    - **单人着地 + 单人悬空**：着地者承担 `15%` 拖拽，悬空者承担 `85%` 回拉力，使着地一方能够拉住坠落同伴；着地玩家按住 `Shift`（收链上拉 / Hoist）可主动把悬空同伴拽回平台。
    - **双人同态（均着地或均悬空）**：按 `50% / 50%` 对称拉扯。

### 3.2 视觉层 (`src/components/ChainVisual.tsx`)
- 使用单个 `InstancedMesh`（30 节交替 $90^\circ$ 旋转的风格化金属环），1 次 Draw Call。
- 两端锁定在角色 A / B 腰部，自然重力下垂弧度：
  `sag = clamp(sqrt(max(0, L_max^2 - d^2)) * 0.28, 0, 1.35)`，叠加低通阻尼摆动。

### 3.3 控制模式与 AI 队友 (`src/physics/companionAI.ts`)
- **默认模式 (`ai`)**：玩家操作角色 A（`WASD` + `Space` + `Shift` 拉拽），AI 控制角色 B 自动跟随、检测断口同步起跳、在 A 坠落时主动后撤锚定救人，并在悬空卡边时自动脱困。
- **同键盘双人 (`local`)**：按 `Tab` 一键切换，角色 B 由方向键 `↑↓←→` 移动，`Enter` / `RightShift` / `Numpad0` 跳跃。

---

## 4. 网络状态同步预留接口 (`src/network/syncProtocol.ts`)

```ts
export interface Vec3Tuple { x: number; y: number; z: number; }

export interface PlayerStateSnapshot {
  id: 'A' | 'B';
  tick: number;
  position: Vec3Tuple;
  velocity: Vec3Tuple;
  yaw: number;
  grounded: boolean;
  animState: 'idle' | 'run' | 'jump' | 'fall' | 'dangle';
}

export interface ChainStateSnapshot {
  tick: number;
  distance: number;
  tension: number;
  hoistingBy: 'A' | 'B' | null;
}

export interface LevelEventPacket {
  tick: number;
  type: 'crumble_trigger' | 'checkpoint_activate' | 'summit_reached' | 'respawn';
  platformId?: string;
  checkpointId?: string;
}

export interface INetworkTransport {
  readonly mode: 'offline' | 'host' | 'client';
  sendPlayerSnapshot(snapshot: PlayerStateSnapshot): void;
  sendChainSnapshot(snapshot: ChainStateSnapshot): void;
  sendLevelEvent(event: LevelEventPacket): void;
  subscribe(handler: (payload: NetworkEnvelope) => void): () => void;
}
```

默认挂载 `LocalLoopbackTransport`，后续仅需替换为 WebRTC DataChannel 或 WebSocket 实现即可无缝接入多人联机。

---

## 5. 28 级垂直关卡契约 (`src/level/levelData.ts`)

关卡由 28 个递增模块（`S01` ~ `S28`）组成，涵盖全部 5 种核心机关与 6 处打卡/存档节点：
- **Zone 1 (`0m → 48m`)**：`S01` ~ `S10`（静态草坪浮岛、林间跳台、倾斜木桥、首个水平往返浮板、1 号上升气流柱、`CP1 @ 25m`、`CP2 @ 48m`）。
- **Zone 2 (`48m → 108m`)**：`S11` ~ `S21`（石质拱门通道、连续 `1.5s` 碎石台、2 组缓慢旋转风车横杆、悬空木栈桥、垂直往返石板电梯、碎石+横杆复合区、2 号上升气流柱、`CP3 @ 78m`、`CP4 @ 108m`）。
- **Zone 3 (`108m → 154m`)**：`S22` ~ `S28`（黄金神庙石阶、双联往返高空石板、高空风车横杆与碎石阵、最终上升气流柱、圣殿列柱长廊、`CP5 @ 132m`、`S28 @ 154m` 云巅神庙终点打卡台）。

---

## 6. Phase 2 资产清单契约 (`public/assets/manifest.json`)

Phase 2 通过单次 Colab GPU 批处理生成风格统一资产并写入 `public/assets/manifest.json`：

```json
{
  "version": "1.0.0",
  "pipeline": "colab-gpu",
  "fallbackTier": "full-glb | hybrid-textures-procedural",
  "skybox": {
    "url": "/assets/textures/ghibli_sunset_sky.webp",
    "format": "equirectangular",
    "width": 2048,
    "height": 1024
  },
  "textures": {
    "grass": "/assets/textures/stylized_grass.webp",
    "stone": "/assets/textures/ruin_stone.webp",
    "wood": "/assets/textures/bridge_wood.webp",
    "templeGold": "/assets/textures/temple_gold.webp"
  },
  "models": {
    "floatingIsland": { "url": "/assets/models/floating_island.glb", "maxBytes": 1572864, "draco": true },
    "ruinArch": { "url": "/assets/models/ruin_arch.glb", "maxBytes": 1572864, "draco": true },
    "pineTree": { "url": "/assets/models/pine_tree.glb", "maxBytes": 1572864, "draco": true },
    "windmill": { "url": "/assets/models/windmill.glb", "maxBytes": 1572864, "draco": true },
    "templeAltar": { "url": "/assets/models/temple_altar.glb", "maxBytes": 1572864, "draco": true }
  }
}
```

若触发 Tier-B 降级，`models` 字段可标记 `"procedural": true`，由 `src/components/ScenicModules.tsx` 自动结合 Colab 生成的高清全景天空盒与手绘无缝贴图渲染风格化低多边形组合精模。
