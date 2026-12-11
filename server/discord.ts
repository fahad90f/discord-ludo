/** The two calls the server makes to Discord: token exchange and "who is this". */

const API = 'https://discord.com/api/v10';
const TIMEOUT_MS = 8000;

export interface DiscordUser {
  id: string;
  name: string;
  avatar: string | null;
}

export class DiscordError extends Error {}

/** Swap the code from the Embedded App SDK's authorize() for an access token. */
export async function exchangeCode(clientId: string, clientSecret: string, code: string): Promise<string> {
  const response = await fetch(`${API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new DiscordError(`Token exchange failed (${response.status})`);
  const body = (await response.json()) as { access_token?: unknown };
  if (typeof body.access_token !== 'string') throw new DiscordError('Token exchange returned no token');
  return body.access_token;
}

/**
 * Identify a player from their access token. The server never trusts a user
 * id sent by the client; it asks Discord whose token this is.
 */
export async function fetchUser(accessToken: string): Promise<DiscordUser> {
  const response = await fetch(`${API}/users/@me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new DiscordError(`Discord rejected the access token (${response.status})`);
  const user = (await response.json()) as {
    id: string;
    username: string;
    global_name?: string | null;
    avatar?: string | null;
  };
  return {
    id: user.id,
    name: user.global_name || user.username,
    avatar: user.avatar
      ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`
      : null,
  };
}
