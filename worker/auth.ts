import { DurableObject } from 'cloudflare:workers';
import { checkProfanity, sanitizeNickname, sanitizeRoomName, sanitizeText } from './moderation';

const ACCESS_TOKEN_TTL_SEC = 15 * 60;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RESET_CODE_TTL_MS = 15 * 60 * 1000;
const PBKDF2_ITERATIONS = 100_000;
const MAX_JSON_BYTES = 32 * 1024;

// Pre-computed PBKDF2-SHA256 hash for reviewer@wzdong.xyz (plaintext password is NEVER stored in the repo).
const REVIEWER_EMAIL = 'reviewer@wzdong.xyz';
const REVIEWER_PASSWORD_HASH =
  'pbkdf2_sha256$100000$268e3a0235e2748d936bf8447fcea905$72ab0d940efb8a219cdb4867b16f27e2222e585d42b82ef9390f3f328de04ca1';

const AVATAR_IDS = new Set([
  'adventurer_jade',
  'adventurer_amber',
  'adventurer_azure',
  'adventurer_crimson',
  'adventurer_ivory',
  'adventurer_obsidian',
]);

const RUN_MODES = new Set(['solo', 'coop', 'endless', 'ai_chase', 'online_chase']);
const REPORT_CATEGORIES = new Set(['profanity', 'harassment', 'cheating', 'inappropriate_name', 'other']);
const KNOWN_ACHIEVEMENTS = new Set([
  'first_summit',
  'flawless_climb',
  'altitude_100',
  'endless_200',
  'chase_first_win',
  'chase_master',
  'team_climber',
]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const FRIEND_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

type UserRow = {
  id: string;
  email: string | null;
  password_hash: string | null;
  is_guest: number;
  nickname: string;
  nickname_lower: string;
  avatar_id: string;
  cape_color: string;
  friend_code: string;
  best_altitude: number;
  best_summit_sec: number | null;
  solo_chase_wins: number;
  online_chase_wins: number;
  chase_matches: number;
  best_endless_altitude: number;
  achievements_json: string;
  created_at: number;
  updated_at: number;
};

type RefreshRow = {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: number;
  created_at: number;
  revoked_at: number | null;
};

type ResetRow = {
  id: string;
  user_id: string;
  code_hash: string;
  expires_at: number;
  used_at: number | null;
  created_at: number;
};

type RunRow = {
  id: string;
  user_id: string;
  mode: string;
  altitude: number;
  summit_sec: number | null;
  won: number;
  role: string | null;
  room_id: string | null;
  created_at: number;
};

type BlockRow = {
  id: string;
  user_id: string;
  blocked_user_id: string | null;
  blocked_nickname: string | null;
  reason: string | null;
  created_at: number;
};

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function base64UrlEncodeStr(str: string): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(str));
}

function base64UrlDecodeToBytes(input: string): Uint8Array {
  const padLen = (4 - (input.length % 4)) % 4;
  const padded = input.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat(padLen);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function randomBase64Url(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return base64UrlEncodeBytes(bytes);
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return bytesToHex(new Uint8Array(digest));
}

async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    key,
    256
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored || !stored.startsWith('pbkdf2_sha256$')) return false;
  const parts = stored.split('$');
  if (parts.length !== 4) return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 100_000) return false;
  const salt = hexToBytes(parts[2]);
  const expected = hexToBytes(parts[3]);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    expected.length * 8
  );
  return timingSafeEqualBytes(new Uint8Array(bits), expected);
}

