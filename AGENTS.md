# AGENTS.md

Tellyfuffle is a self-hosted hub for big-screen party games. One laptop runs the server and shows the TV page; phones join over home Wi-Fi as controllers. This file holds the design decisions and rules to keep to when changing it.

`README.md` covers set-up, options, how to play, the file layout and troubleshooting. `ROADMAP.md` covers what's planned.

## Commands

```sh
npm install
npm start                        # NO_OPEN=1 stops it opening a browser; MIN_TEAMS=1 to try it alone
npm test                         # everything; needs no network and no model server
node --test test/hub.test.js     # one file
```

Run `npm test` before calling a change finished. There is no build step or linter.

## Ground rules

- **Stack:** Node 22+, plain JavaScript (ES modules), no framework or build step. `qrcode-generator` is the only runtime dependency: don't add others without asking.
- **Offline:** it must work with no internet once installed. No CDN requests; fonts are bundled as woff2.
- **Out of scope:** accounts, passwords, internet play, several rooms at once, AI answer matching.
- **Originality:** all names, art, sounds, questions and layouts are original. Never copy them from a commercial game.
- **The hub doesn't know the games.** A new game must not need hub changes.
- **`game.js` files do no I/O.** Files, time and randomness are injected, so tests are deterministic. Matching and scoring code is pure.
- **This repo is public.** The adult statements live in a separate private pack: never copy them into this repo, tests, docs or a Docker image. `content/adult/` is git-ignored as a safeguard.
- `docs/` is the public website: a push to `main` that touches it deploys to GitHub Pages.

### Wording

- British spelling and references.
- Titles, labels, buttons and tags use a capital on every word ("How To Play"). Full sentences don't.
- Say **top answer**, never "herd answer".
- A **team** is one phone, whether one person or several share it. The **captain** is the team whose phone also has the host controls.

## Hub

**State.** The server sends the full state to every client on every change, over Server-Sent Events, never diffs, so a reconnecting client is right after one message. Clients send `POST` JSON. There's a heartbeat comment every 15 seconds. A new `serverId` makes open pages reload.

| Route | Purpose |
|---|---|
| `GET /`, `GET /join` | TV page, phone page |
| `GET /api/events?tv=1`, `?token=` | TV stream, phone stream |
| `GET /api/qr.svg`, `GET /api/health` | Join QR code, Docker health check |
| `POST /api/join` `{name}` | Returns `{token}` or `{error}` |
| `POST /api/action` `{token, type, ...}` | All other input (the TV sends `tv: 1` instead of a token) |

**Security**
- Bodies are capped at 4 KB. Block path traversal.
- Check the captain role on the server, never only in the page.
- Show names and answers with `textContent`, never `innerHTML`.
- Under `games/`, only `tv`, `phone`, `checking` and `client*` `.js`/`.css` files, plus `games/shared/*.js`, are served. `client-adult.*` is served only when the adult pack is present.

**Joining**
- A team name is the only thing asked for. The server returns a random token, kept in `localStorage` (wrap access in try/catch) and never shown. An unknown token sends the phone back to the join screen.
- Names: trimmed, spaces collapsed, 1 to 16 characters, emoji allowed, unique ignoring case. They can change only in the lobby.
- Joining with a *disconnected* team's name takes over that team and its score. A connected team's name is refused.
- 12 teams at most; each game sets its own minimum. Late joiners start on zero from the next question.

**Captain**
- The first human team to join. Any other human team can take over at any time, in any game, with **Become Captain** on its phone (it asks first, and both phones are told). After 20 seconds disconnected, the role passes to the longest-joined connected human team, and doesn't pass back by itself. AI teams are never captain.
- The TV page has no login, so its actions are an allow-list: advance, stop the game, pick the game, resume or dismiss a saved game, and switch Christmas mode. Refuse everything else.

**Snapshots.** State is in memory. `snapshot.json` is written when a game calls `ctx.scored()`, and **Resume Last Game** is offered if it's under 12 hours old. Data files are written to a temp file, then renamed.

