# Build prompt — original party game with Quiplash-style play

> Target: Claude Opus 5.5, medium effort, in Claude Code, with the Railway, Supabase and Claude Platform connectors available.
> Working directory: `/Users/alex/Documents/quiplash remake`

---

## Role and goal

You are building a complete, polished, **original** party game for a friend group. The game plays like a head-to-head comedy answer game: players get a silly prompt on their phone, two players answer the same prompt, everyone else votes for the funnier answer, points are awarded, and the game builds up through several rounds to a big final.

It must have its **own name, characters, art, sounds and writing**. Do not copy Jackbox's or Quiplash's name, logos, characters, prompts, music or look. The mechanics are the inspiration; everything you can see and hear is ours.

The host runs a desktop app (Electron) on their computer and streams that window on Discord. Friends join from their phones by scanning a QR code or typing a 4-character room code into a web page.

Work in phases (see the end). At the end of each phase the project must run, and you check that it does before moving on.

## Architecture

The host's friends are remote (they watch on a Discord stream), so phones cannot reach the host's computer directly. Use a hosted relay.

| Part | Tech | Job |
|---|---|---|
| **Host app** | Electron + Vite + React + TypeScript, **anime.js** (v4) for motion | The "TV" screen: lobby, prompts, answer reveals, voting, scores, events, recap. Host controls. Plays announcer audio. 1920×1080 layout that scales, made to be screen-captured. |
| **Game server** | Node + TypeScript on **Railway**, WebSockets (Socket.IO or `ws`) | The single source of truth: rooms, the game state machine, timers, scoring, events. All Claude and TTS calls happen here, so keys never reach a client. |
| **Phone client** | Mobile-first React web app, served by the game server on Railway (same domain) | Join (name, optional avatar), write answers, vote, react, audience mode. Survives reconnects and screen locks. |
| **Data** | **Supabase** Postgres + Storage | Games, rounds, prompts, answers, votes, scores, events, player profiles and learned traits, recaps. Storage for generated audio and images. |

Rules:
- The server owns the game state machine. Clients only send intents (`submitAnswer`, `vote`, `react`, host `startGame` / `skip` / `endAfterRound` / `endNow`) and render the state they are sent.
- Use one shared `packages/shared` for types and event schemas (validate with zod). Make it a monorepo: `apps/host`, `apps/server`, `apps/phone`, `packages/shared` (pnpm workspaces).
- Secrets go in Railway variables (`ANTHROPIC_API_KEY`, the TTS key, `SUPABASE_SERVICE_ROLE_KEY`, …) and a local `.env` that is git-ignored. The Electron app holds no secrets: it signs in to the server with a host token.
- Use the Railway and Supabase MCP tools to create or configure the project, services, variables, domain and migrations. Put every schema change in SQL migration files in the repo too. Turn on RLS on every table; only the server (service role) writes.

## Joining and lobby

- The host opens the app and picks settings: **max players (default 8, range 3–10)**, audience on/off, round setup, content rating, announcer voice, timers.
- The server makes a room with a 4-character code (letters only, no confusable ones like O/0, I/1, no rude words). The lobby shows the code big and a QR code for `https://<railway-domain>/join/<CODE>`.
- On the phone, a player types a name (2–12 chars, filtered) and picks or draws an avatar. The first player is shown as "VIP" and can also start the game from their phone.
- Once the game is full or has started, new joiners become the **audience**: they vote and react, and their votes count as a weighted share, never more than one player's worth per matchup.
- Reconnects: a device token in localStorage lets a player return to their seat after a refresh or lock. The host can kick a player.

## Rounds, scoring and flow

The default game is **3 main rounds, 1 bonus round, 1 final round**. The host can change how many main rounds there are, or set **Unlimited**.

- **Main rounds:** each player gets 2 prompts; each prompt goes to exactly 2 players, so every player is in 2 matchups. Answer timer of about 90s, adjustable. Then each matchup is shown one by one: show both answers, everyone else votes (about 20s), reveal who wrote what and the vote split. Points scale with vote share. A clean sweep (all votes) gives a bonus. If someone didn't answer, the game fills in a "safety" answer, and those score less. Each main round is worth more than the one before (×1, ×2, ×3, then the multiplier stops rising in Unlimited mode).
- **Bonus round:** a different format that we design, for example everyone answers the same prompt and votes in a bracket, or a "finish the picture caption" round using a stock image. Pick one strong format and make it fun.
- **Final round:** everyone answers one prompt (it may need 3 short answers). Everyone hands out a few votes across all answers. Big points. Then the dramatic winner reveal.
- **Ending cleanly:** the host can choose (a) **End after this round** (finish the current round, jump to the final, then recap), (b) **Skip to final**, or (c) **End now** (save everything, go straight to the recap). In Unlimited mode, after each round the game asks the host on screen whether to continue or go to the final. A crash or disconnect never loses the game: state is saved to Supabase after every phase, and the server can pick a game back up.

