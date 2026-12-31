# Capsa Banting

Browser card game: vanilla ES modules, no build step. Server: Cloudflare Worker with two Durable Objects (`Hub`, `Room`).
This repository is public: never commit secrets.

- `npm run dev`, `npm test`, `node test/online.mjs` (needs the dev server on port 8787).
- All rules live in `public/shared` and must stay free of browser and server APIs, because both use them.
- The server never sends a player anyone else's cards. Keep it that way (`matchView`). The one exception: with "Show Opponent Remaining Cards" (`reveal`) on, a player who has finished gets the open hands of the others. Players still in the match never do.
- `public/js/local.js` sends the same messages as `src/room.js`, so change both together.
- Multiplayer bots are seats in `src/room.js` with a negative `id` and `bot: <level>`. `ai` means something else: a bot plays for a person who is gone (always Insane).
- Friends can claim a bot's seat during a match (`next` in the Room, `waits` in the Hub). The swap happens in `after()` when the match is over.
- When a cached file in `public/audio`, `public/fonts` or `public/icons` changes, raise `CACHE` in `public/sw.js`.

## Rules that are easy to get wrong

- 3 is lowest, 2 is highest. Suits: Diamond < Club < Heart < Spade.
- Straights rank by the last card of the sequence: J-Q-K-A-2 highest, A-2-3-4-5 lowest. Q-K-A-2-3 and K-A-2-3-4 are not straights.
- Flushes and Straight Flushes compare suit first, then number.
- Play Bomb ON: every Four of a Kind or higher flips the 2 between highest and lowest, wherever it is played.
  A bomb can only beat a Single 2, and only while 2 is highest.
- Finish with a 2 OFF: the last play cannot be a Single, Pair or Three 2s, unless 2 is currently lowest.
- A player who passes is out until the round ends. Nobody is skipped automatically.

## Bots

- `inOrder` in `public/shared/bots.js` applies to every level: lowest Single first while everyone has 4 or more cards,
  middle or higher once somebody has 3 or 2 left, highest at 1 left.
- After changing bots, run `scripts/order.mjs` and `scripts/tournament.mjs`: each level should still beat the one below.
