# Big-screen party games: build specification

A self-hosted party game hub. One laptop runs the server and drives the TV. Phones are the controllers, over home Wi-Fi. The first game is **Odd Sprout Out**, an original match-the-majority game.

**Deadline:** playable on 25 December 2026. When in doubt, cut scope using the milestones in section 12.

## 1. Goals and non-goals

**Goals**
- One command to start; under a minute from launch to first question.
- Join by scanning a QR code and typing a team name. Nothing else.
- Works with no internet connection once installed.
- Survives phones locking, refreshing and dropping off Wi-Fi.
- A second game can be added without touching the hub.

**Non-goals for v1:** accounts, passwords, internet play, multiple simultaneous rooms, app store builds, AI answer matching.

**Originality:** use only the name, theme, art, sounds and questions defined here or newly written. Do not copy names, characters, artwork, question text or layouts from any commercial game.

## 2. Terms

| Term | Meaning |
|---|---|
| Team | One phone. Can be one person or several sharing |
| TV | The browser page shown on the big screen |
| Captain | The team whose phone also has the host controls |
| Herd answer | Avoid this term. Use **top answer** throughout |

## 3. Stack

- Node 22+, plain JavaScript (ES modules), no build step or framework.
- Server to client: Server-Sent Events. Client to server: `POST` JSON. No WebSocket dependency, and `EventSource` reconnects by itself.
- One runtime dependency: `qrcode-generator` (MIT). Render the QR code as SVG on the server.
- Fonts bundled locally as woff2. No CDN requests.
- Tests use `node:test`.

```
server.js                  HTTP, SSE, static files, LAN address
hub/room.js                teams, captain, connections, active game
games/index.js             game registry
games/odd-sprout-out/
  game.js                  rules and phases, no I/O
  matching.js              answer normalising and grouping, pure
  questions.txt            one question per line, # for comments
  tv.js  phone.js          client views
public/                    index.html (TV), join.html (phone), css, fonts
test/
```

## 4. Hub

### 4.1 Joining
1. The TV lobby shows a QR code, the typed address (e.g. `http://192.168.1.20:3000/join`) and the teams so far.
2. The phone asks for a **team name** and has a **Join** button. There is no login, email or PIN.
3. The server returns a random token, saved in `localStorage` (wrap access in try/catch). It identifies the phone on reconnect and is never shown.

**Team name rules**
- Required; trim and collapse whitespace; 1 to 16 characters; emoji allowed.
- Unique, ignoring case. If taken by a connected team: "That name's taken. Try another."
- If taken by a *disconnected* team, the new phone takes over that team and its score. This covers a cleared browser or a swapped phone.
- Can be changed in the lobby, not mid-game.

Each team gets a distinct paper-crown colour automatically. Limits: 3 to 12 teams. Late joiners are allowed and start on zero from the next question.

### 4.2 Captain
- The first team to join is captain.
- If the captain is disconnected for 20 seconds, the role passes to the longest-joined connected team. It does not pass back automatically.
- The captain can start, advance, skip a question, regroup answers, remove a team, and end the game.
- Space or Enter on the TV page also advances, as a fallback.

### 4.3 Connections
- Send full state on every change, never diffs. A reconnecting client is then correct after one message.
- Send an SSE heartbeat comment every 15 seconds.
- On `visibilitychange` to visible, the phone reopens its stream if closed.
- An unknown token returns the phone to the join screen.
- State is in memory. Also write a JSON snapshot after each scored round, and offer **Resume Last Game** at startup if it is under 12 hours old.

### 4.4 LAN address
Prefer private IPv4 addresses (192.168/16, 10/8, 172.16/12). Skip loopback, Docker bridges, and Tailscale's 100.64/10. Allow `HOST` and `PORT` overrides. Print every candidate address in the terminal.

### 4.5 HTTP interface

| Route | Purpose |
|---|---|
| `GET /` | TV page |
| `GET /join` | Phone page |
| `GET /api/events?token=` | Phone stream |
| `GET /api/events?tv=1` | TV stream |
| `POST /api/join` `{name}` | Returns `{token}` or `{error}` |
| `POST /api/action` `{token, type, ...}` | All other input |

Cap bodies at 4 KB. Check the captain role on the server. Render all names and answers with `textContent`, never `innerHTML`. Block path traversal on static files.

### 4.6 Game module contract

