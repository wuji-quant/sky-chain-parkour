// Self-contained WebSocket integration tests against a disposable local server.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { execFile, spawn } from 'node:child_process';
import { once, on } from 'node:events';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import route from './route.json' with { type: 'json' };
import {
  VALID_ANIMS,
  computeChaseEffectiveCaptureDist,
  decodeCompactState,
  encodeCompactState,
  round2,
  round3,
} from './packets.mjs';

const cwd = import.meta.dirname;
let base, httpBase, server;
before(async () => {
  server = spawn(process.execPath, ['server.mjs'], {
    cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      TLS_CERT: '',
      TLS_KEY: '',
      ACCOUNT_STORE_PATH: ':memory:',
      ALLOWED_ORIGINS: '',
      HUB_REGION: '',
      HUB_NODE: '',
    },
  });
  const [line] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  const port = line.toString().match(/127\.0\.0\.1:(\d+)/)?.[1];
  assert.ok(port);
  httpBase = 'http://127.0.0.1:' + port;
  base = 'ws://127.0.0.1:' + port + '/ws';
});
after(async () => {
  if (server?.exitCode === null) {
    const stopped = once(server, 'exit');
    server.kill();
    await stopped;
  }
});

function connect(t, action, params = {}) {
  const ws = new WebSocket(base + '?' + new URLSearchParams({ v: '2', action, ...params }));
  const inbox = on(ws, 'message', { close: ['close'] });
  const closed = once(ws, 'close').then(([code]) => code);
  t.after(() => { if (ws.readyState !== WebSocket.CLOSED) ws.terminate(); });
  return {
    ws, closed,
    send(type, fields) { ws.send(JSON.stringify({ type, ...fields })); },
    sendRaw(obj) { ws.send(JSON.stringify(obj)); },
    async nextRaw(timeout = 2500) {
      let timer;
      try {
        const { value, done } = await Promise.race([
          inbox.next(),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Timed out waiting for raw message')), timeout);
          }),
        ]);
        assert.equal(done, false, 'socket closed before raw message');
        const raw = value[0].toString();
        return { raw, data: JSON.parse(raw) };
      } finally { clearTimeout(timer); }
    },
    async next(type, timeout = 2500) {
      let timer;
      try {
        const { value, done } = await Promise.race([
          inbox.next(),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Timed out waiting for ' + type)), timeout);
          }),
        ]);
        assert.equal(done, false, 'socket closed before ' + type);
        const data = JSON.parse(value[0]);
        if (type === 'state' && data.t === 's') {
          const decoded = decodeCompactState(data, data.i);
          assert.ok(decoded, 'invalid compact state packet on wire');
          return { type: 'state', slot: data.i, payload: decoded };
        }
        assert.equal(data.type, type, data.message || 'expected ' + type);
        if (type === 'error') assert.match(data.message, /[\u4e00-\u9fff]/);
        return data;
      } finally { clearTimeout(timer); }
    },
  };
}

async function sessions(...clients) {
  const frames = await Promise.all(clients.map(client => client.next('session')));
  for (const frame of frames) {
    assert.deepEqual(frame.members, frames[0].members);
    assert.equal(frame.phase, frames[0].phase);
    assert.equal(frame.elapsedMs, frames[0].elapsedMs);
    assert.deepEqual(frame.resetVote, frames[0].resetVote);
    assert.ok(frame.token);
    assert.ok(frame.members.every(m => !('token' in m)));
  }
  assert.equal(new Set(frames.map(f => f.token)).size, clients.length);
  return frames;
}

async function list(t) {
  const client = connect(t, 'list');
  const { rooms } = await client.next('list');
  assert.equal(await client.closed, 1000);
  return rooms;
}

async function denied(client, code = 4000) {
  await client.next('error');
  assert.equal(await client.closed, code);
}

async function startPair(t, casual = true) {
  const a = connect(t, 'create', { name: '甲', casual: casual ? '1' : '0' });
  const { roomId: room, token: hostToken } = await a.next('session');
  const b = connect(t, 'join', { room, name: '乙' });
  const [, { token }] = await sessions(a, b);
  b.send('ready', { ready: true });
  await sessions(a, b);
  a.send('start');
  const [loading] = await sessions(a, b);
  assert.equal(loading.phase, 'loading');
  b.send('loaded');
  const [waiting] = await sessions(a, b);
  assert.equal(waiting.phase, 'loading');
  assert.equal(waiting.elapsedMs, 0);
  a.send('loaded');
  const [playing] = await sessions(a, b);
  assert.equal(playing.phase, 'playing');
  assert.equal(playing.round, 1);
  return { a, b, room, token, hostToken };
}

const pose = {
  tick: 7, id: 99, position: { x: 1, y: 2, z: -1 }, velocity: { x: 0, y: 0, z: 0 },
  grounded: true, bracing: false, animState: 'idle', yaw: 1.5,
};
const chain = {
  tick: 7, partySize: 2, maxTension: 0.75,
  segments: [{ fromId: 0, toId: 1, distance: 4, effectiveLength: 4, tension: 0.75, winchingBy: 0 }],
};
const crumble = { type: 'crumble_trigger', tick: 8, platformId: 'S10' };
const checkpoint = { type: 'checkpoint_activate', checkpointId: 'cp_tundra_mid', tick: 9 };
const summitClaim = { type: 'summit_reached', checkpointId: 'summit', tick: 10 };
const fall = { ...pose, grounded: false, position: { x: 0, y: -20.01, z: 0 } };

function onPlatform(id, overrides) {
  const { x, y, z } = route.checkpoints.find(cp => cp.id === id);
  return { ...pose, position: { x, y: y + route.footOffset, z }, ...overrides };
}

async function move(sender, receiver, payload) {
  sender.send('state', { payload });
  const frame = await receiver.next('state');
  assert.deepEqual(frame.payload.position, {
    x: round3(payload.position.x),
    y: round3(payload.position.y),
    z: round3(payload.position.z),
  });
}

test('deployable route matches the current level and physics settings', async () => {
  await promisify(execFile)(process.execPath, ['generate-route.mjs', '--check'], { cwd, windowsHide: true });
});

test('legacy v1 protocol and HTTP probes', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['smoke-test.mjs', base], { cwd, windowsHide: true });
  assert.match(stdout, /ROOM_HUB_SMOKE_OK/);
});

test('private/public, host permissions, full room, kick, stable host and seat compaction', async t => {
  const a = connect(t, 'create', { name: '甲' });
  const { roomId: room } = await a.next('session');
  assert.match(room, /^[a-z0-9]{6}$/);
  assert.deepEqual(await list(t), []);
  a.send('start');
  await a.next('error');
  a.send('settings', { public: true, casual: true });
  await a.next('session');
  assert.deepEqual(await list(t), [{
    roomId: room, roomName: '甲的房间', hostName: '甲', count: 1, maxPlayers: 4,
    casual: true, mode: 'coop', region: 'cn', hasPassword: false, chaseLeadMeters: 30,
  }]);
  const b = connect(t, 'join', { room: room.toUpperCase() });
  await sessions(a, b);
  for (const type of ['kick', 'start', 'settings', 'lobby']) {
    b.send(type, { slot: 0, casual: false });
    await b.next('error');
  }
  b.send('ready', { ready: true });
  await sessions(a, b);
  a.send('settings', { casual: false });
  const [changed] = await sessions(a, b);
  assert.equal(changed.members[1].ready, false);
  a.send('start');
  await a.next('error');
  const c = connect(t, 'join', { room });
  await sessions(a, b, c);
  const d = connect(t, 'join', { room });
  await sessions(a, b, c, d);
  assert.deepEqual(await list(t), []);
  await denied(connect(t, 'join', { room }), 4004);
  a.send('leave');
  assert.equal(await a.closed, 1000);
  const [promoted] = await sessions(b, c, d);
  assert.equal(promoted.hostSlot, 1);
  const e = connect(t, 'join', { room });
  const [stable, , , joined] = await sessions(b, c, d, e);
  assert.equal(joined.slot, 0);
  assert.equal(stable.hostSlot, 1);
  b.send('kick', { slot: 2 });
  await denied(c, 4003);
  await sessions(b, d, e);
  for (const guest of [e, d]) {
    guest.send('ready', { ready: true });
    await sessions(b, d, e);
  }
  b.send('start');
  const [start, last] = await sessions(b, d, e);
  assert.deepEqual(start.members.map(m => m.slot), [0, 1, 2]);
  assert.equal(last.slot, 2);
  assert.equal(start.hostSlot, start.slot);
  assert.deepEqual(await list(t), []);
  await denied(connect(t, 'join', { room }));
  b.send('kick', { slot: 0 });
  await b.next('error');
  d.send('leave');
  const [returned] = await sessions(b, e);
  assert.equal(returned.phase, 'lobby');
  assert.equal(returned.members.find(m => m.slot === 0).ready, false);
  b.send('leave');
  await e.next('session');
  e.send('leave');
  assert.equal(await e.closed, 1000);
  await denied(connect(t, 'join', { room }));
});