## Announcer: high-quality TTS and Claude

- The announcer is an original character with a strong personality: witty and fast, roasts players lightly, and is never mean about real-world identity traits.
- **Claude API** (use the latest models: `claude-opus-5-5` for the recap and anything that has time, `claude-haiku-5-5` or `claude-sonnet-5-5` for in-game lines where speed matters). Read the Claude docs MCP / `claude-api` skill before you write this code. Use prompt caching on the announcer's system prompt and use structured outputs (JSON schema) for every machine-read response.
  - Writes **prompts**: a hand-written original seed bank of 300 or more, plus fresh prompts made for each game (themed, matched to the rating, made for these players).
  - Writes **announcer lines**: intros, comments on each matchup reveal, event announcements, round transitions, the winner moment.
  - Makes **safety answers**, checks content against the chosen rating, and writes the **recap**.
  - Latency: generate ahead of time. While players write, generate the reveal commentary templates; generate the next round's prompts during voting. Always have canned fallback lines so the game never waits on the API.
- **TTS:** **ElevenLabs** (streaming API, a designed or library voice with lots of character; use expressive delivery and the turbo/flash model for live lines). Ask me for the API key when you need it. Stream the audio from the server to the host app, cache it in Supabase Storage by a hash of the text and voice, and pre-render fixed lines. Duck the music under speech. Show subtitles on screen too.

## Learning players

Every game should get better at knowing this group.
- Player identity: a name plus the device token, with an optional "claim your profile" step so the same friend is known again across games.
- After each game, Claude reads that player's answers, the votes they got and gave, and their reactions, and updates a **player profile** in Supabase: humor style (absurd, dark, puns, callbacks, references), favorite topics, who they vote for, how fast they answer, catchphrases, running jokes in the group.
- That profile changes the game: prompts aimed at each player's style (and sometimes against it to make it harder), the announcer bringing back past moments ("last week Sam's answer about…"), event picks, matchups (rivals put against each other), and the recap's "awards".
- Keep it light and friendly. Give the host a "reset memory" button for each player.

## Random events

A rules engine that drops in an event between matchups or rounds, about 1–2 per round, with weights that react to the score (for example, comeback events when someone is far behind). Every event gets an animated title card and an announcer line. Design 12 or more original events, such as:
- **Double Trouble**: the next matchup is worth double
- **Steal**: the winner of the next matchup takes points from the leader
- **Word Ban**: a banned word for the next round; using it costs points
- **Speed Round**: the next answer has a 20s timer
- **Audience Takeover**: only the audience votes in the next matchup
- **Swap**: two players swap scores, or two answers get swapped and the voters have to guess
- **Claude Joins**: the AI writes a secret answer; if it wins, everyone loses points
- **Theme Lock**: every prompt in the next round follows one theme that Claude picks from what the group likes

Events must be fair, clearly explained on screen and on phones, and the host can turn them off.

## Look, sound and polish (the bar is "award-winning")

- One strong original art direction, built from the inspiration I send. Write it in `docs/art-direction.md` (palette, type, motion rules, sound palette).
- **anime.js** for every motion piece: the announcer character (SVG; idle, talking with mouth movement driven by TTS amplitude, reacting), the timer, vote bars, the reveal stinger, event cards, the podium. Wrap every animation in a small, named, reusable component or timeline (`playReveal()`, `announcerTalk(level)`, …) so the look can be redesigned without touching game logic. Run at 60fps; animate transforms and opacity only.
- **Design inspiration phase:** before final art and motion (Phase 8), stop and ask me for design inspiration (references, moodboards, screenshots). Use simple, clean placeholder styling until then. Build the art direction from what I send.
- Stock or generated images: a mix. **Unsplash/Pexels API** photos for picture-caption rounds and backgrounds (with credit as their licences require), plus **AI-generated art** for custom scenes that match the art direction (ask me which image API and key to use). Every image's license must allow this use. Keep a credits file.
- SFX: original or properly licensed (CC0 / royalty-free with credit). Reveal stingers, crowd reactions, UI blips, timer ticks.
- The phone UI must feel like a controller: big tap targets, haptics (`navigator.vibrate`), an always-visible state ("waiting for others…"), and work on both iOS Safari and Android Chrome.
- Accessibility: readable on a compressed Discord stream (big type, high contrast, nothing important under 28px at 1080p), subtitles for all speech, colorblind-safe vote colors.

## Background music system (quirky and reactive)

The music is a big part of the game's personality. It is **adaptive**: it follows what happens in the game, and **each game sounds a bit different**.