**LAN address.** Prefer private IPv4 addresses; skip loopback, Docker bridges and Tailscale (100.64/10). `HOST` only changes the address in the QR code: the server always listens on every interface. If `PORT` is taken, the next free one is used.

### Game module contract

A game is a folder in `games/` whose `index.js` is listed in `games/index.js`, with `tv.js` and `phone.js` each exporting `render(root, state, api)`.

```js
export default {
  id, name, minTeams, maxTeams,  // id must match the folder name: it's used to load tv.js and phone.js
  aiTeams: false,                // optional: AI teams aren't offered and seated ones sit out
  bots: { turn(view, persona), warmup() },  // needed for AI teams to play
  create(ctx, savedState) => ({
    action(teamId | 'tv', type, data),  // validate, change state, call ctx.changed(); returns true or { error }
    viewFor(teamId | 'tv'),      // JSON-safe; only what that viewer may see
    teamsChanged(),              // someone joined, left or dropped
    snapshot(),                  // JSON-safe; comes back as savedState
    isLobby(), inGame(),
    destroy(),                   // clear timers
  }),
};
// ctx: teams(), isCaptain(id), changed(), scored(), finish(), now(), random(),
//      minTeams, dataDir, config, deck, adultContentDir
```

- `viewFor` is the privacy boundary. Hiding something in the page isn't enough: it must not be in the payload.
- Games can't use the action names the hub handles itself: see `HUB_ACTIONS` in `hub/room.js`.
- `bots.turn` returns `null` or `{ key, remainingMs, limitMs, maxTokens, messages, parse, submit }`: see either `bot.js`.
- Teams and names carry over between games; scores don't.

### Phones and typing

- Drafts are sent as the user types (300 ms debounce), so an unlocked answer still counts when time runs out. Drafts must **never** trigger a broadcast.
- A state update must **never** clear, rebuild or unfocus a text box someone is typing in. Refreshing or reconnecting restores what was typed.
- Timers are unlimited by default in every game. A round ends when every connected team has answered, when the captain taps the **Finish … Now** button (always visible, not inside Captain Tools), or when an optional timer runs out.
- Send remaining milliseconds, not a clock time, because phone clocks differ.
- Answers are limited to 40 characters.
- On becoming visible again, a phone reopens its stream if it closed.

### Failure cases to keep working

| Case | Expected |
|---|---|
| Phone locks mid-question | Draft kept; correct screen on return |
| Team disconnected | Doesn't hold up the question; greyed out on the TV |
| Too few connected teams mid-game | Carry on, with a warning to the captain |
| Sprout holder removed | The Sprout goes back to the table |
| TV page refreshed | Returns to the same state |

## Odd Sprout Out

`lobby → question → check → scores → question … → winner → lobby`

Match the most popular answer. During `question` the TV shows who has answered, never what. Settings (default first): target 8, 5 or 12 pies; unlimited, 30, 60 or 90 seconds.

**Scoring, in this order**
1. Ignore blanks. A blank wins nothing and is never the odd one out.
2. Find the largest group. If its size is 1, or groups tie for largest, nobody wins pies.
3. Otherwise each team in it wins 1 pie, or 2 on **Second Helpings** (every fourth question, announced beforehand).
4. If exactly one group has size 1 **and** at least one has 2 or more, that team takes the Sprout and its streak resets to 0. This applies even when step 2 was a tie.
5. If the holder didn't change, add 1 to its streak if it gave the top answer, otherwise reset it to 0. At 2 it eats the Sprout, which goes back to the table.
6. Among teams *not* holding the Sprout with pies at or above the target, a single leader wins. If leaders tie, play on.

| Groups | Pies | Sprout |
|---|---|---|
| 4, 1 | The 4 | The 1 |
| 3, 1, 1 | The 3 | Unchanged |
| 2, 2 | Nobody | Unchanged |
| 2, 2, 1 | Nobody | The 1 |
| 1, 1, 1 | Nobody | Unchanged |
| 3, blank | The 3 | Unchanged |

