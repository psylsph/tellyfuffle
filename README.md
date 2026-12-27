# Tellyfuffle

Big-screen party games for the family.

**[Website](https://psylsph.github.io/tellyfuffle/)** · **[Step-By-Step Set-Up Guide](https://psylsph.github.io/tellyfuffle/setup.html)**

<a href="https://www.buymeacoffee.com/psylsph" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-blue.png" alt="Buy Me a Coffee" width="217" height="60"></a>

![A question on the TV, with the teams along the bottom](docs/screenshots/tv-question.png)

A self-hosted party game hub. One laptop runs the server and shows the TV page; phones join as controllers over home Wi-Fi. No accounts, no internet needed once installed.

The first game is **Odd Sprout Out**: everyone answers the same question and tries to match the most popular answer. Match it and win a mince pie. Be the only team on your own and you get the Sprout, and you can't win while you hold it. First to eight pies wins.

The second game is **Alphabet Stuffing**: a letter is drawn and each team fills in twelve categories (a boy's name, a country, an animal…) with answers starting with that letter. Two points for an answer nobody else had, one each for a shared answer.

The third game is **The Naughty List**: a Christmas "I have never…" for 2 to 12 people, one per phone. Everyone answers in secret, and the TV shows only how many said yes and no.

The fourth game is **One More Present**: for real, wrapped presents. The TV is the hat: it draws names, and each player takes a present from the pile or steals one from somebody else. People without phones can play too.

The captain picks the game in the lobby on their phone, under **Game**. Teams and names carry over between games; scores don't.

## Start

Needs Node 22 or later.

```sh
npm install
npm start
```

The terminal prints the TV address and the address phones join at, and opens the TV page in your browser. Put that window on the TV (full screen with F11), and tap anywhere once: sound is on by default, but browsers only start it after a tap or key press.

On the phones: scan the QR code, type a team name and tap **Join**. The first team to join is the **captain**: their phone gets the settings, **Start The Game** and the controls for each round. Anyone can take over at any time: tap **Become Captain** at the bottom of their phone. Space, Enter or the small **Next** button on the TV also move the game on.

```sh
npm test   # scoring, matching, hub, privacy and a full five-team game over HTTP
```

### Playing on your own: AI teams

When exactly one team has joined, the captain's phone offers **🤖 Add 2 AI Teams**. Robo Rudolph and Tin Elf sit at the table like any other team, marked **AI** on the TV and the phones, and that makes the three teams a game needs. They work for the first two games:

- **Odd Sprout Out:** each AI team asks the model for a few answers most British families would give, and picks one.
- **Alphabet Stuffing:** each asks for all twelve categories at once, picks between two answers for each, leaving blanks rather than inventing things, and every answer is checked here (it must start with the letter).

They only ever see the question, or the letter and categories: never anyone else's answers, not even each other's. They make separate requests with different personalities, and pick for themselves, so they only sometimes agree. They "lock in" after 5 to 20 seconds, like people. They are never captain. If more people join later they stay, and the captain can remove them in the lobby (**Remove AI Teams**). If the model is slow, broken or missing, an AI team just hands in a blank in time: with no time limit set, the game waits up to a minute for a question, or 3 minutes for a whole Alphabet Stuffing sheet. With the built-in model, a question takes a few seconds and a sheet about 20 on a 4-core PC.

The button is greyed out, with the reason, until a model is ready: see AI settings below.

### The built-in model

```sh
npm run get-model                # once, while online: 2.6 GB
```

That's all it needs: no model server and no settings. It fetches Gemma 4 E2B and the program that runs it on the processor, into `models/`. After that it works offline.

- It's the backup. If you have a model server, that's used first; the built-in model takes over if the server is missing, has no usable model or stops working mid-game. The captain's phone says when, and why. To use it all the time, pick **Built-in** in AI Settings.
- It starts when the captain adds AI teams, not before, and takes a few seconds. It needs about 3 GB of free memory, and gives it back after 10 minutes without a question. The next question loads it again.
- It needs a 64-bit Intel or AMD processor with AVX2, which most have had since about 2015, on Linux or Windows. On anything else, build [ik_llama.cpp](https://github.com/ikawrakow/ik_llama.cpp) or [llama.cpp](https://github.com/ggml-org/llama.cpp) and set `LLAMA_SERVER` to its `llama-server`.

The model is Google's Gemma 4 (Apache 2.0), in Unsloth's smaller version. The program is ik_llama.cpp (MIT). Neither is part of this repository.

### AI settings

To use your own model server instead of the built-in model, it can be **llama.cpp** (`llama-server`, or llama-swap in front of it) or **Open WebUI**. Point the app at it with `AI_BASE_URL` (default `http://localhost:8080`), plus `AI_API_KEY` if it needs a key (Open WebUI usually does: make one under Settings → Account). The app works out which kind of server it is and remembers.

On the captain's phone, in the lobby, tap **⚙ AI Settings**:

- **Model**: pick from the server's models, or **Built-in**. **↻ Refresh** reloads the list.
- **Always Use Phi4**: use a Phi-4 model whatever the drop-down says (your drop-down choice comes back when you switch it off). Phi4 means `PHI4_MODEL` if set, otherwise any model whose ID contains phi4, phi-4, phi_4 or "phi 4". If there are several, you're asked which. If there are none, it says so, and only the built-in model is used instead.
- **Test** sends a tiny request and shows how long the reply took, or what went wrong.

Choices are saved straight away in `data/settings.json` (`/data` in Docker) and kept across restarts. The model calls all come from the server: the API key never reaches a phone or the TV, and isn't logged.

### Options

| Variable | Meaning |
|---|---|
| `PORT=3000` | Port to try first. If it's taken, the next free one is used. |
| `HOST=192.168.1.20` | Address to put in the QR code, if the one picked automatically is wrong. Every candidate is printed at startup. |
| `NO_OPEN=1` | Don't open a browser on startup. |
| `MIN_TEAMS=1` | Allow fewer than 3 teams, for testing on your own. |
| `DATA_DIR=./data` | Where settings, used questions and saved games are kept. |
| `AI_BASE_URL`, `AI_API_KEY`, `PHI4_MODEL` | The model server for AI teams: see AI settings above. |
| `MODEL_DIR=./models` | Where the built-in model is kept. |
| `LLM_MODEL`, `LLAMA_SERVER` | Use a different model file (`.gguf`) or `llama-server` program for the built-in model. |
| `LLM_THREADS=3` | Processor threads for the built-in model, if the number picked automatically is wrong. |

## Run it in Docker

On Linux, with Docker and the Compose plugin:

```sh
docker compose up --build        # add -d to run it in the background
```

The terminal (or `docker compose logs`) prints the TV and phone addresses, as with `npm start`. The container restarts by itself unless you stop it (`docker compose down`). Settings, used questions and saved games live on the `party-data` volume at `/data`, so they survive rebuilds.

**To update:** `git pull`, then `docker compose up -d --build`. Phones and the TV reload by themselves. It stops a game in progress, but the TV lobby then offers **Resume Last Game**, from the last scored round.

It uses **host networking** on purpose: the app can reach a model server on the host's `localhost:8080`, and it sees the laptop's real Wi-Fi address for the QR code. If port 6100 is taken, it moves to the next free port, as `npm start` does; set `PORT` to choose.

Settings go in the environment, or in a `.env` file next to `compose.yaml`:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `6100` | Port to try first. |
| `HOST` | found automatically | Address to put in the QR code. |
| `AI_BASE_URL` | `http://localhost:8080` | The model server for AI teams (llama.cpp or Open WebUI). |
| `AI_API_KEY` | none | API key for the model server, if it needs one (Open WebUI usually does). Never shown in the browser or the logs. |
| `PHI4_MODEL` | none | Exact model ID to use for "Always Use Phi4", if the automatic match isn't right. |

**The built-in model in Docker:** fetch it once onto the `party-data` volume with `docker compose run --rm tellyfuffle node scripts/get-model.js`. It's found there from then on, including after an update.

**Without host networking** (macOS, Windows, or if you'd rather keep the container on a bridge network), publish the port, point the app at the host through `host.docker.internal`, and tell it the laptop's Wi-Fi address for the QR code, because inside a bridge network it can't see it:

```yaml
services:
  tellyfuffle:
    build: .
    restart: unless-stopped
    ports: ["6100:6100"]
    extra_hosts: ["host.docker.internal:host-gateway"]
    environment:
      HOST: 192.168.1.20                           # the laptop's Wi-Fi address
      AI_BASE_URL: http://host.docker.internal:8080
    volumes: ["party-data:/data"]
volumes:
  party-data:
```

The model server then has to listen on more than `127.0.0.1` (for llama.cpp, `--host 0.0.0.0`), or the container can't reach it.

## An iPad as the TV

The TV page works in iPad Safari in landscape, mirrored to the TV with AirPlay (Screen Mirroring).

1. Open the TV address from the laptop's terminal, such as `http://192.168.1.20:3000/`, in Safari on the iPad. Use the laptop's network address, not `localhost`.
2. Share → **Add to Home Screen**, then open it from the Home Screen so it runs full screen.
3. Start Screen Mirroring from Control Centre.
4. Tap the screen once to start the sound (it's on by default; the lobby button turns it off). If the sound stops (Safari sometimes suspends it), tap anywhere on the screen to bring it back.

Every TV control works by touch. The **Next** button in the corner does the same as Space or Enter.

### Themes

There are two looks: **Festive** for Christmas and New Year, and **All Year**. On **Auto** (the default) the app is Festive from 1 December to 6 January. The captain can change it with **Theme** in the lobby, and the choice is remembered. The theme only changes the colours, not the questions.

### Controls on the TV itself

- **Next** (corner), or Space/Enter: moves the game on, like the captain's main button.
- **🎄 Christmas Questions Only** (lobby): switches Christmas mode on or off.
- **■ Stop Game** (top right, during a game): tap twice to stop. The final table shows; **Next** goes back to the lobby with the same teams.

When the server restarts, open TV and phone pages reload themselves, so they always run the latest page code.

## How a round works

1. The TV shows a question. Each team types an answer on their phone and taps **Lock It In**. Answers can be changed until the question closes, and an answer that isn't locked in still counts. It closes when every connected team has locked in, when the captain taps **Finish Question Now**, or when time runs out if the captain set a limit in the lobby (30, 60 or 90 seconds; unlimited by default).
2. Answers are grouped on the TV. The computer groups the same answer automatically (it ignores capitals, plurals, "the" and misspellings, and treats "twenty-one" and "21", "Santa" and "Father Christmas", or "telly" and "TV" as the same). When it isn't sure, such as "turkey" and "roast turkey", it asks the captain: tap **Same** or **Different**. The captain has the final say: tap one group then another to join them, or **Pull Out** a team to split it off. **Reset** undoes this.
3. The captain taps **Serve The Pies**. Every team in the biggest group wins a pie. If there's a tie for biggest, nobody does.
4. If exactly one team is on its own, it takes the Sprout. A Sprout holder who gives the top answer two questions running eats the Sprout and gets rid of it.
5. Every fourth question is **Second Helpings**: 2 pies.

The first team to the target (5, 8 or 12 pies) without the Sprout wins. If two teams tie for the lead, play goes on.

## How Alphabet Stuffing works

1. **Letter.** The TV shows the letter and the categories. The captain can **Redraw** first, then taps **Start The Round**. There's no time limit unless the captain sets one in the lobby (3, 5 or 10 minutes).
2. **Answering.** Each phone has twelve boxes; the keyboard's Next/Enter moves to the next one. Answers save as you type and come back after a refresh. A box that doesn't start with the letter gets a warning. Tap **I'm Done** when finished (tap again to keep writing). The round ends when every connected team is done, when the captain taps **Finish Round Now**, or when time runs out if there's a limit. The TV only shows who is done, never answers.
3. **Review.** The TV shows one category at a time with every team's answer and points. Capitals, accents and a leading "the", "a" or "an" are ignored; for *Music artist or band* and *Book character* the first or last word may start with the letter ("David Bowie" counts for D or B). Wrong-letter answers are rejected automatically. Exactly matching answers are joined automatically; close ones (Martin/Marvin, Philip/Fillip) are marked **Same?** and left for the captain. On their phone the captain can **Reject**/**Allow** an answer, join it to another (**Same As …**) or **Pull Apart**, and go **Back** to earlier categories.
4. **Scores.** The captain taps **Confirm Scores**: only then are the round's points added. Unique answer 2, shared answer 1 each, blank or rejected 0.

After the last letter (1, 3 or 5 letters), the highest total wins; ties are joint winners.

**Editing categories and letters:** `games/alphabet-stuffing/categories.txt` lists the categories in order, one per line (add `[first or last word]` after a name to allow either word). `games/alphabet-stuffing/letters.txt` lists the letters that can be drawn; J, Q, U, V, X, Y and Z are left out by default. Both files are read at the start of each game. A letter isn't drawn twice in one game.

## How The Naughty List works

1. **Lobby.** The captain picks **Length** (10, 20 or unlimited statements) and **Time** (unlimited by default, 20 s or 40 s). Needs 2 people, one per phone (totals only show once 4 have answered); with fewer, the captain can **Force Play Anyway**, for example alone to read through the statements, which then aren't marked as used. AI teams don't play, since made-up answers would spoil the totals.
2. **Statement.** The TV shows "I have never…", a countdown if there's a time limit, and "5 of 7 answered", never *who*. Phones show **Yes, I Have**, **No, Never** and **Pass**; after tapping, just "Answer In", with **Change Answer**. It closes when everyone has answered or time runs out. The captain can **Skip** (no result is shown) or **Finish Statement Now**.
3. **Result.** Yes and No totals as two bars. If fewer than 4 people said yes or no, it says "Too few answers to keep it secret" instead. Passes are never counted or mentioned.
4. **End.** Guiltiest secret, Purest hearts, Room divider and the Naughty List meter, all built from the totals.

**Noisy Yes:** an optional extra for when secrets are overrated. The captain turns it on in the lobby, and after each result can tap **📣 Make Them Squeal**: the phone of everyone who said yes makes a noise and flashes. Everyone is told before they answer, **Pass** never makes a noise, and it goes back to off for each new game. An iPhone on silent only flashes.

**Privacy:** individual answers live only in the server's memory while a statement is open, and are deleted when it closes: never logged, saved or sent to any screen. (With Noisy Yes on, the server also remembers who said yes, in memory only, until the next statement.) Everyone, the captain included, sees the same thing. If everyone says yes, though, the secret's out.

**Statements:** `games/naughty-list/nice.txt`, one ending per line (the game adds "I have never"), `#` for comments. It is read at the start of each game, so family ones can be added. Statements already shown are remembered in `data/used-nice.json`.

**Optional content pack:** a private content folder can add another version, loaded only from the folder named by `ADULT_CONTENT_DIR` (it must hold a `naughty.txt`). Without it, nothing about it appears on any screen. Its content is not part of this repository or of any image; in Docker, mount it read-only with `compose.adult.yaml`. Desktop and store builds must never read this variable.

## How One More Present works

For actual presents in the room: the app is the hat and the scorekeeper.

1. **Lobby.** Put a numbered sticker on each wrapped present, starting at 1, and tell the captain how many there are. There can be fewer presents than slips in the hat, and that's part of the fun: once the pile runs out, the only way to get one is to steal it. **Add Someone Without A Phone** adds young children or grandparents: 2 to 16 players altogether, up to 12 of them on phones. Settings: 5, 4 or 3 slips each; a present is taped up after 2, 1 or 3 steals, or never; open all at the end or as soon as taken; time per turn (unlimited by default, 20, 30 or 60 seconds); show slips left.
2. **The draw.** The captain taps **Draw The Next Name**. The hat shakes and a name comes out.
3. **The turn.** That player has a feel of the presents, then takes one from the pile or steals one, on their phone: pick a number, then confirm. The captain can choose for anyone. If there's a time limit and it runs out, they get a random present from the pile.
4. **Stealing.** Whoever is robbed gets nothing back until their name comes out again. A present at its steal limit is **taped up**: it can't be stolen again.
5. **The opening.** When the hat is empty, the TV calls out who opens what, one present each at a time, then the leftovers, which nobody owns. There's no score: the presents are the prize.

**Undo The Last Turn**, on the captain's phone, can be tapped again and again: each tap puts a slip back on top of the hat. It can't go back past somebody leaving the game. Stopping by mistake is fine too: **Back To The Hat** carries on.

The game is saved after every turn, so **Resume Last Game** brings back the hat, the presents and everyone in it.

## Questions

Questions live in `games/odd-sprout-out/questions.txt`, one per line, with `#` for comments. Lines starting with `##` begin a section, such as `## Christmas` or `## Food and home`.

**Christmas mode:** in the lobby the captain can set **Questions** to **Christmas Only 🎄** on their phone, or anyone can tap **🎄 Christmas Questions Only** on the TV. Then only questions in sections with "Christmas" in their name come up. To put family in-jokes into Christmas mode, add them under a section such as `## Christmas family in-jokes`. The file is read again at the start of every game, so you can add family in-jokes while the server is running.

Questions already asked are remembered in `data/used.json` so they don't repeat across evenings; when every question has been used the list starts again. Delete that file to reset it.

Different ways to say the same thing are in `games/odd-sprout-out/synonyms.txt`, one answer per line: `telly = tv = television`. For your family's own words, make a `synonyms.txt` in the data folder in the same format. In Docker, copy it in with `docker compose cp synonyms.txt tellyfuffle:/data/`. Both are read again for each new game.

Misspellings are spotted with a list of about 73,000 real words, names and brands: two real words, such as "boots" and "books", are never joined. If a real word or name is wrongly taken for a misspelling, add it to `games/shared/words-extra.txt` and restart (in Docker, rebuild).

## If something goes wrong

**Phones can't connect**
- The phone must be on the **same Wi-Fi** as the laptop. **Guest networks** usually stop devices from seeing each other ("client isolation" or "AP isolation"). Use the main network, or turn isolation off in the router settings.
- **Firewall:** the first time you run it, Windows or macOS may ask whether to allow Node to accept incoming connections. Allow it on private networks. On Windows, check that the Wi-Fi is set to a *Private* network. On Linux with `ufw`: `sudo ufw allow 3000/tcp` (or `6100/tcp` for Docker).
- **VPN:** a VPN on the laptop or the phone can stop local connections. Turn it off for the evening, or set `HOST` to the laptop's Wi-Fi address.
- **Wrong address in the QR code:** the terminal lists every address it found. Restart with `HOST=` set to the one on your Wi-Fi.
- If "localhost" works on the laptop but nothing works from phones, it is almost always one of the above.

**A phone locks or drops off Wi-Fi.** Just unlock it: it reconnects by itself and returns to the right screen, with any half-typed answer kept. A team that's away doesn't hold the question up and shows greyed out on the TV.

**A phone was swapped or its browser cleared.** Join again with exactly the same team name: you take the team over, pies and all (only while the old phone is disconnected).

**The captain's phone dies, or the captain wanders off.** Anyone can tap **Become Captain** at the bottom of their phone. If the phone has disconnected, after 20 seconds the captain role passes to the team that has been in the game longest.

**The computer joined two different answers, or missed two that match.** The captain can put it right before serving the pies: **Pull Out** splits an answer off, and tapping one group then another joins them. To stop it happening again, see [Questions](#questions).

**AI teams hand in blanks, or can't be added.** The captain's **⚙ AI Settings** says what's wrong, and **Test** tries the model. If there's no model server, run `npm run get-model` once while online. If answers are slow, close anything else that's working the processor hard.

**The laptop or server restarted.** A snapshot is saved after every scored round. Within 12 hours, the TV lobby offers **Resume Last Game**; phones reconnect by themselves.

**The TV page was refreshed.** It comes straight back to the same screen.

## For developers

```
server.js                  HTTP, SSE, static files, LAN address
hub/room.js                teams, captain, connections, active game
games/index.js             game registry
games/odd-sprout-out/
  index.js                 module entry: wires the questions, synonyms and word list to the game
  game.js                  rules and phases, no I/O
  matching.js              answer normalising, grouping and "Same?" suggestions, pure
  deck.js                  questions.txt and used.json
  questions.txt            one question per line, # for comments, ## for sections
  synonyms.txt             answers that mean the same, such as telly = tv
  bot.js                   AI team: prompt and answer clean-up
  tv.js  phone.js          client views
games/alphabet-stuffing/
  index.js                 module entry: reads categories.txt and letters.txt
  game.js                  rules, phases and review scoring, no I/O
  checking.js              letter checks, duplicate keys, near matches
  bot.js                   AI team: JSON prompt and answer checks
  tv.js  phone.js client.css
games/naughty-list/
  index.js                 module entry: reads nice.txt (and the optional pack via ADULT_CONTENT_DIR)
  game.js                  rules and phases; answers held in memory only, no I/O
  statements.js            statement files and used-*.json
  tv.js  phone.js client.css
  client-adult.js/.css     the optional pack's screens: served only when it is set up
hub/adult.js               finds the optional content pack
games/shared/
  text.js                  answer normalising and edit distance, shared by both games
  language.js              what counts as a misspelling, and what sounds alike, pure
  load-words.js            reads the word lists once
  words.txt                British English word list (SCOWL: see words-LICENSE.txt)
  words-extra.txt          names, brands and British words the list lacks
public/js/hub-ui.js        lobby pieces shared by games (game picker, rename, remove a team, AI settings)
public/js/phone-shell.js   phone page: joining, reconnecting, Become Captain
hub/ai.js                  model server connection: probing, model choice, settings.json, queue
hub/ai-player.js           plays for an AI team: timing, cancelling, retries; games supply bots.turn
hub/llm.js                 the built-in model: finds, starts and stops it
scripts/get-model.js       downloads the built-in model and the program that runs it
scripts/check-engine.js    tries that program with the real model, before it's released
.github/workflows/         engine.yml builds that program for Linux and Windows
public/                    index.html (TV), join.html (phone), js, css, fonts
test/
data/                      settings.json, snapshot.json and used.json (created at runtime)
models/                    downloaded model files (not in git)
```

- The server sends the **full state** to every client on every change over Server-Sent Events; clients send actions with `POST /api/action`. Phones send answer drafts while typing, and drafts never trigger a broadcast.
- To add a game, make a folder under `games/` with a module that follows the contract in `AGENTS.md`, plus `tv.js` and `phone.js` exporting `render(root, state, api)`, and list it in `games/index.js`. The hub doesn't change.
- Only `tv.js`, `phone.js`, `checking.js` and `client*.js`/`.css` files in `games/`, plus `games/shared/*.js`, are served to browsers.
- Fonts: Bagel Fat One and Figtree, both under the SIL Open Font License (see `public/fonts/`). QR codes: `qrcode-generator` (MIT).

## Licence

- **Code:** GNU Affero General Public License v3.0 or later: see [LICENSE](LICENSE). You may use, change and even sell it, but you must share your source, including for hosted versions.
- **Game content** (questions, categories, statements): free for non-commercial use under CC BY-NC-SA 4.0: see [CONTENT-LICENSE.md](CONTENT-LICENSE.md).
- **The word list** (`games/shared/words.txt`): from SCOWL, under its own licence: see `games/shared/words-LICENSE.txt`.
- **The name "Tellyfuffle" and its logo** are not licensed: versions you change or redistribute need a different name.
- **Fonts:** the SIL Open Font License (see `public/fonts/`).

Copyright (C) 2026 Stuart Harding. Issues are welcome, but outside code and content can't be accepted for now.
