import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { WebSocket } from 'ws';
import {
  CHASE_CAPTURE_MAX_DIST,
  CRUMBLE_CYCLE_MS,
  FOOT_OFFSET,
  VOID_RESET_Y,
  computeChaseEffectiveCaptureDist,
  decodeCompactState,
  encodeCompactState,
  gamePacket,
  isLaterCheckpoint,
  standingOn,
} from './packets.mjs';
import { checkProfanity, sanitizeRoomName, sanitizeText } from './moderation.mjs';

const SEATS = 4;
const GRACE_MS = 30_000;
const RESET_VOTE_MS = 10_000;
const SUMMIT_POSE_MAX_AGE_MS = 1500;
const CHASE_POSE_MAX_AGE_MS = 2500;
const CHASE_DEFAULT_LEAD = 30;
const CHASE_DEFAULT_HEAD_START_MS = 6000;
const CHASE_DEFAULT_DURATION_MS = 180_000;
const MAX_MESSAGE_BYTES = 8192;

function normalizeMode(raw) {
  return raw === 'chase' ? 'chase' : 'coop';
}

function normalizeChaseLead(raw) {
  const n = Number(raw);
  return n === 20 || n === 30 || n === 40 ? n : CHASE_DEFAULT_LEAD;
}

function normalizeChaseHeadStartMs(raw) {
  if (raw === null || raw === undefined || raw === '') return CHASE_DEFAULT_HEAD_START_MS;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(15_000, Math.round(n))) : CHASE_DEFAULT_HEAD_START_MS;
}

function normalizeChaseDurationMs(raw) {
  if (raw === null || raw === undefined || raw === '') return CHASE_DEFAULT_DURATION_MS;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(1000, Math.min(600_000, Math.round(n))) : CHASE_DEFAULT_DURATION_MS;
}

function sendRaw(ws, raw, droppable = false) {
  if (ws?.readyState !== WebSocket.OPEN) return;
  // New poses supersede queued ones. Preserve roster, clock and level events.
  if (ws.bufferedAmount > 1024 * 1024) return ws.terminate();
  if (droppable && ws.bufferedAmount > 32768) return;
  ws.send(raw);
}

function send(ws, packet) {
  if (ws?.readyState !== WebSocket.OPEN) return;
  const droppable = packet.type === 'state' || packet.type === 'chain';
  sendRaw(ws, JSON.stringify(packet), droppable);
}

function error(ws, message, code, errorCode = 'invalid_action') {
  send(ws, { type: 'error', code: errorCode, message });
  if (code) ws.close(code, errorCode);
}

const CN_FIRST_CHARS = '0123456789abdefghijklmnopqrstuvwxyz'; // Reserve 'c' for Cloudflare fallback rooms
const BASE36_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';
const V2_ROOM_ID_RE = /^[a-z0-9]{1,32}$/i;
function generateCnRoomId() {
  let id = CN_FIRST_CHARS[randomInt(CN_FIRST_CHARS.length)];
  for (let i = 1; i < 6; i++) id += BASE36_CHARS[randomInt(BASE36_CHARS.length)];
  return id;
}

function playerName(raw, slot) {
  return sanitizeText(raw, 16) || '旅人' + (slot + 1);
}

function hashRoomPassword(raw) {
  const clean = String(raw || '').trim().slice(0, 32);
  if (!clean) return null;
  const salt = randomBytes(8).toString('hex');
  const digest = createHash('sha256').update(`${salt}:${clean}`, 'utf8').digest('hex');
  return `${salt}:${digest}`;
}