test('four-player loading barrier survives reconnect, handles leave, then cleans up', async t => {
  const host = connect(t, 'create');
  const { roomId: room } = await host.next('session');
  const clients = [host];
  let token;
  while (clients.length < 4) {
    const guest = connect(t, 'join', { room });
    clients.push(guest);
    token = (await sessions(...clients)).at(-1).token;
    guest.send('ready', { ready: true });
    await sessions(...clients);
  }
  const health = await fetch(base.replace('ws:', 'http:').replace('/ws', '/healthz')).then(r => r.json());
  assert.deepEqual(health.protocols, [1, 2]);
  assert.equal(health.connections, 4);
  assert.equal(health.rooms, 1);
  host.send('start');
  await sessions(...clients);
  clients[3].send('loaded');
  await sessions(...clients);
  clients.pop().ws.terminate();
  await sessions(...clients);
  for (const client of clients) {
    client.send('loaded');
    const [waiting] = await sessions(...clients);
    assert.equal(waiting.phase, 'loading');
  }
  const restored = connect(t, 'resume', { room, token });
  clients.push(restored);
  const [paused] = await sessions(...clients);
  assert.equal(paused.members[3].loaded, false);
  restored.send('loaded');
  const [live] = await sessions(...clients);
  assert.equal(live.phase, 'playing');
  restored.send('state', { payload: pose });
  for (const c of clients.slice(0, 3)) assert.equal((await c.next('state')).payload.id, 3);
  for (let i = 0; i < clients.length - 1; i++) {
    clients[i].send('reset');
    const [voting] = await sessions(...clients);
    assert.equal(voting.resetVote.slots.length, i + 1);
  }
  restored.send('rejectReset');
  const [cancelled] = await sessions(...clients);
  assert.equal(cancelled.resetVote, null);
  host.send('reset');
  await sessions(...clients);
  while (clients.length) {
    const retiring = clients.pop();
    retiring.send('leave');
    assert.equal(await retiring.closed, 1000);
    for (const frame of await sessions(...clients)) {
      assert.equal(frame.phase, 'lobby');
      assert.equal(frame.resetVote, null);
    }
  }
  await denied(connect(t, 'join', { room }));
});

test('validated senders, chain and pull, shared checkpoints, unanimous reset and summit clock', async t => {
  const { a, b } = await startPair(t);
  a.send('state', { payload: pose });
  assert.deepEqual((await b.next('state')).payload, { ...pose, id: 0 });
  b.send('pull', { payload: {
    tick: 8, fromSlot: 0, targetSlot: 0, active: true, effectiveLength: 4.8, anchorPos: pose.position,
  } });
  assert.equal((await a.next('pull')).payload.fromSlot, 1);
  b.send('chain', { payload: chain });
  await b.next('error');
  a.send('chain', { payload: { ...chain, segments: [] } });
  await a.next('error');
  a.send('chain', { payload: chain });
  assert.deepEqual((await b.next('chain')).payload, chain);
  for (const type of ['party_resize', 'respawn']) {
    b.send('event', { payload: { type, tick: 7 } });
    await b.next('error');
  }
  b.send('event', { payload: checkpoint });
  await move(b, a, onPlatform(checkpoint.checkpointId, { grounded: false }));
  await move(b, a, onPlatform(checkpoint.checkpointId));
  assert.deepEqual(await b.next('event'), await a.next('event'));
  const [saved] = await sessions(a, b);
  assert.equal(saved.checkpointId, checkpoint.checkpointId);
  a.send('reset');
  const [pending] = await sessions(a, b);
  assert.deepEqual(pending.resetVote.slots, [0]);
  assert.ok(pending.resetVote.untilMs - pending.elapsedMs > 9900);
  a.send('reset');
  a.send('ping');
  await a.next('pong');
  b.send('reset');
  const respawn = await a.next('event');
  assert.deepEqual(respawn, await b.next('event'));
  assert.equal(respawn.payload.type, 'respawn');
  assert.equal(respawn.payload.checkpointId, saved.checkpointId);
  const [reset] = await sessions(a, b);
  assert.equal(reset.lastResetMs, respawn.payload.elapsedMs);
  assert.equal(reset.resetVote, null);
  b.send('reset');
  await sessions(a, b);
  b.send('event', { payload: summitClaim });
  await move(b, a, onPlatform('summit'));
  await move(a, b, onPlatform('summit', { grounded: false }));
  await move(b, a, pose);
  await move(a, b, onPlatform('summit'));
  await move(b, a, onPlatform('summit'));
  const summit = await b.next('event');
  assert.equal(summit.payload.type, 'summit_reached');
  assert.deepEqual(summit, await a.next('event'));
  const [done] = await sessions(a, b);
  assert.equal(done.phase, 'finished');
  assert.equal(done.resetVote, null);
  assert.equal(done.elapsedMs, summit.payload.elapsedMs);
  await sleep(20);
  b.send('ping', { ts: 20 });
  assert.equal((await b.next('pong')).elapsedMs, done.elapsedMs);
  a.send('lobby');
  const [lobby] = await sessions(a, b);
  assert.equal(lobby.elapsedMs, 0);
  assert.equal(lobby.checkpointId, 'start');
  assert.ok(lobby.members.every(m => !m.loaded));
  b.send('ready', { ready: true });
  await sessions(a, b);
  a.send('start');
  const [next] = await sessions(a, b);
  assert.equal(next.round, 2);
});

test('hardcore, replay of poses and platforms, resume after disconnect and page reload', async t => {
  const { a, b, room, token } = await startPair(t, false);
  b.send('event', { payload: checkpoint });
  await b.next('error');
  await move(b, a, onPlatform(checkpoint.checkpointId));
  b.send('state', { payload: fall });
  assert.equal((await a.next('event')).payload.checkpointId, 'start');
  await b.next('event');
  await sessions(a, b);
  b.send('state', { payload: pose });
  const previous = await a.next('state');
  b.send('event', { payload: crumble });
  const trigger = await a.next('event');
  assert.deepEqual(trigger, await b.next('event'));
  a.send('event', { payload: crumble });
  a.send('reset');
  await sessions(a, b);
  b.ws.terminate();
  const paused = await a.next('session');
  assert.equal(paused.resetVote, null);
  assert.equal(paused.members[1].online, false);
  assert.equal(paused.members[1].loaded, false);
  await denied(connect(t, 'resume', { room, token: 'expired' }));
  a.send('state', { payload: pose });
  await sleep(30);
  a.send('ping', { ts: 42 });
  assert.equal((await a.next('pong')).elapsedMs, paused.elapsedMs);
  const c = connect(t, 'resume', { room, token });
  const [, recovered] = await sessions(a, c);
  assert.equal(recovered.slot, 1);
  assert.equal(recovered.token, token);
  assert.equal(recovered.elapsedMs, paused.elapsedMs);
  assert.deepEqual(await c.next('state'), previous);
  assert.deepEqual(await c.next('event'), trigger);
  c.send('loaded');
  await sessions(a, c);
  await sleep(30);
  const d = connect(t, 'resume', { room, token });
  assert.equal(await c.closed, 4009);
  const [, replaced] = await sessions(a, d);
  assert.ok(replaced.elapsedMs > paused.elapsedMs);
  assert.equal(replaced.members[1].loaded, false);
  assert.deepEqual(await d.next('state'), previous);
  assert.deepEqual(await d.next('event'), trigger);
  d.send('loaded');
  const [live] = await sessions(a, d);
  assert.ok(live.members.every(m => m.online && m.loaded));
});

test('bounds, forward-only progress and simultaneous falls override an open vote', async t => {
  const { a, b } = await startPair(t);
  const id = 'cp_aqueduct_start';
  const { x, y, z, width } = route.checkpoints.find(cp => cp.id === id);
  await move(a, b, { ...pose, position: { x: x + width, y: y + route.footOffset, z } });
  await move(a, b, { ...pose, position: { x, y: y + 1.85, z } });
  await move(a, b, onPlatform(id));
  const cp = await a.next('event');
  assert.equal(cp.payload.checkpointId, id);
  assert.deepEqual(cp, await b.next('event'));
  await sessions(a, b);
  await move(a, b, onPlatform(checkpoint.checkpointId));
  await move(b, a, { ...fall, position: { ...fall.position, y: -20 } });
  a.send('reset');
  const [voting] = await sessions(a, b);
  assert.equal(voting.checkpointId, id);
  b.send('state', { payload: { ...fall, tick: -1 } });
  await b.next('error');
  b.send('state', { payload: fall });
  const reply = await a.next('event');
  assert.deepEqual(reply, await b.next('event'));
  assert.equal(reply.payload.type, 'respawn');
  assert.equal(reply.payload.checkpointId, id);
  const [reset] = await sessions(a, b);
  assert.equal(reset.resetVote, null);
  a.send('state', { payload: fall });
  a.send('ping');
  await a.next('pong');
});