**Matching** (`matching.js`). The computer makes a first pass; the captain has the final say, with merge, pull out and **Reset**, live on the TV. Join only what nobody would argue about; ask the captain about the rest.
- *Normalise:* strip accents, case and punctuation; `&` becomes `and`; drop a leading a/an/the/my; number words become digits ("a dozen" is 12); make each word singular; remove spaces.
- *Synonyms:* `synonyms.txt`, plus the family's own `synonyms.txt` in the data folder, reloaded for each new game. The longest phrase is swapped first, inside longer answers too.
- *Misspellings:* two real words are never joined, however alike they look (boots, books). If one isn't a real word, allow one edit (insert, delete, substitute or swap) from 5 letters, or two from 8, word by word. The first letter must match, except for a single edit in words of 7+ letters. If neither is a real word, allow only one edit, from 6 letters. It goes with the closest real answer, stays apart if two are equally close, and never joins two real answers. Nothing with digits.
- `index.js` reads the word lists and synonyms and passes them to `game.js` as `language()`, so matching stays free of I/O.
- Real words are `games/shared/words.txt` (SCOWL British English; keep its licence file) and `words-extra.txt` (British words, names and brands: add any that get taken for a misspelling). If they can't be read, only one typo in answers of 6+ characters with the same first letter is allowed.
- *Same?* The captain's phone, and no other screen, asks about pairs that might match: one is the start or end of the other (turkey, roast turkey), they sound alike (fone, phone), or they are long and one letter apart. **Same** joins them; **Different**, or pulling an answer out, stops it asking for that question.
- Santa, Santa Claus and Father Christmas are the same answer. Never join Grandma and Grandpa, or relatives with different short names (Uncle Bob, Uncle Rob).
- Must match: telly / TV, gravey / gravy, Mince pies / mince pie, The Beatles / beatles, ice-cream / icecream, seven / 7, brocoli / broccoli.
- Must not match: horse / house, goose / moose, 1990 / 1991, cat / hat, boots / books.

**Questions** (`questions.txt`, at least 120, about a third Christmas themed). A good one has several plausible answers and one or two likely favourites. No trivia with a correct answer, and nothing likely to embarrass a guest. Suitable for ages 8 and up. For tone: "Name something you'd find at the back of a kitchen drawer." "Which vegetable would make the worst pet?" The file is reloaded for each new game. Used questions are kept in `used.json` so they don't repeat across evenings.

## Alphabet Stuffing

`lobby → letter → answering → review → scores → letter … → winner → lobby`

One answer per category, all starting with the drawn letter. Settings (default first): 3, 1 or 5 rounds; unlimited, 3, 5 or 10 minutes.

- **Scoring, per category:** unique 2; shared by two or more teams 1 each; blank or rejected 0. Highest total wins; ties are joint winners.
- **Letters:** none repeats within a game. Redraw only before the round starts. `letters.txt` leaves out J, Q, U, V, X, Y and Z.
- **Checking:** ignore case, accents, punctuation and a leading the/a/an. The first word must start with the letter; for categories marked `[first or last word]`, the last word may instead. Wrong letters are rejected automatically, but the captain can restore them. Whether an answer is real is for the room to decide.
- **Duplicates** merge automatically only on an exact normalised match. Near matches (4+ characters, and one typo apart, two from 8 characters, or sounding alike) are marked **Same?** and never merged automatically: Martin and Marvin are different names.
- **Review:** the captain can go back and change anything until the round is confirmed. Points reach the totals only on confirming, and only once.
- **Answering:** the TV shows who is done, never answers. The round ends early once every connected team is done; **Done** can be undone.

## The Naughty List

`lobby → notice (Nice with Noisy Yes) or consent (Naughty) → statement → result → statement … → end`

A secret "I have never…" with one person per phone, for 2 to 12 people. No points and no winner. Settings (default first): 20, 10 or unlimited statements; unlimited, 20 or 40 seconds; Noisy Yes off or on. The answer buttons always say **Yes, I Have** and **No, Never** in full, because a plain yes or no is ambiguous.

### Privacy: hard requirements

This is the point of the game. Nobody may be able to tell from any screen, payload, file or log who said what. Noisy Yes, below, is the only exception.

