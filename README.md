# Discord Ludo

Ludo for 2 to 6 players, built as a [Discord Activity](https://docs.discord.com/developers/activities/building-an-activity): open it in a voice channel and everyone in the channel shares one board.

- **2–4 players** play on the classic cross-shaped board, **5–6 players** on a six-arm board. The board is chosen from the number of players when the game starts.
- The server owns the game: it rolls the dice, checks every move and runs the turn timer, so nobody can cheat from the browser.
- Bots can fill empty seats, and take over for a player who disconnects or stops responding.
- It also runs in a normal browser tab without Discord, which is how you develop and test it.

## Rules

The classic game:

1. Each player has four tokens. A **6** is needed to bring a token out of the yard onto the start square.
2. Move one token clockwise by exactly the number rolled. If a move is possible it must be made.
3. A **6** earns another roll. A third 6 in a row is void and ends the turn.
4. Landing on an opponent's token sends it back to its yard.
5. Start squares and star squares are **safe**: nothing is captured there.
6. Two tokens of one colour on a square form a **block**. Opponents cannot capture it or pass it.
7. Capturing a token or bringing one home earns another roll.
8. After a full lap a token turns into its own coloured column. Home needs an **exact** roll.
9. The first player with all four tokens home wins; the others play on for the remaining places.

Rules 5, 6 and 7 differ between households, so the host can switch each of them off in the lobby. With all three on (the default) you get the rules above.

Each roll or move has a 20 second timer. When it runs out the move is made for you, and after two timeouts in a row you are put on auto-play until you tap to take over again.

## Run it locally

Requires Node 20 or newer.

```bash
npm install
```

```bash
npm run dev
```

Open <http://localhost:5173> in two or more tabs. Without Discord credentials the server lets you in as a guest, one player per tab. `?name=Sam` sets your name and `?room=abc` picks the room.

## Set it up as a Discord Activity

1. In the [Discord Developer Portal](https://discord.com/developers/applications) create an application.
2. Under **OAuth2**, copy the **Client ID**, reset and copy the **Client Secret**, and add `https://127.0.0.1` as a redirect URI (Discord requires one; it is not used).
3. Copy `.env.example` to `.env` and fill in both values:

   ```
   VITE_DISCORD_CLIENT_ID=your client id
   DISCORD_CLIENT_SECRET=your client secret
   ```

4. Build and start the server:

   ```bash
   npm run build
   ```

   ```bash
   npm start
   ```

5. Discord needs a public HTTPS address for it. For testing, a tunnel is enough:

   ```bash
   cloudflared tunnel --url http://localhost:3001
   ```

6. Under **Activities → Settings**, enable Activities. Under **Activities → URL Mappings**, map the root prefix `/` to the tunnel's host name (without `https://`).
7. In Discord, turn on Developer Mode (User Settings → Advanced), join a voice channel, open the Activities launcher and start your app.

The client ID is compiled into the client, so rebuild after changing `.env`.

Discord's own walkthrough of these steps: <https://docs.discord.com/developers/activities/building-an-activity>

## Deploying

`npm run build` produces one Node server (`dist/server/index.js`) that serves both the game and the built client. Host it anywhere that supports WebSockets and long-running processes, set the three variables from `.env.example`, and point the Activity's `/` URL mapping at it.

Games live in the server's memory, so run a single instance. A restart ends the games in progress.

## How it is put together

```
shared/   Rules engine and board layout, used by both sides
  board.ts     how many squares, where the safe squares are, who sits where
  rules.ts     rolling, legal moves, captures, blocks, winning
  bot.ts       move choice for bots and timed-out players
  protocol.ts  WebSocket messages
  timing.ts    animation lengths, so the server can wait for the client
server/   Express + ws
  index.ts     token exchange, static files, sockets
  room.ts      lobby, turn timer, bots, reconnects
  discord.ts   the two calls made to Discord
client/   React + Vite
  src/board/   the board is one SVG, generated for any number of arms
  src/lib/     state, the animation queue, networking, sound
  src/ui/      lobby, game screen, dice, results
tests/    rules engine tests, including full simulated games
```

Inside Discord the client signs in through the Embedded App SDK, sends the resulting code to `POST /api/token`, and joins the room named after the activity instance. The server asks Discord who the access token belongs to rather than trusting an id from the browser.

## Scripts

| Command             | What it does                                         |
| ------------------- | ---------------------------------------------------- |
| `npm run dev`       | Server and Vite dev server with hot reload           |
| `npm run build`     | Type-check, then build the client and the server     |
| `npm start`         | Run the built server                                 |
| `npm test`          | Run the rules engine tests                           |
| `npm run typecheck` | Type-check only                                      |
