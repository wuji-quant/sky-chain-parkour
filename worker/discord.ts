declare global {
  interface Env {
    DISCORD_CLIENT_ID?: string;
    DISCORD_CLIENT_SECRET?: string;
  }
}

export const DISCORD_ORIGIN_RE = /^https:\/\/([a-z0-9-]+\.)+discordsays\.com$/i;

const MAX_CODE_LENGTH = 512;

export function stripProxyPrefix(pathname: string): string {
  if (pathname === '/.proxy' || pathname === '/.proxy/') return '/';
  if (pathname.startsWith('/.proxy/')) return pathname.slice('/.proxy'.length);
  return pathname;
}

function buildAvatarUrl(id: string, avatar: string | null): string | null {
  if (!id || !avatar) return null;
  const ext = avatar.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/avatars/${encodeURIComponent(id)}/${encodeURIComponent(avatar)}.${ext}?size=128`;
}

export async function handleDiscordTokenRequest(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json(
      { error: 'method_not_allowed', message: 'Method not allowed' },
      { status: 405, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return Response.json(
      { error: 'invalid_json', message: 'Request body must be valid JSON' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return Response.json(
      { error: 'invalid_body', message: 'Request body must be a JSON object' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const rawCode = (parsed as Record<string, unknown>).code;
  if (typeof rawCode !== 'string' || !rawCode.trim() || rawCode.trim().length > MAX_CODE_LENGTH) {
    return Response.json(
      { error: 'invalid_code', message: 'Missing or invalid authorization code' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const code = rawCode.trim();

  const clientId = typeof env.DISCORD_CLIENT_ID === 'string' ? env.DISCORD_CLIENT_ID.trim() : '';
  const clientSecret = typeof env.DISCORD_CLIENT_SECRET === 'string' ? env.DISCORD_CLIENT_SECRET.trim() : '';

  if (!clientId || !clientSecret) {
    return Response.json(
      {
        configured: false,
        fallback: true,
        message: 'Discord OAuth secrets not configured; using guest nickname',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  let tokenResp: Response;
  try {
    const form = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
    });
    tokenResp = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
  } catch {
    return Response.json(
      { configured: true, error: 'discord_upstream_error', message: 'Failed to reach Discord OAuth endpoint' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (!tokenResp.ok) {
    return Response.json(
      { configured: true, error: 'discord_token_exchange_failed', message: 'Discord OAuth token exchange failed' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  let tokenPayload: Record<string, unknown>;
  try {
    tokenPayload = (await tokenResp.json()) as Record<string, unknown>;
  } catch {
    return Response.json(
      { configured: true, error: 'discord_invalid_token_response', message: 'Invalid Discord token response' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const accessToken = typeof tokenPayload.access_token === 'string' ? tokenPayload.access_token : '';
  if (!accessToken) {
    return Response.json(
      { configured: true, error: 'discord_missing_access_token', message: 'Discord response omitted access_token' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  let user: {
    id: string;
    username: string;
    global_name: string | null;
    avatar: string | null;
    avatar_url: string | null;
  } | null = null;

  try {
    const meResp = await fetch('https://discord.com/api/users/@me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (meResp.ok) {
      const me = (await meResp.json()) as Record<string, unknown>;
      const id = typeof me.id === 'string' ? me.id : '';
      const username = typeof me.username === 'string' ? me.username : '';
      const globalName = typeof me.global_name === 'string' ? me.global_name : null;
      const avatar = typeof me.avatar === 'string' ? me.avatar : null;
      if (id && username) {
        user = {
          id,
          username,
          global_name: globalName,
          avatar,
          avatar_url: buildAvatarUrl(id, avatar),
        };
      }
    }
  } catch {
    // Non-fatal: Discord SDK authenticate() still supplies user profile from client RPC
  }

  return Response.json(
    {
      configured: true,
      access_token: accessToken,
      user,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}
