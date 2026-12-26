// Self-contained WebSocket integration tests against a disposable local server.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { execFile, spawn } from 'node:child_process';
import { once, on } from 'node:events';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import route from './route.json' with { type: 'json' };

const cwd = import.meta.dirname;
let base, server;
before(async () => {
  server = spawn(process.execPath, ['server.mjs'], {
    cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1', TLS_CERT: '', TLS_KEY: '' },
  });
  const [line] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  const port = line.toString().match(/127\.0\.0\.1:(\d+)/)?.[1];
  assert.ok(port);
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
  assert.deepEqual(frame.payload.position, payload.position);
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
  assert.deepEqual(await list(t), [{ roomId: room, hostName: '甲', count: 1, casual: true }]);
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