test('expired vote clears without activity; stale summit poses cannot complete the match', async t => {
  const { a, b } = await startPair(t);
  await move(a, b, onPlatform('summit'));
  a.send('reset');
  const [pending] = await sessions(a, b);
  const expired = await Promise.all([a.next('session', 12000), b.next('session', 12000)]);
  for (const frame of expired) {
    assert.equal(frame.resetVote, null);
    assert.ok(frame.elapsedMs >= pending.resetVote.untilMs);
    assert.equal(frame.lastResetMs, -1);
  }
  await move(b, a, onPlatform('summit'));
  b.send('reset');
  const [newVote] = await sessions(a, b);
  assert.deepEqual(newVote.resetVote.slots, [1]);
  a.send('lobby');
  const [lobby] = await sessions(a, b);
  assert.equal(lobby.resetVote, null);
});

test('real 30-second grace period holds host, then returns survivors to lobby', async t => {
  const { a, b, room, hostToken } = await startPair(t);
  const start = performance.now();
  a.ws.terminate();
  const away = await b.next('session');
  assert.equal(away.hostSlot, 0);
  assert.equal(away.phase, 'playing');
  const returned = await b.next('session', 35000);
  assert.ok(performance.now() - start >= 29900);
  assert.equal(returned.phase, 'lobby');
  assert.equal(returned.members.length, 1);
  assert.equal(returned.hostSlot, 1);
  await denied(connect(t, 'resume', { room, token: hostToken }));
  b.send('leave');
  assert.equal(await b.closed, 1000);
  await denied(connect(t, 'join', { room }));
});

test('multiplayer chase mode: role assign, no-chain, individual void respawn, capture, swapAndRematch, summit & survival escape', async t => {
  const a = connect(t, 'create', {
    name: '逃影',
    mode: 'chase',
    public: '1',
    chaseLead: '30',
    chaseHeadStartMs: '0',
    chaseDurationMs: '5000',
  });
  const s0 = await a.next('session');
  assert.equal(s0.mode, 'chase');
  assert.equal(s0.runnerSlot, 0);
  assert.equal(s0.chaseLeadMeters, 30);
  assert.equal(s0.members[0].role, 'runner');

  const rooms = await list(t);
  assert.deepEqual(rooms, [{
    roomId: s0.roomId, roomName: '逃影的房间', hostName: '逃影', count: 1, maxPlayers: 4,
    casual: true, mode: 'chase', region: 'cn', hasPassword: false, chaseLeadMeters: 30,
  }]);

  const b = connect(t, 'join', { room: s0.roomId, name: '猎手甲' });
  const c = connect(t, 'join', { room: s0.roomId, name: '猎手乙' });
  await sessions(a, b);
  const [lobA] = await sessions(a, b, c);
  assert.deepEqual(lobA.members.map(m => m.role), ['runner', 'chaser', 'chaser']);

  // Non-host cannot assign role
  b.send('assignRole', { slot: 1 });
  await b.next('error');

  // Host assigns slot 1 as runner, then assigns back to slot 0
  a.send('assignRole', { slot: 1 });
  const [assigned] = await sessions(a, b, c);
  assert.equal(assigned.runnerSlot, 1);
  assert.deepEqual(assigned.members.map(m => m.role), ['chaser', 'runner', 'chaser']);

  a.send('assignRole', { slot: 0 });
  await sessions(a, b, c);

  // Ready & start chase round 1
  b.send('ready', { ready: true });
  await sessions(a, b, c);
  c.send('ready', { ready: true });
  await sessions(a, b, c);
  a.send('start');
  const [loading1] = await sessions(a, b, c);
  assert.equal(loading1.phase, 'loading');
  assert.equal(loading1.mode, 'chase');

  for (const client of [a, b, c]) {
    client.send('loaded');
    await sessions(a, b, c);
  }

  // Chain & pull packets are ignored cleanly in no-chain chase mode (no errors, no relays)
  a.send('chain', { payload: { tick: 1, partySize: 3, maxTension: 0, segments: [] } });
  b.send('pull', { payload: { tick: 1, fromSlot: 1, targetSlot: 0, active: true, effectiveLength: 4, anchorPos: pose.position } });

  // Crumble triggers still synchronize across chase players
  a.send('event', { payload: crumble });
  const crEv = await a.next('event');
  assert.deepEqual(crEv, await b.next('event'));
  assert.deepEqual(crEv, await c.next('event'));

  // Individual void fall emits chase_respawn for ONLY that slot (does NOT reset other players!)
  b.send('state', { payload: fall });
  const respA = await a.next('event');
  assert.equal(respA.payload.type, 'chase_respawn');
  assert.equal(respA.payload.targetSlot, 1);
  assert.equal(respA.payload.checkpointId, 'start');
  assert.deepEqual(respA, await b.next('event'));
  assert.deepEqual(respA, await c.next('event'));

  // Runner stands at lead position (21, 32, -9); chaser C moves far first, then closes within 1.45m -> CAUGHT!
  const runnerPose = { ...pose, position: { x: 21.0, y: 32.3, z: -9.2 } };
  a.send('state', { payload: runnerPose });
  await b.next('state');
  await c.next('state');

  const farChaserPose = { ...pose, position: { x: 0, y: 1.85, z: 0 } };
  c.send('state', { payload: farChaserPose });
  await a.next('state');
  await b.next('state');

  const closeChaserPose = { ...pose, position: { x: 21.9, y: 32.3, z: -9.2 } }; // 0.9m <= 1.45m!
  c.send('state', { payload: closeChaserPose });
  await a.next('state');
  await b.next('state');

  const caughtEvents = await Promise.all([a.next('event'), b.next('event'), c.next('event')]);
  for (const ev of caughtEvents) {
    assert.equal(ev.payload.type, 'chase_caught');
    assert.equal(ev.payload.catcherSlot, 2);
    assert.equal(ev.payload.runnerSlot, 0);
  }
  const [fin1] = await sessions(a, b, c);
  assert.equal(fin1.phase, 'finished');
  assert.equal(fin1.chaseResult.winner, 'chasers');
  assert.equal(fin1.chaseResult.reason, 'caught');
  assert.equal(fin1.chaseResult.catcherSlot, 2);

  // Non-host cannot swapAndRematch
  b.send('swapAndRematch');
  await b.next('error');

  // Host one-click swapAndRematch -> rotates runner to slot 1 directly into round 2 loading!
  a.send('swapAndRematch');
  const [rematch2] = await sessions(a, b, c);
  assert.equal(rematch2.phase, 'loading');
  assert.equal(rematch2.round, 2);
  assert.equal(rematch2.runnerSlot, 1);
  assert.equal(rematch2.chaseResult, null);
  assert.deepEqual(rematch2.members.map(m => m.role), ['chaser', 'runner', 'chaser']);

  for (const client of [a, b, c]) {
    client.send('loaded');
    await sessions(a, b, c);
  }

  // New runner (slot 1, B) reaches summit -> ESCAPED VICTORY!
  b.send('state', { payload: onPlatform('summit') });
  await a.next('state');
  await c.next('state');
  const escEvents = await Promise.all([a.next('event'), b.next('event'), c.next('event')]);
  for (const ev of escEvents) {
    assert.equal(ev.payload.type, 'chase_escaped');
    assert.equal(ev.payload.reason, 'summit');
    assert.equal(ev.payload.runnerSlot, 1);
  }
  const [fin2] = await sessions(a, b, c);
  assert.equal(fin2.phase, 'finished');
  assert.equal(fin2.chaseResult.winner, 'runner');
  assert.equal(fin2.chaseResult.reason, 'summit');

  // Round 3: swapAndRematch -> slot 2 becomes runner; test survival timeout win (1.2s)!
  a.send('lobby');
  await sessions(a, b, c);
  a.send('settings', { chaseDurationMs: 1200 });
  await sessions(a, b, c);
  b.send('ready', { ready: true });
  await sessions(a, b, c);
  c.send('ready', { ready: true });
  await sessions(a, b, c);
  a.send('start');
  await sessions(a, b, c);
  for (const client of [a, b, c]) {
    client.send('loaded');
    await sessions(a, b, c);
  }
  const survEvents = await Promise.all([a.next('event', 3000), b.next('event', 3000), c.next('event', 3000)]);
  for (const ev of survEvents) {
    assert.equal(ev.payload.type, 'chase_escaped');
    assert.equal(ev.payload.reason, 'survived');
  }
  const [fin3] = await sessions(a, b, c);
  assert.equal(fin3.phase, 'finished');
  assert.equal(fin3.chaseResult.winner, 'runner');
  assert.equal(fin3.chaseResult.reason, 'survived');

  for (const client of [c, b, a]) {
    client.send('leave');
    assert.equal(await client.closed, 1000);
    if (client === c) await sessions(a, b);
    if (client === b) await a.next('session');
  }
});