```js
export default {
  id, name, minTeams, maxTeams,
  create(ctx, savedState) => ({
    action(teamId, type, data),  // validate, change state, call ctx.changed()
    viewFor(teamId | 'tv'),      // JSON-safe; only what that viewer may see
    teamsChanged(),              // someone joined, left or dropped
    snapshot(),
    destroy()                    // clear timers
  })
}
// ctx: teams(), isCaptain(id), changed(), now(), random(), finish()
```

`now` and `random` are injected so that tests are deterministic. With one game registered, skip the game picker.

## 5. Odd Sprout Out: rules

**Aim:** be the first team to eight mince pies, without holding the Sprout.

1. The TV shows a question. Every team secretly types an answer.
2. Answers are revealed in groups. The biggest group is the **top answer**.
3. Each team in it wins **1 mince pie**.
4. If exactly one team is on its own, that team takes **the Sprout** from whoever has it.
5. The Sprout holder still collects pies but cannot win.

**Our twists**
- **Second Helpings:** every fourth question is worth 2 pies. Announce it before the question.
- **Eat the Sprout:** a holder who gives the top answer two questions running gets rid of the Sprout. This stops it sticking to one team in small groups.

### 5.1 Exact scoring, in this order
1. Ignore blank answers. A blank wins nothing and is never the odd one out.
2. Find the largest group size. If it is 1, or two or more groups tie for largest, nobody wins pies.
3. Otherwise each team in the largest group wins 1 pie (2 on Second Helpings).
4. If exactly one group has size 1 **and** at least one group has size 2 or more, that team takes the Sprout and its streak resets to 0. This applies even when step 2 was a tie.
5. If the holder did not change: add 1 to its streak if it gave the top answer, otherwise reset to 0. At 2, the Sprout goes back to the table.
6. Check for a winner: among teams not holding the Sprout with pies at or above the target, a single leader wins. If the leaders tie, play on.

### 5.2 Worked examples

| Groups | Pies | Sprout |
|---|---|---|
| 4, 1 | The 4 | The 1 |
| 3, 1, 1 | The 3 | Unchanged |
| 2, 2 | Nobody | Unchanged |
| 2, 2, 1 | Nobody | The 1 |
| 1, 1, 1 | Nobody | Unchanged |
| 3, blank | The 3 | Unchanged |

### 5.3 Settings (captain, in the lobby)
Target pies: 5, **8** or 12. Answer time: 30, **60** or 90 seconds, or off.

## 6. Phases

`lobby → question → check → scores → question … → winner → lobby`

| Phase | TV | Phones | Leaves when |
|---|---|---|---|
| question | Question, countdown, who has answered (never what) | Text box and **Lock It In**; can edit until time is up | All connected teams are locked in, or time runs out |
| check | Grouped answers with team names | Your answer; captain gets grouping controls | Captain taps **Serve The Pies** |
| scores | Top answer, pies awarded, Sprout movement | Your result and total | Captain taps **Next Question** |
| winner | Winner and final table | Your placing | **Play Again** keeps teams, clears scores |

- Phones send drafts as the user types (300 ms debounce), so an unlocked answer still counts at time up. Drafts must not trigger a broadcast.
- A state update must **never** rebuild or clear the text box while someone is typing.
- Send remaining milliseconds rather than a clock time, because phone clocks differ.
- Answers are limited to 40 characters.

## 7. Answer matching

The computer makes a first pass; the captain has the final say.

**Normalise:** Unicode NFKD and strip accents; lowercase; `&` to `and`; remove punctuation; drop a leading a/an/the/my; number words zero to twenty to digits; singularise each word; remove spaces.

**Group:** exact match on the normalised form first. Then allow one typo (insert, delete, substitute or swap) only if both answers have 6+ characters, share a first letter and contain no digits. Some near-identical answers are never joined as typos: Grandma and Grandpa, or relatives with different short names (Uncle Bob, Uncle Rob). Numbers in words match digits ("a dozen", "12"). Santa, Santa Claus and Father Christmas are the same answer.

| Should match | Should not match |
|---|---|
| Mince pies / mince pie | horse / house |
| The Beatles / beatles | goose / moose |
| ice-cream / icecream | 1990 / 1991 |
| seven / 7 | cat / hat |
| brocoli / broccoli | |

Synonyms (telly / TV) are left to the captain.

**Captain controls in `check`:** tap one group then another to merge them; tap a team inside a group to pull it out; **Reset** restores the automatic grouping. Changes show live on the TV.

## 8. Questions

