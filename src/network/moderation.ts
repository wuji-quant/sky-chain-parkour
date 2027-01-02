// Client-side moderation & UGC profanity helper (in parity with worker/moderation.ts & room-hub/moderation.mjs).

const ZERO_WIDTH_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu;
const MULTI_SPACE_RE = /\s+/gu;

const SUBSTRING_BLOCKLIST: readonly string[] = [
  'fuck', 'fck', 'fuk', 'shit', 'bitch', 'cunt', 'nigger', 'nigga', 'faggot', 'retard',
  'whore', 'slut', 'asshole', 'bastard', 'motherfucker', 'dickhead', 'cocksucker',
  'blowjob', 'handjob', 'porn', 'hentai', 'nazi', 'hitler', 'rapist', 'pedophile',
  'killyourself', 'suicide', 'terrorist', 'chink', 'spic', 'kike',
  '傻逼', '煞笔', '沙雕', '操你妈', '草泥马', '肏你', '妈的', '你妈逼', '他妈的',
  '狗日的', '杂种', '畜生', '贱人', '婊子', '妓女', '去死', '死全家', '脑残',
  '弱智', '智障', '滚蛋', '王八蛋', '操逼', '日你妈', '支那', '台独', '港独',
  '法轮功', '习近平', '色情', '嫖娼', '约炮', '赌博', '博彩', '六合彩', '私服',
  '外挂', '开挂', '刷单', '裸聊', '代孕', '办证', '迷药', '毒枭', '海洛因', '冰毒',
];

const WORD_BLOCKLIST: readonly string[] = [
  'ass', 'dick', 'cock', 'pussy', 'tit', 'tits', 'cum', 'sex', 'rape', 'kys', 'wtf', 'stfu', 'milf', 'anal',
];

const LEET_MAP: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  '$': 's',
  '!': 'i',
};

export interface ModerationResult {
  ok: boolean;
  reason?: string;
}

export interface SanitizedFieldResult {
  ok: boolean;
  value: string;
  reason?: string;
}

export function sanitizeText(raw: string | null | undefined, maxLen: number): string {
  const cleaned = (raw || '')
    .normalize('NFC')
    .replace(ZERO_WIDTH_RE, '')
    .replace(MULTI_SPACE_RE, ' ')
    .trim();
  return Array.from(cleaned).slice(0, maxLen).join('');
}

function foldForCheck(text: string): string {
  const nfkc = text.normalize('NFKC').toLowerCase().replace(ZERO_WIDTH_RE, '');
  let mapped = '';
  for (const ch of nfkc) {
    mapped += LEET_MAP[ch] ?? ch;
  }
  return mapped;
}

export function checkProfanity(raw: string | null | undefined): ModerationResult {
  const text = sanitizeText(raw, 200);
  if (!text) return { ok: true };

  const folded = foldForCheck(text);
  const compact = folded.replace(/[\s._\-*`~'"|/+\\]+/g, '');

  for (const bad of SUBSTRING_BLOCKLIST) {
    if (folded.includes(bad) || compact.includes(bad)) {
      return { ok: false, reason: '内容包含不适当或违规词汇，请修改后重试。' };
    }
  }

  const tokens = folded.split(/[^a-z0-9\u4e00-\u9fff]+/u).filter(Boolean);
  for (const token of tokens) {
    if (WORD_BLOCKLIST.includes(token)) {
      return { ok: false, reason: '内容包含不适当或违规词汇，请修改后重试。' };
    }
  }

  return { ok: true };
}

export function sanitizeNickname(raw: string | null | undefined, requireMinLen = false): SanitizedFieldResult {
  const value = sanitizeText(raw, 16);
  const chars = Array.from(value).length;
  if (requireMinLen && chars < 2) {
    return { ok: false, value, reason: '昵称至少需要 2 个字符。' };
  }
  const mod = checkProfanity(value);
  if (!mod.ok) {
    return { ok: false, value, reason: '昵称包含敏感词，请更换后重试。' };
  }
  return { ok: true, value };
}

export function sanitizeRoomName(raw: string | null | undefined): SanitizedFieldResult {
  const value = sanitizeText(raw, 28);
  const mod = checkProfanity(value);
  if (!mod.ok) {
    return { ok: false, value, reason: '房间名称包含敏感词，请修改后重试。' };
  }
  return { ok: true, value };
}

export function censorText(raw: string | null | undefined): string {
  let out = sanitizeText(raw, 200);
  if (!out) return '';
  for (const bad of SUBSTRING_BLOCKLIST) {
    if (/^[a-z]+$/.test(bad)) {
      out = out.replace(new RegExp(bad, 'gi'), '***');
    } else if (out.includes(bad)) {
      out = out.split(bad).join('***');
    }
  }
  for (const word of WORD_BLOCKLIST) {
    out = out.replace(new RegExp(`\\b${word}\\b`, 'gi'), '***');
  }
  return out;
}

export function isUserBlocked(
  blockedUserIds: readonly string[],
  blockedNicknames: readonly string[],
  userId?: string | null,
  nickname?: string | null
): boolean {
  if (userId && blockedUserIds.includes(userId)) return true;
  if (nickname) {
    const lower = nickname.trim().toLowerCase();
    if (lower && blockedNicknames.some((n) => n.trim().toLowerCase() === lower)) return true;
  }
  return false;
}
