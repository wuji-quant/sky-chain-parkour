// Smoke test for sky-room-hub. Shares the same protocol as Cloudflare RoomDO.
// Usage: node smoke-test.mjs [ws base url]   (default ws://127.0.0.1:8787/ws)
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { WebSocket } from 'ws';

const base = process.argv[2] || 'ws://127.0.0.1:8787/ws';
const room = 'smoke-' + Math.random().toString(36).slice(2, 10);

function connect(roomId) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base}?room=${encodeURIComponent(roomId)}`);
    const queue = [];
    const waiters = [];
    let closed = null;
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (waiters.length) waiters.shift()(msg);
      else queue.push(msg);
    });
    ws.on('close', (code, reason) => {
      closed = { code, reason: reason.toString() };
      while (waiters.length) waiters.shift()(null);
    });
    ws.once('open', () => {
      resolve({
        ws,
        next(timeout = 3000) {
          if (queue.length) return Promise.resolve(queue.shift());
          if (closed) return Promise.resolve(null);
          return new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error('timeout waiting for message')), timeout);
            waiters.push((m) => { clearTimeout(timer); res(m); });
          });
        },
        send(obj) { ws.send(JSON.stringify(obj)); },
        close() { ws.close(); },
        get closed() { return closed; },
      });
    });
    ws.once('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const a = await connect(room);
const wa = await a.next();
assert.equal(wa.type, 'welcome');
assert.equal(wa.slot, 0);
assert.equal(wa.hostSlot, 0);
assert.deepEqual(wa.onlineSlots, [0]);
assert.equal(wa.onlineCount, 1);
assert.equal(wa.maxPlayers, 4);
assert.equal(wa.roomId, room);
assert.ok(wa.clientId);

a.send({ type: 'ping', ts: 12345 });
assert.deepEqual(await a.next(), { type: 'pong', ts: 12345 });

const b = await connect(room);
const wb = await b.next();
assert.equal(wb.type, 'welcome');
assert.equal(wb.slot, 1);
assert.equal(wb.hostSlot, 0);
assert.deepEqual(wb.onlineSlots, [0, 1]);
const j = await a.next();
assert.equal(j.type, 'join');
assert.equal(j.slot, 1);
assert.deepEqual(j.onlineSlots, [0, 1]);

b.send({ type: 'state', payload: { x: 1.25, y: 2.5 } });
const st = await a.next();
assert.deepEqual(st, { type: 'state', slot: 1, payload: { x: 1.25, y: 2.5, id: 1 } });

a.send({ type: 'chain', payload: { links: [1, 2, 3] } });
const ch = await b.next();
assert.deepEqual(ch, { type: 'chain', slot: 0, payload: { links: [1, 2, 3] } });

a.send({ type: 'pull', payload: { target: 1, active: true } });
const pu = await b.next();
assert.deepEqual(pu, { type: 'pull', slot: 0, payload: { target: 1, active: true, fromSlot: 0 } });

b.send({ type: 'event', payload: { kind: 'checkpoint' } });
const ev = await a.next();
assert.deepEqual(ev, { type: 'event', slot: 1, payload: { kind: 'checkpoint' } });

b.close();
const lv = await a.next();
assert.equal(lv.type, 'leave');
assert.equal(lv.slot, 1);
assert.deepEqual(lv.onlineSlots, [0]);
assert.equal(lv.onlineCount, 1);

// Fill the room to 4 and verify the 5th gets room_full + close code 4004.
const clients = [a];
for (let i = 0; i < 3; i++) {
  const c = await connect(room);
  const w = await c.next();
  assert.equal(w.type, 'welcome');
  assert.equal(w.slot, i + 1);
  clients.push(c);
}
const fifth = await connect(room);
const full = await fifth.next();
assert.equal(full.type, 'error');
assert.equal(full.code, 'room_full');
assert.equal(full.maxPlayers, 4);
await sleep(100);
assert.equal(fifth.closed?.code, 4004);

for (const c of clients) c.close();
await sleep(100);

// HTTP probes: invalid room -> 400, plain GET /ws -> 426.
function rawStatus(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: 'GET', headers }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
}
const httpBase = base.replace(/^ws/, 'http').replace(/\/ws$/, '');
const badStatus = await rawStatus(`${httpBase}/ws?room=${encodeURIComponent('bad room!')}`, {
  Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13',
});
assert.equal(badStatus, 400);
assert.equal(await rawStatus(`${httpBase}/ws?room=test`), 426);
assert.equal(await rawStatus(`${httpBase}/healthz`), 200);

console.log('ROOM_HUB_SMOKE_OK', base, room);