test('public lobby listing (roomName, password, HTTP /api/rooms), profanity guard, and password resume', async t => {
  // Profane nickname & room name are rejected cleanly
  await denied(connect(t, 'create', { name: '傻逼测试', public: '1' }), 4000);
  await denied(connect(t, 'create', { name: '合规玩家', roomName: 'fuck room', public: '1' }), 4000);

  // Create public password-protected coop room with custom roomName
  const host = connect(t, 'create', {
    name: '守门人',
    public: '1',
    casual: '0',
    mode: 'coop',
    roomName: '极速登顶车队',
    password: 'sky-secret-77',
  });
  const s0 = await host.next('session');
  assert.equal(s0.roomName, '极速登顶车队');
  assert.equal(s0.hasPassword, true);

  // Both WS action=list and HTTP GET /api/rooms expose identical metadata (and never leak password)
  const wsRooms = await list(t);
  assert.equal(wsRooms.length, 1);
  assert.deepEqual(wsRooms[0], {
    roomId: s0.roomId,
    roomName: '极速登顶车队',
    hostName: '守门人',
    count: 1,
    maxPlayers: 4,
    casual: false,
    mode: 'coop',
    region: 'cn',
    hasPassword: true,
    chaseLeadMeters: 30,
  });
  assert.equal('password' in wsRooms[0], false);

  const httpCoop = await fetch(`${httpBase}/api/rooms?mode=coop`).then((r) => r.json());
  assert.equal(httpCoop.region, 'cn');
  assert.deepEqual(httpCoop.rooms, wsRooms);
  const httpChase = await fetch(`${httpBase}/api/rooms?mode=chase`).then((r) => r.json());
  assert.deepEqual(httpChase.rooms, []);

  // Join without password -> 4001 password_required; wrong password -> 4001 wrong_password
  const noPw = connect(t, 'join', { room: s0.roomId, name: '闯入者' });
  const errMissing = await noPw.next('error');
  assert.equal(errMissing.code, 'password_required');
  assert.equal(await noPw.closed, 4001);

  const badPw = connect(t, 'join', { room: s0.roomId, name: '闯入者', password: 'wrong' });
  const errWrong = await badPw.next('error');
  assert.equal(errWrong.code, 'wrong_password');
  assert.equal(await badPw.closed, 4001);

  // Join with valid password succeeds
  const guest = connect(t, 'join', { room: s0.roomId, name: '攀登友', password: 'sky-secret-77' });
  const [, guestSession] = await sessions(host, guest);
  assert.equal(guestSession.slot, 1);
  assert.equal(guestSession.hasPassword, true);

  // Disconnect & resume within grace window succeeds WITHOUT needing room password again
  guest.ws.terminate();
  const afterDrop = await host.next('session');
  assert.equal(afterDrop.members[1].online, false);

  const resumed = connect(t, 'resume', { room: s0.roomId, token: guestSession.token });
  const [, back] = await sessions(host, resumed);
  assert.equal(back.slot, 1);
  assert.equal(back.members[1].online, true);

  // Host can update roomName & clear password in lobby; profane roomName rejected
  host.send('settings', { roomName: '外挂开挂房' });
  assert.equal((await host.next('error')).code, 'profanity_rejected');

  host.send('settings', { roomName: '云海冲刺房', password: '' });
  const [updated] = await sessions(host, resumed);
  assert.equal(updated.roomName, '云海冲刺房');
  assert.equal(updated.hasPassword, false);

  resumed.send('leave');
  await host.next('session');
  host.send('leave');
  assert.equal(await host.closed, 1000);
});

test('quickmatch: auto-creates when empty, skips password/full/mismatched rooms, joins best open room', async t => {
  // 1. Empty server -> quickmatch auto-creates a public chase room as host
  const q1 = connect(t, 'quickmatch', { name: '快匹一', mode: 'chase', chaseLead: '40' });
  const s1 = await q1.next('session');
  assert.equal(s1.hostSlot, 0);
  assert.equal(s1.public, true);
  assert.equal(s1.mode, 'chase');
  assert.equal(s1.chaseLeadMeters, 40);
  assert.equal(s1.hasPassword, false);

  // 2. Another chase quickmatch auto-joins q1's open room
  const q2 = connect(t, 'quickmatch', { name: '快匹二', mode: 'chase' });
  const [joined1, joined2] = await sessions(q1, q2);
  assert.equal(joined2.roomId, s1.roomId);
  assert.equal(joined1.members.length, 2);

  // 3. Create a password-protected coop room and a full coop room; quickmatch(mode=coop) must skip both and auto-create
  const lockedCoop = connect(t, 'create', { name: '密码房主', public: '1', mode: 'coop', password: '123' });
  const lockedSession = await lockedCoop.next('session');

  const fullHost = connect(t, 'create', { name: '满员房主', public: '1', mode: 'coop' });
  const fullSession = await fullHost.next('session');
  const fullGuests = [];
  for (let i = 0; i < 3; i++) {
    const g = connect(t, 'join', { room: fullSession.roomId, name: `队员${i}` });
    fullGuests.push(g);
    await sessions(fullHost, ...fullGuests);
  }

  const qCoop = connect(t, 'quickmatch', { name: '自由旅人', mode: 'coop' });
  const sCoop = await qCoop.next('session');
  assert.notEqual(sCoop.roomId, s1.roomId);
  assert.notEqual(sCoop.roomId, lockedSession.roomId);
  assert.notEqual(sCoop.roomId, fullSession.roomId);
  assert.equal(sCoop.mode, 'coop');
  assert.equal(sCoop.public, true);
  assert.equal(sCoop.hostSlot, 0);

  // 4. mode=any prefers the higher-occupancy open room (s1 has 2 players vs sCoop has 1)
  const qAny = connect(t, 'quickmatch', { name: '随缘行者', mode: 'any' });
  const [, , joinedAny] = await sessions(q1, q2, qAny);
  assert.equal(joinedAny.roomId, s1.roomId);
  assert.equal(joinedAny.members.length, 3);

  // Cleanup all rooms
  for (const c of [qAny, q2, q1, lockedCoop, qCoop, ...fullGuests, fullHost]) {
    c.send('leave');
    await c.closed;
  }
});