function verifyRoomPassword(raw, stored) {
  if (!stored) return true;
  if (!raw) return false;
  const idx = stored.indexOf(':');
  if (idx <= 0) return false;
  const salt = stored.slice(0, idx);
  const expected = Buffer.from(stored.slice(idx + 1), 'hex');
  const actual = createHash('sha256')
    .update(`${salt}:${String(raw).trim().slice(0, 32)}`, 'utf8')
    .digest();
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

class Room {
  constructor(id, query, onEmpty) {
    this.id = id;
    this.onEmpty = onEmpty;
    this.members = [];
    this.host = null;
    this.runner = null;
    this.mode = normalizeMode(query.get('mode'));
    this.casual = query.get('casual') !== '0';
    this.public = query.get('public') === '1';
    this.roomName = sanitizeRoomName(query.get('roomName')).value;
    this.passwordHash = hashRoomPassword(query.get('password'));
    this.chaseLeadMeters = normalizeChaseLead(query.get('chaseLead'));
    this.chaseHeadStartMs = normalizeChaseHeadStartMs(query.get('chaseHeadStartMs'));
    this.chaseDurationMs = normalizeChaseDurationMs(query.get('chaseDurationMs'));
    this.chaseResult = null;
    this.chaseTimer = null;
    this.round = 0;
    this.updatedAt = Date.now();
    this.crumbles = new Map();
    this.toLobby();
  }

  clearChaseTimer() {
    clearTimeout(this.chaseTimer);
    this.chaseTimer = null;
  }

  scheduleChaseTimer() {
    this.clearChaseTimer();
    if (this.mode !== 'chase' || this.phase !== 'playing' || this.runningSince === null) return;
    const remaining = Math.max(0, this.chaseDurationMs - this.elapsedMs);
    this.chaseTimer = setTimeout(() => {
      this.chaseTimer = null;
      if (this.mode !== 'chase' || this.phase !== 'playing' || this.runningSince === null) return;
      if (this.elapsedMs < this.chaseDurationMs - 15) {
        this.scheduleChaseTimer();
        return;
      }
      const rPos = this.runner?.state?.position;
      const alt = rPos ? Math.max(0, rPos.y - FOOT_OFFSET) : this.chaseLeadMeters;
      this.finishChase('runner', 'survived', undefined, this.elapsedMs, alt, 0);
    }, remaining);
    this.chaseTimer.unref?.();
  }

  ensureRunner() {
    if (!this.members.length) {
      this.runner = null;
      return;
    }
    if (!this.runner || !this.members.includes(this.runner)) {
      this.runner = this.host ?? this.members[0];
    }
  }

  toLobby() {
    this.clearVote();
    this.clearChaseTimer();
    this.phase = 'lobby';
    this.accumulated = 0;
    this.runningSince = null;
    this.checkpointId = 'start';
    this.lastResetMs = -1;
    this.chaseResult = null;
    this.crumbles.clear();
    this.ensureRunner();
    for (const member of this.members) {
      member.ready = member === this.host;
      member.loaded = false;
      member.state = null;
      member.stateRaw = null;
      member.stateAt = -1;
      member.summitAt = null;
    }
  }

  get joinable() {
    return this.phase === 'lobby' && this.host?.ws && this.members.length < SEATS;
  }

  get elapsedMs() {
    const delta = this.runningSince === null ? 0 : performance.now() - this.runningSince;
    return Math.floor(this.accumulated + delta);
  }

  // Use monotonic time for the round. A reconnect keeps the current round and
  // pauses the clock until the returning renderer also acknowledges loading.
  pause() {
    this.clearVote();
    this.clearChaseTimer();
    for (const member of this.members) member.summitAt = null;
    if (this.runningSince === null) return;
    this.accumulated += performance.now() - this.runningSince;
    this.runningSince = null;
  }

  get hasPassword() {
    return Boolean(this.passwordHash);
  }

  get displayRoomName() {
    return this.roomName || `${this.host?.name || '旅人'}的房间`;
  }

  toPublicSummary() {
    return {
      roomId: this.id,
      roomName: this.displayRoomName,
      hostName: this.host.name,
      count: this.members.length,
      maxPlayers: SEATS,
      casual: this.casual,
      mode: this.mode,
      region: 'cn',
      hasPassword: this.hasPassword,
      chaseLeadMeters: this.chaseLeadMeters,
    };
  }

  publish() {
    this.ensureRunner();
    this.updatedAt = Date.now();
    const runnerSlot = this.runner ? this.runner.slot : 0;
    const session = {
      type: 'session', roomId: this.id, roomName: this.displayRoomName, hasPassword: this.hasPassword,
      hostSlot: this.host.slot,
      mode: this.mode,
      runnerSlot,
      chaseLeadMeters: this.chaseLeadMeters,
      chaseHeadStartMs: this.chaseHeadStartMs,
      chaseDurationMs: this.chaseDurationMs,
      chaseResult: this.chaseResult,
      members: this.members.map((m) =>
        ({
          slot: m.slot,
          name: m.name,
          ready: m.ready,
          online: Boolean(m.ws),
          loaded: m.loaded,
          role: this.mode === 'chase' ? (m === this.runner ? 'runner' : 'chaser') : 'coop',
        })),
      phase: this.phase, public: this.public, casual: this.casual, round: this.round,
      checkpointId: this.checkpointId, lastResetMs: this.lastResetMs,
      resetVote: this.resetVote,
      elapsedMs: this.elapsedMs, serverTime: Date.now(),
    };
    for (const member of this.members) {
      send(member.ws, { ...session, slot: member.slot, token: member.token });
    }
  }

  broadcast(packet, except) {
    const raw = JSON.stringify(packet);
    const droppable = packet.type === 'state' || packet.type === 'chain';
    this.broadcastRaw(raw, except, droppable);
  }

  broadcastRaw(raw, except, droppable = false) {
    for (const member of this.members) {
      if (member !== except) sendRaw(member.ws, raw, droppable);
    }
  }

  join(ws, name) {
    let slot = 0;
    while (this.members.some(m => m.slot === slot)) slot++;
    const member = {
      ws: null, slot, name: playerName(name, slot), token: randomBytes(24).toString('base64url'),
      ready: !this.host, loaded: false, state: null, stateRaw: null, stateAt: -1, summitAt: null, timer: null,
    };
    this.host ??= member;
    this.runner ??= member;
    this.members.push(member);
    this.attach(member, ws);
  }

  resume(ws, token) {
    const member = this.members.find(m => m.token === token);
    if (!member) return error(ws, '重连凭据已失效，请重新加入房间。', 4000, 'token_expired');
    clearTimeout(member.timer);
    this.pause();
    member.loaded = false;
    this.attach(member, ws);
    if (this.phase === 'playing') {
      for (const other of this.members) {
        if (other.stateRaw) sendRaw(ws, other.stateRaw, false);
      }
      for (const trigger of this.crumbles.values()) {
        if (this.elapsedMs - trigger.payload.elapsedMs < CRUMBLE_CYCLE_MS) send(ws, trigger);
      }
    }
  }

  attach(member, ws) {
    const previous = member.ws;
    member.ws = ws;
    previous?.close(4009, 'Session resumed elsewhere');
    ws.on('message', (data, binary) => {
      if (member.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
      if (binary || data.byteLength > MAX_MESSAGE_BYTES) return error(ws, '消息格式或长度不正确。', undefined, 'invalid_message');
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return error(ws, '消息格式不正确。', undefined, 'invalid_message');
      }
      if (msg?.t === 's') {
        this.playCompactState(member, msg);
        return;
      }
      if (typeof msg?.type !== 'string') return error(ws, '缺少消息类型。', undefined, 'invalid_message');
      this.handle(member, msg);
    });
    ws.once('close', () => {
      // A late close from a replaced socket must not evict its replacement.
      if (member.ws !== ws) return;
      this.pause();
      member.loaded = false;
      member.ws = null;
      member.timer = setTimeout(() => this.remove(member), GRACE_MS);
      member.timer.unref();
      this.publish();
    });
    this.publish();
  }

  remove(member, kicked = false) {
    clearTimeout(member.timer);
    this.members.splice(this.members.indexOf(member), 1);
    const ws = member.ws;
    member.ws = null;
    if (kicked && ws) error(ws, '房主已将你移出房间。', 4003, 'kicked');
    else ws?.close(1000, 'Left room');
    if (!this.members.length) {
      this.clearVote();
      this.clearChaseTimer();
      return this.onEmpty();
    }
    if (member === this.host) this.host = this.members.find(m => m.ws) ?? this.members[0];
    if (member === this.runner) this.runner = this.host;
    this.toLobby();
    this.publish();
  }

  clearVote() {
    clearTimeout(this.voteTimer);
    this.voteTimer = null;
    this.resetVote = null;
  }

  vote(slot) {
    const now = this.elapsedMs;
    if (!this.resetVote || now >= this.resetVote.untilMs) {
      this.clearVote();
      const vote = { slots: [], untilMs: now + RESET_VOTE_MS };
      this.resetVote = vote;
      const expire = () => {
        if (this.resetVote !== vote) return;
        const remaining = vote.untilMs - this.elapsedMs;
        if (remaining > 0) {
          this.voteTimer = setTimeout(expire, remaining).unref();
          return;
        }
        this.clearVote();
        this.publish();
      };
      this.voteTimer = setTimeout(expire, RESET_VOTE_MS).unref();
    }
    if (this.resetVote.slots.includes(slot)) return;
    this.resetVote.slots.push(slot);
    if (this.resetVote.slots.length === this.members.length) return this.respawn(slot, now);
    this.publish();
  }

  respawn(slot, elapsedMs) {
    this.clearVote();
    this.lastResetMs = elapsedMs;
    this.crumbles.clear();
    for (const member of this.members) {
      member.state = null;
      member.stateRaw = null;
      member.stateAt = -1;
      member.summitAt = null;
    }
    this.broadcast({
      type: 'event', slot,
      payload: { type: 'respawn', tick: 0, checkpointId: this.checkpointId, elapsedMs },
    });
    this.publish();
  }

  handle(member, msg) {
    const ws = member.ws;
    const isHost = member === this.host;
    const inLobby = this.phase === 'lobby';
    switch (msg.type) {
      case 'ping':
        return send(ws, {
          type: 'pong', ts: Number.isFinite(msg.ts) ? msg.ts : Date.now(),
          elapsedMs: this.elapsedMs, serverTime: Date.now(),
        });
      case 'leave':
        return this.remove(member);
      case 'kick': {
        if (!isHost || !inLobby) return error(ws, '只有房主能在大厅移出队员。', undefined, 'forbidden');
        const target = this.members.find(m => m.slot === msg.slot);
        if (!target || target === member) return error(ws, '请选择其他队员。', undefined, 'invalid_state');
        return this.remove(target, true);
      }
      case 'ready':
        if (!inLobby || isHost || typeof msg.ready !== 'boolean') return error(ws, '目前无法更改准备状态。', undefined, 'invalid_state');
        member.ready = msg.ready;
        break;
      case 'settings':
        if (!isHost || !inLobby) return error(ws, '只有房主能在大厅修改设置。', undefined, 'forbidden');
        if ((msg.public !== undefined && typeof msg.public !== 'boolean') ||
            (msg.casual !== undefined && typeof msg.casual !== 'boolean') ||
            (msg.mode !== undefined && msg.mode !== 'coop' && msg.mode !== 'chase') ||
            (msg.chaseLeadMeters !== undefined && ![20, 30, 40].includes(msg.chaseLeadMeters)) ||
            (msg.roomName !== undefined && typeof msg.roomName !== 'string') ||
            (msg.password !== undefined && typeof msg.password !== 'string')) {
          return error(ws, '房间设置无效。', undefined, 'invalid_settings');
        }
        if (typeof msg.roomName === 'string') {
          const check = sanitizeRoomName(msg.roomName);
          if (!check.ok) return error(ws, check.reason || '房间名称包含敏感词。', undefined, 'profanity_rejected');
          this.roomName = check.value;
        }
        if (typeof msg.password === 'string') {
          this.passwordHash = hashRoomPassword(msg.password);
        }
        this.public = msg.public ?? this.public;
        {
          let rulesChanged = false;
          if (msg.casual !== undefined && this.casual !== msg.casual) {
            this.casual = msg.casual;
            rulesChanged = true;
          }
          if (msg.mode !== undefined && this.mode !== msg.mode) {
            this.mode = msg.mode;
            if (this.mode === 'chase') this.ensureRunner();
            rulesChanged = true;
          }
          if (msg.chaseLeadMeters !== undefined && this.chaseLeadMeters !== msg.chaseLeadMeters) {
            this.chaseLeadMeters = msg.chaseLeadMeters;
            rulesChanged = true;
          }
          if (msg.chaseDurationMs !== undefined) {
            this.chaseDurationMs = normalizeChaseDurationMs(msg.chaseDurationMs);
          }
          if (rulesChanged) {
            for (const m of this.members) m.ready = m === this.host;
          }
        }
        break;
      case 'assignRole': {
        if (!isHost || !inLobby || this.mode !== 'chase') {
          return error(ws, '只能在追逐模式大厅中指定逃跑者。', undefined, 'forbidden');
        }
        const target = this.members.find(m => m.slot === msg.slot);
        if (!target) return error(ws, '未找到对应玩家槽位。', undefined, 'invalid_state');
        this.runner = target;
        break;
      }
      case 'swapAndRematch': {
        if (!isHost || this.mode !== 'chase' || this.phase !== 'finished') {
          return error(ws, '当前无法交换角色重开。', undefined, 'forbidden');
        }
        if (this.members.length < 2 || this.members.some(m => !m.ws)) {
          return error(ws, '需要至少两位在线玩家才能重开。', undefined, 'need_two_players');
        }
        this.clearVote();
        this.clearChaseTimer();
        this.members.sort((a, b) => a.slot - b.slot);
        this.members.forEach((m, slot) => { m.slot = slot; });
        const curIdx = Math.max(0, this.members.indexOf(this.runner));
        this.runner = this.members[(curIdx + 1) % this.members.length];
        this.accumulated = 0;
        this.runningSince = null;
        this.checkpointId = 'start';
        this.lastResetMs = -1;
        this.chaseResult = null;
        this.crumbles.clear();
        for (const m of this.members) {
          m.loaded = false;
          m.state = null;
          m.stateRaw = null;
          m.stateAt = -1;
          m.summitAt = null;
        }
        this.phase = 'loading';
        this.round++;
        break;
      }
      case 'start':
        if (!isHost || !inLobby) return error(ws, '请由房主在大厅开始游戏。', undefined, 'forbidden');
        if (this.members.length < 2) return error(ws, '至少需要两位玩家才能开始。', undefined, 'need_two_players');
        if (this.members.some(m => !m.ws || !m.ready)) return error(ws, '请等所有队员上线并准备。', undefined, 'members_not_ready');
        this.members.sort((a, b) => a.slot - b.slot);
        this.members.forEach((m, slot) => { m.slot = slot; });
        this.ensureRunner();
        this.chaseResult = null;
        for (const m of this.members) {
          m.state = null;
          m.stateRaw = null;
          m.stateAt = -1;
          m.summitAt = null;
        }
        this.phase = 'loading';
        this.round++;
        break;
      case 'loaded':
        if (this.phase !== 'loading' && this.phase !== 'playing') return error(ws, '当前不在加载阶段。', undefined, 'invalid_state');
        if (member.loaded) return;
        member.loaded = true;
        if (this.members.every(m => m.ws && m.loaded)) {
          this.phase = 'playing';
          this.runningSince = performance.now();
          this.scheduleChaseTimer();
        }
        break;
      case 'lobby':
        if (!isHost) return error(ws, '请由房主带队返回大厅。', undefined, 'forbidden');
        this.toLobby();
        break;
      case 'reset':
        if (this.runningSince === null) return error(ws, '请在全员就绪后复位。', undefined, 'invalid_state');
        return this.vote(member.slot);
      case 'rejectReset':
        if (!this.resetVote) return;
        this.clearVote();
        break;
      case 'state':
      case 'pull':
      case 'chain':
      case 'event':
        return this.play(member, msg);
      default:
        return error(ws, '未知房间操作。', undefined, 'invalid_action');
    }
    this.publish();
  }

  finishChase(winner, reason, catcherSlot, elapsedMs, runnerAltitude, tick) {
    if (this.phase === 'finished') return;
    this.pause();
    this.phase = 'finished';
    const rSlot = this.runner ? this.runner.slot : 0;
    const roundedAlt = Math.round(Math.max(0, runnerAltitude) * 10) / 10;
    this.chaseResult = {
      winner,
      reason,
      ...(catcherSlot !== undefined ? { catcherSlot } : {}),
      runnerSlot: rSlot,
      elapsedMs: this.elapsedMs,
      runnerAltitude: roundedAlt,
    };
    this.broadcast({
      type: 'event',
      slot: catcherSlot ?? rSlot,
      payload: {
        type: reason === 'caught' ? 'chase_caught' : 'chase_escaped',
        reason,
        ...(catcherSlot !== undefined ? { catcherSlot } : {}),
        runnerSlot: rSlot,
        altitude: roundedAlt,
        elapsedMs: this.elapsedMs,
        tick,
      },
    });
    this.publish();
  }

  playCompactState(member, msg) {
    if (this.runningSince === null) return;
    const elapsedMs = this.elapsedMs;
    const data = decodeCompactState(msg, member.slot);
    if (!data) return error(member.ws, '游戏消息无效。', undefined, 'invalid_message');
    this.move(member, data, elapsedMs);
  }

  play(member, { type, payload }) {
    // A few in-flight frames may arrive after a pause or a return to lobby.
    if (this.runningSince === null) return;
    if (this.mode === 'chase' && (type === 'chain' || type === 'pull')) return;
    if (type === 'chain' && member !== this.host) return error(member.ws, '只有房主能同步锁链。', undefined, 'forbidden');
    const { slot } = member;
    const elapsedMs = this.elapsedMs;
    const data = gamePacket(type, payload, slot, this.members.length, elapsedMs);
    if (!data) return error(member.ws, '游戏消息无效。', undefined, 'invalid_message');
    if (type === 'state') return this.move(member, data, elapsedMs);
    const packet = { type, slot, payload: data };
    if (type !== 'event') return this.broadcast(packet, member);
    if (data.type === 'crumble_trigger') {
      const previous = this.crumbles.get(data.platformId);
      if (previous && elapsedMs - previous.payload.elapsedMs < CRUMBLE_CYCLE_MS) return;
      this.crumbles.set(data.platformId, packet);
      return this.broadcast(packet);
    }
    // Earlier clients may still report contact. Only actual snapshots can
    // advance the shared checkpoint or end the round.
    if (data.type === 'checkpoint_activate' && !this.casual) {
      return error(member.ws, '硬核模式不启用存档点。', undefined, 'hardcore_no_checkpoint');
    }
  }

  move(member, state, elapsedMs) {
    if (this.mode === 'chase') {
      if (state.position.y < VOID_RESET_Y) {
        member.state = null;
        member.stateRaw = null;
        member.stateAt = -1;
        this.broadcast({
          type: 'event',
          slot: member.slot,
          payload: {
            type: 'chase_respawn',
            targetSlot: member.slot,
            checkpointId: member === this.runner ? 'chase_lead' : 'start',
            elapsedMs,
            tick: state.tick,
          },
        });
        return;
      }
      const raw = JSON.stringify(encodeCompactState(state, member.slot));
      member.state = state;
      member.stateRaw = raw;
      member.stateAt = elapsedMs;
      this.broadcastRaw(raw, member, true);

      if (elapsedMs >= this.chaseDurationMs) {
        const rPos = this.runner?.state?.position;
        const alt = rPos ? Math.max(0, rPos.y - FOOT_OFFSET) : this.chaseLeadMeters;
        return this.finishChase('runner', 'survived', undefined, elapsedMs, alt, state.tick);
      }

      if (member === this.runner) {
        const cp = standingOn(state);
        if (cp?.id === 'summit') {
          return this.finishChase('runner', 'summit', undefined, elapsedMs, cp.y, state.tick);
        }
      }

      // Authoritative capture check with lightweight lag compensation (1.45m base, <= 1.90m max)
      if (this.runner?.state && elapsedMs - this.runner.stateAt <= CHASE_POSE_MAX_AGE_MS) {
        const rPos = this.runner.state.position;
        const rVel = this.runner.state.velocity;
        for (const other of this.members) {
          if (other === this.runner || !other.state) continue;
          if (elapsedMs - other.stateAt > CHASE_POSE_MAX_AGE_MS) continue;
          const cPos = other.state.position;
          const cVel = other.state.velocity;
          const dist3D = Math.hypot(rPos.x - cPos.x, rPos.y - cPos.y, rPos.z - cPos.z);
          if (dist3D > CHASE_CAPTURE_MAX_DIST) continue;
          const effectiveDist = computeChaseEffectiveCaptureDist(
            rPos,
            rVel,
            this.runner.stateAt,
            cPos,
            cVel,
            other.stateAt,
            dist3D
          );
          if (dist3D <= effectiveDist) {
            return this.finishChase(
              'chasers',
              'caught',
              other.slot,
              elapsedMs,
              Math.max(0, rPos.y - FOOT_OFFSET),
              state.tick
            );
          }
        }
      }
      return;
    }

    if (state.position.y < VOID_RESET_Y) {
      // Several players can cross the threshold together. Do not replay the
      // falling frames or let a late one reset the entire team a second time.
      if (this.lastResetMs < 0 || elapsedMs - this.lastResetMs >= 1000) {
        this.respawn(member.slot, elapsedMs);
      }
      return;
    }
    const raw = JSON.stringify(encodeCompactState(state, member.slot));
    member.state = state;
    member.stateRaw = raw;
    member.stateAt = elapsedMs;
    this.broadcastRaw(raw, member, true);
    const cp = standingOn(state);
    member.summitAt = cp?.id === 'summit' ? elapsedMs : null;
    if (!cp || !isLaterCheckpoint(cp.id, this.checkpointId)) return;
    const summit = cp.id === 'summit';
    if (summit) {
      if (!this.members.every(m => m.summitAt !== null && elapsedMs - m.summitAt <= SUMMIT_POSE_MAX_AGE_MS)) return;
      this.pause();
      this.phase = 'finished';
    } else if (!this.casual) {
      return;
    }
    this.checkpointId = cp.id;
    this.broadcast({
      type: 'event', slot: member.slot,
      payload: {
        type: summit ? 'summit_reached' : 'checkpoint_activate',
        checkpointId: cp.id, altitude: cp.y, elapsedMs: this.elapsedMs, tick: state.tick,
      },
    });
    this.publish();
  }
}

export class SessionHub {
  #rooms = new Map();

  get size() { return this.#rooms.size; }
  get onlineCount() {
    let count = 0;
    for (const room of this.#rooms.values()) {
      for (const member of room.members) if (member.ws) count++;
    }
    return count;
  }

  listPublicRooms(modeFilter = 'any', includePassword = true) {
    const rooms = [];
    for (const room of this.#rooms.values()) {
      if (!room.public || !room.joinable) continue;
      if (modeFilter === 'coop' && room.mode !== 'coop') continue;
      if (modeFilter === 'chase' && room.mode !== 'chase') continue;
      if (!includePassword && room.hasPassword) continue;
      rooms.push(room.toPublicSummary());
    }
    return rooms;
  }

  #createRoomWithId(ws, id, query) {
    const room = new Room(id, query, () => this.#rooms.delete(id));
    this.#rooms.set(id, room);
    return room.join(ws, query.get('name'));
  }

  #createRoom(ws, query) {
    let id;
    do { id = generateCnRoomId(); } while (this.#rooms.has(id));
    return this.#createRoomWithId(ws, id, query);
  }

  accept(ws, query) {
    ws.on('error', () => ws.terminate());
    const action = query.get('action');
    if (action === 'list') {
      const rooms = this.listPublicRooms(query.get('mode') || 'any', true);
      send(ws, { type: 'list', rooms });
      return ws.close(1000);
    }
    if (action === 'quickmatch') {
      const rawName = query.get('name');
      if (rawName && !checkProfanity(rawName).ok) {
        return error(ws, '昵称包含敏感词，请修改后重试。', 4000, 'profanity_rejected');
      }
      const rawRoomName = query.get('roomName');
      if (rawRoomName && !sanitizeRoomName(rawRoomName).ok) {
        return error(ws, '房间名称包含敏感词，请修改后重试。', 4000, 'profanity_rejected');
      }
      const modePref = query.get('mode') || 'any';
      const candidates = [];
      for (const room of this.#rooms.values()) {
        if (!room.public || !room.joinable || room.hasPassword) continue;
        if (modePref === 'coop' && room.mode !== 'coop') continue;
        if (modePref === 'chase' && room.mode !== 'chase') continue;
        candidates.push(room);
      }
      candidates.sort((a, b) => b.members.length - a.members.length || b.updatedAt - a.updatedAt);
      if (candidates.length > 0) {
        return candidates[0].join(ws, rawName);
      }
      const createParams = new URLSearchParams(query);
      createParams.set('public', '1');
      createParams.set('mode', modePref === 'chase' ? 'chase' : 'coop');
      createParams.delete('password');
      return this.#createRoom(ws, createParams);
    }
    if (action === 'create') {
      const rawName = query.get('name');
      if (rawName && !checkProfanity(rawName).ok) {
        return error(ws, '昵称包含敏感词，请修改后重试。', 4000, 'profanity_rejected');
      }
      const rawRoomName = query.get('roomName');
      if (rawRoomName && !sanitizeRoomName(rawRoomName).ok) {
        return error(ws, '房间名称包含敏感词，请修改后重试。', 4000, 'profanity_rejected');
      }
      return this.#createRoom(ws, query);
    }
    if (action === 'join_or_create') {
      const roomId = query.get('room')?.trim().toLowerCase();
      if (!roomId || !V2_ROOM_ID_RE.test(roomId)) {
        return error(ws, '房间号格式无效，请检查后重试。', 4000, 'invalid_room');
      }
      const rawName = query.get('name');
      if (rawName && !checkProfanity(rawName).ok) {
        return error(ws, '昵称包含敏感词，请修改后重试。', 4000, 'profanity_rejected');
      }
      const existing = this.#rooms.get(roomId);
      if (!existing) {
        const rawRoomName = query.get('roomName');
        if (rawRoomName && !sanitizeRoomName(rawRoomName).ok) {
          return error(ws, '房间名称包含敏感词，请修改后重试。', 4000, 'profanity_rejected');
        }
        return this.#createRoomWithId(ws, roomId, query);
      }
      if (existing.phase !== 'lobby') {
        return error(ws, '该房间正在游戏中，请等待队伍回到大厅。', 4000, 'in_progress');
      }
      if (existing.members.length >= SEATS) {
        return error(ws, '房间已满。', 4004, 'room_full');
      }
      if (!existing.joinable) {
        return error(ws, '房主正在重连，请稍后再试。', 4000, 'host_reconnecting');
      }
      if (existing.hasPassword) {
        const provided = query.get('password');
        if (!provided) return error(ws, '该房间需要密码才能加入。', 4001, 'password_required');
        if (!verifyRoomPassword(provided, existing.passwordHash)) {
          return error(ws, '房间密码错误，请重试。', 4001, 'wrong_password');
        }
      }
      return existing.join(ws, rawName);
    }
    if (action !== 'join' && action !== 'resume') return error(ws, '房间操作无效。', 4000, 'invalid_action');
    const roomId = query.get('room')?.trim().toLowerCase();
    if (!roomId || !/^[a-z0-9_-]{1,32}$/i.test(roomId)) {
      return error(ws, '房间号格式无效，请检查后重试。', 4000, 'invalid_room');
    }
    const room = this.#rooms.get(roomId);
    if (!room) return error(ws, '房间不存在或已解散，请检查房间号。', 4000, 'room_not_found');
    if (action === 'resume') return room.resume(ws, query.get('token'));
    const rawName = query.get('name');
    if (rawName && !checkProfanity(rawName).ok) {
      return error(ws, '昵称包含敏感词，请修改后重试。', 4000, 'profanity_rejected');
    }
    if (room.phase !== 'lobby') return error(ws, '游戏已开始，请等待队伍回到大厅。', 4000, 'room_started');
    if (room.members.length >= SEATS) return error(ws, '房间已满。', 4004, 'room_full');
    if (!room.joinable) return error(ws, '房主正在重连，请稍后再试。', 4000, 'host_reconnecting');
    if (room.hasPassword) {
      const provided = query.get('password');
      if (!provided) return error(ws, '该房间需要密码才能加入。', 4001, 'password_required');
      if (!verifyRoomPassword(provided, room.passwordHash)) {
        return error(ws, '房间密码错误，请重试。', 4001, 'wrong_password');
      }
    }
    room.join(ws, rawName);
  }
}
