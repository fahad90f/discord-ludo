/** Who is allowed in: Discord sign-in, and guests when the server permits them. */

import type { ClientMessage } from '../shared/protocol.js';
import { type DiscordUser, exchangeCode, fetchUser } from './discord.js';
import type { Profile } from './room.js';

const CLIENT_ID = process.env.VITE_DISCORD_CLIENT_ID ?? '';
const CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET ?? '';

export const DISCORD_READY = CLIENT_ID !== '' && CLIENT_SECRET !== '';

// Guests make local development possible without Discord. Once the app has
// real credentials they are off unless asked for.
export const ALLOW_GUESTS = process.env.ALLOW_GUESTS
  ? process.env.ALLOW_GUESTS === 'true'
  : !DISCORD_READY;

/**
 * Step two of the Activity sign-in: the client sends the code it got from
 * discordSdk.commands.authorize() and gets an access token back. The client
 * secret never leaves the server.
 */
export async function signIn(code: unknown): Promise<{ status: number; body: Record<string, string> }> {
  if (!DISCORD_READY) {
    return { status: 503, body: { error: 'Discord credentials are not configured on the server' } };
  }
  if (typeof code !== 'string' || code.length === 0 || code.length > 512) {
    return { status: 400, body: { error: 'Missing code' } };
  }
  try {
    return { status: 200, body: { access_token: await exchangeCode(CLIENT_ID, CLIENT_SECRET, code) } };
  } catch (error) {
    console.error('[token]', error instanceof Error ? error.message : error);
    return { status: 502, body: { error: 'Could not sign in with Discord' } };
  }
}

// Reconnects re-send the same token; no need to ask Discord every time.
const userCache = new Map<string, { user: DiscordUser; at: number }>();
const USER_CACHE_MS = 10 * 60_000;

/** Work out who sent a join message. null if they cannot be let in. */
export async function identify(message: Extract<ClientMessage, { type: 'join' }>): Promise<Profile | null> {
  if (typeof message.accessToken === 'string' && message.accessToken.length < 512) {
    const cached = userCache.get(message.accessToken);
    if (cached && Date.now() - cached.at < USER_CACHE_MS) return cached.user;
    const user = await fetchUser(message.accessToken);
    if (userCache.size > 5000) userCache.clear();
    userCache.set(message.accessToken, { user, at: Date.now() });
    return user;
  }
  if (ALLOW_GUESTS && message.guest) {
    const id = String(message.guest.id ?? '').replace(/[^\w-]/g, '').slice(0, 40);
    const name = cleanName(String(message.guest.name ?? ''));
    if (id.length < 8) return null;
    return { id: `guest:${id}`, name: name || 'Guest', avatar: null };
  }
  return null;
}

function cleanName(name: string): string {
  // Drop control and invisible formatting characters, collapse whitespace.
  return name
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

/**
 * The room a join message asks for, or '' if it names none. Guests get their
 * own namespace so they can never enter a Discord room.
 */
export function roomIdFor(profile: Profile, requested: unknown): string {
  const id = typeof requested === 'string' ? requested.replace(/[^\w.:-]/g, '').slice(0, 96) : '';
  if (id === '') return '';
  return profile.id.startsWith('guest:') ? `guest:${id}` : id;
}