test('open auth, guest upgrade, token rotation, password reset, profile, leaderboards, friends, moderation & permanent account deletion', async () => {
  async function api(path, { method = 'GET', body, token } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${httpBase}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    return { status: res.status, data };
  }

  // 1. Pre-seeded global store reviewer account & sample leaderboard exist automatically on init
  // Also verify Web, Steam (app://skychain), and Android Capacitor origins pass CORS cleanly
  for (const origin of [
    'https://play.wzdong.xyz',
    'app://skychain',
    'https://app.skychain.local',
    'http://app.skychain.local',
    'capacitor://localhost',
  ]) {
    const corsRes = await fetch(`${httpBase}/api/rooms`, { headers: { Origin: origin } });
    assert.equal(corsRes.status, 200);
    assert.equal(corsRes.headers.get('access-control-allow-origin'), origin);
  }

  const initLb = await api('/api/leaderboard?board=summit&scope=global');
  assert.equal(initLb.status, 200);
  assert.ok(initLb.data.entries.some((e) => e.nickname === 'SkyReviewer'));
  const wrongReviewerLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'reviewer@wzdong.xyz', password: 'wrong-password-123' },
  });
  assert.equal(wrongReviewerLogin.status, 401);

  // 2. Register: rejects profanity, rejects short password, succeeds on valid input, rejects duplicates
  const badNick = await api('/api/auth/register', {
    method: 'POST',
    body: { email: 'bad@example.com', password: 'Password123!', nickname: 'fuckuser' },
  });
  assert.equal(badNick.status, 400);

  const reg1 = await api('/api/auth/register', {
    method: 'POST',
    body: { email: 'alice@example.com', password: 'Password123!', nickname: '云巅爱丽丝' },
  });
  assert.equal(reg1.status, 201);
  assert.ok(reg1.data.accessToken);
  assert.ok(reg1.data.refreshToken);
  assert.equal(reg1.data.user.is_guest, false);
  assert.equal(reg1.data.user.nickname, '云巅爱丽丝');
  assert.match(reg1.data.user.friend_code, /^SKY[A-Z0-9]{6}$/);

  const dupEmail = await api('/api/auth/register', {
    method: 'POST',
    body: { email: 'ALICE@example.com', password: 'Password123!', nickname: '另一个人' },
  });
  assert.equal(dupEmail.status, 409);
  assert.equal(dupEmail.data.error, 'email_taken');

  const dupNick = await api('/api/auth/register', {
    method: 'POST',
    body: { email: 'alice2@example.com', password: 'Password123!', nickname: '云巅爱丽丝' },
  });
  assert.equal(dupNick.status, 409);
  assert.equal(dupNick.data.error, 'nickname_taken');

  // 3. Refresh token rotation: succeeds once, replaying old refresh token returns 401
  const oldRefresh = reg1.data.refreshToken;
  const refreshed = await api('/api/auth/refresh', {
    method: 'POST',
    body: { refreshToken: oldRefresh },
  });
  assert.equal(refreshed.status, 200);
  assert.notEqual(refreshed.data.refreshToken, oldRefresh);

  const replayOld = await api('/api/auth/refresh', {
    method: 'POST',
    body: { refreshToken: oldRefresh },
  });
  assert.equal(replayOld.status, 401);

  // 4. Forgot password + Reset password flow
  const forgot = await api('/api/auth/forgot-password', {
    method: 'POST',
    body: { email: 'alice@example.com', friendCode: reg1.data.user.friend_code },
  });
  assert.equal(forgot.status, 200);
  assert.ok(forgot.data.resetCode);

  const reset = await api('/api/auth/reset-password', {
    method: 'POST',
    body: { email: 'alice@example.com', resetCode: forgot.data.resetCode, newPassword: 'NewPassword456!' },
  });
  assert.equal(reset.status, 200);

  const oldPwLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'alice@example.com', password: 'Password123!' },
  });
  assert.equal(oldPwLogin.status, 401);

  const newPwLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'alice@example.com', password: 'NewPassword456!' },
  });
  assert.equal(newPwLogin.status, 200);
  const aliceToken = newPwLogin.data.accessToken;

  // 5. Guest instant trial -> record runs -> upgrade guest to email/password preserving ALL stats & user_id!
  const guest = await api('/api/auth/guest', { method: 'POST', body: { nickname: '试玩旅人' } });
  assert.equal(guest.status, 201);
  assert.equal(guest.data.user.is_guest, true);
  const guestId = guest.data.user.id;
  const guestFriendCode = guest.data.user.friend_code;

  const gRun1 = await api('/api/runs', {
    method: 'POST',
    token: guest.data.accessToken,
    body: { mode: 'solo', altitude: 148.5, summit_sec: 155.2 },
  });
  assert.equal(gRun1.status, 201);
  assert.equal(gRun1.data.user.best_summit_sec, 155.2);
  assert.ok(gRun1.data.user.achievements.includes('first_summit'));

  const gRun2 = await api('/api/runs', {
    method: 'POST',
    token: guest.data.accessToken,
    body: { mode: 'endless', altitude: 288.4 },
  });
  assert.equal(gRun2.status, 201);
  assert.equal(gRun2.data.user.best_endless_altitude, 288.4);

  const gRun3 = await api('/api/runs', {
    method: 'POST',
    token: guest.data.accessToken,
    body: { mode: 'online_chase', altitude: 120, won: true, role: 'runner' },
  });
  assert.equal(gRun3.status, 201);
  assert.equal(gRun3.data.user.online_chase_wins, 1);

  const upgraded = await api('/api/auth/upgrade', {
    method: 'POST',
    token: guest.data.accessToken,
    body: { email: 'bob@example.com', password: 'BobPassword99!', nickname: '鲍勃攀登王' },
  });
  assert.equal(upgraded.status, 200);
  assert.equal(upgraded.data.user.id, guestId);
  assert.equal(upgraded.data.user.friend_code, guestFriendCode);
  assert.equal(upgraded.data.user.is_guest, false);
  assert.equal(upgraded.data.user.best_summit_sec, 155.2);
  assert.equal(upgraded.data.user.best_endless_altitude, 288.4);
  assert.equal(upgraded.data.user.online_chase_wins, 1);
  const bobToken = upgraded.data.accessToken;

  // 6. Profile customization (avatar_id + cape_color)
  const patched = await api('/api/profile', {
    method: 'PATCH',
    token: bobToken,
    body: { avatar_id: 'adventurer_jade', cape_color: '#2eb886' },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.user.avatar_id, 'adventurer_jade');
  assert.equal(patched.data.user.cape_color, '#2eb886');

  // 7. Leaderboards (summit / endless / chase) & Friends scope
  await api('/api/runs', {
    method: 'POST',
    token: aliceToken,
    body: { mode: 'coop', altitude: 148.5, summit_sec: 168.0 },
  });
  const summitLb = await api('/api/leaderboard?board=summit&scope=global', { token: bobToken });
  assert.equal(summitLb.status, 200);
  assert.equal(summitLb.data.entries[0].nickname, '鲍勃攀登王');
  assert.equal(summitLb.data.myRank, 1);

  const endlessLb = await api('/api/leaderboard?board=endless&scope=global', { token: bobToken });
  assert.equal(endlessLb.data.entries[0].nickname, '鲍勃攀登王');

  const addFr = await api('/api/friends', {
    method: 'POST',
    token: aliceToken,
    body: { friendCode: guestFriendCode },
  });
  assert.equal(addFr.status, 201);
  assert.equal(addFr.data.friend.user_id, guestId);

  const friendsLb = await api('/api/leaderboard?board=summit&scope=friends', { token: aliceToken });
  assert.equal(friendsLb.status, 200);
  assert.deepEqual(
    friendsLb.data.entries.map((e) => e.nickname),
    ['鲍勃攀登王', '云巅爱丽丝']
  );

  // 8. Moderation: blocklist hides blocked player from leaderboard + 1-click report persists
  const blk = await api('/api/moderation/blocks', {
    method: 'POST',
    token: aliceToken,
    body: { userId: guestId, nickname: '鲍勃攀登王', reason: 'test_block' },
  });
  assert.equal(blk.status, 201);

  const afterBlockLb = await api('/api/leaderboard?board=summit&scope=global', { token: aliceToken });
  assert.equal(afterBlockLb.data.entries.some((e) => e.user_id === guestId), false);

  const unblk = await api(`/api/moderation/blocks/${encodeURIComponent(guestId)}`, {
    method: 'DELETE',
    token: aliceToken,
  });
  assert.equal(unblk.status, 200);

  const report = await api('/api/moderation/reports', {
    method: 'POST',
    token: aliceToken,
    body: { targetUserId: guestId, targetNickname: '鲍勃攀登王', category: 'harassment', details: 'test report' },
  });
  assert.equal(report.status, 201);
  assert.ok(report.data.reportId);

  // 9. Logout revokes refresh token
  const logout = await api('/api/auth/logout', {
    method: 'POST',
    body: { refreshToken: newPwLogin.data.refreshToken },
  });
  assert.equal(logout.status, 200);
  const afterLogoutRefresh = await api('/api/auth/refresh', {
    method: 'POST',
    body: { refreshToken: newPwLogin.data.refreshToken },
  });
  assert.equal(afterLogoutRefresh.status, 401);

  // 10. Permanent account deletion (Google Play & Steam compliance): requires confirm + password
  const badConfirm = await api('/api/account', {
    method: 'DELETE',
    token: bobToken,
    body: { confirmText: 'NOPE', password: 'BobPassword99!' },
  });
  assert.equal(badConfirm.status, 400);

  const badDeletePw = await api('/api/account', {
    method: 'DELETE',
    token: bobToken,
    body: { confirmText: 'DELETE', password: 'WrongPassword!' },
  });
  assert.equal(badDeletePw.status, 403);

  const deleted = await api('/api/account', {
    method: 'DELETE',
    token: bobToken,
    body: { confirmText: 'DELETE', password: 'BobPassword99!' },
  });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.data.deleted, true);

  // Deleted user cannot fetch profile, login, refresh, or appear in leaderboard
  assert.equal((await api('/api/profile', { token: bobToken })).status, 401);
  assert.equal(
    (await api('/api/auth/login', { method: 'POST', body: { email: 'bob@example.com', password: 'BobPassword99!' } }))
      .status,
    401
  );
  const postDeleteLb = await api('/api/leaderboard?board=summit&scope=global');
  assert.equal(postDeleteLb.data.entries.some((e) => e.user_id === guestId), false);
});