- Ship at least 120 newly written questions, about a third Christmas themed.
- Good questions have several plausible answers and one or two likely favourites. Avoid trivia with a correct answer, and anything likely to embarrass a guest.
- Suitable for ages 8 and up, with British spelling and references.
- Shuffle; store used questions in `used.json` so they don't repeat across sessions; reset when exhausted.
- `questions.txt` is reloaded at each new game, so family in-jokes can be added easily.

Starters for tone:
- Name something that always goes missing on Christmas morning.
- What's the best thing to put in a sandwich on Boxing Day?
- Name a job you'd hate to do in the rain.
- What does everyone pretend to like?
- Name something you'd find at the back of a kitchen drawer.
- Which vegetable would make the worst pet?

## 9. Look and sound

- **Palette:** two themes, set in `public/css/base.css`. **All Year**: warm stone `#ECE9E4`, slate `#232E3C` text, blue `#1D5C9E` accents, marigold `#F2B441`. **Festive**: champagne `#F6E3D4`, midnight `#1C2447` text, cranberry `#B3193F` accents, gold `#EBB63F`. Green is kept for the Sprout itself.
- **Theme choice:** Auto (the default) is Festive from 1 December to 6 January and All Year otherwise. The captain can pick either in the lobby; the choice is saved in `settings.json`.
- **Capitals:** titles, labels, buttons and tags use a capital on every word ("How To Play"). Full sentences don't.
- **Type:** Bagel Fat One for headings, Figtree for the rest (both OFL).
- **Motifs:** teams wear coloured paper crowns; answers appear on torn cracker-joke slips; pies are round with a star lid. The Sprout is a plain round sprout with loose leaves and no face.
- **TV:** readable from 4 metres at 1080p. Question text at least 72 px, nothing below 28 px, 5% safe margin. Keep a team strip with pies and the Sprout along the bottom.
- **Phone:** one-handed portrait, 48 px minimum targets, inputs at least 16 px to stop iOS zooming.
- Never use colour alone to show a state. Respect `prefers-reduced-motion`.
- **Sound:** short Web Audio effects on the TV only: join, locked in, last five seconds, pies, Sprout, winner. Browsers need a click first, so the lobby has a **Turn Sound On** button.

### 9.1 iPad as the TV source
- The TV page must work in iPad Safari, landscape, mirrored by AirPlay.
- Lay out for both 4:3 and 16:9 with no scrolling. Size type relative to
  the viewport, not in fixed pixels.
- Include web app meta tags so it runs full screen from the Home Screen.
- Every TV control must work by touch as well as by keyboard: add a small
  **Next** button as the fallback for Space/Enter.
- Sound is on by default. Browsers only allow audio after a user gesture,
  so start it on the first tap or key press anywhere on the TV page, and
  resume it on the next tap if Safari suspends it. The lobby button turns
  it off (remembered on that device) and back on.

## 9.2 Alphabet Stuffing (second game)

A word game in `games/alphabet-stuffing/`, using the module contract in 4.6.

**Hub.** With two or more games registered, the captain picks the game in the lobby (phone only; the TV shows which game is chosen). Teams and names carry over between games; scores don't. Answer normalising lives in a shared module, `games/shared/text.js`, used by both games.

**Rules**
1. A random letter is revealed on the TV.
2. Each team types one answer per category, each starting with that letter.
3. Each category is scored separately: valid and unique, 2 points; valid and given by two or more teams, 1 point each; blank or rejected, 0.
4. Most points after the final round wins. Ties are joint winners.

**Categories**, in this order, kept in an editable `categories.txt`: Boy's name, Girl's name, Music artist or band, Plant or flower, Fruit or vegetable, Colour, City or town, County, Country, Animal, Book character, Item of food. A category marked `[first or last word]` accepts a match on either word (Music artist or band, Book character).

**Letters.** `letters.txt` lists the letters in play; by default every letter except J, Q, U, V, X and Z. No letter repeats within a game. The captain can redraw the letter before the timer starts.

**Settings** (captain, in the lobby): rounds 1, **3** or 5; time 3, 5 or **10** minutes per letter. The letter ends early once every connected team is done.

**Phases:** `lobby → letter → answering → review → scores → letter … → winner → lobby`

| Phase | TV | Phones | Leaves when |
|---|---|---|---|
| letter | The letter, the round, the categories | The letter; captain gets **Redraw** and **Start The Clock** | Captain starts the clock |
| answering | Letter, countdown, categories, who is done (never answers) | Letter, time left, 12 labelled boxes in one list; **Done** (can undo) | Time runs out, or every connected team is done |
| review | One category at a time: every team's answer and its points | Your answer and points; captain gets review controls | Captain confirms the round's scores |
| scores | Round points and totals | Your round points and total | Captain taps **Next Letter** (or sees the winner) |
| winner | Joint winners and the final table | Your placing | **Play Again** |