**Sound:** quirky, playful, bouncy. Think pizzicato strings, marimba, kazoo or whistle leads, toy piano, plucky bass, brushed drums, the odd silly hit. It must stay catchy without getting tiring over a 30–60 minute session, and sit under speech.

**Engine** (`apps/host/src/audio/music/`, Web Audio, on the host only):
- **Layered stems for each musical "scene"** (lobby, writing, voting, reveal, scores, event, bonus, final, recap). Each scene has 3–5 stems (base, rhythm, melody, sparkle/tension) that run in sync. The game raises or lowers **intensity** by fading stems in and out, rather than swapping tracks.
- **Bar-quantised changes:** scene changes and stingers wait for the next beat or bar and use transitions (fills, risers, a short tag). Nothing ever cuts off harshly. Keep one master clock (BPM, bar position) that animations can also sync to, so anime.js hits land on the beat.
- **What it reacts to:**
  - the timer: as answer or vote time runs out, tension stems come in and the tempo or pitch rises a little in the last 10s
  - submissions: a small musical "plink" per answer submitted, rising in pitch as more people finish
  - vote reveals: a drumroll, then a win sting that is bigger for a clean sweep and a "wah-wah" for a shutout
  - events: each event type has its own short motif and changes the bed (for example, Speed Round = double-time, Word Ban = a "censored" filter sweep, Swap = a pitch wobble)
  - score state: a close game adds tension, a runaway leader brings in a cheeky "villain" motif, a comeback brings a triumphant lift
  - crowd reactions from phones: small musical flourishes when lots of people react at once
  - the announcer: ducks the music automatically (side-chain style) whenever TTS plays
- **Different every game:** a game seed (stored with the game in Supabase) picks the key, tempo range, instrument set and stem variations, and can pick a "theme" (for example, spy, carnival, space, sea-shanty) that matches a Theme Lock event or what the group likes. The recap music reuses that game's theme as a callback.
- **Source of the audio:** use a hybrid. (1) A **procedural layer in Tone.js** (sequenced quirky instruments, arpeggios, percussion) so music can change in real time with the game seed. (2) Higher-quality **pre-made stems**, from royalty-free / CC0 packs with credits or generated with ElevenLabs Music, that loop on bar boundaries and are cached locally. Pick and document whatever combination sounds best. Every source must have a licence that allows this use.
- **Host controls:** separate volume sliders for music, SFX and announcer, mute music, and a "streamer safe" mode that avoids copyrighted samples and keeps levels steady for Discord's audio compression. Mix to about -16 LUFS with a limiter so stream levels stay even.
- Make an `/audio-lab` dev screen where I can trigger scenes, intensity, events and stingers by hand to hear and tune the system.

## Saved games and recap

- Every game, round, prompt, answer, vote, event and score change is saved.
- After the final: an on-screen **recap**, a narrated highlight reel. Best answer of the night, biggest upset, closest matchup, funny "awards" for each player made from their play, a score-over-time chart, and the announcer's closing roast.
- Each game gets a recap web page on the Railway domain (`/recap/<gameId>`), which phones show at the end so players can share it. The host app has a **Game history** screen.

## Content and safety

- Content ratings: **Adult by default** (edgy, crude, swearing allowed; slurs, hate, sexual content about real people and content involving minors are always blocked), with a **Family-friendly** toggle the host can switch on in settings. Filter player names and answers for that rating (Claude moderation plus a word list), with a host "hide answer" button.
- Never use real people's private information. Player profiles stay inside this group's database.

## Phases (check that each one runs before you go on)

1. **Skeleton:** monorepo, shared types, Railway server with WebSocket rooms, phone join page, Electron lobby with QR and code. Deploy the server to Railway and join from a real phone.
2. **Core loop:** main rounds, voting, scoring and the state machine with tests (vitest), using the seed prompt bank and placeholder visuals. Add a bot-player mode (`--bots 6`) so you can play-test alone.
3. **Data:** Supabase schema and migrations, saved state, resume after a crash, game history.
4. **Bonus round, final round, Unlimited mode and clean exits.**
5. **Claude:** prompt writing, announcer lines, moderation, with fallbacks. Then **TTS** with caching.
6. **Events engine.**
7. **Learning players:** profiles, how they change the game, and the reset button.
8. **Art and motion:** first ask me for design inspiration, then write the art direction, anime.js motion, SFX and phone polish.
9. **Adaptive music system:** engine, stems, reactions, game-seeded themes, the `/audio-lab` screen.
10. **Recap:** the on-screen recap and the shareable page.
11. **Packaging:** an Electron build for macOS (`electron-builder`), a README with how to set up, run and stream on Discord, and an `.env.example`.

After each phase, give a short report: what works, how you checked it, what's next. Ask me only when a decision is truly mine to make (spending money, accounts, art direction choices).