test('discord activities: join_or_create auto-room, mode toggle, in_progress/room_full, /.proxy stripping, /api/discord/token & *.discordsays.com CORS/WS', async (t) => {
  function connectCustom(wsUrl, options = {}) {
    const ws = new WebSocket(wsUrl, options);
    const inbox = on(ws, 'message', { close: ['close'] });
    const closed = once(ws, 'close').then(([code]) => code);
    t.after(() => { if (ws.readyState !== WebSocket.CLOSED) ws.terminate(); });
    return {
      ws,
      closed,
      send(type, fields) { ws.send(JSON.stringify({ type, ...fields })); },
      async next(type, timeout = 2500) {
        let timer;
        try {
          const { value, done } = await Promise.race([
            inbox.next(),
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error('Timed out waiting for ' + type)), timeout);
            }),
          ]);
          assert.equal(done, false, 'socket closed before ' + type);
          const data = JSON.parse(value[0]);
          assert.equal(data.type, type, data.message || 'expected ' + type);
          return data;
        } finally {
          clearTimeout(timer);
        }
      },
    };
  }

  // 1. CORS & WebSocket origin allowance for https://*.discordsays.com (and rejection of spoofed origins)
  const discordOrigin = 'https://123456.discordsays.com';
  const preflight = await fetch(`${httpBase}/api/discord/token`, {
    method: 'OPTIONS',
    headers: { Origin: discordOrigin },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), discordOrigin);

  const discordRoomsCors = await fetch(`${httpBase}/api/rooms`, {
    headers: { Origin: discordOrigin },
  });
  assert.equal(discordRoomsCors.status, 200);
  assert.equal(discordRoomsCors.headers.get('access-control-allow-origin'), discordOrigin);

  for (const badOrigin of [
    'https://evildiscordsays.com',
    'http://123456.discordsays.com',
    'https://123456.discordsays.com.evil.com',
  ]) {
    const forbiddenHttp = await fetch(`${httpBase}/api/rooms`, {
      headers: { Origin: badOrigin },
    });
    assert.equal(forbiddenHttp.status, 403);

    const wsReject = await new Promise((resolve) => {
      const ws = new WebSocket(`${base}?v=2&action=list`, { headers: { Origin: badOrigin } });
      ws.once('unexpected-response', (_req, res) => resolve(res.statusCode));
      ws.once('open', () => {
        ws.terminate();
        resolve(101);
      });
      ws.once('error', () => resolve(-1));
    });
    assert.equal(wsReject, 403);
  }

  // 2. POST /api/discord/token: graceful unconfigured fallback + /.proxy prefix + strict body validation
  for (const tokenPath of ['/api/discord/token', '/.proxy/api/discord/token']) {
    const okRes = await fetch(`${httpBase}${tokenPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: discordOrigin },
      body: JSON.stringify({ code: 'test-oauth-code-123' }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('access-control-allow-origin'), discordOrigin);
    const okData = await okRes.json();
    assert.equal(okData.configured, false);
    assert.equal(okData.fallback, true);
    assert.match(okData.message, /not configured/i);
  }

  const badJsonRes = await fetch(`${httpBase}/api/discord/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{not-valid-json',
  });
  assert.equal(badJsonRes.status, 400);
  assert.equal((await badJsonRes.json()).error, 'invalid_json');

  const arrayBodyRes = await fetch(`${httpBase}/api/discord/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '[]',
  });
  assert.equal(arrayBodyRes.status, 400);
  assert.equal((await arrayBodyRes.json()).error, 'invalid_body');

  for (const invalidPayload of [{}, { code: '' }, { code: '   ' }, { code: 12345 }]) {
    const badCodeRes = await fetch(`${httpBase}/api/discord/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(invalidPayload),
    });
    assert.equal(badCodeRes.status, 400);
    assert.equal((await badCodeRes.json()).error, 'invalid_code');
  }

  const getTokenRes = await fetch(`${httpBase}/api/discord/token`, { method: 'GET' });
  assert.equal(getTokenRes.status, 405);

  // 3. action=join_or_create: first player creates exact roomId as host; second joins exact same room; /.proxy/ws & discordsays origin work
  const voiceRoomId = 'cd1a2b3c4d5e';
  const proxyWsBase = base.replace('/ws', '/.proxy/ws');

  const p1 = connectCustom(
    `${proxyWsBase}?${new URLSearchParams({
      v: '2',
      action: 'join_or_create',
      room: voiceRoomId,
      name: '语音房主',
      mode: 'coop',
      casual: '1',
      public: '0',
    })}`,
    { headers: { Origin: discordOrigin } }
  );
  const s1 = await p1.next('session');
  assert.equal(s1.roomId, voiceRoomId);
  assert.equal(s1.slot, 0);
  assert.equal(s1.hostSlot, 0);
  assert.equal(s1.mode, 'coop');
  assert.equal(s1.public, false);
  assert.equal(s1.casual, true);
  assert.equal(s1.members.length, 1);

  const p2 = connectCustom(
    `${base}?${new URLSearchParams({
      v: '2',
      action: 'join_or_create',
      room: voiceRoomId.toUpperCase(),
      name: '语音频道队员',
      mode: 'coop',
      casual: '1',
      public: '0',
    })}`,
    { headers: { Origin: discordOrigin } }
  );
  const [afterJoin1, afterJoin2] = await sessions(p1, p2);
  assert.equal(afterJoin2.roomId, voiceRoomId);
  assert.equal(afterJoin2.slot, 1);
  assert.equal(afterJoin1.members.length, 2);

  // Host can toggle mode coop <-> chase inside the Discord auto-room lobby
  p1.send('settings', { mode: 'chase' });
  const [chaseLobby] = await sessions(p1, p2);
  assert.equal(chaseLobby.mode, 'chase');
  assert.deepEqual(chaseLobby.members.map((m) => m.role), ['runner', 'chaser']);

  p1.send('settings', { mode: 'coop' });
  const [coopLobby] = await sessions(p1, p2);
  assert.equal(coopLobby.mode, 'coop');
  assert.deepEqual(coopLobby.members.map((m) => m.role), ['coop', 'coop']);

  // Fill to 4 players -> 5th join_or_create receives structured room_full (4004)
  const p3 = connect(t, 'join_or_create', { room: voiceRoomId, name: '队员三' });
  await sessions(p1, p2, p3);
  const p4 = connect(t, 'join_or_create', { room: voiceRoomId, name: '队员四' });
  await sessions(p1, p2, p3, p4);

  const p5 = connect(t, 'join_or_create', { room: voiceRoomId, name: '第五人' });
  const fullErr = await p5.next('error');
  assert.equal(fullErr.code, 'room_full');
  assert.equal(await p5.closed, 4004);

  // Leave p3 & p4, start match -> late join_or_create receives structured in_progress (4000)
  p4.send('leave');
  assert.equal(await p4.closed, 1000);
  await sessions(p1, p2, p3);
  p3.send('leave');
  assert.equal(await p3.closed, 1000);
  await sessions(p1, p2);

  p2.send('ready', { ready: true });
  await sessions(p1, p2);
  p1.send('start');
  const [started] = await sessions(p1, p2);
  assert.equal(started.phase, 'loading');

  const late = connect(t, 'join_or_create', { room: voiceRoomId, name: '迟到玩家' });
  const inProgressErr = await late.next('error');
  assert.equal(inProgressErr.code, 'in_progress');
  assert.equal(await late.closed, 4000);

  // Invalid roomId rejected cleanly
  const badRoom = connect(t, 'join_or_create', { room: 'bad room!', name: '旅人' });
  const badRoomErr = await badRoom.next('error');
  assert.equal(badRoomErr.code, 'invalid_room');
  assert.equal(await badRoom.closed, 4000);

  // Cleanup
  p2.send('leave');
  assert.equal(await p2.closed, 1000);
  await p1.next('session');
  p1.send('leave');
  assert.equal(await p1.closed, 1000);
});

async function probeWsOrigin(wsUrl, origin) {
  return await new Promise((resolve) => {
    const headers = origin !== undefined ? { Origin: origin } : {};
    const ws = new WebSocket(`${wsUrl}?v=2&action=list`, { headers });
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      ws.terminate();
      done({ ok: false, status: -2 });
    }, 3000);
    ws.once('unexpected-response', (_req, res) => {
      done({ ok: false, status: res.statusCode ?? -1 });
    });
    ws.once('message', (data) => {
      const parsed = JSON.parse(data.toString());
      ws.close();
      done({ ok: parsed.type === 'list', status: 101 });
    });
    ws.once('error', () => done({ ok: false, status: -1 }));
  });
}

