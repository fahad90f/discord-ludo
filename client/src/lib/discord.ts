/**
 * Works out who the player is and which room they belong in.
 *
 * Inside Discord the Embedded App SDK signs the user in and names the
 * activity instance, which becomes the room. Opened in an ordinary browser
 * tab there is no Discord, so the player joins as a guest (the server only
 * accepts guests when it is configured to).
 */

import { DiscordSDK } from '@discord/embedded-app-sdk';

export interface Identity {
  room: string;
  accessToken?: string;
  guest?: { id: string; name: string };
}

const query = new URLSearchParams(location.search);

/** Discord adds frame_id to the iframe URL; the SDK cannot start without it. */
export const insideDiscord = query.has('frame_id');

/**
 * Inside Discord every request has to go through the activity proxy, which
 * forwards /.proxy/<path> to the URL mapping set in the Developer Portal.
 */
export const apiBase = insideDiscord ? '/.proxy' : '';

export async function identify(): Promise<Identity> {
  return insideDiscord ? discordIdentity() : guestIdentity();
}

async function discordIdentity(): Promise<Identity> {
  const clientId = import.meta.env.VITE_DISCORD_CLIENT_ID as string | undefined;
  if (!clientId) throw new Error('VITE_DISCORD_CLIENT_ID is not set. Add it to .env and rebuild.');

  const sdk = new DiscordSDK(clientId);
  await sdk.ready();

  // Opens Discord's permission prompt the first time; silent afterwards.
  const { code } = await sdk.commands.authorize({
    client_id: clientId,
    response_type: 'code',
    state: '',
    prompt: 'none',
    scope: ['identify'],
  });

  const response = await fetch(`${apiBase}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  if (!response.ok) throw new Error('The game server could not sign you in with Discord.');
  const { access_token: accessToken } = (await response.json()) as { access_token: string };

  // Tells the Discord client the token is in use; required before other commands.
  await sdk.commands.authenticate({ access_token: accessToken });

  return { room: sdk.instanceId, accessToken };
}

function guestIdentity(): Identity {
  const stored = <T,>(key: string, make: () => T): T => {
    try {
      const value = sessionStorage.getItem(key);
      if (value) return JSON.parse(value) as T;
      const fresh = make();
      sessionStorage.setItem(key, JSON.stringify(fresh));
      return fresh;
    } catch {
      return make();
    }
  };
  // Per tab, so several tabs in one browser are several players.
  const id = stored('ludo.guest.id', () => crypto.randomUUID().replace(/-/g, '').slice(0, 16));
  const name = query.get('name') ?? stored('ludo.guest.name', () => `Guest ${Math.floor(100 + Math.random() * 900)}`);
  return { room: query.get('room') ?? 'lobby', guest: { id, name } };
}