1. The TV and phones get only the number of people who have answered, then the final totals. Never names, team IDs or the order of answers.
2. No running Yes/No totals before the statement closes.
3. "5 of 7 answered" must not show *which* five, so the usual "locked in" markers are off.
4. The captain sees exactly what everyone else sees.
5. Individual answers are held in memory only while the statement is open, and deleted when it closes. Only totals are kept.
6. Never write individual answers to logs, snapshots or disk.
7. After tapping, a phone shows "Answer In" with no sign of the choice. **Change Answer** doesn't show the earlier choice either. Both buttons look equally prominent.
8. No sound, vibration, animation or payload may differ between Yes and No.
9. **Pass** and unanswered are treated the same: left out of the totals and never mentioned on the TV.
10. With fewer than 4 answers, show "Too few answers to keep it secret" instead of totals.

Known limit: if everyone says yes, everybody knows. The first screen says so.

### Noisy Yes

Off by default. With it on, once a result is showing the captain can tap **Make Them Squeal**, and every phone that answered Yes makes the same noise, vibrates where it can and flashes. It works the same way in both versions. With it off, all ten requirements hold in full. With it on, there are two exceptions:

- **To 5:** when a statement closes, the answers are still deleted, but the list of who said Yes is kept in memory until the next statement or the end of the game. It never goes in snapshots or logs.
- **To 8:** after the captain's tap, `squeal` (the number of presses) is sent only to the Yes phones: never to the TV, and to the captain only if they said Yes. Until then, payloads after a Yes and a No are identical.

Rules that make this fair:
- It can only be changed in the lobby, is fixed for the whole game, and goes back to off for each new game, including Play Again.
- Nobody can answer before being told: it's shown in the lobby, on a notice screen before the first statement (in Naughty, on the opt-in screen) and beside the answer buttons every time. The server sends late joiners no statement until they tap **Got It** or opt in.
- **Pass** never makes a noise, phones sitting out never get the signal, and nothing happens with too few answers.
- Sound is unlocked by any answer button alike. Each press plays once, and never again after a refresh or reconnect.

### Play

- Answers can change until the statement closes, which is when every connected player has answered or passed, or time runs out. An answer already given still counts if the phone drops off.
- **Skip** shows no result and leaves the statement out of the summary.
- **Force Play** starts with fewer than 2 players, to check the statements, and doesn't mark any as used.
- AI teams can't play: invented answers would spoil the totals.
- The end summary is built only from saved totals, leaving out statements with too few answers and breaking ties at random: **Guiltiest Secret** (highest share of Yes), **Purest Hearts** (lowest), **Room Divider** (closest to half) and the overall share as a meter.

### Statements

- `nice.txt` has 80, for ages 8 and up: silly, mild mischief. Store only the ending, with no full stop ("fed a sprout to the dog"); the game adds "I have never".
- Reloaded for each new game. Used ones are tracked separately for each version.
- In both versions, nothing about non-consensual acts, abuse, self-harm, eating or weight, serious crime, or protected characteristics. Naughty is suggestive, never explicit.

### Naughty (18+)

Loaded only from the folder named by `ADULT_CONTENT_DIR` (its `naughty.txt`). Without it, no screen or payload may mention another version. **Desktop and store builds must never read that variable.**

- Nice is always the default, and the choice is never remembered between games.
- The captain confirms everyone is 18 or over. Then each phone, including late joiners, must opt in; until it does, or if it sits out, it receives no statements.
- The TV shows an "Adults Only" badge throughout, and a cover screen until the captain starts.
- **Hide Screen** removes the statement from the TV's payload, not just from view.
- Load only the chosen file: a Nice game must never contain a Naughty statement.

## One More Present

`lobby → draw → turn → result → draw … → opening → end`