test('multi-platform built-in origins succeed on /healthz CORS & /ws upgrade while spoofed lookalikes get 403', async () => {
  // Default /healthz without Origin: region=cn, node omitted, ACAO=* and Vary=Origin
  const plainHealth = await fetch(`${httpBase}/healthz`);
  assert.equal(plainHealth.status, 200);
  assert.equal(plainHealth.headers.get('access-control-allow-origin'), '*');
  assert.match(plainHealth.headers.get('vary') || '', /Origin/i);
  assert.equal(
    plainHealth.headers.get('access-control-allow-methods'),
    'GET, POST, PATCH, PUT, DELETE, HEAD, OPTIONS'
  );
  assert.equal(
    plainHealth.headers.get('access-control-allow-headers'),
    'Content-Type, Authorization'
  );
  const plainData = await plainHealth.json();
  assert.equal(plainData.ok, true);
  assert.equal(plainData.region, 'cn');
  assert.equal('node' in plainData, false);

  const allowedPlatformOrigins = [
    // Official web
    'https://play.wzdong.xyz',
    // Steam & Android native
    'app://skychain',
    'https://app.skychain.local',
    'http://app.skychain.local',
    'capacitor://localhost',
    'https://localhost',
    // itch.io
    'https://html-classic.itch.zone',
    'https://v6.sub.itch.zone',
    'https://skychain.itch.io',
    'https://v6p9d9t4.ssl.hwcdn.net',
    // CrazyGames
    'https://games.crazygames.com',
    'https://play.1001juegos.com',
    // Discord Activities
    'https://123456.discordsays.com',
    // TapTap CN H5 containers
    'https://h5.taptap.cn',
    'https://web.taptap.com',
    'https://play.taptap.io',
    'https://cdn.tapimg.com',
    'https://static.taptapdada.com',
    'https://game.xindong.com',
    // Local loopback
    'http://localhost:5173',
    'http://127.0.0.1:4173',
    'http://[::1]:5173',
  ];

  for (const origin of allowedPlatformOrigins) {
    const healthRes = await fetch(`${httpBase}/healthz`, { headers: { Origin: origin } });
    assert.equal(healthRes.status, 200, `Expected /healthz 200 for ${origin}`);
    assert.equal(healthRes.headers.get('access-control-allow-origin'), origin);
    assert.match(healthRes.headers.get('vary') || '', /Origin/i);
    assert.equal(
      healthRes.headers.get('access-control-allow-methods'),
      'GET, POST, PATCH, PUT, DELETE, HEAD, OPTIONS'
    );
    assert.equal(
      healthRes.headers.get('access-control-allow-headers'),
      'Content-Type, Authorization'
    );

    const optRes = await fetch(`${httpBase}/healthz`, {
      method: 'OPTIONS',
      headers: { Origin: origin },
    });
    assert.equal(optRes.status, 204, `Expected OPTIONS /healthz 204 for ${origin}`);
    assert.equal(optRes.headers.get('access-control-allow-origin'), origin);

    const wsRes = await probeWsOrigin(base, origin);
    assert.equal(wsRes.ok, true, `Expected WS /ws upgrade success for ${origin}, got status=${wsRes.status}`);
  }

  const spoofedOrigins = [
    'https://itch.zone.evil.com',
    'https://evil-itch.zone.attacker.com',
    'https://evilitch.zone',
    'https://itch.zone',
    'http://foo.itch.zone',
    'https://foo.itchXzone',
    'https://taptap.cn.attacker.org',
    'http://games.crazygames.com',
    'https://evil.example.com',
    'https://play.wzdong.xyz.evil.com',
    'http://play.wzdong.xyz',
    'https://localhost.evil.com',
    'https://-bad.itch.zone',
    'https://foo..itch.zone',
    'null',
  ];

  for (const badOrigin of spoofedOrigins) {
    for (const path of ['/healthz', '/api/rooms', '/ws']) {
      const res = await fetch(`${httpBase}${path}`, { headers: { Origin: badOrigin } });
      assert.equal(res.status, 403, `Expected HTTP 403 on ${path} for spoofed origin ${badOrigin}`);
      assert.equal(res.headers.get('access-control-allow-origin'), null);
      assert.match(res.headers.get('vary') || '', /Origin/i);
    }

    const optRes = await fetch(`${httpBase}/healthz`, {
      method: 'OPTIONS',
      headers: { Origin: badOrigin },
    });
    assert.equal(optRes.status, 403, `Expected OPTIONS 403 for spoofed origin ${badOrigin}`);
    assert.equal(optRes.headers.get('access-control-allow-origin'), null);

    const wsRes = await probeWsOrigin(base, badOrigin);
    assert.equal(wsRes.ok, false, `Expected WS rejection for spoofed origin ${badOrigin}`);
    assert.equal(wsRes.status, 403, `Expected WS HTTP 403 for spoofed origin ${badOrigin}`);
  }
});

test('custom ALLOWED_ORIGINS env (exact + safe wildcards, unsafe wildcards ignored) and HUB_REGION/HUB_NODE /healthz fields', async (t) => {
  const customServer = spawn(process.execPath, ['server.mjs'], {
    cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      TLS_CERT: '',
      TLS_KEY: '',
      ACCOUNT_STORE_PATH: ':memory:',
      HUB_REGION: 'cn-north',
      HUB_NODE: 'aliyun-beijing',
      ALLOWED_ORIGINS: [
        'https://partner.example.org/',
        'https://*.custom-arcade.example',
        'https://*.staging.example.net:8443',
        // Unsafe wildcard patterns that MUST be ignored
        '*',
        'https://*',
        'https://*.com',
        'https://*evil.org',
      ].join(', '),
    },
  });
  t.after(async () => {
    if (customServer.exitCode === null) {
      const stopped = once(customServer, 'exit');
      customServer.kill();
      await stopped;
    }
  });

  const [line] = await once(customServer.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  const customPort = line.toString().match(/127\.0\.0\.1:(\d+)/)?.[1];
  assert.ok(customPort);
  const customHttp = `http://127.0.0.1:${customPort}`;
  const customWs = `ws://127.0.0.1:${customPort}/ws`;

  // Verify HUB_REGION & HUB_NODE in /healthz and /api/rooms
  const healthRes = await fetch(`${customHttp}/healthz`);
  assert.equal(healthRes.status, 200);
  const healthData = await healthRes.json();
  assert.equal(healthData.ok, true);
  assert.equal(healthData.service, 'sky-room-hub');
  assert.equal(healthData.region, 'cn-north');
  assert.equal(healthData.node, 'aliyun-beijing');
  assert.deepEqual(healthData.protocols, [1, 2]);

  const roomsRes = await fetch(`${customHttp}/api/rooms`);
  assert.equal(roomsRes.status, 200);
  assert.equal((await roomsRes.json()).region, 'cn-north');

  // Custom exact + custom wildcards + built-in defaults all succeed on /healthz and /ws
  for (const okOrigin of [
    'https://partner.example.org',
    'https://play.custom-arcade.example',
    'https://v2.eu.custom-arcade.example',
    'https://qa.staging.example.net:8443',
    'https://play.wzdong.xyz',
    'https://html-classic.itch.zone',
    'https://h5.taptap.cn',
  ]) {
    const res = await fetch(`${customHttp}/healthz`, { headers: { Origin: okOrigin } });
    assert.equal(res.status, 200, `Expected /healthz 200 for ${okOrigin}`);
    assert.equal(res.headers.get('access-control-allow-origin'), okOrigin);
    const wsRes = await probeWsOrigin(customWs, okOrigin);
    assert.equal(wsRes.ok, true, `Expected WS upgrade success for ${okOrigin}`);
  }

  // Spoofed variants & targets of ignored unsafe wildcards are strictly 403
  for (const badOrigin of [
    'https://custom-arcade.example.evil.com',
    'https://evil-custom-arcade.example',
    'http://play.custom-arcade.example',
    'https://qa.staging.example.net',
    'https://evil.com',
    'https://anything.com',
    'https://xevil.org',
  ]) {
    const res = await fetch(`${customHttp}/healthz`, { headers: { Origin: badOrigin } });
    assert.equal(res.status, 403, `Expected /healthz 403 for ${badOrigin}`);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    const wsRes = await probeWsOrigin(customWs, badOrigin);
    assert.equal(wsRes.ok, false, `Expected WS reject for ${badOrigin}`);
    assert.equal(wsRes.status, 403, `Expected WS 403 for ${badOrigin}`);
  }
});