async function signJwt(payload: Record<string, unknown>, secret: string): Promise<string> {
  const header = base64UrlEncodeStr(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncodeStr(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return `${data}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;
}

async function verifyJwt(token: string, secret: string): Promise<{ sub: string; gst: number; exp: number } | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts;
  const data = `${headerB64}.${bodyB64}`;
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const expectedSig = new Uint8Array(
      await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))
    );
    const providedSig = base64UrlDecodeToBytes(sigB64);
    if (!timingSafeEqualBytes(expectedSig, providedSig)) return null;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecodeToBytes(bodyB64))) as {
      sub?: unknown;
      gst?: unknown;
      exp?: unknown;
    };
    if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number') return null;
    if (Math.floor(Date.now() / 1000) >= payload.exp) return null;
    return { sub: payload.sub, gst: Number(payload.gst) || 0, exp: payload.exp };
  } catch {
    return null;
  }
}

function generateFriendCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = 'SKY';
  for (let i = 0; i < 6; i++) {
    code += FRIEND_CODE_CHARS[bytes[i] % FRIEND_CODE_CHARS.length];
  }
  return code;
}

function generateResetCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += FRIEND_CODE_CHARS[bytes[i] % FRIEND_CODE_CHARS.length];
  }
  return out;
}

function normalizeFriendCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]+/g, '');
}

function parseAchievements(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function serializeUser(row: UserRow) {
  return {
    id: row.id,
    user_id: row.id,
    email: row.email,
    is_guest: row.is_guest === 1,
    nickname: row.nickname,
    avatar_id: row.avatar_id,
    cape_color: row.cape_color,
    friend_code: row.friend_code,
    best_altitude: Number(row.best_altitude) || 0,
    best_summit_sec: row.best_summit_sec !== null ? Number(row.best_summit_sec) : null,
    solo_chase_wins: Number(row.solo_chase_wins) || 0,
    online_chase_wins: Number(row.online_chase_wins) || 0,
    chase_matches: Number(row.chase_matches) || 0,
    best_endless_altitude: Number(row.best_endless_altitude) || 0,
    achievements: parseAchievements(row.achievements_json),
    created_at: new Date(row.created_at).toISOString(),
    updated_at: new Date(row.updated_at).toISOString(),
  };
}

function serializePublicPlayer(row: UserRow) {
  const totalWins = (Number(row.solo_chase_wins) || 0) + (Number(row.online_chase_wins) || 0);
  const matches = Number(row.chase_matches) || 0;
  return {
    user_id: row.id,
    nickname: row.nickname,
    avatar_id: row.avatar_id,
    cape_color: row.cape_color,
    friend_code: row.friend_code,
    is_guest: row.is_guest === 1,
    best_altitude: Number(row.best_altitude) || 0,
    best_summit_sec: row.best_summit_sec !== null ? Number(row.best_summit_sec) : null,
    best_endless_altitude: Number(row.best_endless_altitude) || 0,
    solo_chase_wins: Number(row.solo_chase_wins) || 0,
    online_chase_wins: Number(row.online_chase_wins) || 0,
    total_chase_wins: totalWins,
    chase_matches: matches,
    win_rate: matches > 0 ? Math.round((totalWins / matches) * 1000) / 10 : 0,
  };
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text();
    if (!text) return {};
    if (text.length > MAX_JSON_BYTES) return null;
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function isLocalRequest(request: Request): boolean {
  const host = (request.headers.get('Host') || new URL(request.url).hostname || '').toLowerCase();
  return host.startsWith('localhost') || host.startsWith('127.0.0.1') || host.startsWith('[::1]');
}

/**
 * Persistent SQLite-backed Cloudflare Durable Object for Open Accounts, Cloud Profiles,
 * Leaderboards, Friends, and Store-Compliant Moderation (blocklist & reports).
 */
export class AccountDO extends DurableObject<Env> {
  private readyPromise: Promise<void>;
  private jwtSecret = '';

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.readyPromise = this.ctx.blockConcurrencyWhile(() => this.initialize());
  }

  private async initialize(): Promise<void> {
    const sql = this.ctx.storage.sql;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE,
        password_hash TEXT,
        is_guest INTEGER NOT NULL DEFAULT 0,
        nickname TEXT NOT NULL,
        nickname_lower TEXT NOT NULL UNIQUE,
        avatar_id TEXT NOT NULL DEFAULT 'adventurer_amber',
        cape_color TEXT NOT NULL DEFAULT '#d4a853',
        friend_code TEXT NOT NULL UNIQUE,
        best_altitude REAL NOT NULL DEFAULT 0,
        best_summit_sec REAL,
        solo_chase_wins INTEGER NOT NULL DEFAULT 0,
        online_chase_wins INTEGER NOT NULL DEFAULT 0,
        chase_matches INTEGER NOT NULL DEFAULT 0,
        best_endless_altitude REAL NOT NULL DEFAULT 0,
        achievements_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS refresh_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        revoked_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens(user_id);
      CREATE TABLE IF NOT EXISTS password_resets (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_reset_user ON password_resets(user_id);
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        altitude REAL NOT NULL,
        summit_sec REAL,
        won INTEGER NOT NULL DEFAULT 0,
        role TEXT,
        room_id TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_runs_user ON runs(user_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS friends (
        user_id TEXT NOT NULL,
        friend_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, friend_id)
      );
      CREATE TABLE IF NOT EXISTS blocks (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        blocked_user_id TEXT,
        blocked_nickname TEXT,
        reason TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_blocks_user ON blocks(user_id);
      CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY,
        reporter_id TEXT,
        target_user_id TEXT,
        target_nickname TEXT,
        room_id TEXT,
        category TEXT NOT NULL,
        details TEXT,
        created_at INTEGER NOT NULL
      );
    `);

    if (this.env.JWT_SECRET && this.env.JWT_SECRET.length >= 16) {
      this.jwtSecret = this.env.JWT_SECRET;
    } else {
      const existing = sql
        .exec<{ value: string }>('SELECT value FROM app_meta WHERE key = ?', 'jwt_secret')
        .toArray()[0];
      if (existing?.value) {
        this.jwtSecret = existing.value;
      } else {
        this.jwtSecret = randomHex(32);
        sql.exec('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)', 'jwt_secret', this.jwtSecret);
      }
    }

    const seeded = sql
      .exec<{ value: string }>('SELECT value FROM app_meta WHERE key = ?', 'seed_v1')
      .toArray()[0];
    if (!seeded) {
      await this.seedInitialAccounts();
      sql.exec('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)', 'seed_v1', '1');
    }
  }

  private async seedInitialAccounts(): Promise<void> {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    const reviewerHash = this.env.REVIEWER_PASSWORD
      ? await hashPassword(this.env.REVIEWER_PASSWORD)
      : REVIEWER_PASSWORD_HASH;

    const seeds = [
      {
        id: 'usr_reviewer_global',
        email: REVIEWER_EMAIL,
        password_hash: reviewerHash,
        nickname: 'SkyReviewer',
        avatar_id: 'adventurer_azure',
        cape_color: '#3a86ff',
        friend_code: 'SKYREV01',
        best_altitude: 148.5,
        best_summit_sec: 214.6,
        solo_chase_wins: 4,
        online_chase_wins: 3,
        chase_matches: 10,
        best_endless_altitude: 186.2,
        achievements: ['first_summit', 'altitude_100', 'chase_first_win', 'chase_master'],
      },
      {
        id: 'usr_seed_cloud',
        email: 'seed-cloud@skychain.invalid',
        password_hash: 'disabled',
        nickname: '云端行者',
        avatar_id: 'adventurer_jade',
        cape_color: '#2eb886',
        friend_code: 'SKYCLD02',
        best_altitude: 148.5,
        best_summit_sec: 172.4,
        solo_chase_wins: 5,
        online_chase_wins: 6,
        chase_matches: 14,
        best_endless_altitude: 242.8,
        achievements: ['first_summit', 'flawless_climb', 'altitude_100', 'endless_200', 'chase_master'],
      },
      {
        id: 'usr_seed_wind',
        email: 'seed-wind@skychain.invalid',
        password_hash: 'disabled',
        nickname: '风脊猎手',
        avatar_id: 'adventurer_crimson',
        cape_color: '#e63946',
        friend_code: 'SKYWND03',
        best_altitude: 148.5,
        best_summit_sec: 196.8,
        solo_chase_wins: 4,
        online_chase_wins: 8,
        chase_matches: 15,
        best_endless_altitude: 211.5,
        achievements: ['first_summit', 'altitude_100', 'endless_200', 'chase_first_win', 'chase_master'],
      },
      {
        id: 'usr_seed_star',
        email: 'seed-star@skychain.invalid',
        password_hash: 'disabled',
        nickname: '星穹旅人',
        avatar_id: 'adventurer_amber',
        cape_color: '#d4a853',
        friend_code: 'SKYSTR04',
        best_altitude: 148.5,
        best_summit_sec: 238.1,
        solo_chase_wins: 3,
        online_chase_wins: 2,
        chase_matches: 8,
        best_endless_altitude: 164.0,
        achievements: ['first_summit', 'altitude_100', 'chase_first_win'],
      },
    ];

    for (const u of seeds) {
      sql.exec(
        `INSERT OR IGNORE INTO users (
          id, email, password_hash, is_guest, nickname, nickname_lower,
          avatar_id, cape_color, friend_code, best_altitude, best_summit_sec,
          solo_chase_wins, online_chase_wins, chase_matches, best_endless_altitude,
          achievements_json, created_at, updated_at
        ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        u.id,
        u.email,
        u.password_hash,
        u.nickname,
        u.nickname.toLowerCase(),
        u.avatar_id,
        u.cape_color,
        u.friend_code,
        u.best_altitude,
        u.best_summit_sec,
        u.solo_chase_wins,
        u.online_chase_wins,
        u.chase_matches,
        u.best_endless_altitude,
        JSON.stringify(u.achievements),
        now,
        now
      );
    }

    sql.exec(
      'INSERT OR IGNORE INTO friends (user_id, friend_id, created_at) VALUES (?, ?, ?)',
      'usr_reviewer_global',
      'usr_seed_cloud',
      now
    );
  }

  private getUserById(id: string): UserRow | null {
    return (
      this.ctx.storage.sql
        .exec<UserRow>('SELECT * FROM users WHERE id = ?', id)
        .toArray()[0] ?? null
    );
  }

  private getUserByEmail(email: string): UserRow | null {
    return (
      this.ctx.storage.sql
        .exec<UserRow>('SELECT * FROM users WHERE email = ?', email.trim().toLowerCase())
        .toArray()[0] ?? null
    );
  }

  private getUserByNickname(nickname: string): UserRow | null {
    return (
      this.ctx.storage.sql
        .exec<UserRow>('SELECT * FROM users WHERE nickname_lower = ?', nickname.trim().toLowerCase())
        .toArray()[0] ?? null
    );
  }

  private getUserByFriendCode(code: string): UserRow | null {
    return (
      this.ctx.storage.sql
        .exec<UserRow>('SELECT * FROM users WHERE friend_code = ?', normalizeFriendCode(code))
        .toArray()[0] ?? null
    );
  }

  private allocateFriendCode(): string {
    for (let i = 0; i < 16; i++) {
      const code = generateFriendCode();
      if (!this.getUserByFriendCode(code)) return code;
    }
    return `SKY${randomHex(4).toUpperCase()}`;
  }

  private allocateGuestNickname(preferred?: string): string {
    if (preferred) {
      const clean = sanitizeNickname(preferred, true);
      if (clean.ok && !this.getUserByNickname(clean.value)) {
        return clean.value;
      }
    }
    for (let i = 0; i < 16; i++) {
      const suffix = generateFriendCode().slice(3, 7);
      const candidate = `旅人_${suffix}`;
      if (!this.getUserByNickname(candidate)) return candidate;
    }
    return `旅人_${randomHex(3).toUpperCase()}`;
  }

  private async issueTokens(user: UserRow): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
  }> {
    const nowSec = Math.floor(Date.now() / 1000);
    const accessToken = await signJwt(
      {
        sub: user.id,
        gst: user.is_guest,
        iat: nowSec,
        exp: nowSec + ACCESS_TOKEN_TTL_SEC,
        jti: randomHex(8),
      },
      this.jwtSecret
    );
    const refreshToken = `skr_${randomBase64Url(32)}`;
    const tokenHash = await sha256Hex(refreshToken);
    const nowMs = Date.now();
    this.ctx.storage.sql.exec(
      'INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, created_at, revoked_at) VALUES (?, ?, ?, ?, ?, NULL)',
      `rt_${randomHex(10)}`,
      user.id,
      tokenHash,
      nowMs + REFRESH_TOKEN_TTL_MS,
      nowMs
    );
    return { accessToken, refreshToken, expiresIn: ACCESS_TOKEN_TTL_SEC };
  }

  private async authenticateRequest(request: Request): Promise<UserRow | null> {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    if (!token) return null;
    const claims = await verifyJwt(token, this.jwtSecret);
    if (!claims) return null;
    return this.getUserById(claims.sub);
  }

  async fetch(request: Request): Promise<Response> {
    await this.readyPromise;
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    try {
      // ===== AUTH =====
      if (path === '/api/auth/register' && method === 'POST') {
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', message: '请求格式错误。' }, 400);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const rawNickname = typeof body.nickname === 'string' ? body.nickname : '';
        const rawAvatar = typeof body.avatar_id === 'string' ? body.avatar_id : typeof body.avatarId === 'string' ? body.avatarId : 'adventurer_amber';
        const rawCape = typeof body.cape_color === 'string' ? body.cape_color : typeof body.capeColor === 'string' ? body.capeColor : '#d4a853';

        if (!EMAIL_RE.test(email) || email.length > 120) {
          return jsonResponse({ error: 'invalid_email', message: '请输入有效的电子邮箱地址。' }, 400);
        }
        if (password.length < 8 || password.length > 128) {
          return jsonResponse({ error: 'weak_password', message: '密码长度需在 8 到 128 位之间。' }, 400);
        }
        const nickCheck = sanitizeNickname(rawNickname, true);
        if (!nickCheck.ok) {
          return jsonResponse({ error: 'invalid_nickname', message: nickCheck.reason || '昵称无效。' }, 400);
        }
        if (this.getUserByEmail(email)) {
          return jsonResponse({ error: 'email_taken', message: '该邮箱已被注册，请直接登录。' }, 409);
        }
        if (this.getUserByNickname(nickCheck.value)) {
          return jsonResponse({ error: 'nickname_taken', message: '该昵称已被占用，请更换一个昵称。' }, 409);
        }
        const avatarId = AVATAR_IDS.has(rawAvatar) ? rawAvatar : 'adventurer_amber';
        const capeColor = HEX_COLOR_RE.test(rawCape) ? rawCape.toLowerCase() : '#d4a853';
        const pwHash = await hashPassword(password);
        const id = `usr_${randomHex(10)}`;
        const friendCode = this.allocateFriendCode();
        const now = Date.now();
        this.ctx.storage.sql.exec(
          `INSERT INTO users (
            id, email, password_hash, is_guest, nickname, nickname_lower,
            avatar_id, cape_color, friend_code, created_at, updated_at
          ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          email,
          pwHash,
          nickCheck.value,
          nickCheck.value.toLowerCase(),
          avatarId,
          capeColor,
          friendCode,
          now,
          now
        );
        const user = this.getUserById(id)!;
        const tokens = await this.issueTokens(user);
        return jsonResponse({ ...tokens, user: serializeUser(user) }, 201);
      }

      if (path === '/api/auth/login' && method === 'POST') {
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', message: '请求格式错误。' }, 400);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        if (!email || !password) {
          return jsonResponse({ error: 'invalid_credentials', message: '请输入邮箱与密码。' }, 400);
        }
        const user = this.getUserByEmail(email);
        if (!user || !(await verifyPassword(password, user.password_hash))) {
          return jsonResponse({ error: 'invalid_credentials', message: '邮箱或密码错误。' }, 401);
        }
        const tokens = await this.issueTokens(user);
        return jsonResponse({ ...tokens, user: serializeUser(user) }, 200);
      }

      if (path === '/api/auth/guest' && method === 'POST') {
        const body = (await readJsonBody(request)) ?? {};
        const preferred = typeof body.nickname === 'string' ? body.nickname : undefined;
        if (preferred) {
          const prof = checkProfanity(preferred);
          if (!prof.ok) {
            return jsonResponse({ error: 'profanity_rejected', message: prof.reason || '昵称包含敏感词。' }, 400);
          }
        }
        const rawAvatar = typeof body.avatar_id === 'string' ? body.avatar_id : 'adventurer_amber';
        const avatarId = AVATAR_IDS.has(rawAvatar) ? rawAvatar : 'adventurer_amber';
        const nickname = this.allocateGuestNickname(preferred);
        const id = `gst_${randomHex(10)}`;
        const friendCode = this.allocateFriendCode();
        const now = Date.now();
        this.ctx.storage.sql.exec(
          `INSERT INTO users (
            id, email, password_hash, is_guest, nickname, nickname_lower,
            avatar_id, cape_color, friend_code, created_at, updated_at
          ) VALUES (?, NULL, NULL, 1, ?, ?, ?, '#d4a853', ?, ?, ?)`,
          id,
          nickname,
          nickname.toLowerCase(),
          avatarId,
          friendCode,
          now,
          now
        );
        const user = this.getUserById(id)!;
        const tokens = await this.issueTokens(user);
        return jsonResponse({ ...tokens, user: serializeUser(user) }, 201);
      }

      if (path === '/api/auth/upgrade' && method === 'POST') {
        const user = await this.authenticateRequest(request);
        if (!user) return jsonResponse({ error: 'unauthorized', message: '请先登录或创建游客会话。' }, 401);
        if (user.is_guest !== 1) {
          return jsonResponse({ error: 'already_registered', message: '当前已是正式账号，无需升级。' }, 400);
        }
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', message: '请求格式错误。' }, 400);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const rawNickname = typeof body.nickname === 'string' && body.nickname.trim() ? body.nickname : user.nickname;

        if (!EMAIL_RE.test(email) || email.length > 120) {
          return jsonResponse({ error: 'invalid_email', message: '请输入有效的电子邮箱地址。' }, 400);
        }
        if (password.length < 8 || password.length > 128) {
          return jsonResponse({ error: 'weak_password', message: '密码长度需在 8 到 128 位之间。' }, 400);
        }
        const nickCheck = sanitizeNickname(rawNickname, true);
        if (!nickCheck.ok) {
          return jsonResponse({ error: 'invalid_nickname', message: nickCheck.reason || '昵称无效。' }, 400);
        }
        const existingEmail = this.getUserByEmail(email);
        if (existingEmail && existingEmail.id !== user.id) {
          return jsonResponse({ error: 'email_taken', message: '该邮箱已被注册。' }, 409);
        }
        const existingNick = this.getUserByNickname(nickCheck.value);
        if (existingNick && existingNick.id !== user.id) {
          return jsonResponse({ error: 'nickname_taken', message: '该昵称已被占用。' }, 409);
        }
        const pwHash = await hashPassword(password);
        const now = Date.now();
        this.ctx.storage.sql.exec(
          `UPDATE users SET email = ?, password_hash = ?, is_guest = 0, nickname = ?, nickname_lower = ?, updated_at = ? WHERE id = ?`,
          email,
          pwHash,
          nickCheck.value,
          nickCheck.value.toLowerCase(),
          now,
          user.id
        );
        const updated = this.getUserById(user.id)!;
        const tokens = await this.issueTokens(updated);
        return jsonResponse({ ...tokens, user: serializeUser(updated) }, 200);
      }

      if (path === '/api/auth/refresh' && method === 'POST') {
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', message: '请求格式错误。' }, 400);
        const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken.trim() : '';
        if (!refreshToken) {
          return jsonResponse({ error: 'invalid_refresh_token', message: '缺少刷新凭据。' }, 401);
        }
        const tokenHash = await sha256Hex(refreshToken);
        const row = this.ctx.storage.sql
          .exec<RefreshRow>('SELECT * FROM refresh_tokens WHERE token_hash = ?', tokenHash)
          .toArray()[0];
        const now = Date.now();
        if (!row || row.revoked_at !== null || row.expires_at <= now) {
          return jsonResponse({ error: 'invalid_refresh_token', message: '登录会话已过期，请重新登录。' }, 401);
        }
        const user = this.getUserById(row.user_id);
        if (!user) {
          return jsonResponse({ error: 'invalid_refresh_token', message: '账号不存在或已注销。' }, 401);
        }
        // Rotate refresh token so old token can never be reused.
        this.ctx.storage.sql.exec('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?', now, row.id);
        const tokens = await this.issueTokens(user);
        return jsonResponse({ ...tokens, user: serializeUser(user) }, 200);
      }

      if (path === '/api/auth/forgot-password' && method === 'POST') {
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', message: '请求格式错误。' }, 400);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const rawFriendCode =
          typeof body.friendCode === 'string'
            ? body.friendCode
            : typeof body.friend_code === 'string'
              ? body.friend_code
              : '';
        if (!EMAIL_RE.test(email)) {
          return jsonResponse({ error: 'invalid_email', message: '请输入有效的邮箱地址。' }, 400);
        }
        const user = this.getUserByEmail(email);
        const localMode = isLocalRequest(request);
        if (!user || user.is_guest === 1) {
          if (rawFriendCode.trim()) {
            return jsonResponse({ error: 'invalid_recovery_key', message: '邮箱或好友码恢复密钥不匹配。' }, 400);
          }
          return jsonResponse({
            ok: true,
            requiresFriendCode: true,
            delivery: 'verification_required',
            message: '如果该邮箱已注册，请输入好友码恢复密钥以获取重置码。',
          });
        }
        const friendCodeMatched =
          Boolean(rawFriendCode.trim()) &&
          normalizeFriendCode(rawFriendCode) === normalizeFriendCode(user.friend_code);

        if (rawFriendCode.trim() && !friendCodeMatched) {
          return jsonResponse({ error: 'invalid_recovery_key', message: '邮箱或好友码恢复密钥不匹配。' }, 400);
        }

        if (!friendCodeMatched && !localMode) {
          return jsonResponse({
            ok: true,
            requiresFriendCode: true,
            delivery: 'verification_required',
            message: '请输入个人资料中的好友码（恢复密钥）以立即获取重置码，或联系 support@wzdong.xyz。',
          });
        }

        const now = Date.now();
        this.ctx.storage.sql.exec(
          'UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL',
          now,
          user.id
        );
        const resetCode = generateResetCode();
        const codeHash = await sha256Hex(resetCode);
        this.ctx.storage.sql.exec(
          'INSERT INTO password_resets (id, user_id, code_hash, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)',
          `rst_${randomHex(8)}`,
          user.id,
          codeHash,
          now + RESET_CODE_TTL_MS,
          now
        );
        return jsonResponse({
          ok: true,
          resetCode,
          expiresInSec: Math.floor(RESET_CODE_TTL_MS / 1000),
          delivery: friendCodeMatched ? 'recovery_key' : 'local_preview',
          message: '身份验证通过，请在 15 分钟内使用重置码设置新密码。',
        });
      }

      if (path === '/api/auth/reset-password' && method === 'POST') {
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', message: '请求格式错误。' }, 400);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const rawCode =
          typeof body.resetCode === 'string'
            ? body.resetCode
            : typeof body.code === 'string'
              ? body.code
              : typeof body.token === 'string'
                ? body.token
                : '';
        const newPassword =
          typeof body.newPassword === 'string'
            ? body.newPassword
            : typeof body.password === 'string'
              ? body.password
              : '';
        if (!EMAIL_RE.test(email) || !rawCode.trim()) {
          return jsonResponse({ error: 'invalid_reset_code', message: '请填写完整的邮箱和重置码。' }, 400);
        }
        if (newPassword.length < 8 || newPassword.length > 128) {
          return jsonResponse({ error: 'weak_password', message: '新密码长度需在 8 到 128 位之间。' }, 400);
        }
        const user = this.getUserByEmail(email);
        if (!user) {
          return jsonResponse({ error: 'invalid_reset_code', message: '重置码无效或已过期。' }, 400);
        }
        const codeHash = await sha256Hex(rawCode.trim().toUpperCase());
        const now = Date.now();
        const resetRow = this.ctx.storage.sql
          .exec<ResetRow>(
            'SELECT * FROM password_resets WHERE user_id = ? AND code_hash = ? AND used_at IS NULL AND expires_at > ?',
            user.id,
            codeHash,
            now
          )
          .toArray()[0];
        if (!resetRow) {
          return jsonResponse({ error: 'invalid_reset_code', message: '重置码无效或已过期。' }, 400);
        }
        const newHash = await hashPassword(newPassword);
        this.ctx.storage.sql.exec(
          'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?',
          newHash,
          now,
          user.id
        );
        this.ctx.storage.sql.exec('UPDATE password_resets SET used_at = ? WHERE id = ?', now, resetRow.id);
        this.ctx.storage.sql.exec(
          'UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
          now,
          user.id
        );
        return jsonResponse({ ok: true, message: '密码已重置，请使用新密码登录。' });
      }

      if (path === '/api/auth/logout' && method === 'POST') {
        const body = (await readJsonBody(request)) ?? {};
        const now = Date.now();
        if (typeof body.refreshToken === 'string' && body.refreshToken.trim()) {
          const hash = await sha256Hex(body.refreshToken.trim());
          this.ctx.storage.sql.exec(
            'UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL',
            now,
            hash
          );
        }
        if (body.allDevices === true) {
          const user = await this.authenticateRequest(request);
          if (user) {
            this.ctx.storage.sql.exec(
              'UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
              now,
              user.id
            );
          }
        }
        return jsonResponse({ ok: true });
      }

      if (path === '/api/account' && method === 'DELETE') {
        const user = await this.authenticateRequest(request);
        if (!user) return jsonResponse({ error: 'unauthorized', message: '请先登录需要注销的账号。' }, 401);
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', message: '请求格式错误。' }, 400);
        const confirmText = typeof body.confirmText === 'string' ? body.confirmText.trim() : '';
        if (confirmText.toUpperCase() !== 'DELETE' && confirmText !== '删除账号') {
          return jsonResponse(
            { error: 'confirmation_required', message: '请输入 DELETE 或“删除账号”以确认永久注销。' },
            400
          );
        }
        if (user.is_guest !== 1) {
          const password = typeof body.password === 'string' ? body.password : '';
          if (!(await verifyPassword(password, user.password_hash))) {
            return jsonResponse({ error: 'invalid_password', message: '密码验证失败，无法注销账号。' }, 403);
          }
        }
        const uid = user.id;
        this.ctx.storage.transactionSync(() => {
          this.ctx.storage.sql.exec('DELETE FROM refresh_tokens WHERE user_id = ?', uid);
          this.ctx.storage.sql.exec('DELETE FROM password_resets WHERE user_id = ?', uid);
          this.ctx.storage.sql.exec('DELETE FROM runs WHERE user_id = ?', uid);
          this.ctx.storage.sql.exec('DELETE FROM friends WHERE user_id = ? OR friend_id = ?', uid, uid);
          this.ctx.storage.sql.exec('DELETE FROM blocks WHERE user_id = ? OR blocked_user_id = ?', uid, uid);
          this.ctx.storage.sql.exec('UPDATE reports SET reporter_id = NULL WHERE reporter_id = ?', uid);
          this.ctx.storage.sql.exec('DELETE FROM users WHERE id = ?', uid);
        });
        return jsonResponse({ ok: true, deleted: true, deletedUserId: uid });
      }

      // ===== PROFILE =====
      if (path === '/api/profile' && method === 'GET') {
        const user = await this.authenticateRequest(request);
        if (!user) return jsonResponse({ error: 'unauthorized', message: '请先登录。' }, 401);
        return jsonResponse({ user: serializeUser(user) });
      }

      if (path === '/api/profile' && (method === 'PATCH' || method === 'PUT')) {
        const user = await this.authenticateRequest(request);
        if (!user) return jsonResponse({ error: 'unauthorized', message: '请先登录。' }, 401);
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', message: '请求格式错误。' }, 400);

        let nextNick = user.nickname;
        if (typeof body.nickname === 'string') {
          const check = sanitizeNickname(body.nickname, true);
          if (!check.ok) {
            return jsonResponse({ error: 'invalid_nickname', message: check.reason || '昵称无效。' }, 400);
          }
          const existing = this.getUserByNickname(check.value);
          if (existing && existing.id !== user.id) {
            return jsonResponse({ error: 'nickname_taken', message: '该昵称已被占用。' }, 409);
          }
          nextNick = check.value;
        }

        let nextAvatar = user.avatar_id;
        const rawAvatar =
          typeof body.avatar_id === 'string'
            ? body.avatar_id
            : typeof body.avatarId === 'string'
              ? body.avatarId
              : undefined;
        if (rawAvatar !== undefined) {
          if (!AVATAR_IDS.has(rawAvatar)) {
            return jsonResponse({ error: 'invalid_avatar', message: '所选角色头像预设无效。' }, 400);
          }
          nextAvatar = rawAvatar;
        }

        let nextCape = user.cape_color;
        const rawCape =
          typeof body.cape_color === 'string'
            ? body.cape_color
            : typeof body.capeColor === 'string'
              ? body.capeColor
              : undefined;
        if (rawCape !== undefined) {
          if (!HEX_COLOR_RE.test(rawCape)) {
            return jsonResponse({ error: 'invalid_cape_color', message: '披风颜色格式必须为 #RRGGBB。' }, 400);
          }
          nextCape = rawCape.toLowerCase();
        }

        const now = Date.now();
        this.ctx.storage.sql.exec(
          'UPDATE users SET nickname = ?, nickname_lower = ?, avatar_id = ?, cape_color = ?, updated_at = ? WHERE id = ?',
          nextNick,
          nextNick.toLowerCase(),
          nextAvatar,
          nextCape,
          now,
          user.id
        );
        return jsonResponse({ user: serializeUser(this.getUserById(user.id)!) });
      }

      // ===== RUNS & CLOUD STATS =====
      if (path === '/api/runs' && method === 'GET') {
        const user = await this.authenticateRequest(request);
        if (!user) return jsonResponse({ error: 'unauthorized', message: '请先登录。' }, 401);
        const rows = this.ctx.storage.sql
          .exec<RunRow>('SELECT * FROM runs WHERE user_id = ? ORDER BY created_at DESC LIMIT 20', user.id)
          .toArray();
        return jsonResponse({
          runs: rows.map((r) => ({
            id: r.id,
            mode: r.mode,
            altitude: r.altitude,
            summit_sec: r.summit_sec,
            won: r.won === 1,
            role: r.role,
            room_id: r.room_id,
            created_at: new Date(r.created_at).toISOString(),
          })),
        });
      }

      if (path === '/api/runs' && method === 'POST') {
        const user = await this.authenticateRequest(request);
        if (!user) return jsonResponse({ error: 'unauthorized', message: '请先登录。' }, 401);
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', message: '请求格式错误。' }, 400);

        const mode = typeof body.mode === 'string' ? body.mode.trim() : '';
        if (!RUN_MODES.has(mode)) {
          return jsonResponse({ error: 'invalid_mode', message: '无效的对局模式。' }, 400);
        }
        const altitude = Number(body.altitude);
        if (!Number.isFinite(altitude) || altitude < 0 || altitude > 50_000) {
          return jsonResponse({ error: 'invalid_altitude', message: '海拔数值超出合理范围。' }, 400);
        }
        const roundedAlt = Math.round(altitude * 10) / 10;

        let summitSec: number | null = null;
        if (body.summit_sec !== undefined && body.summit_sec !== null && body.summit_sec !== '') {
          const sec = Number(body.summit_sec);
          if (!Number.isFinite(sec) || sec < 15 || sec > 86_400) {
            return jsonResponse({ error: 'invalid_summit_sec', message: '登顶耗时数值超出合理范围。' }, 400);
          }
          summitSec = Math.round(sec * 10) / 10;
        }
        const won = body.won === true;
        const role = typeof body.role === 'string' ? sanitizeText(body.role, 16) : null;
        const roomId = typeof body.room_id === 'string' ? sanitizeText(body.room_id, 32) : null;

        const nextBestAlt = Math.max(Number(user.best_altitude) || 0, roundedAlt);
        let nextBestSummit = user.best_summit_sec !== null ? Number(user.best_summit_sec) : null;
        if (summitSec !== null) {
          nextBestSummit = nextBestSummit === null ? summitSec : Math.min(nextBestSummit, summitSec);
        }
        const nextBestEndless =
          mode === 'endless'
            ? Math.max(Number(user.best_endless_altitude) || 0, roundedAlt)
            : Number(user.best_endless_altitude) || 0;
        const nextSoloWins = (Number(user.solo_chase_wins) || 0) + (mode === 'ai_chase' && won ? 1 : 0);
        const nextOnlineWins = (Number(user.online_chase_wins) || 0) + (mode === 'online_chase' && won ? 1 : 0);
        const nextChaseMatches =
          (Number(user.chase_matches) || 0) + (mode === 'ai_chase' || mode === 'online_chase' ? 1 : 0);

        const achSet = new Set(parseAchievements(user.achievements_json));
        if (Array.isArray(body.achievements)) {
          for (const a of body.achievements) {
            if (typeof a === 'string' && KNOWN_ACHIEVEMENTS.has(a)) achSet.add(a);
          }
        }
        if (summitSec !== null) achSet.add('first_summit');
        if (nextBestAlt >= 100) achSet.add('altitude_100');
        if (nextBestEndless >= 200) achSet.add('endless_200');
        if (nextSoloWins + nextOnlineWins >= 1) achSet.add('chase_first_win');
        if (nextSoloWins + nextOnlineWins >= 5) achSet.add('chase_master');
        if (mode === 'coop' && summitSec !== null) achSet.add('team_climber');

        const now = Date.now();
        const runId = `run_${randomHex(10)}`;
        this.ctx.storage.transactionSync(() => {
          this.ctx.storage.sql.exec(
            'INSERT INTO runs (id, user_id, mode, altitude, summit_sec, won, role, room_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            runId,
            user.id,
            mode,
            roundedAlt,
            summitSec,
            won ? 1 : 0,
            role,
            roomId,
            now
          );
          this.ctx.storage.sql.exec(
            `UPDATE users SET
              best_altitude = ?, best_summit_sec = ?, solo_chase_wins = ?, online_chase_wins = ?,
              chase_matches = ?, best_endless_altitude = ?, achievements_json = ?, updated_at = ?
             WHERE id = ?`,
            nextBestAlt,
            nextBestSummit,
            nextSoloWins,
            nextOnlineWins,
            nextChaseMatches,
            nextBestEndless,
            JSON.stringify([...achSet]),
            now,
            user.id
          );
        });

        return jsonResponse(
          {
            run: {
              id: runId,
              mode,
              altitude: roundedAlt,
              summit_sec: summitSec,
              won,
              role,
              room_id: roomId,
              created_at: new Date(now).toISOString(),
            },
            user: serializeUser(this.getUserById(user.id)!),
          },
          201
        );
      }

      // ===== LEADERBOARD =====
      if (path === '/api/leaderboard' && method === 'GET') {
        const rawBoard = url.searchParams.get('board') || url.searchParams.get('type') || 'summit';
        const board = rawBoard === 'endless' || rawBoard === 'chase' ? rawBoard : 'summit';
        const scope = url.searchParams.get('scope') === 'friends' ? 'friends' : 'global';
        const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') || 50) || 50));

        const viewer = await this.authenticateRequest(request);
        if (scope === 'friends' && !viewer) {
          return jsonResponse({ error: 'unauthorized', message: '查看好友榜需要先登录。' }, 401);
        }

        let blockedIds = new Set<string>();
        let blockedNames = new Set<string>();
        if (viewer) {
          const blocks = this.ctx.storage.sql
            .exec<BlockRow>('SELECT * FROM blocks WHERE user_id = ?', viewer.id)
            .toArray();
          for (const b of blocks) {
            if (b.blocked_user_id) blockedIds.add(b.blocked_user_id);
            if (b.blocked_nickname) blockedNames.add(b.blocked_nickname.toLowerCase());
          }
        }

        let rows: UserRow[];
        if (scope === 'friends' && viewer) {
          const friendRows = this.ctx.storage.sql
            .exec<{ friend_id: string }>('SELECT friend_id FROM friends WHERE user_id = ?', viewer.id)
            .toArray();
          const ids = [viewer.id, ...friendRows.map((f) => f.friend_id)];
          const placeholders = ids.map(() => '?').join(',');
          rows = this.ctx.storage.sql
            .exec<UserRow>(`SELECT * FROM users WHERE id IN (${placeholders})`, ...ids)
            .toArray();
        } else {
          rows = this.ctx.storage.sql.exec<UserRow>('SELECT * FROM users').toArray();
        }

        const filtered = rows.filter(
          (u) => !blockedIds.has(u.id) && !blockedNames.has(u.nickname_lower)
        );

        type RankedItem = ReturnType<typeof serializePublicPlayer> & { score: number; rank: number };
        let eligible: Array<ReturnType<typeof serializePublicPlayer> & { score: number }> = [];

        if (board === 'summit') {
          eligible = filtered
            .filter((u) => u.best_summit_sec !== null && Number(u.best_summit_sec) > 0)
            .sort((a, b) => Number(a.best_summit_sec) - Number(b.best_summit_sec) || a.updated_at - b.updated_at)
            .map((u) => ({ ...serializePublicPlayer(u), score: Number(u.best_summit_sec) }));
        } else if (board === 'endless') {
          eligible = filtered
            .map((u) => ({
              u,
              alt: Math.max(Number(u.best_endless_altitude) || 0, Number(u.best_altitude) || 0),
            }))
            .filter((item) => item.alt > 0)
            .sort((a, b) => b.alt - a.alt || a.u.updated_at - b.u.updated_at)
            .map(({ u, alt }) => ({ ...serializePublicPlayer(u), score: alt }));
        } else {
          eligible = filtered
            .filter(
              (u) =>
                (Number(u.solo_chase_wins) || 0) + (Number(u.online_chase_wins) || 0) > 0 ||
                (Number(u.chase_matches) || 0) > 0
            )
            .map((u) => serializePublicPlayer(u))
            .sort(
              (a, b) =>
                b.total_chase_wins - a.total_chase_wins ||
                b.online_chase_wins - a.online_chase_wins ||
                b.win_rate - a.win_rate ||
                b.chase_matches - a.chase_matches
            )
            .map((p) => ({ ...p, score: p.total_chase_wins }));
        }

        const ranked: RankedItem[] = eligible.map((item, idx) => ({ ...item, rank: idx + 1 }));
        const myEntry = viewer ? ranked.find((e) => e.user_id === viewer.id) ?? null : null;
        return jsonResponse({
          board,
          scope,
          entries: ranked.slice(0, limit),
          myRank: myEntry?.rank ?? null,
          myEntry,
          updatedAt: new Date().toISOString(),
        });
      }

      // ===== FRIENDS =====
      if (path === '/api/friends' && method === 'GET') {
        const user = await this.authenticateRequest(request);
        if (!user) return jsonResponse({ error: 'unauthorized', message: '请先登录。' }, 401);
        const friendRows = this.ctx.storage.sql
          .exec<UserRow>(
            `SELECT u.* FROM users u INNER JOIN friends f ON f.friend_id = u.id WHERE f.user_id = ? ORDER BY f.created_at DESC`,
            user.id
          )
          .toArray();
        return jsonResponse({
          friendCode: user.friend_code,
          friends: friendRows.map((f) => serializePublicPlayer(f)),
        });
      }

      if (path === '/api/friends' && method === 'POST') {
        const user = await this.authenticateRequest(request);
        if (!user) return jsonResponse({ error: 'unauthorized', message: '请先登录。' }, 401);
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', message: '请求格式错误。' }, 400);
        const codeRaw =
          typeof body.friendCode === 'string'
            ? body.friendCode
            : typeof body.friend_code === 'string'
              ? body.friend_code
              : '';
        const nickRaw = typeof body.nickname === 'string' ? body.nickname.trim() : '';
        const queryRaw = typeof body.query === 'string' ? body.query.trim() : '';

        let target: UserRow | null = null;
        if (codeRaw.trim()) target = this.getUserByFriendCode(codeRaw);
        if (!target && nickRaw) target = this.getUserByNickname(nickRaw);
        if (!target && queryRaw) {
          target = this.getUserByFriendCode(queryRaw) ?? this.getUserByNickname(queryRaw);
        }
        if (!target) {
          return jsonResponse({ error: 'friend_not_found', message: '未找到对应好友码或昵称的玩家。' }, 404);
        }
        if (target.id === user.id) {
          return jsonResponse({ error: 'cannot_add_self', message: '不能添加自己为好友。' }, 400);
        }
        this.ctx.storage.sql.exec(
          'INSERT OR IGNORE INTO friends (user_id, friend_id, created_at) VALUES (?, ?, ?)',
          user.id,
          target.id,
          Date.now()
        );
        const friendRows = this.ctx.storage.sql
          .exec<UserRow>(
            `SELECT u.* FROM users u INNER JOIN friends f ON f.friend_id = u.id WHERE f.user_id = ? ORDER BY f.created_at DESC`,
            user.id
          )
          .toArray();
        return jsonResponse(
          {
            friend: serializePublicPlayer(target),
            friends: friendRows.map((f) => serializePublicPlayer(f)),
          },
          201
        );
      }

      if (path.startsWith('/api/friends/') && method === 'DELETE') {
        const user = await this.authenticateRequest(request);
        if (!user) return jsonResponse({ error: 'unauthorized', message: '请先登录。' }, 401);
        const friendId = decodeURIComponent(path.slice('/api/friends/'.length));
        this.ctx.storage.sql.exec(
          'DELETE FROM friends WHERE user_id = ? AND friend_id = ?',
          user.id,
          friendId
        );
        return jsonResponse({ ok: true, removedId: friendId });
      }

      // ===== MODERATION =====
      if (path === '/api/moderation/blocks' && method === 'GET') {
        const user = await this.authenticateRequest(request);
        if (!user) return jsonResponse({ error: 'unauthorized', message: '请先登录。' }, 401);
        const rows = this.ctx.storage.sql
          .exec<BlockRow>('SELECT * FROM blocks WHERE user_id = ? ORDER BY created_at DESC', user.id)
          .toArray();
        return jsonResponse({
          blocks: rows.map((b) => ({
            id: b.id,
            blocked_user_id: b.blocked_user_id,
            blocked_nickname: b.blocked_nickname,
            reason: b.reason,
            created_at: new Date(b.created_at).toISOString(),
          })),
        });
      }

      if (path === '/api/moderation/blocks' && method === 'POST') {
        const user = await this.authenticateRequest(request);
        if (!user) return jsonResponse({ error: 'unauthorized', message: '请先登录。' }, 401);
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', message: '请求格式错误。' }, 400);
        const blockedUserId =
          typeof body.userId === 'string'
            ? body.userId.trim()
            : typeof body.blocked_user_id === 'string'
              ? body.blocked_user_id.trim()
              : null;
        const blockedNickname =
          typeof body.nickname === 'string'
            ? sanitizeText(body.nickname, 32)
            : typeof body.blocked_nickname === 'string'
              ? sanitizeText(body.blocked_nickname, 32)
              : null;
        const reason = typeof body.reason === 'string' ? sanitizeText(body.reason, 120) : null;
        if (!blockedUserId && !blockedNickname) {
          return jsonResponse({ error: 'invalid_target', message: '请提供需要屏蔽的玩家标识。' }, 400);
        }
        if (blockedUserId === user.id || (blockedNickname && blockedNickname.toLowerCase() === user.nickname_lower)) {
          return jsonResponse({ error: 'cannot_block_self', message: '不能屏蔽自己。' }, 400);
        }

        const existing = this.ctx.storage.sql
          .exec<BlockRow>(
            'SELECT * FROM blocks WHERE user_id = ? AND ((blocked_user_id IS NOT NULL AND blocked_user_id = ?) OR (blocked_nickname IS NOT NULL AND LOWER(blocked_nickname) = LOWER(?)))',
            user.id,
            blockedUserId ?? '',
            blockedNickname ?? ''
          )
          .toArray()[0];

        let blockId = existing?.id ?? `blk_${randomHex(8)}`;
        const now = Date.now();
        if (!existing) {
          this.ctx.storage.sql.exec(
            'INSERT INTO blocks (id, user_id, blocked_user_id, blocked_nickname, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            blockId,
            user.id,
            blockedUserId || null,
            blockedNickname || null,
            reason || null,
            now
          );
        }
        const rows = this.ctx.storage.sql
          .exec<BlockRow>('SELECT * FROM blocks WHERE user_id = ? ORDER BY created_at DESC', user.id)
          .toArray();
        return jsonResponse(
          {
            block: {
              id: blockId,
              blocked_user_id: blockedUserId || null,
              blocked_nickname: blockedNickname || null,
              reason: reason || null,
              created_at: new Date(existing?.created_at ?? now).toISOString(),
            },
            blocks: rows.map((b) => ({
              id: b.id,
              blocked_user_id: b.blocked_user_id,
              blocked_nickname: b.blocked_nickname,
              reason: b.reason,
              created_at: new Date(b.created_at).toISOString(),
            })),
          },
          201
        );
      }

      if (path.startsWith('/api/moderation/blocks/') && method === 'DELETE') {
        const user = await this.authenticateRequest(request);
        if (!user) return jsonResponse({ error: 'unauthorized', message: '请先登录。' }, 401);
        const target = decodeURIComponent(path.slice('/api/moderation/blocks/'.length));
        this.ctx.storage.sql.exec(
          'DELETE FROM blocks WHERE user_id = ? AND (id = ? OR blocked_user_id = ? OR LOWER(blocked_nickname) = LOWER(?))',
          user.id,
          target,
          target,
          target
        );
        return jsonResponse({ ok: true, unblocked: target });
      }

      if (path === '/api/moderation/reports' && method === 'POST') {
        const reporter = await this.authenticateRequest(request);
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', message: '请求格式错误。' }, 400);
        const targetUserId =
          typeof body.targetUserId === 'string'
            ? body.targetUserId.trim()
            : typeof body.target_user_id === 'string'
              ? body.target_user_id.trim()
              : null;
        const targetNickname =
          typeof body.targetNickname === 'string'
            ? sanitizeText(body.targetNickname, 32)
            : typeof body.target_nickname === 'string'
              ? sanitizeText(body.target_nickname, 32)
              : null;
        const roomId =
          typeof body.roomId === 'string'
            ? sanitizeText(body.roomId, 32)
            : typeof body.room_id === 'string'
              ? sanitizeText(body.room_id, 32)
              : null;
        const rawCategory = typeof body.category === 'string' ? body.category.trim().toLowerCase() : 'other';
        const category = REPORT_CATEGORIES.has(rawCategory) ? rawCategory : 'other';
        const details = typeof body.details === 'string' ? sanitizeText(body.details, 300) : null;

        if (!targetUserId && !targetNickname && !roomId) {
          return jsonResponse({ error: 'invalid_report', message: '请提供被举报玩家或房间信息。' }, 400);
        }
        const reportId = `rpt_${randomHex(8)}`;
        this.ctx.storage.sql.exec(
          'INSERT INTO reports (id, reporter_id, target_user_id, target_nickname, room_id, category, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          reportId,
          reporter?.id ?? null,
          targetUserId || null,
          targetNickname || null,
          roomId || null,
          category,
          details || null,
          Date.now()
        );
        return jsonResponse({ ok: true, reportId, message: '举报已收到，我们会尽快核查处理。' }, 201);
      }

      if (path === '/api/moderation/check' && method === 'POST') {
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', message: '请求格式错误。' }, 400);
        const text = typeof body.text === 'string' ? body.text : '';
        const kind = body.kind === 'roomName' ? 'roomName' : 'nickname';
        const res = kind === 'roomName' ? sanitizeRoomName(text) : sanitizeNickname(text, false);
        return jsonResponse({ ok: res.ok, sanitized: res.value, ...(res.reason ? { reason: res.reason } : {}) });
      }

      return jsonResponse({ error: 'not_found', message: '未知接口路径。' }, 404);
    } catch (err) {
      return jsonResponse(
        { error: 'internal_error', message: '服务暂忙，请稍后重试。', detail: err instanceof Error ? err.message : String(err) },
        500
      );
    }
  }
}