**Answering**
- The keyboard's Next key moves to the next box. Drafts autosave with a 300 ms debounce and never trigger a broadcast.
- A state update never clears, rebuilds or unfocuses a text box. Reconnecting or refreshing restores everything typed.
- The phone warns when an answer starts with the wrong letter. Answers are limited to 40 characters.

**Review**
- The TV shows one category at a time; the captain taps **Next** and can go **Back** until the round is confirmed.
- The captain can reject or restore any answer, and merge or split duplicates. Points update live.
- Points are added to the totals only when the captain confirms the round, and only once.

**Checking answers**
- Ignore case, accents, punctuation and a leading "the", "a" or "an".
- The first word must start with the letter; for `[first or last word]` categories, the first or the last word may.
- Wrong-letter answers are rejected automatically; the captain can restore them. Whether an answer is real is for the room to decide.
- Duplicates merge automatically only on an exact normalised match. Near matches (one typo apart, 4+ characters) are marked **Same?** for the captain and never merged automatically: Martin and Marvin are different names.

**AI teams** play too: they ask the model for all twelve answers at once and tap Done.

**Tests:** scoring (unique, 2-way and 3-way duplicates, two separate duplicate pairs, blank, rejected, restored, merged, split, joint winners); letter checks ("The Beatles" for B; "David Bowie" for D and for B; "Étienne" for E; wrong letter rejected); Martin/Marvin flagged but not merged; going back and confirming never double-counts; no payload holds another team's answers during answering; a reconnecting phone gets its drafts back; a scripted full game with four teams.

## 9.3 Docker

- `Dockerfile` on `node:22-alpine`: production dependencies only (`npm ci --omit=dev`), runs as the
  non-root `node` user, a `HEALTHCHECK` against `GET /api/health`, and a clean shutdown on SIGTERM
  (close streams, stop AI requests, exit). A `.dockerignore` keeps `node_modules`, `data`, `models`,
  `.git` and tests out of the image.
- `compose.yaml`: `network_mode: host`, `restart: unless-stopped`, and a named volume at `/data`
  for `settings.json`, `used.json` and `snapshot.json` (`DATA_DIR=/data`).
- Host networking is deliberate: the app must reach a model server bound to the host's
  `localhost:8080`, and must see the real LAN address for the QR code. Target is Linux. The README
  gives a bridge-network alternative using `host.docker.internal` and a `HOST` override.
- Environment: `PORT` (6100), `HOST`, `AI_BASE_URL` (`http://localhost:8080`), `AI_API_KEY`
  (optional), `PHI4_MODEL` (optional exact model ID), `DATA_DIR` (`./data` outside Docker). An empty
  variable counts as unset. If `PORT` is taken the next free port is used, as outside Docker; the
  health check reads the port actually in use.
- `npm start` without Docker still works.

## 9.4 AI model settings

**Server.** Every AI call goes from our server (`hub/ai.js`), never from a browser. The API key
(`AI_API_KEY`) is sent only to the model server as `Authorization: Bearer`; it is never put in a
client payload, an error message or a log line. `AI_BASE_URL` comes from the environment only; the
GUI shows it but can't change it.

Two kinds of model server are supported, and both are probed:

| Kind | Model list | Chat |
|---|---|---|
| llama.cpp (and llama-swap) | `GET /v1/models` | `POST /v1/chat/completions` |
| Open WebUI (usually needs a key) | `GET /api/models` | `POST /api/chat/completions` |

A probe counts only if the reply is JSON of the form `{ data: [{ id }] }` (Open WebUI serves its web
page with status 200 for unknown paths, so status alone proves nothing). The kind that works is
remembered in settings and tried first next time.

**GUI.** An **AI Settings** screen on the captain's phone, opened from the lobby:

- A drop-down of the server's models, with a **Refresh** button.
- A switch, **Always Use Phi4**. When on it overrides the drop-down, which is disabled but keeps its
  saved choice; when off, that choice is used again.
- Phi4 resolution: `PHI4_MODEL` if set (it must be on the server). Otherwise model IDs matching
  `/phi[-_ ]?4/i`: one match is used; several ask the captain which, and the answer is saved; none
  says so. Another model is never used silently in its place.