test('compact state wire protocol: >= 40% smaller, encode/broadcast/decode parity, and legacy compatibility', async (t) => {
  const { a, b } = await startPair(t);

  const samplePose = {
    id: 1,
    tick: 4820,
    position: { x: 12.3456, y: 64.7891, z: -8.1234 },
    velocity: { x: 3.456, y: 7.891, z: -1.234 },
    yaw: 1.5708,
    grounded: false,
    bracing: false,
    animState: 'jump_ascend',
  };

  // 1. Verify compact wire packet is >= 40% smaller than legacy wire packet
  const legacyWire = JSON.stringify({ type: 'state', slot: 1, payload: samplePose });
  const compactWire = JSON.stringify(encodeCompactState(samplePose, 1));
  const legacyBytes = Buffer.byteLength(legacyWire, 'utf8');
  const compactBytes = Buffer.byteLength(compactWire, 'utf8');
  const savedPct = ((legacyBytes - compactBytes) / legacyBytes) * 100;
  assert.ok(savedPct >= 40, `Expected >=40% size reduction, got ${savedPct.toFixed(1)}% (${legacyBytes} -> ${compactBytes})`);
  assert.ok(compactBytes <= 100, `Expected compact packet <= 100 bytes, got ${compactBytes}`);

  // 2. Compact uplink -> server authoritative slot stamp & single-serialize broadcast -> compact downlink parity
  const spoofedCompact = { ...encodeCompactState(samplePose), i: 99 };
  a.sendRaw(spoofedCompact);
  const { raw: wireFromA, data: compactFromA } = await b.nextRaw();
  assert.equal(compactFromA.t, 's');
  assert.equal(compactFromA.i, 0, 'server must overwrite client slot authoritatively');
  assert.equal(compactFromA.k, samplePose.tick);
  assert.deepEqual(compactFromA.p, [12.346, 64.789, -8.123]);
  assert.deepEqual(compactFromA.v, [3.46, 7.89, -1.23]);
  assert.equal(compactFromA.y, 1.571);
  assert.equal(compactFromA.f, 0);
  assert.equal(compactFromA.a, VALID_ANIMS.indexOf('jump_ascend'));
  assert.equal('type' in compactFromA, false);
  assert.equal('payload' in compactFromA, false);
  assert.ok(Buffer.byteLength(wireFromA, 'utf8') <= 100);

  const decodedFromA = decodeCompactState(compactFromA, compactFromA.i);
  assert.deepEqual(decodedFromA, {
    id: 0,
    tick: 4820,
    position: { x: 12.346, y: 64.789, z: -8.123 },
    velocity: { x: 3.46, y: 7.89, z: -1.23 },
    yaw: 1.571,
    grounded: false,
    bracing: false,
    animState: 'jump_ascend',
  });

  // 3. Round-trip every canonical animation index (0..12) and all 4 flag bitmasks (0..3)
  for (let idx = 0; idx < VALID_ANIMS.length; idx++) {
    const flags = idx % 4;
    const snap = {
      ...samplePose,
      tick: 5000 + idx,
      grounded: (flags & 1) !== 0,
      bracing: (flags & 2) !== 0,
      animState: VALID_ANIMS[idx],
    };
    a.sendRaw(encodeCompactState(snap));
    const { data } = await b.nextRaw();
    assert.equal(data.t, 's');
    assert.equal(data.a, idx);
    assert.equal(data.f, flags);
    const dec = decodeCompactState(data, data.i);
    assert.equal(dec.animState, VALID_ANIMS[idx]);
    assert.equal(dec.grounded, snap.grounded);
    assert.equal(dec.bracing, snap.bracing);
  }

  // 4. Legacy { type: 'state', payload } backward compatibility -> accepted & broadcast compactly
  const legacyPose = {
    tick: 6001,
    id: 99,
    position: { x: -4.2546, y: 18.5004, z: 3.1112 },
    velocity: { x: -1.234, y: 0.567, z: 2.345 },
    yaw: -0.7854,
    grounded: true,
    bracing: true,
    animState: 'brace',
  };
  b.send('state', { payload: legacyPose });
  const { raw: wireFromLegacy, data: compactFromLegacy } = await a.nextRaw();
  assert.equal(compactFromLegacy.t, 's');
  assert.equal(compactFromLegacy.i, 1);
  assert.equal(compactFromLegacy.k, 6001);
  assert.deepEqual(compactFromLegacy.p, [round3(legacyPose.position.x), round3(legacyPose.position.y), round3(legacyPose.position.z)]);
  assert.deepEqual(compactFromLegacy.v, [round2(legacyPose.velocity.x), round2(legacyPose.velocity.y), round2(legacyPose.velocity.z)]);
  assert.equal(compactFromLegacy.y, round3(legacyPose.yaw));
  assert.equal(compactFromLegacy.f, 3);
  assert.equal(compactFromLegacy.a, VALID_ANIMS.indexOf('brace'));
  assert.ok(Buffer.byteLength(wireFromLegacy, 'utf8') < Buffer.byteLength(JSON.stringify({ type: 'state', slot: 1, payload: legacyPose }), 'utf8') * 0.6);

  // 5. Malformed compact packets are rejected cleanly with invalid_message error
  for (const bad of [
    { t: 's', k: -1, p: [0, 0, 0], v: [0, 0, 0], y: 0, f: 0, a: 0 },
    { t: 's', k: 1, p: [0, 0], v: [0, 0, 0], y: 0, f: 0, a: 0 },
    { t: 's', k: 1, p: [0, 0, 0], v: [0, 0, 0], y: 0, f: 4, a: 0 },
    { t: 's', k: 1, p: [0, 0, 0], v: [0, 0, 0], y: 0, f: 0, a: 99 },
  ]) {
    a.sendRaw(bad);
    const err = await a.next('error');
    assert.equal(err.code, 'invalid_message');
  }

  b.send('leave');
  await a.next('session');
  a.send('leave');
  assert.equal(await a.closed, 1000);
});

test('chase capture lag compensation: accepts high-speed close lag capture <= 1.90m, rejects > 2.0m & stationary > 1.45m', async (t) => {
  // Pure unit checks for computeChaseEffectiveCaptureDist
  const rPos = { x: 21.0, y: 32.3, z: -9.2 };
  const zeroVel = { x: 0, y: 0, z: 0 };

  // Stationary + same timestamp -> stays strictly at 1.45m base
  const effStationary = computeChaseEffectiveCaptureDist(
    rPos, zeroVel, 1000,
    { x: 19.45, y: 32.3, z: -9.2 }, zeroVel, 1000,
    1.55
  );
  assert.equal(effStationary, 1.45);

  // High-speed closing + 140ms pose age gap -> compensated up to <= 1.90m
  const effClosing = computeChaseEffectiveCaptureDist(
    rPos, zeroVel, 1000,
    { x: 19.25, y: 32.3, z: -9.2 }, { x: 7.0, y: 0, z: 0 }, 1140,
    1.75
  );
  assert.ok(effClosing >= 1.75 && effClosing <= 1.9, `Expected 1.75 <= ${effClosing} <= 1.90`);

  // Hard cap: raw distance > 1.90m NEVER gets expanded
  const effTooFar = computeChaseEffectiveCaptureDist(
    rPos, zeroVel, 1000,
    { x: 18.95, y: 32.3, z: -9.2 }, { x: 9.0, y: 0, z: 0 }, 1200,
    2.05
  );
  assert.equal(effTooFar, 1.45);

  // Live WS chase room verification
  const runner = connect(t, 'create', {
    name: '追风者',
    mode: 'chase',
    chaseLead: '30',
    chaseHeadStartMs: '0',
    chaseDurationMs: '15000',
  });
  const s0 = await runner.next('session');
  const chaser = connect(t, 'join', { room: s0.roomId, name: '追捕者' });
  await sessions(runner, chaser);
  chaser.send('ready', { ready: true });
  await sessions(runner, chaser);
  runner.send('start');
  await sessions(runner, chaser);
  runner.send('loaded');
  await sessions(runner, chaser);
  chaser.send('loaded');
  await sessions(runner, chaser);

  // 1. Runner stationary at x=21.0; chaser sprints toward runner at 2.05m away after 140ms -> MUST NOT catch!
  runner.sendRaw(encodeCompactState({
    ...pose,
    tick: 100,
    position: { x: 21.0, y: 32.3, z: -9.2 },
    velocity: { x: 0, y: 0, z: 0 },
  }));
  await chaser.next('state');

  await sleep(140);
  chaser.sendRaw(encodeCompactState({
    ...pose,
    tick: 101,
    position: { x: 18.95, y: 32.3, z: -9.2 }, // 2.05m > 1.90m hard cap!
    velocity: { x: 8.0, y: 0, z: 0 },
    animState: 'run',
  }));
  await runner.next('state');

  // Verify room is still playing via ping/pong (no capture event preceded pong!)
  runner.send('ping', { ts: 777 });
  const pongAfterMiss = await runner.next('pong');
  assert.equal(pongAfterMiss.ts, 777);

  // 2. Now chaser closes to 1.75m at 7.5 m/s with >130ms pose age gap -> lag-compensated capture succeeds!
  runner.sendRaw(encodeCompactState({
    ...pose,
    tick: 102,
    position: { x: 21.0, y: 32.3, z: -9.2 },
    velocity: { x: 0, y: 0, z: 0 },
  }));
  await chaser.next('state');

  await sleep(140);
  chaser.sendRaw(encodeCompactState({
    ...pose,
    tick: 103,
    position: { x: 19.25, y: 32.3, z: -9.2 }, // 1.75m <= ~1.90m compensated!
    velocity: { x: 7.5, y: 0, z: 0 },
    animState: 'run',
  }));
  await runner.next('state');

  const [evR, evC] = await Promise.all([runner.next('event'), chaser.next('event')]);
  assert.equal(evR.payload.type, 'chase_caught');
  assert.equal(evR.payload.catcherSlot, 1);
  assert.equal(evR.payload.runnerSlot, 0);
  assert.deepEqual(evR, evC);

  const [fin] = await sessions(runner, chaser);
  assert.equal(fin.phase, 'finished');
  assert.equal(fin.chaseResult.winner, 'chasers');
  assert.equal(fin.chaseResult.reason, 'caught');

  chaser.send('leave');
  await runner.next('session');
  runner.send('leave');
  assert.equal(await runner.closed, 1000);
});
