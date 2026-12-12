# Kill sounds

Every audio file in this folder is bundled with the game, and one of them plays
each time a token is captured. Everyone at the table hears the same clip.

- Formats: `mp3`, `ogg`, `opus`, `wav`, `m4a`, `aac`, `webm`, `flac`. `mp3` plays everywhere.
- Keep clips short. Anything over 7 seconds is faded out, and 2 to 4 seconds lands best.
- Keep them small (well under 300 KB each): they are downloaded when a game starts.
- The file name does not matter. Clips play in an order that never repeats one twice running.
- Only add audio you have the right to use.

While this folder holds no audio, the game plays its built-in stingers instead
(`client/src/lib/killSounds.ts`).
