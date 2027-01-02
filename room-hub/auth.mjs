// Open Account, Cloud Profile, Runs, Leaderboards, Friends & Store-Compliance Moderation service
// for local dev & CN hub (100% API parity with Cloudflare Worker AccountDO in worker/auth.ts).

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkProfanity, sanitizeNickname, sanitizeRoomName, sanitizeText } from './moderation.mjs';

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

function randomHex(byteCount) {
  return crypto.randomBytes(byteCount).toString('hex');
}

function randomBase64Url(byteCount) {
  return crypto.randomBytes(byteCount).toString('base64url');
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 32, 'sha256');
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.startsWith('pbkdf2_sha256$')) return false;
  const parts = stored.split('$');
  if (parts.length !== 4) return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 100_000) return false;
  const salt = Buffer.from(parts[2], 'hex');
  const expected = Buffer.from(parts[3], 'hex');
  const actual = crypto.pbkdf2Sync(password, salt, iterations, expected.length, 'sha256');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function signJwt(payload, secret) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const data = `${header}.${body}`;
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyJwt(token, secret) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts;
  const data = `${headerB64}.${bodyB64}`;
  try {
    const expectedSig = crypto.createHmac('sha256', secret).update(data).digest();
    const providedSig = Buffer.from(sigB64, 'base64url');
    if (expectedSig.length !== providedSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;
    const payload = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8'));
    if (typeof payload?.sub !== 'string' || typeof payload?.exp !== 'number') return null;
    if (Math.floor(Date.now() / 1000) >= payload.exp) return null;
    return { sub: payload.sub, gst: Number(payload.gst) || 0, exp: payload.exp };
  } catch {
    return null;
  }
}

function generateFriendCode() {
  const bytes = crypto.randomBytes(6);
  let code = 'SKY';
  for (let i = 0; i < 6; i++) {
    code += FRIEND_CODE_CHARS[bytes[i] % FRIEND_CODE_CHARS.length];
  }
  return code;
}

function generateResetCode() {
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += FRIEND_CODE_CHARS[bytes[i] % FRIEND_CODE_CHARS.length];
  }
  return out;
}

function normalizeFriendCode(raw) {
  return String(raw || '').trim().toUpperCase().replace(/[\s-]+/g, '');
}

function serializeUser(row) {
  return {
    id: row.id,
    user_id: row.id,
    email: row.email,
    is_guest: Boolean(row.is_guest),
    nickname: row.nickname,
    avatar_id: row.avatar_id,
    cape_color: row.cape_color,
    friend_code: row.friend_code,
    best_altitude: Number(row.best_altitude) || 0,
    best_summit_sec: row.best_summit_sec !== null && row.best_summit_sec !== undefined ? Number(row.best_summit_sec) : null,
    solo_chase_wins: Number(row.solo_chase_wins) || 0,
    online_chase_wins: Number(row.online_chase_wins) || 0,
    chase_matches: Number(row.chase_matches) || 0,
    best_endless_altitude: Number(row.best_endless_altitude) || 0,
    achievements: Array.isArray(row.achievements) ? [...row.achievements] : [],
    created_at: new Date(row.created_at).toISOString(),
    updated_at: new Date(row.updated_at).toISOString(),
  };
}

