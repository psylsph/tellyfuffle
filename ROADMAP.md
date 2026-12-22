# Roadmap

From Christmas prototype to a released app. Technical detail is in `SPEC-desktop-release.md`, and repository rules are in `PUBLISHING-NOW.md`.

**Aim:** a polished, year-round party game collection on sale by November 2027, with a Christmas pack.

This covers the whole 2027 plan, plus one new feature for The Naughty List: [Noisy Yes](#new-feature-noisy-yes-the-naughty-list).

Dates are targets. Each stage ends with a check, and it's fine to stop at any of them.

## At a glance

| Stage | When | Result |
|---|---|---|
| 0. Learn | 25 Dec to 3 Jan | Notes on what people enjoyed |
| 1. Prove | January | A phone joins an MSIX app on a clean PC |
| 2. Port | February to March | Rust version with the best two games |
| 3. Release free | April | AppImage, Flatpak, Docker, itch.io, Store |
| 4. Test demand | May to June | Strangers playing; Steam decision |
| 5. Build it out | July to September | Year-round collection, relay if needed |
| 6. Sell | October to November | Paid release and Christmas pack |
| New: Noisy Yes | Built December 2026; real phones to test | The captain can make the Yes phones make a noise |

## Stage 0: Learn (25 December to 3 January)

Write this down on the day, while it's fresh:

- [ ] Which game did people ask to play again?
- [ ] Where did anyone need help joining, and on which phone?
- [ ] What got the biggest laugh? What dragged?
- [ ] Did anyone ask where to get it?

**Check:** pick the two games worth porting. Drop any that nobody missed.

## Stage 1: Prove the risky part (January)

- [ ] Settle the name, app ID and licence.
- [ ] Reserve the name in Partner Center as a new product.
- [ ] Build a bare Tauri window with a QR code that accepts one phone.
- [ ] Package it as an MSIX using the Home Energy Manager tooling, with the firewall rule.
- [ ] Install it on a second Windows PC with the firewall on.

**Check:** an iPhone and an Android phone both join with nothing to configure. If not, bring the online relay forward from stage 5 before going further.

## Stage 2: Port (February to March)

- [ ] Create the workspace: rules, server and window as separate parts.
- [ ] Port the Node tests first, then the two chosen games.
- [ ] If The Naughty List is one of the two, port Noisy Yes and its tests with it.
- [ ] Give both games year-round names, themes and questions. Keep the Christmas versions as a pack.
- [ ] Leave AI teams out.

**Check:** all ported tests pass, and a full game runs on Windows and Linux.

## Stage 3: Release for free (April)

- [ ] Finish the pipeline: MSIX, AppImage, Flatpak and Docker from one tag.
- [ ] Release on GitHub and itch.io, with a pay-what-you-want option.
- [ ] Submit the family version to the Microsoft Store as a free app.
- [ ] Add a feedback link. Collect no usage data without asking.
- [ ] Don't submit to Flathub while its generative AI policy rules the app out.

**Check:** each package is tested on a machine that isn't yours.

## Stage 4: Test demand (May to June)

- [ ] Ask five households you don't know well to play without help from you.
- [ ] Share it with board game and party game communities, following their rules on self-promotion.
- [ ] Watch for repeat play and unprompted recommendations, not just downloads.

**Steam decision.** It costs $100 per product, recoverable after $1,000 of sales.

| Date | Event |
|---|---|
| 25 April | Registration closes for June's Next Fest |
| 14 to 21 June | Steam Next Fest |
| October | Another Next Fest is expected; dates not announced when this was written |

April is probably too early. Aim for October unless stage 3 finishes ahead of time, and check the dates and rules on Steamworks in the spring.

**Check:** carry on to paid work only if strangers come back for a second game. If they don't, keep it as a free project and enjoy it.

## Stage 5: Build it out (July to September)

- [ ] Grow to four or five games. Candidates: Alphabet Stuffing, The Naughty List (family version), Last Roastie, Utter Tinsel, Read the Room, all with year-round themes.
- [ ] If The Naughty List joins at this stage, include Noisy Yes.
- [ ] Write at least 200 questions per question-based game.
- [ ] Build the relay if people struggled to connect, or want to play from different homes.
- [ ] Do an accessibility pass: text size, contrast, colour blindness, screen readers on phones.
- [ ] Get advice on VAT, consumer terms, privacy and the Online Safety Act, especially before launching the relay.

## Stage 6: Sell (October to November)

- [ ] Free edition with one full game, then a one-off unlock of about £8 to £12. No subscription and no adverts.
- [ ] Release by early November, so reviews and fixes land before Christmas.
- [ ] Christmas pack in mid-November.
- [ ] Freeze changes by 10 December, apart from urgent fixes.

**The licence has a side effect here.** The code is open, so people can build the app themselves. What they pay for is the full question packs, art and easy installation. Before stage 3, decide which question packs are paid and keep those in the private repo from the start.

**The adult version** stays out of all of this. If there's demand, consider it in 2028 as a separate, openly rated product.

## New feature: Noisy Yes (The Naughty List)

After a statement closes, the captain can make the phone of everyone who answered **Yes, I Have** make a noise, so the room finds out who it was.

**Status:** built in the current Node version on 22 December 2026. Still to do: try it on real phones.

### How it plays

1. In the lobby, the captain turns on **Noisy Yes**. It's off by default.
2. Every phone and the TV say so before the first statement: "Noisy Yes is on. If you answer yes, the captain can make your phone give you away."
3. Everyone answers as usual, and the TV shows the totals.
4. On the result screen, the captain gets a **Make Them Squeal** button.
5. Every phone that answered Yes makes the same noise and flashes. The others do nothing.

It works the same way in the Nice and Naughty (18+) versions.

### Rules

This breaks the game's main promise, that nobody finds out who said what, so it has to be something players know about before they answer.

- [x] It can only be changed in the lobby, never during a game. It goes back to off for each new game, including Play Again.
- [x] A reminder shows beside the answer buttons on every statement. **Pass** stays available and never makes a noise.
- [x] Late joiners see the same notice before they can answer.
- [x] In Naughty, the notice also appears on the "Adults Only" screen, before players choose **I'm 18+, Count Me In**. Phones sitting out never make a noise.
- [x] While it's on, replace "We only show totals" and similar wording. With it off, the game stays exactly as private as it is now.
- [x] No noise when there were too few answers to show totals.

### Build

- [x] **Server:** answers are currently deleted when a statement closes. With Noisy Yes on, keep only the list of Yes players, in memory, until the next statement or the end of the game. Never put it in snapshots or logs.
- [x] **Server:** add a captain-only action that works on the result screen. Send the signal only to the Yes phones, not to the TV, the captain (unless they said yes) or anyone else.
- [x] **Phones:** sound is currently used only on the TV. Load it on phones too, and unlock it when the player taps an answer, because browsers block sound until there's a tap. Unlock it the same way for Yes, No and Pass.
- [x] **Phones:** play the noise once per press, and not again after a reconnect. Flash the screen as well, and vibrate where supported, because a phone may be muted or locked.
- [x] **Docs:** update The Naughty List section of `AGENTS.md`. Requirements 5 and 8 in the privacy section need an exception for this mode.

### Tests

- [x] With it off, all the existing privacy tests pass unchanged, and the action is refused.
- [x] With it on, only the Yes phones get the signal. No, Pass and unanswered phones don't.
- [x] Both versions behave the same, and in Naughty, phones sitting out never get the signal.
- [x] A changed answer counts as the final one.
- [x] Only the captain can trigger it, and the setting can't change mid-game.
- [x] The Yes list is gone once the next statement starts.
- [ ] It works on a real iPhone and Android phone, including with the iPhone muted.

**Check:** try it with at least four real phones. Everyone knew it was on before answering, and the room could tell who said yes.

## Budget

| Item | Cost |
|---|---|
| Microsoft Store | Existing account; 12% of game sales |
| itch.io | You choose the share; 10% by default, plus card fees |
| Steam | $100, then about 30% of sales |
| Domain and relay | Small monthly cost, only if built |
| Trademark and legal advice | Get quotes before stage 5 |

Check these again before relying on them.

## Main risks

| Risk | Response |
|---|---|
| Phones can't connect on other people's Wi-Fi | Test in January; relay as the fallback |
| Nobody finds it | Test demand before building more |
| It takes over your spare time | Two games first; stop at any check |
| Christmas theme limits sales | Year-round versions from stage 2 |
| Noisy Yes exposes someone who expected secrecy | Off by default, announced before anyone answers, fixed for the whole game |
| Too similar to a commercial game | Original names, wording and art; trademark check |
