# Discord Ludo

Two games in one [Discord Activity](https://docs.discord.com/developers/activities/building-an-activity): **Ludo** for 2 to 6 players and the card game **Bhabhi** (Thulla, Get Away) for 2 to 10. Open it in a voice channel and everyone in the channel shares one table. The host picks the game in the lobby.

- **Ludo:** 2–4 players play on the classic cross-shaped board, 5–6 players on a six-arm board. The board is chosen from the number of players when the game starts.
- **Bhabhi:** one 52-card pack dealt out between 2 to 10 players. Each player sees only their own hand.
- The server owns the game: it rolls the dice, shuffles and deals, checks every move and runs the turn timer, so nobody can cheat from the browser. A player's cards are never sent to anyone else.
- Bots can fill empty seats, and take over for a player who disconnects or stops responding.
- It deploys to [Vercel](https://vercel.com) as it is: the client is static files, the server is three Vercel Functions, and games are kept in Redis.
- It also runs in a normal browser tab without Discord, which is how you develop and test it.

## Ludo rules

The classic game:

1. Each player has four tokens. A **6** is needed to bring a token out of the yard onto the start square.
2. Move one token clockwise by exactly the number rolled. If a move is possible it must be made.
3. A **6** earns another roll. A third 6 in a row is void and ends the turn, and the moves made with the first two sixes are taken back (captures included).
4. Landing on an opponent's token sends it back to its yard.
5. Start squares and star squares are **safe**: nothing is captured there.
6. Two tokens of one colour on a square form a **block** that cannot be captured. Opponents may pass it, or stop on the same square.
7. Capturing a token or bringing one home earns another roll.
8. After a full lap a token turns into its own coloured column. Home needs an **exact** roll.
9. **Kill to go home:** until you have captured at least one token, none of yours may turn into that column. A token that reaches the turn walks past it and goes round the board again. A padlock marks every column that is still shut.
10. The first player with all four tokens home wins; the others play on for the remaining places.

Rules 5, 6, 7 and 9, and the taking back in rule 3, differ between households, so the host can switch each of them off in the lobby. With all of them on (the default) you get the rules above. If a capture is taken back by a third six and it was your only one, your column shuts again.

The host can also pick **Arrow mode**, a quick game: the first player to bring a single token home wins, and the others are placed by how far their tokens have travelled.

Each roll or move has a 20 second timer. When it runs out the move is made for you, and after two timeouts in a row you are put on auto-play until you tap to take over again.

## Bhabhi rules

Also known as Thulla or Get Away. Everyone tries to get rid of their cards; the last player left holding any is the **Bhabhi**.

1. The whole pack is dealt out, one card at a time. With most table sizes some players get one card more than others.
2. Whoever holds the **ace of spades** leads it. In this first round everyone plays one card, a spade if they have one, and all the cards are thrown away. The same player then leads again.
3. From then on the leader plays any card and the others follow in turn, clockwise. You **must follow suit** if you can. Ace is high, two is low.
4. If everyone follows suit, the cards are thrown away and whoever played the highest card leads the next round.
5. A player with no card of the suit led throws any other card instead: a **thulla**. The round stops at once (players further round the table do not play) and whoever has played the highest card of the suit led picks up every card on the table, then leads.
6. A player who runs out of cards has **got away** and is safe.
7. **No escape on top:** if your last card is the highest of a round that everyone followed, you are due to lead and so cannot get away yet: you take one card at random from the thrown-away pile and lead it. The host can switch this off in the lobby; then you are safe and the next player leads.
8. The last player holding cards is the Bhabhi. If the last few players all run out in the same round, it is the one who played the highest card.

The turn timer is the same 20 seconds. A card that is the only one you are allowed to play is played for you. Bots choose their cards from what a player at the table could know: their own hand, the cards on the table and what has been thrown away.

Not in this version: taking another player's whole hand, which some households allow.

## Kill sounds

In Ludo every capture, and in Bhabhi every thulla, plays a spoken line, the same one for everyone at the table, and shows its words on screen: meme lines and taunts in Urdu, Hindi and Punjabi such as "Maaro! Mujhe maaro!", "Beta, tumse na ho payega!" and "Hun aaya swaad?". They are read by a synthetic voice (made with [`tools/make-kill-voices.py`](tools/make-kill-voices.py)), so nothing is cut from anybody's video.

The lines are the audio files in [`client/src/assets/kill-sounds/`](client/src/assets/kill-sounds/). Delete the ones you do not like and add your own clips there, then deploy: whatever is in the folder is what plays. Any of mp3, ogg, opus, wav, m4a, aac, webm or flac works; keep each clip short (anything past 7 seconds is faded out) and small, since players download all of them when a game starts. Only add audio you have the right to use.

## Run it locally

Requires Node 22 or 24.

```bash
npm install
```

```bash
npm run dev
```

Open <http://localhost:5173> in two or more tabs. Without Discord credentials the server lets you in as a guest, one player per tab. `?name=Sam` sets your name and `?room=abc` picks the room.

Locally the games are kept in the server's memory, so nothing else needs installing. Set `REDIS_URL` in `.env` if you want to run it against Redis the way Vercel does.

## Deploy to Vercel

1. In Vercel choose **Add New → Project** and import this repository. The build settings come from `vercel.json`; leave them as they are.
2. Give the project a Redis database: open the project's **Storage** tab, create an **Upstash for Redis** database from the Marketplace and connect it to the project. That adds `REDIS_URL` to the project's environment variables.
3. Under **Settings → Environment Variables** add the two Discord values (see the next section):

   ```
   VITE_DISCORD_CLIENT_ID=your client id
   DISCORD_CLIENT_SECRET=your client secret
   ```

4. Redeploy, so the build picks the variables up. The client ID is compiled into the client.
5. Open `https://<your-project>.vercel.app/api/health`. It should answer `"ok": true, "store": "redis", "discord": true`.

Things to know:

- **Check that the address is public.** New Vercel projects have *Vercel Authentication* switched on (Settings → Deployment Protection), which can put a Vercel login in front of the project's `vercel.app` addresses. Discord cannot get past a login. Open your address in a private browser window: if it asks you to log in to Vercel instead of showing the game, switch Vercel Authentication off, or attach your own domain, which stays public.
- **Use the production address** (`<your-project>.vercel.app` or your own domain) for Discord, not the address of a single deployment.
- **WebSockets need Fluid compute**, which is on by default for new Vercel projects (Settings → Functions).
- **Guests are switched off** once the Discord variables are set. Set `ALLOW_GUESTS=true` if you also want to open the Vercel address in a plain browser tab to test.
- Vercel closes a WebSocket when its function reaches the maximum duration: 300 seconds, the most the Hobby plan allows. The game hides this: after 220 seconds the client opens a second connection, joins with it, and drops the old one. On a paid plan you can raise `maxDuration` in `vercel.json` and set `SOCKET_RENEW_SECONDS` to a little less.

## Set it up as a Discord Activity

1. In the [Discord Developer Portal](https://discord.com/developers/applications) create an application.
2. Under **OAuth2**, copy the **Client ID**, reset and copy the **Client Secret**, and add `https://127.0.0.1` as a redirect URI (Discord requires one; it is not used). These are the two values for step 3 above.
3. Under **Activities → Settings**, enable Activities. Under **Activities → URL Mappings**, map the root prefix `/` to your Vercel address, without `https://` (for example `discord-ludo.vercel.app`).
4. In Discord, turn on Developer Mode (User Settings → Advanced), join a voice channel, open the Activities launcher and start your app.

Discord's own walkthrough of these steps: <https://docs.discord.com/developers/activities/building-an-activity>

### Trying it in Discord before deploying

Put the two Discord values in `.env` (copy `.env.example`), then build and start the server on your own machine:

```bash
npm run build
```

```bash
npm start
```

Discord needs a public HTTPS address, and a tunnel provides one:

```bash
cloudflared tunnel --url http://localhost:3001
```

Map `/` to the tunnel's host name instead of the Vercel address. Rebuild after changing `.env`.

## How it runs on Vercel

A Vercel Function is not one long-lived server. Several instances can run at once, two players in the same room can be connected to different ones, and an instance can go away at any moment. So nothing about a game is kept in a server's memory:

- **A room is one JSON document in Redis.** Every action is "load the room, apply the change, save it if nobody else saved first". The save and the announcement of what changed are one atomic step, so every instance hears every change in the same order.
- **Each instance passes announcements on** to the sockets connected to it. Changes are numbered, and clients ignore any number they have already seen.
- **The turn clock is a time stored in the room.** Every instance with a player in the room sets a timer for it. The first to act carries out the bot move or the timeout; the others find it already done.
- **Instances vouch for their connections** every 25 seconds. If one stops (it crashed, or was shut down), the others notice within about a minute and a half, mark its players as disconnected and play on for them.

`npm start` runs the very same code as one ordinary Node server, on any host with WebSockets. With `REDIS_URL` set you can run several of those side by side; without it, games live in that one process and end when it restarts.

## How it is put together

```
shared/   Rules engine and board layout, used by both sides
  board.ts     how many squares, where the safe squares are, who sits where
  rules.ts     rolling, legal moves, captures, blocks, winning
  bot.ts       move choice for bots and timed-out players
  bhabhi.ts    the card game: dealing, following suit, thullas, getting away,
               what each player may see, and its bot
  protocol.ts  WebSocket messages
  timing.ts    animation lengths, so the server can wait for the client
server/   The game server
  room.ts      lobby, turn clock, bots, reconnects: pure functions on a room's state
  hub.ts       one instance's sockets, and how it shares rooms with the others
  store.ts     where rooms are kept: the interface, and the in-memory version
  redis.ts     the Redis version
  sockets.ts   WebSocket handling: sign-in, message limits, heartbeat
  auth.ts      Discord sign-in and guests
  discord.ts   the two calls made to Discord
  index.ts     all of it as one Node server, for `npm run dev` and `npm start`
api/      The same server as Vercel Functions
  ws.ts        the WebSocket endpoint
  token.ts     Discord code exchange
  health.ts    shows how the deployment is configured
client/   React + Vite
  src/board/   the board is one SVG, generated for any number of arms
  src/cards/   the card table: seats, the cards in play, your hand, results
  src/lib/     state, the animation queue, networking, sound
  src/ui/      lobby, game screen, dice, results
tests/    rules, rooms across several server instances, and the stores
tools/    the script that makes the spoken kill lines
```

Inside Discord the client signs in through the Embedded App SDK, sends the resulting code to `POST /api/token`, and joins the room named after the activity instance. The server asks Discord who the access token belongs to rather than trusting an id from the browser.

## Scripts

| Command             | What it does                                         |
| ------------------- | ---------------------------------------------------- |
| `npm run dev`       | Server and Vite dev server with hot reload           |
| `npm run build`     | Type-check, then build the client and the server     |
| `npm start`         | Run the built server                                 |
| `npm test`          | Run the tests                                        |
| `npm run typecheck` | Type-check only                                      |

Vercel does not use `npm run build`; it runs `vite build` for the client and compiles the files in `api/` itself.

The Redis tests are skipped unless you point them at a server:

```bash
TEST_REDIS_URL=redis://localhost:6379 npm test
```
