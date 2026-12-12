# Kill sounds

Every audio file in this folder is bundled with the game, and one of them plays
each time a token is captured. Everyone at the table hears the same one.

The files here now are spoken lines in Urdu (`ur-`), Hindi (`hi-`) and Punjabi
(`pa-`): well-known meme lines and taunts, read by a synthetic voice. They were
made by `tools/make-kill-voices.py`, which also lists what each line means.
Nothing here is cut from anybody's video.

## Changing them

- Delete any line you do not like, and add your own clips next to the rest.
- Formats: `mp3`, `ogg`, `opus`, `wav`, `m4a`, `aac`, `webm`, `flac`. `mp3` plays everywhere.
- Keep clips short. Anything over 7 seconds is faded out, and 2 to 4 seconds lands best.
- Keep them small (well under 300 KB each): they are downloaded when a game starts.
- `captions.json` holds the words shown on screen while a file plays, by file
  name without the ending. A file that is not listed simply plays with no words.
- Only add audio you have the right to use.