function serializePublicPlayer(row) {
  const totalWins = (Number(row.solo_chase_wins) || 0) + (Number(row.online_chase_wins) || 0);
  const matches = Number(row.chase_matches) || 0;
  return {
    user_id: row.id,
    nickname: row.nickname,
    avatar_id: row.avatar_id,
    cape_color: row.cape_color,
    friend_code: row.friend_code,
    is_guest: Boolean(row.is_guest),
    best_altitude: Number(row.best_altitude) || 0,
    best_summit_sec: row.best_summit_sec !== null && row.best_summit_sec !== undefined ? Number(row.best_summit_sec) : null,
    best_endless_altitude: Number(row.best_endless_altitude) || 0,
    solo_chase_wins: Number(row.solo_chase_wins) || 0,
    online_chase_wins: Number(row.online_chase_wins) || 0,
    total_chase_wins: totalWins,
    chase_matches: matches,
    win_rate: matches > 0 ? Math.round((totalWins / matches) * 1000) / 10 : 0,
  };
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    let exceeded = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_JSON_BYTES) {
        exceeded = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (exceeded) return resolve(null);
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return resolve(parsed);
        return resolve(null);
      } catch {
        return resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

function sendJson(res, body, status = 200) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

function isLocalReq(req) {
  const host = String(req.headers.host || '').toLowerCase();
  return host.startsWith('localhost') || host.startsWith('127.0.0.1') || host.startsWith('[::1]');
}

export class AccountService {
  constructor(options = {}) {
    const defaultPath = path.join(os.homedir(), '.sky-chain-parkour', 'accounts.json');
    const configured = options.storePath ?? process.env.ACCOUNT_STORE_PATH ?? defaultPath;
    this.memoryOnly = configured === ':memory:';
    this.storePath = this.memoryOnly ? null : configured;
    this.data = {
      meta: {},
      users: [],
      refreshTokens: [],
      passwordResets: [],
      runs: [],
      friends: [],
      blocks: [],
      reports: [],
    };
    this.load();
    this.ensureInitialized();
  }

  load() {
    if (this.memoryOnly || !this.storePath) return;
    try {
      if (fs.existsSync(this.storePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          this.data = {
            meta: parsed.meta || {},
            users: Array.isArray(parsed.users) ? parsed.users : [],
            refreshTokens: Array.isArray(parsed.refreshTokens) ? parsed.refreshTokens : [],
            passwordResets: Array.isArray(parsed.passwordResets) ? parsed.passwordResets : [],
            runs: Array.isArray(parsed.runs) ? parsed.runs : [],
            friends: Array.isArray(parsed.friends) ? parsed.friends : [],
            blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
            reports: Array.isArray(parsed.reports) ? parsed.reports : [],
          };
        }
      }
    } catch {
      // Fall back to fresh state if file is unreadable
    }
  }

  save() {
    if (this.memoryOnly || !this.storePath) return;
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const tmp = `${this.storePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data), 'utf8');
      fs.renameSync(tmp, this.storePath);
    } catch {
      // Ignore disk write failure on read-only FS
    }
  }

  ensureInitialized() {
    let changed = false;
    if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 16) {
      this.jwtSecret = process.env.JWT_SECRET;
    } else if (this.data.meta.jwt_secret) {
      this.jwtSecret = this.data.meta.jwt_secret;
    } else {
      this.jwtSecret = randomHex(32);
      this.data.meta.jwt_secret = this.jwtSecret;
      changed = true;
    }

    if (this.data.meta.seed_v1 !== '1') {
      this.seedInitialAccounts();
      this.data.meta.seed_v1 = '1';
      changed = true;
    }
    if (changed) this.save();
  }

  seedInitialAccounts() {
    const now = Date.now();
    const reviewerHash = process.env.REVIEWER_PASSWORD
      ? hashPassword(process.env.REVIEWER_PASSWORD)
      : REVIEWER_PASSWORD_HASH;
    const seeds = [
      {
        id: 'usr_reviewer_global',
        email: REVIEWER_EMAIL,
        password_hash: reviewerHash,
        is_guest: false,
        nickname: 'SkyReviewer',
        nickname_lower: 'skyreviewer',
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
        created_at: now,
        updated_at: now,
      },
      {
        id: 'usr_seed_cloud',
        email: 'seed-cloud@skychain.invalid',
        password_hash: 'disabled',
        is_guest: false,
        nickname: '云端行者',
        nickname_lower: '云端行者',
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
        created_at: now,
        updated_at: now,
      },
      {
        id: 'usr_seed_wind',
        email: 'seed-wind@skychain.invalid',
        password_hash: 'disabled',
        is_guest: false,
        nickname: '风脊猎手',
        nickname_lower: '风脊猎手',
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
        created_at: now,
        updated_at: now,
      },
      {
        id: 'usr_seed_star',
        email: 'seed-star@skychain.invalid',
        password_hash: 'disabled',
        is_guest: false,
        nickname: '星穹旅人',
        nickname_lower: '星穹旅人',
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
        created_at: now,
        updated_at: now,
      },
    ];
    for (const s of seeds) {
      if (!this.data.users.some((u) => u.id === s.id || u.email === s.email)) {
        this.data.users.push(s);
      }
    }
    if (!this.data.friends.some((f) => f.user_id === 'usr_reviewer_global' && f.friend_id === 'usr_seed_cloud')) {
      this.data.friends.push({ user_id: 'usr_reviewer_global', friend_id: 'usr_seed_cloud', created_at: now });
    }
  }

  getUserById(id) {
    return this.data.users.find((u) => u.id === id) ?? null;
  }

  getUserByEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    return this.data.users.find((u) => u.email === clean) ?? null;
  }

  getUserByNickname(nickname) {
    const clean = String(nickname || '').trim().toLowerCase();
    return this.data.users.find((u) => u.nickname_lower === clean) ?? null;
  }

  getUserByFriendCode(code) {
    const norm = normalizeFriendCode(code);
    return this.data.users.find((u) => u.friend_code === norm) ?? null;
  }

  allocateFriendCode() {
    for (let i = 0; i < 16; i++) {
      const code = generateFriendCode();
      if (!this.getUserByFriendCode(code)) return code;
    }
    return `SKY${randomHex(4).toUpperCase()}`;
  }

  allocateGuestNickname(preferred) {
    if (preferred) {
      const clean = sanitizeNickname(preferred, true);
      if (clean.ok && !this.getUserByNickname(clean.value)) return clean.value;
    }
    for (let i = 0; i < 16; i++) {
      const candidate = `旅人_${generateFriendCode().slice(3, 7)}`;
      if (!this.getUserByNickname(candidate)) return candidate;
    }
    return `旅人_${randomHex(3).toUpperCase()}`;
  }

  issueTokens(user) {
    const nowSec = Math.floor(Date.now() / 1000);
    const accessToken = signJwt(
      {
        sub: user.id,
        gst: user.is_guest ? 1 : 0,
        iat: nowSec,
        exp: nowSec + ACCESS_TOKEN_TTL_SEC,
        jti: randomHex(8),
      },
      this.jwtSecret
    );
    const refreshToken = `skr_${randomBase64Url(32)}`;
    const nowMs = Date.now();
    this.data.refreshTokens.push({
      id: `rt_${randomHex(10)}`,
      user_id: user.id,
      token_hash: sha256Hex(refreshToken),
      expires_at: nowMs + REFRESH_TOKEN_TTL_MS,
      created_at: nowMs,
      revoked_at: null,
    });
    this.save();
    return { accessToken, refreshToken, expiresIn: ACCESS_TOKEN_TTL_SEC };
  }

  authenticateRequest(req) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    if (!token) return null;
    const claims = verifyJwt(token, this.jwtSecret);
    if (!claims) return null;
    return this.getUserById(claims.sub);
  }

  async handleRequest(req, res, url) {
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      // ===== AUTH =====
      if (pathname === '/api/auth/register' && method === 'POST') {
        const body = await readJsonBody(req);
        if (!body) return sendJson(res, { error: 'invalid_json', message: '请求格式错误。' }, 400);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const rawNickname = typeof body.nickname === 'string' ? body.nickname : '';
        const rawAvatar =
          typeof body.avatar_id === 'string'
            ? body.avatar_id
            : typeof body.avatarId === 'string'
              ? body.avatarId
              : 'adventurer_amber';
        const rawCape =
          typeof body.cape_color === 'string'
            ? body.cape_color
            : typeof body.capeColor === 'string'
              ? body.capeColor
              : '#d4a853';

        if (!EMAIL_RE.test(email) || email.length > 120) {
          return sendJson(res, { error: 'invalid_email', message: '请输入有效的电子邮箱地址。' }, 400);
        }
        if (password.length < 8 || password.length > 128) {
          return sendJson(res, { error: 'weak_password', message: '密码长度需在 8 到 128 位之间。' }, 400);
        }
        const nickCheck = sanitizeNickname(rawNickname, true);
        if (!nickCheck.ok) {
          return sendJson(res, { error: 'invalid_nickname', message: nickCheck.reason || '昵称无效。' }, 400);
        }
        if (this.getUserByEmail(email)) {
          return sendJson(res, { error: 'email_taken', message: '该邮箱已被注册，请直接登录。' }, 409);
        }
        if (this.getUserByNickname(nickCheck.value)) {
          return sendJson(res, { error: 'nickname_taken', message: '该昵称已被占用，请更换一个昵称。' }, 409);
        }

        const now = Date.now();
        const user = {
          id: `usr_${randomHex(10)}`,
          email,
          password_hash: hashPassword(password),
          is_guest: false,
          nickname: nickCheck.value,
          nickname_lower: nickCheck.value.toLowerCase(),
          avatar_id: AVATAR_IDS.has(rawAvatar) ? rawAvatar : 'adventurer_amber',
          cape_color: HEX_COLOR_RE.test(rawCape) ? rawCape.toLowerCase() : '#d4a853',
          friend_code: this.allocateFriendCode(),
          best_altitude: 0,
          best_summit_sec: null,
          solo_chase_wins: 0,
          online_chase_wins: 0,
          chase_matches: 0,
          best_endless_altitude: 0,
          achievements: [],
          created_at: now,
          updated_at: now,
        };
        this.data.users.push(user);
        const tokens = this.issueTokens(user);
        return sendJson(res, { ...tokens, user: serializeUser(user) }, 201);
      }

      if (pathname === '/api/auth/login' && method === 'POST') {
        const body = await readJsonBody(req);
        if (!body) return sendJson(res, { error: 'invalid_json', message: '请求格式错误。' }, 400);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        if (!email || !password) {
          return sendJson(res, { error: 'invalid_credentials', message: '请输入邮箱与密码。' }, 400);
        }
        const user = this.getUserByEmail(email);
        if (!user || !verifyPassword(password, user.password_hash)) {
          return sendJson(res, { error: 'invalid_credentials', message: '邮箱或密码错误。' }, 401);
        }
        const tokens = this.issueTokens(user);
        return sendJson(res, { ...tokens, user: serializeUser(user) }, 200);
      }

      if (pathname === '/api/auth/guest' && method === 'POST') {
        const body = (await readJsonBody(req)) ?? {};
        const preferred = typeof body.nickname === 'string' ? body.nickname : undefined;
        if (preferred) {
          const prof = checkProfanity(preferred);
          if (!prof.ok) {
            return sendJson(res, { error: 'profanity_rejected', message: prof.reason || '昵称包含敏感词。' }, 400);
          }
        }
        const rawAvatar = typeof body.avatar_id === 'string' ? body.avatar_id : 'adventurer_amber';
        const nickname = this.allocateGuestNickname(preferred);
        const now = Date.now();
        const user = {
          id: `gst_${randomHex(10)}`,
          email: null,
          password_hash: null,
          is_guest: true,
          nickname,
          nickname_lower: nickname.toLowerCase(),
          avatar_id: AVATAR_IDS.has(rawAvatar) ? rawAvatar : 'adventurer_amber',
          cape_color: '#d4a853',
          friend_code: this.allocateFriendCode(),
          best_altitude: 0,
          best_summit_sec: null,
          solo_chase_wins: 0,
          online_chase_wins: 0,
          chase_matches: 0,
          best_endless_altitude: 0,
          achievements: [],
          created_at: now,
          updated_at: now,
        };
        this.data.users.push(user);
        const tokens = this.issueTokens(user);
        return sendJson(res, { ...tokens, user: serializeUser(user) }, 201);
      }

      if (pathname === '/api/auth/upgrade' && method === 'POST') {
        const user = this.authenticateRequest(req);
        if (!user) return sendJson(res, { error: 'unauthorized', message: '请先登录或创建游客会话。' }, 401);
        if (!user.is_guest) {
          return sendJson(res, { error: 'already_registered', message: '当前已是正式账号，无需升级。' }, 400);
        }
        const body = await readJsonBody(req);
        if (!body) return sendJson(res, { error: 'invalid_json', message: '请求格式错误。' }, 400);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const rawNickname = typeof body.nickname === 'string' && body.nickname.trim() ? body.nickname : user.nickname;

        if (!EMAIL_RE.test(email) || email.length > 120) {
          return sendJson(res, { error: 'invalid_email', message: '请输入有效的电子邮箱地址。' }, 400);
        }
        if (password.length < 8 || password.length > 128) {
          return sendJson(res, { error: 'weak_password', message: '密码长度需在 8 到 128 位之间。' }, 400);
        }
        const nickCheck = sanitizeNickname(rawNickname, true);
        if (!nickCheck.ok) {
          return sendJson(res, { error: 'invalid_nickname', message: nickCheck.reason || '昵称无效。' }, 400);
        }
        const existingEmail = this.getUserByEmail(email);
        if (existingEmail && existingEmail.id !== user.id) {
          return sendJson(res, { error: 'email_taken', message: '该邮箱已被注册。' }, 409);
        }
        const existingNick = this.getUserByNickname(nickCheck.value);
        if (existingNick && existingNick.id !== user.id) {
          return sendJson(res, { error: 'nickname_taken', message: '该昵称已被占用。' }, 409);
        }

        user.email = email;
        user.password_hash = hashPassword(password);
        user.is_guest = false;
        user.nickname = nickCheck.value;
        user.nickname_lower = nickCheck.value.toLowerCase();
        user.updated_at = Date.now();
        const tokens = this.issueTokens(user);
        return sendJson(res, { ...tokens, user: serializeUser(user) }, 200);
      }

      if (pathname === '/api/auth/refresh' && method === 'POST') {
        const body = await readJsonBody(req);
        if (!body) return sendJson(res, { error: 'invalid_json', message: '请求格式错误。' }, 400);
        const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken.trim() : '';
        if (!refreshToken) {
          return sendJson(res, { error: 'invalid_refresh_token', message: '缺少刷新凭据。' }, 401);
        }
        const hash = sha256Hex(refreshToken);
        const now = Date.now();
        const row = this.data.refreshTokens.find((t) => t.token_hash === hash);
        if (!row || row.revoked_at !== null || row.expires_at <= now) {
          return sendJson(res, { error: 'invalid_refresh_token', message: '登录会话已过期，请重新登录。' }, 401);
        }
        const user = this.getUserById(row.user_id);
        if (!user) {
          return sendJson(res, { error: 'invalid_refresh_token', message: '账号不存在或已注销。' }, 401);
        }
        row.revoked_at = now;
        const tokens = this.issueTokens(user);
        return sendJson(res, { ...tokens, user: serializeUser(user) }, 200);
      }

      if (pathname === '/api/auth/forgot-password' && method === 'POST') {
        const body = await readJsonBody(req);
        if (!body) return sendJson(res, { error: 'invalid_json', message: '请求格式错误。' }, 400);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const rawFriendCode =
          typeof body.friendCode === 'string'
            ? body.friendCode
            : typeof body.friend_code === 'string'
              ? body.friend_code
              : '';
        if (!EMAIL_RE.test(email)) {
          return sendJson(res, { error: 'invalid_email', message: '请输入有效的邮箱地址。' }, 400);
        }
        const user = this.getUserByEmail(email);
        const localMode = isLocalReq(req);
        if (!user || user.is_guest) {
          if (rawFriendCode.trim()) {
            return sendJson(res, { error: 'invalid_recovery_key', message: '邮箱或好友码恢复密钥不匹配。' }, 400);
          }
          return sendJson(res, {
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
          return sendJson(res, { error: 'invalid_recovery_key', message: '邮箱或好友码恢复密钥不匹配。' }, 400);
        }
        if (!friendCodeMatched && !localMode) {
          return sendJson(res, {
            ok: true,
            requiresFriendCode: true,
            delivery: 'verification_required',
            message: '请输入个人资料中的好友码（恢复密钥）以立即获取重置码，或联系 support@wzdong.xyz。',
          });
        }
        const now = Date.now();
        for (const r of this.data.passwordResets) {
          if (r.user_id === user.id && r.used_at === null) r.used_at = now;
        }
        const resetCode = generateResetCode();
        this.data.passwordResets.push({
          id: `rst_${randomHex(8)}`,
          user_id: user.id,
          code_hash: sha256Hex(resetCode),
          expires_at: now + RESET_CODE_TTL_MS,
          used_at: null,
          created_at: now,
        });
        this.save();
        return sendJson(res, {
          ok: true,
          resetCode,
          expiresInSec: Math.floor(RESET_CODE_TTL_MS / 1000),
          delivery: friendCodeMatched ? 'recovery_key' : 'local_preview',
          message: '身份验证通过，请在 15 分钟内使用重置码设置新密码。',
        });
      }

      if (pathname === '/api/auth/reset-password' && method === 'POST') {
        const body = await readJsonBody(req);
        if (!body) return sendJson(res, { error: 'invalid_json', message: '请求格式错误。' }, 400);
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
          return sendJson(res, { error: 'invalid_reset_code', message: '请填写完整的邮箱和重置码。' }, 400);
        }
        if (newPassword.length < 8 || newPassword.length > 128) {
          return sendJson(res, { error: 'weak_password', message: '新密码长度需在 8 到 128 位之间。' }, 400);
        }
        const user = this.getUserByEmail(email);
        if (!user) {
          return sendJson(res, { error: 'invalid_reset_code', message: '重置码无效或已过期。' }, 400);
        }
        const codeHash = sha256Hex(rawCode.trim().toUpperCase());
        const now = Date.now();
        const resetRow = this.data.passwordResets.find(
          (r) => r.user_id === user.id && r.code_hash === codeHash && r.used_at === null && r.expires_at > now
        );
        if (!resetRow) {
          return sendJson(res, { error: 'invalid_reset_code', message: '重置码无效或已过期。' }, 400);
        }
        user.password_hash = hashPassword(newPassword);
        user.updated_at = now;
        resetRow.used_at = now;
        for (const t of this.data.refreshTokens) {
          if (t.user_id === user.id && t.revoked_at === null) t.revoked_at = now;
        }
        this.save();
        return sendJson(res, { ok: true, message: '密码已重置，请使用新密码登录。' });
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        const body = (await readJsonBody(req)) ?? {};
        const now = Date.now();
        if (typeof body.refreshToken === 'string' && body.refreshToken.trim()) {
          const hash = sha256Hex(body.refreshToken.trim());
          for (const t of this.data.refreshTokens) {
            if (t.token_hash === hash && t.revoked_at === null) t.revoked_at = now;
          }
        }
        if (body.allDevices === true) {
          const user = this.authenticateRequest(req);
          if (user) {
            for (const t of this.data.refreshTokens) {
              if (t.user_id === user.id && t.revoked_at === null) t.revoked_at = now;
            }
          }
        }
        this.save();
        return sendJson(res, { ok: true });
      }

      if (pathname === '/api/account' && method === 'DELETE') {
        const user = this.authenticateRequest(req);
        if (!user) return sendJson(res, { error: 'unauthorized', message: '请先登录需要注销的账号。' }, 401);
        const body = await readJsonBody(req);
        if (!body) return sendJson(res, { error: 'invalid_json', message: '请求格式错误。' }, 400);
        const confirmText = typeof body.confirmText === 'string' ? body.confirmText.trim() : '';
        if (confirmText.toUpperCase() !== 'DELETE' && confirmText !== '删除账号') {
          return sendJson(
            res,
            { error: 'confirmation_required', message: '请输入 DELETE 或“删除账号”以确认永久注销。' },
            400
          );
        }
        if (!user.is_guest) {
          const password = typeof body.password === 'string' ? body.password : '';
          if (!verifyPassword(password, user.password_hash)) {
            return sendJson(res, { error: 'invalid_password', message: '密码验证失败，无法注销账号。' }, 403);
          }
        }
        const uid = user.id;
        this.data.refreshTokens = this.data.refreshTokens.filter((t) => t.user_id !== uid);
        this.data.passwordResets = this.data.passwordResets.filter((r) => r.user_id !== uid);
        this.data.runs = this.data.runs.filter((r) => r.user_id !== uid);
        this.data.friends = this.data.friends.filter((f) => f.user_id !== uid && f.friend_id !== uid);
        this.data.blocks = this.data.blocks.filter((b) => b.user_id !== uid && b.blocked_user_id !== uid);
        for (const r of this.data.reports) {
          if (r.reporter_id === uid) r.reporter_id = null;
        }
        this.data.users = this.data.users.filter((u) => u.id !== uid);
        this.save();
        return sendJson(res, { ok: true, deleted: true, deletedUserId: uid });
      }

      // ===== PROFILE =====
      if (pathname === '/api/profile' && method === 'GET') {
        const user = this.authenticateRequest(req);
        if (!user) return sendJson(res, { error: 'unauthorized', message: '请先登录。' }, 401);
        return sendJson(res, { user: serializeUser(user) });
      }

      if (pathname === '/api/profile' && (method === 'PATCH' || method === 'PUT')) {
        const user = this.authenticateRequest(req);
        if (!user) return sendJson(res, { error: 'unauthorized', message: '请先登录。' }, 401);
        const body = await readJsonBody(req);
        if (!body) return sendJson(res, { error: 'invalid_json', message: '请求格式错误。' }, 400);

        if (typeof body.nickname === 'string') {
          const check = sanitizeNickname(body.nickname, true);
          if (!check.ok) {
            return sendJson(res, { error: 'invalid_nickname', message: check.reason || '昵称无效。' }, 400);
          }
          const existing = this.getUserByNickname(check.value);
          if (existing && existing.id !== user.id) {
            return sendJson(res, { error: 'nickname_taken', message: '该昵称已被占用。' }, 409);
          }
          user.nickname = check.value;
          user.nickname_lower = check.value.toLowerCase();
        }

        const rawAvatar =
          typeof body.avatar_id === 'string'
            ? body.avatar_id
            : typeof body.avatarId === 'string'
              ? body.avatarId
              : undefined;
        if (rawAvatar !== undefined) {
          if (!AVATAR_IDS.has(rawAvatar)) {
            return sendJson(res, { error: 'invalid_avatar', message: '所选角色头像预设无效。' }, 400);
          }
          user.avatar_id = rawAvatar;
        }

        const rawCape =
          typeof body.cape_color === 'string'
            ? body.cape_color
            : typeof body.capeColor === 'string'
              ? body.capeColor
              : undefined;
        if (rawCape !== undefined) {
          if (!HEX_COLOR_RE.test(rawCape)) {
            return sendJson(res, { error: 'invalid_cape_color', message: '披风颜色格式必须为 #RRGGBB。' }, 400);
          }
          user.cape_color = rawCape.toLowerCase();
        }

        user.updated_at = Date.now();
        this.save();
        return sendJson(res, { user: serializeUser(user) });
      }

      // ===== RUNS & CLOUD STATS =====
      if (pathname === '/api/runs' && method === 'GET') {
        const user = this.authenticateRequest(req);
        if (!user) return sendJson(res, { error: 'unauthorized', message: '请先登录。' }, 401);
        const rows = this.data.runs
          .filter((r) => r.user_id === user.id)
          .sort((a, b) => b.created_at - a.created_at)
          .slice(0, 20);
        return sendJson(res, {
          runs: rows.map((r) => ({
            id: r.id,
            mode: r.mode,
            altitude: r.altitude,
            summit_sec: r.summit_sec,
            won: Boolean(r.won),
            role: r.role,
            room_id: r.room_id,
            created_at: new Date(r.created_at).toISOString(),
          })),
        });
      }

      if (pathname === '/api/runs' && method === 'POST') {
        const user = this.authenticateRequest(req);
        if (!user) return sendJson(res, { error: 'unauthorized', message: '请先登录。' }, 401);
        const body = await readJsonBody(req);
        if (!body) return sendJson(res, { error: 'invalid_json', message: '请求格式错误。' }, 400);

        const mode = typeof body.mode === 'string' ? body.mode.trim() : '';
        if (!RUN_MODES.has(mode)) {
          return sendJson(res, { error: 'invalid_mode', message: '无效的对局模式。' }, 400);
        }
        const altitude = Number(body.altitude);
        if (!Number.isFinite(altitude) || altitude < 0 || altitude > 50_000) {
          return sendJson(res, { error: 'invalid_altitude', message: '海拔数值超出合理范围。' }, 400);
        }
        const roundedAlt = Math.round(altitude * 10) / 10;

        let summitSec = null;
        if (body.summit_sec !== undefined && body.summit_sec !== null && body.summit_sec !== '') {
          const sec = Number(body.summit_sec);
          if (!Number.isFinite(sec) || sec < 15 || sec > 86_400) {
            return sendJson(res, { error: 'invalid_summit_sec', message: '登顶耗时数值超出合理范围。' }, 400);
          }
          summitSec = Math.round(sec * 10) / 10;
        }
        const won = body.won === true;
        const role = typeof body.role === 'string' ? sanitizeText(body.role, 16) : null;
        const roomId = typeof body.room_id === 'string' ? sanitizeText(body.room_id, 32) : null;

        user.best_altitude = Math.max(Number(user.best_altitude) || 0, roundedAlt);
        if (summitSec !== null) {
          user.best_summit_sec =
            user.best_summit_sec === null || user.best_summit_sec === undefined
              ? summitSec
              : Math.min(Number(user.best_summit_sec), summitSec);
        }
        if (mode === 'endless') {
          user.best_endless_altitude = Math.max(Number(user.best_endless_altitude) || 0, roundedAlt);
        }
        if (mode === 'ai_chase') {
          user.chase_matches = (Number(user.chase_matches) || 0) + 1;
          if (won) user.solo_chase_wins = (Number(user.solo_chase_wins) || 0) + 1;
        } else if (mode === 'online_chase') {
          user.chase_matches = (Number(user.chase_matches) || 0) + 1;
          if (won) user.online_chase_wins = (Number(user.online_chase_wins) || 0) + 1;
        }

        const achSet = new Set(Array.isArray(user.achievements) ? user.achievements : []);
        if (Array.isArray(body.achievements)) {
          for (const a of body.achievements) {
            if (typeof a === 'string' && KNOWN_ACHIEVEMENTS.has(a)) achSet.add(a);
          }
        }
        if (summitSec !== null) achSet.add('first_summit');
        if (user.best_altitude >= 100) achSet.add('altitude_100');
        if (user.best_endless_altitude >= 200) achSet.add('endless_200');
        if ((user.solo_chase_wins || 0) + (user.online_chase_wins || 0) >= 1) achSet.add('chase_first_win');
        if ((user.solo_chase_wins || 0) + (user.online_chase_wins || 0) >= 5) achSet.add('chase_master');
        if (mode === 'coop' && summitSec !== null) achSet.add('team_climber');
        user.achievements = [...achSet];

        const now = Date.now();
        user.updated_at = now;
        const run = {
          id: `run_${randomHex(10)}`,
          user_id: user.id,
          mode,
          altitude: roundedAlt,
          summit_sec: summitSec,
          won,
          role,
          room_id: roomId,
          created_at: now,
        };
        this.data.runs.push(run);
        this.save();
        return sendJson(
          res,
          {
            run: { ...run, created_at: new Date(now).toISOString() },
            user: serializeUser(user),
          },
          201
        );
      }

      // ===== LEADERBOARD =====
      if (pathname === '/api/leaderboard' && method === 'GET') {
        const rawBoard = url.searchParams.get('board') || url.searchParams.get('type') || 'summit';
        const board = rawBoard === 'endless' || rawBoard === 'chase' ? rawBoard : 'summit';
        const scope = url.searchParams.get('scope') === 'friends' ? 'friends' : 'global';
        const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') || 50) || 50));

        const viewer = this.authenticateRequest(req);
        if (scope === 'friends' && !viewer) {
          return sendJson(res, { error: 'unauthorized', message: '查看好友榜需要先登录。' }, 401);
        }

        const blockedIds = new Set();
        const blockedNames = new Set();
        if (viewer) {
          for (const b of this.data.blocks) {
            if (b.user_id !== viewer.id) continue;
            if (b.blocked_user_id) blockedIds.add(b.blocked_user_id);
            if (b.blocked_nickname) blockedNames.add(b.blocked_nickname.toLowerCase());
          }
        }

        let rows;
        if (scope === 'friends' && viewer) {
          const allowed = new Set([viewer.id]);
          for (const f of this.data.friends) {
            if (f.user_id === viewer.id) allowed.add(f.friend_id);
          }
          rows = this.data.users.filter((u) => allowed.has(u.id));
        } else {
          rows = this.data.users;
        }

        const filtered = rows.filter(
          (u) => !blockedIds.has(u.id) && !blockedNames.has(u.nickname_lower)
        );

        let eligible = [];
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

        const ranked = eligible.map((item, idx) => ({ ...item, rank: idx + 1 }));
        const myEntry = viewer ? ranked.find((e) => e.user_id === viewer.id) ?? null : null;
        return sendJson(res, {
          board,
          scope,
          entries: ranked.slice(0, limit),
          myRank: myEntry?.rank ?? null,
          myEntry,
          updatedAt: new Date().toISOString(),
        });
      }

      // ===== FRIENDS =====
      if (pathname === '/api/friends' && method === 'GET') {
        const user = this.authenticateRequest(req);
        if (!user) return sendJson(res, { error: 'unauthorized', message: '请先登录。' }, 401);
        const ids = this.data.friends
          .filter((f) => f.user_id === user.id)
          .sort((a, b) => b.created_at - a.created_at)
          .map((f) => f.friend_id);
        const friends = ids.map((id) => this.getUserById(id)).filter(Boolean).map((u) => serializePublicPlayer(u));
        return sendJson(res, { friendCode: user.friend_code, friends });
      }

      if (pathname === '/api/friends' && method === 'POST') {
        const user = this.authenticateRequest(req);
        if (!user) return sendJson(res, { error: 'unauthorized', message: '请先登录。' }, 401);
        const body = await readJsonBody(req);
        if (!body) return sendJson(res, { error: 'invalid_json', message: '请求格式错误。' }, 400);
        const codeRaw =
          typeof body.friendCode === 'string'
            ? body.friendCode
            : typeof body.friend_code === 'string'
              ? body.friend_code
              : '';
        const nickRaw = typeof body.nickname === 'string' ? body.nickname.trim() : '';
        const queryRaw = typeof body.query === 'string' ? body.query.trim() : '';

        let target = null;
        if (codeRaw.trim()) target = this.getUserByFriendCode(codeRaw);
        if (!target && nickRaw) target = this.getUserByNickname(nickRaw);
        if (!target && queryRaw) {
          target = this.getUserByFriendCode(queryRaw) ?? this.getUserByNickname(queryRaw);
        }
        if (!target) {
          return sendJson(res, { error: 'friend_not_found', message: '未找到对应好友码或昵称的玩家。' }, 404);
        }
        if (target.id === user.id) {
          return sendJson(res, { error: 'cannot_add_self', message: '不能添加自己为好友。' }, 400);
        }
        if (!this.data.friends.some((f) => f.user_id === user.id && f.friend_id === target.id)) {
          this.data.friends.push({ user_id: user.id, friend_id: target.id, created_at: Date.now() });
          this.save();
        }
        const ids = this.data.friends
          .filter((f) => f.user_id === user.id)
          .sort((a, b) => b.created_at - a.created_at)
          .map((f) => f.friend_id);
        const friends = ids.map((id) => this.getUserById(id)).filter(Boolean).map((u) => serializePublicPlayer(u));
        return sendJson(res, { friend: serializePublicPlayer(target), friends }, 201);
      }

      if (pathname.startsWith('/api/friends/') && method === 'DELETE') {
        const user = this.authenticateRequest(req);
        if (!user) return sendJson(res, { error: 'unauthorized', message: '请先登录。' }, 401);
        const friendId = decodeURIComponent(pathname.slice('/api/friends/'.length));
        this.data.friends = this.data.friends.filter(
          (f) => !(f.user_id === user.id && f.friend_id === friendId)
        );
        this.save();
        return sendJson(res, { ok: true, removedId: friendId });
      }

      // ===== MODERATION =====
      if (pathname === '/api/moderation/blocks' && method === 'GET') {
        const user = this.authenticateRequest(req);
        if (!user) return sendJson(res, { error: 'unauthorized', message: '请先登录。' }, 401);
        const rows = this.data.blocks
          .filter((b) => b.user_id === user.id)
          .sort((a, b) => b.created_at - a.created_at);
        return sendJson(res, {
          blocks: rows.map((b) => ({
            id: b.id,
            blocked_user_id: b.blocked_user_id,
            blocked_nickname: b.blocked_nickname,
            reason: b.reason,
            created_at: new Date(b.created_at).toISOString(),
          })),
        });
      }

      if (pathname === '/api/moderation/blocks' && method === 'POST') {
        const user = this.authenticateRequest(req);
        if (!user) return sendJson(res, { error: 'unauthorized', message: '请先登录。' }, 401);
        const body = await readJsonBody(req);
        if (!body) return sendJson(res, { error: 'invalid_json', message: '请求格式错误。' }, 400);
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
          return sendJson(res, { error: 'invalid_target', message: '请提供需要屏蔽的玩家标识。' }, 400);
        }
        if (blockedUserId === user.id || (blockedNickname && blockedNickname.toLowerCase() === user.nickname_lower)) {
          return sendJson(res, { error: 'cannot_block_self', message: '不能屏蔽自己。' }, 400);
        }

        let existing = this.data.blocks.find(
          (b) =>
            b.user_id === user.id &&
            ((blockedUserId && b.blocked_user_id === blockedUserId) ||
              (blockedNickname && b.blocked_nickname && b.blocked_nickname.toLowerCase() === blockedNickname.toLowerCase()))
        );
        if (!existing) {
          existing = {
            id: `blk_${randomHex(8)}`,
            user_id: user.id,
            blocked_user_id: blockedUserId || null,
            blocked_nickname: blockedNickname || null,
            reason: reason || null,
            created_at: Date.now(),
          };
          this.data.blocks.push(existing);
          this.save();
        }
        const rows = this.data.blocks
          .filter((b) => b.user_id === user.id)
          .sort((a, b) => b.created_at - a.created_at);
        return sendJson(
          res,
          {
            block: { ...existing, created_at: new Date(existing.created_at).toISOString() },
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

      if (pathname.startsWith('/api/moderation/blocks/') && method === 'DELETE') {
        const user = this.authenticateRequest(req);
        if (!user) return sendJson(res, { error: 'unauthorized', message: '请先登录。' }, 401);
        const target = decodeURIComponent(pathname.slice('/api/moderation/blocks/'.length));
        const lower = target.toLowerCase();
        this.data.blocks = this.data.blocks.filter(
          (b) =>
            !(
              b.user_id === user.id &&
              (b.id === target ||
                b.blocked_user_id === target ||
                (b.blocked_nickname && b.blocked_nickname.toLowerCase() === lower))
            )
        );
        this.save();
        return sendJson(res, { ok: true, unblocked: target });
      }

      if (pathname === '/api/moderation/reports' && method === 'POST') {
        const reporter = this.authenticateRequest(req);
        const body = await readJsonBody(req);
        if (!body) return sendJson(res, { error: 'invalid_json', message: '请求格式错误。' }, 400);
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
          return sendJson(res, { error: 'invalid_report', message: '请提供被举报玩家或房间信息。' }, 400);
        }
        const reportId = `rpt_${randomHex(8)}`;
        this.data.reports.push({
          id: reportId,
          reporter_id: reporter?.id ?? null,
          target_user_id: targetUserId || null,
          target_nickname: targetNickname || null,
          room_id: roomId || null,
          category,
          details: details || null,
          created_at: Date.now(),
        });
        this.save();
        return sendJson(res, { ok: true, reportId, message: '举报已收到，我们会尽快核查处理。' }, 201);
      }

      if (pathname === '/api/moderation/check' && method === 'POST') {
        const body = await readJsonBody(req);
        if (!body) return sendJson(res, { error: 'invalid_json', message: '请求格式错误。' }, 400);
        const text = typeof body.text === 'string' ? body.text : '';
        const kind = body.kind === 'roomName' ? 'roomName' : 'nickname';
        const check = kind === 'roomName' ? sanitizeRoomName(text) : sanitizeNickname(text, false);
        return sendJson(res, { ok: check.ok, sanitized: check.value, ...(check.reason ? { reason: check.reason } : {}) });
      }

      return sendJson(res, { error: 'not_found', message: '未知接口路径。' }, 404);
    } catch (err) {
      return sendJson(
        res,
        { error: 'internal_error', message: '服务暂忙，请稍后重试。', detail: err instanceof Error ? err.message : String(err) },
        500
      );
    }
  }
}