- A **Test** button: a tiny chat request, showing the reply time or a plain-English error.
- The model actually in use (or why there is none), and the connection status.
- Every change saves at once to `DATA_DIR/settings.json` (write to a temp file, then rename). The
  choice survives restarts; if a saved model is no longer on the server, the screen says so and no
  model is used until the captain picks one.

## 9.5 AI teams

**Lobby.**
- When exactly one human team is connected (and no AI teams are seated), the captain sees **Add 2
  AI teams**. It is hidden with no human teams, or with two or more. The server refuses the action
  in the same cases.
- If no model is available (see 9.4), the button is shown disabled with the reason.
- The AI teams are ordinary teams in every count, including the three-team minimum. They have fun
  names (Robo Rudolph, Tin Elf, …) and an **AI** label on every screen, TV and phone.
- If more people join later the AI teams stay; the captain can remove them in the lobby (one at a
  time like any team, or **Remove AI Teams**). An AI team is never captain.

**Playing.** `hub/ai-player.js` plays for each AI team. It receives exactly the state a phone gets
and acts through `room.action` with the team's token: same validation, limits and scoring as a
human. Each game supplies only a `bots.turn(view, persona)` that returns what to ask and how to
read and submit the reply.
- The prompt holds only the question, or the letter and categories: never another team's answers
  or drafts, including the other AI's.
- Each AI team makes its own request with its own persona (temperature, flavour) and seed, so the
  two don't always agree. An answer is never discarded for matching the other AI's.
- Odd Sprout Out: ask for the answer most British families would give, 1 to 4 words.
- Alphabet Stuffing: ask for every category in one JSON object, leaving a blank rather than
  inventing anything; we check every answer ourselves (starts with the letter, length).
- Low token limits (16 and 384), and llama.cpp is asked to skip reasoning (`enable_thinking: false`). `<think>` blocks, quotes and extra text are stripped. Invalid output
  is retried once, then the team submits a blank.
- Every prompt starts with the same fixed text (instructions and examples); only the last message
  (persona and question, or letter and categories) changes. Model servers cache prompts, so this
  keeps answers quick (measured: about 0.5 s instead of 15 to 50 s on a busy 35B model). Adding AI
  teams, or switching game with them seated, sends a one-token warm-up with that fixed opening.
- Requests start when the question (or the answering phase) appears; the answer is shown as locked
  in / done after a random 5 to 20 seconds, or when the reply arrives if that is later.
- Model requests are queued one at a time. When the phase ends they are cancelled, and a reply for
  an earlier question is ignored.
- Slow, broken or missing AI never crashes or holds up a game: an AI team gives up and submits a
  blank 1.5 seconds before the timer ends, or after 60 seconds when the timer is off.

## 10. Failure cases

| Case | Expected |
|---|---|
| Phone locks mid-question | Draft kept; correct screen on return |
| Team disconnected | Doesn't hold up the question; greyed out on the TV |
| Drops below 3 connected teams | Carry on, with a warning to the captain |
| Sprout holder removed | Sprout goes back to the table |
| TV page refreshed | Returns to the same state |
| Port in use | Try the next port and print the address |
| Phones can't connect | README covers firewall prompts, guest Wi-Fi isolation and VPNs |

## 11. Tests

- **Scoring:** every row in 5.2, plus Second Helpings, eating the Sprout, a holder reaching the target, tied leaders, and a team eating the Sprout and winning in the same round.
- **Matching:** every row in section 7.
- **Hub:** name rules, takeover of a disconnected team, captain handover, and non-captains being refused captain actions.
- **Privacy:** no phone or TV payload contains another team's answer during `question`.
- **End to end:** script five teams through a full game over HTTP, including one disconnect and reconnect.

## 12. Milestones

1. **Playable:** hub, team names, QR code, question, check, scores, winner, plain styling, 40 questions. Scoring and matching tests pass.
2. **Robust:** reconnects, captain handover, snapshot and resume, used questions.
3. **Festive:** full look, sound, animation, 120 questions.
4. **Dress rehearsal:** the real TV, the real Wi-Fi, and at least one iPhone and one Android phone. Do this by 24 December.

Milestone 1 alone is enough for Christmas Day.

## 13. Done when

- `npm install && npm start` opens a working TV lobby, and `npm test` passes.
- A guest with no instructions joins in under 30 seconds.
- Four phones finish a full game with the internet unplugged from the router.

## 9.3 The Naughty List (third game)

Specified in `SPEC-naughty-list.md`, in `games/naughty-list/`, using the module contract in 4.6.
Modules may set `aiTeams: false`; the hub then offers no AI teams and seated ones sit out.