The app is the hat and the scorekeeper for **real presents** with numbered stickers. (Virtual presents, all on screen, aren't built.) Settings (default first): 5, 4 or 3 slips; steal limit 2, 1, 3 or unlimited; open all at the end or as soon as taken; unlimited, 20, 30 or 60 seconds; slips left shown or not; number of presents (starts at slips × players until the captain sets it).

- **Players** are the phones plus people without phones, whom the captain adds and who live in the game's own state, not in the hub. 2 to 16 altogether. A phone joining in the lobby with the same name takes over. Nobody joins after the first draw. AI teams sit out.
- **The hat** is shuffled once, at the start, with a fair shuffle. Never adjust for runs. Its order never leaves `game.js` except in the snapshot, and the drawn name isn't sent until the slip unfolds.
- **Turns:** take one from the pile, or steal. Not your own, not a taped one. The captain can choose for anybody. Choices carry the turn number, so a late tap can't land in the next turn. The victim gets nothing back.
- Fewer presents than slips is normal and part of the game: once the pile is empty, every turn is a steal. Never show it as a warning.
- An empty pile with nothing to steal skips the slip. Out of time: a random present from the pile, or a skip if it's empty.
- **Undo** reverses the last turn and puts its slip back on top of the hat, repeatedly. A slip that's out but not played goes back first, so the order is unchanged.
- **Leaving** removes the player's slips and returns their presents to the pile with their steal counts. Undo can't go back past it.
- **Opening:** round the players, one present each at a time, then the leftovers together. No score.
- Presents held plus presents in the pile always equals the starting number.
- The game is saved after every turn: with real presents in the room, losing the state would spoil it.

## AI teams

**Model server** (`hub/ai.js`)
- Every model call goes from our server, never a browser. `AI_API_KEY` is sent only to the model server: never in a payload, error message or log line.
- `AI_BASE_URL` comes from the environment only; the captain's screen shows it but can't change it.
- Two kinds of server are probed. A probe counts only if the reply is JSON like `{ data: [{ id }] }`, because Open WebUI serves its web page with status 200 for unknown paths. The kind that works is remembered.

| Kind | Models | Chat |
|---|---|---|
| llama.cpp, llama-swap | `GET /v1/models` | `POST /v1/chat/completions` |
| Open WebUI | `GET /api/models` | `POST /api/chat/completions` |

- **Always Use Phi4** uses `PHI4_MODEL` if set (it must be on the server), otherwise IDs matching `/phi[-_ ]?4/i`. Several matches: ask the captain. None: say so.
- Never silently use a different model. If the saved one is gone, use none of the server's others until the captain picks again; only the built-in model may fill in, and the captain's screen says so and why.

**Built-in model** (`hub/llm.js`)
- Gemma 4 E2B (QAT, 2.6 GB, Apache 2.0) run by ik_llama.cpp's `llama-server` (MIT), CPU only. The baseline is a 4-core PC with AVX2 and no graphics card. Before changing the model or engine, compare answers and speed on one, with the games' own prompts. Phi-4 Mini was slower, gave more unusable answers and doesn't load in ik_llama.cpp.
- It's used when the captain picks it, or when the model server is missing, has no usable model or fails a request. After a failure the server isn't tried again until a refresh.
- It leaves at least one processor core free: using all four made answers take minutes when anything else was busy. It starts on the first request, never at start-up, on a free port on 127.0.0.1 (ik_llama.cpp can't reuse a fixed port for about a minute). It never gets `AI_API_KEY`. It is unloaded 10 minutes after its last request, loads again for the next one, and stops with the game.
- ik_llama.cpp has no ready-made downloads, so `.github/workflows/engine.yml` builds ours, pinned to a commit, as a draft release. It runs the real model on both systems first (`scripts/check-engine.js`). `npm run get-model` downloads it and the model, both checked against SHA-256 values in `hub/llm.js`. Never commit either file.
- **To change the engine:** update `IK_COMMIT` and `TAG` in the workflow, run it, publish the draft release, *then* push its checksums and tag in `ENGINE`. In the other order, `get-model` fails for everyone. Publishing needs the owner's say-so.
- Tests use `test/fake-engine.js`: they must never need the real model. `startServer` only gets a built-in model from the command line.

**Playing** (`hub/ai-player.js`)
- **Add 2 AI Teams** is offered only in the lobby, with exactly one human team connected and no AI teams seated. The server enforces this too. They count towards the minimum, carry an **AI** label on every screen, and stay if more people join.
- An AI team gets exactly the state a phone gets and acts through `room.action`, with the same checks and scoring as a human.
- Prompts hold only the question, or the letter and categories: never anyone's answers or drafts, including the other AI's. Each team makes its own request with its own persona and seed. It asks for several answers and picks one at random, weighted by the persona's `picks`: small models have a favourite whoever asks, and asking for one answer made the two teams agree about half the time. Never discard an answer for matching the other AI's.
- Every prompt starts with the same fixed text, and only the last message changes. This lets the model server reuse its prompt cache (measured: about 0.5 s instead of 15 to 50 s on a busy 35B model). Keep it that way when editing prompts.
- Check every reply ourselves. Invalid output is retried once, then the team submits a blank.
- Requests run one at a time, are cancelled when the phase ends, and a late reply is never used for a later question.
- An answer shows as locked in after a random 5 to 20 seconds, or when the reply arrives if later. A slow or broken model must never hold up a game: give up 1.5 seconds before the timer ends, or with no timer after 60 seconds (a turn can set its own `limitMs`: Alphabet Stuffing allows 180).

## Look and sound

- **Themes** are in `public/css/base.css` under `[data-theme]`; the background colours in `hub/theme.js` must match. Auto is Festive from 1 December to 6 January, otherwise All Year. Green is kept for the Sprout itself.

| Theme | Background | Text | Accent | Highlight |
|---|---|---|---|---|
| All Year | stone `#ECE9E4` | slate `#232E3C` | blue `#1D5C9E` | marigold `#F2B441` |
| Festive | champagne `#F6E3D4` | midnight `#1C2447` | cranberry `#B3193F` | gold `#EBB63F` |

- **Type:** Bagel Fat One for headings, Figtree for the rest.
- **Motifs:** teams wear coloured paper crowns; answers are on torn cracker-joke slips; pies are round with a star lid; the Sprout is a plain round sprout with loose leaves and no face.
- **TV:** readable from 4 metres at 1080p: question text at least 72 px, nothing below 28 px, 5% safe margin. It must fit 4:3 and 16:9 with no scrolling, so size type relative to the viewport.
- **iPad as the TV:** it must work in iPad Safari, landscape, over AirPlay and from the Home Screen. Every TV control must work by touch as well as by keyboard.
- **Phone:** one-handed portrait, touch targets at least 48 px, inputs at least 16 px (or iOS zooms in).
- Never use colour alone to show a state. Respect `prefers-reduced-motion`.
- **Sound** is Web Audio, on the TV only (except Noisy Yes, on phones), and on by default. Browsers need a gesture first, so start it on the first tap or key press, and resume it on the next tap if Safari suspends it.

## Docker

- `node:22-alpine`, production dependencies only, non-root `node` user, a health check on `/api/health`, and a clean shutdown on SIGTERM.
- **Host networking is deliberate:** the app must reach a model server on the host's `localhost:8080` and see the real LAN address for the QR code. The target is Linux; the README has a bridge-network alternative.
- An empty environment variable counts as unset. The health check reads the port actually in use.
- `npm start` without Docker must keep working.

## Tests

`node:test`, in `test/`. Add or update tests with any rule change. These must always be covered:

- Every row in the scoring and matching lists above, with the word lists and without (telly / TV and gravey / gravy need them), plus Second Helpings, eating the Sprout, a holder reaching the target, and tied leaders.
- **Privacy:** no TV or phone payload holds another team's answer while answering is open. For The Naughty List, every payload over a full game is checked, payloads after a Yes and a No are identical, and nothing reaches snapshots or logs. With Noisy Yes on, only the Yes phones get the signal.
- Going back and confirming in Alphabet Stuffing never double-counts.
- One More Present: the hat holds slips × players and is fair over many seeds, no payload gives away a name early, presents always add up, and repeated undo restores every earlier state exactly.
- Captain-only actions are refused to everyone else. Any human team can take over as captain mid-game without losing anything typed; AI teams and the TV can't.
- *Same?* pairs are only in the captain's payload, and only while checking.
- The two AI teams usually give different answers when the model's list is the same.
- Each game played in full over HTTP or through the room, including a disconnect and reconnect.

Tests can't cover phones and TVs: check changes to joining, sound or layout on a real iPhone, Android phone and TV where possible.
