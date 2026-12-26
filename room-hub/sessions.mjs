import { randomBytes, randomInt } from 'node:crypto';
import { WebSocket } from 'ws';
import { CRUMBLE_CYCLE_MS, VOID_RESET_Y, gamePacket, isLaterCheckpoint, standingOn } from './packets.mjs';

const SEATS = 4;
const GRACE_MS = 30_000;
const RESET_VOTE_MS = 10_000;
const SUMMIT_POSE_MAX_AGE_MS = 1500;
const MAX_MESSAGE_BYTES = 8192;

function send(ws, packet) {
  if (ws?.readyState !== WebSocket.OPEN) return;
  // New poses supersede queued ones. Preserve roster, clock and level events.
  if (ws.bufferedAmount > 1024 * 1024) return ws.terminate();
  if (ws.bufferedAmount > 32768 && (packet.type === 'state' || packet.type === 'chain')) return;
  ws.send(JSON.stringify(packet));
}

function error(ws, message, code, errorCode = 'invalid_action') {
  send(ws, { type: 'error', code: errorCode, message });
  if (code) ws.close(code, errorCode);
}

const CN_FIRST_CHARS = '0123456789abdefghijklmnopqrstuvwxyz'; // Reserve 'c' for Cloudflare fallback rooms
const BASE36_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';
function generateCnRoomId() {
  let id = CN_FIRST_CHARS[randomInt(CN_FIRST_CHARS.length)];
  for (let i = 1; i < 6; i++) id += BASE36_CHARS[randomInt(BASE36_CHARS.length)];
  return id;
}

function playerName(raw, slot) {
  const text = (raw || '').normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, '')
    .replace(/\s+/gu, ' ').trim();
  return Array.from(text).slice(0, 16).join('') || '旅人' + (slot + 1);
}

class Room {
  constructor(id, query, onEmpty) {
    this.id = id;
    this.onEmpty = onEmpty;
    this.members = [];
    this.host = null;
    this.casual = query.get('casual') !== '0';
    this.public = query.get('public') === '1';
    this.round = 0;
    this.crumbles = new Map();
    this.toLobby();
  }

  toLobby() {
    this.clearVote();
    this.phase = 'lobby';
    this.accumulated = 0;
    this.runningSince = null;
    this.checkpointId = 'start';
    this.lastResetMs = -1;
    this.crumbles.clear();
    for (const member of this.members) {
      member.ready = member === this.host;
      member.loaded = false;
      member.state = null;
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
    for (const member of this.members) member.summitAt = null;
    if (this.runningSince === null) return;
    this.accumulated += performance.now() - this.runningSince;
    this.runningSince = null;
  }

  publish() {
    const session = {
      type: 'session', roomId: this.id, hostSlot: this.host.slot,
      members: this.members.map(({ slot, name, ready, ws, loaded }) =>
        ({ slot, name, ready, online: Boolean(ws), loaded })),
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
    for (const member of this.members) {
      if (member !== except) send(member.ws, packet);
    }
  }

  join(ws, name) {
    let slot = 0;
    while (this.members.some(m => m.slot === slot)) slot++;
    const member = {
      ws: null, slot, name: playerName(name, slot), token: randomBytes(24).toString('base64url'),
      ready: !this.host, loaded: false, state: null, timer: null,
    };
    this.host ??= member;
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
        if (other.state) send(ws, other.state);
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
      return this.onEmpty();
    }
    if (member === this.host) this.host = this.members.find(m => m.ws) ?? this.members[0];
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
            (msg.casual !== undefined && typeof msg.casual !== 'boolean')) {
          return error(ws, '房间设置无效。', undefined, 'invalid_settings');
        }
        this.public = msg.public ?? this.public;
        if (msg.casual !== undefined && this.casual !== msg.casual) {
          this.casual = msg.casual;
          for (const m of this.members) m.ready = m === this.host;
        }
        break;
      case 'start':
        if (!isHost || !inLobby) return error(ws, '请由房主在大厅开始游戏。', undefined, 'forbidden');
        if (this.members.length < 2) return error(ws, '至少需要两位玩家才能开始。', undefined, 'need_two_players');
        if (this.members.some(m => !m.ws || !m.ready)) return error(ws, '请等所有队员上线并准备。', undefined, 'members_not_ready');
        this.members.sort((a, b) => a.slot - b.slot);
        this.members.forEach((m, slot) => { m.slot = slot; });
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

  play(member, { type, payload }) {
    // A few in-flight frames may arrive after a pause or a return to lobby.
    if (this.runningSince === null) return;
    if (type === 'chain' && member !== this.host) return error(member.ws, '只有房主能同步锁链。', undefined, 'forbidden');
    const { slot } = member;
    const elapsedMs = this.elapsedMs;
    const data = gamePacket(type, payload, slot, this.members.length, elapsedMs);
    if (!data) return error(member.ws, '游戏消息无效。', undefined, 'invalid_message');
    const packet = { type, slot, payload: data };
    if (type === 'state') return this.move(member, packet, elapsedMs);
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

  move(member, packet, elapsedMs) {
    const state = packet.payload;
    if (state.position.y < VOID_RESET_Y) {
      // Several players can cross the threshold together. Do not replay the
      // falling frames or let a late one reset the entire team a second time.
      if (this.lastResetMs < 0 || elapsedMs - this.lastResetMs >= 1000) {
        this.respawn(member.slot, elapsedMs);
      }
      return;
    }
    member.state = packet;
    this.broadcast(packet, member);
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

  accept(ws, query) {
    ws.on('error', () => ws.terminate());
    const action = query.get('action');
    if (action === 'list') {
      const rooms = [];
      for (const room of this.#rooms.values()) {
        if (!room.public || !room.joinable) continue;
        rooms.push({
          roomId: room.id, hostName: room.host.name, count: room.members.length, casual: room.casual,
        });
      }
      send(ws, { type: 'list', rooms });
      return ws.close(1000);
    }
    if (action === 'create') {
      let id;
      do { id = generateCnRoomId(); } while (this.#rooms.has(id));
      const room = new Room(id, query, () => this.#rooms.delete(id));
      this.#rooms.set(id, room);
      return room.join(ws, query.get('name'));
    }
    if (action !== 'join' && action !== 'resume') return error(ws, '房间操作无效。', 4000, 'invalid_action');
    const roomId = query.get('room')?.trim().toLowerCase();
    if (!roomId || !/^[a-z0-9_-]{1,32}$/i.test(roomId)) {
      return error(ws, '房间号格式无效，请检查后重试。', 4000, 'invalid_room');
    }
    const room = this.#rooms.get(roomId);
    if (!room) return error(ws, '房间不存在或已解散，请检查房间号。', 4000, 'room_not_found');
    if (action === 'resume') return room.resume(ws, query.get('token'));
    if (room.phase !== 'lobby') return error(ws, '游戏已开始，请等待队伍回到大厅。', 4000, 'room_started');
    if (room.members.length >= SEATS) return error(ws, '房间已满。', 4004, 'room_full');
    if (!room.joinable) return error(ws, '房主正在重连，请稍后再试。', 4000, 'host_reconnecting');
    room.join(ws, query.get('name'));
  }
}
