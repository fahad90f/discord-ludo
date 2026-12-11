/** Vercel Function: POST /api/token, the Discord sign-in code exchange. */

import { signIn } from '../server/auth.js';

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return Response.json({ error: 'Use POST' }, { status: 405, headers: { Allow: 'POST' } });
    }
    let code: unknown;
    try {
      code = ((await request.json()) as { code?: unknown } | null)?.code;
    } catch {
      code = undefined;
    }
    const { status, body } = await signIn(code);
    console.log('[token]', status === 200 ? 'signed in with Discord' : `refused (${status})`);
    return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  },
};
