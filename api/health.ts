/** Vercel Function: GET /api/health, a quick look at how the server is set up. */

import { ALLOW_GUESTS, DISCORD_READY } from '../server/auth.js';

export default {
  fetch(): Response {
    const redis = Boolean(process.env.REDIS_URL || process.env.KV_URL);
    return Response.json(
      { ok: redis, store: redis ? 'redis' : 'none', discord: DISCORD_READY, guests: ALLOW_GUESTS },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  },
};
