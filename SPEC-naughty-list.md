# The Naughty List: game specification

A Christmas take on the traditional "I have never" parlour game, for the big-screen hub in `SPEC.md`. Everyone answers in secret. The TV shows **only the totals**: never a name, a team name or any clue to who said what.

Use original wording and art, in the hub's existing visual style.

## 1. How it plays

1. The TV shows a statement: "I have never re-wrapped a present and given it to someone else."
2. Every phone shows two buttons: **Yes, I Have** and **No, Never**.
3. When everyone has answered, or time runs out, the TV shows the totals: **Yes 4, No 3**.
4. The room argues about who it was. The captain taps **Next**.

There are no points and no winner.

The buttons use these full labels everywhere, because a plain Yes or No to "I have never" is ambiguous.

## 2. Versions

| | Nice | Naughty |
|---|---|---|
| Audience | All the family, 8 and up | Adults only, 18+ |
| Tone | Silly, mild mischief | Cheeky: drink, flirting, bad behaviour |
| Questions file | `nice.txt` | `naughty.txt`, in the private adult content pack (section 7) |

**Rules for Naughty**
- Nice is always the default. The choice is never remembered between games.
- The captain confirms "Everyone playing is 18 or over" before it starts.
- Each phone then shows "Adults Only" with **I'm 18+, Count Me In** and **Sit This One Out**. This applies to late joiners too.
- Phones sitting out see a neutral waiting screen with no statements.
- The TV shows an "Adults Only" badge throughout, and a cover screen until the captain taps **Start**.
- The captain has a **Hide Screen** button that covers the TV at once, for when a child walks in. Tapping it again brings the game back.
- Load only the chosen file. A Nice game must never contain a Naughty statement.

**Content limits, both versions:** nothing about non-consensual acts, abuse, self-harm, eating or weight, serious crime, or protected characteristics. Naughty is suggestive, never explicit.

## 3. Settings

- Version: **Nice** or Naughty
- Length: 10, **20** or unlimited statements
- Time per statement: **20 seconds**, 40 seconds or off
- Noisy Yes: **Off** or On (see below)

**Noisy Yes:** once a result is showing, the captain can tap **Make Them Squeal**, and the phone of everyone who answered Yes makes the same noise, vibrates where it can and flashes. It works the same way in both versions.
- It can only be changed in the lobby, and goes back to off for each new game, including Play Again.
- Everyone is told before they can answer: in the lobby, on a notice screen before the first statement (in Naughty, on the "Adults Only" screen), and beside the answer buttons on every statement. Late joiners must tap **Got It** (or opt in) before they get a statement.
- Pass never makes a noise, and nothing does when there were too few answers.

Players: 2 to 12 phones, **one person per phone**. Say so in the lobby. The captain can **Force play** with fewer (even alone, to check the statements); a forced game doesn't mark statements as used. AI teams can't play, as invented answers would spoil the totals; remove or bench them for this game.

## 4. Phases

`setup → notice (Nice with Noisy Yes) or consent (Naughty) → statement → result → statement … → end`

| Phase | TV | Phones |
|---|---|---|
| notice | "Noisy Yes Is On" and what it means | The same; the captain gets **Start The Statements** |
| statement | Statement, countdown, "5 of 7 answered" | Two answer buttons and **Pass** |
| result | Yes and No totals as two large bars | The same totals; with Noisy Yes, the captain gets **Make Them Squeal** |
| end | Summary (section 6) | **Play Again** or **Back To Lobby** |

- Everyone can change their answer until the statement closes.
- The statement closes when all connected players have answered or passed, or when time runs out.
- The captain can skip a statement without showing a result.

## 5. Privacy

This is the point of the game, so treat these as hard requirements. Noisy Yes is the only exception, and only to 5 and 8 as described there.

1. The TV and other phones receive only the number of people who have answered, then the final Yes and No totals. Never send names, player IDs or the order of answers.
2. Don't show running Yes/No totals before the statement closes.
3. "5 of 7 answered" must not show *which* five. Turn off the hub's usual "locked in" markers for this game.
4. The captain sees exactly what everyone else sees.
5. Hold individual answers in memory only while the statement is open. When it closes, save the totals and delete the answers. **With Noisy Yes on**, also keep the list of who said Yes, in memory only, until the next statement or the end of the game. The signal goes only to those phones: never to the TV, and to the captain only if they said Yes.
6. Never write individual answers to logs, snapshots or disk.
7. After tapping, the phone shows "Answer In", with no sign of which button was chosen. **Change Answer** brings back both buttons, again without showing the earlier choice. Both buttons look equally prominent.
8. No sound, vibration or animation may differ between Yes and No. **With Noisy Yes on**, this holds until the captain taps **Make Them Squeal**. Sound is unlocked the same way by Yes, No and Pass.
9. **Pass** and unanswered are treated the same. They are left out of the totals and never mentioned on the TV.
10. If fewer than 4 people gave an answer, show "Too few answers to keep it secret" instead of totals.

**Known limit:** if everyone says Yes, everybody knows. That can't be hidden while showing true totals, so the first screen says: "We only show totals. If everyone says yes, though, the secret's out!"

## 6. End summary

Built only from the saved totals:
- **Guiltiest Secret:** the statement with the highest share of Yes
- **Purest Hearts:** the statement with the lowest share of Yes
- **Room Divider:** the statement closest to half and half
- **Verdict:** the overall share of Yes, as a Naughty List meter

Break ties at random. Leave out statements that had too few answers.

## 7. Statements

- One per line in each file; `#` starts a comment. Reload at the start of each game, so family ones can be added.
- Store only the ending, for example `re-wrapped a present and given it to someone else`. The game adds "I have never".
- Shuffle, and avoid repeats across sessions, tracked separately for each version.
- Each list has 80 statements, in the same tone as those below.

### Nice
```text
re-wrapped a present and given it to someone else
peeked at a present before Christmas Day
pretended to love a present I didn't like
eaten chocolate before breakfast on Christmas morning
opened more than one advent calendar door in a day
fed a sprout to the dog
hidden a sprout under something on my plate
fallen asleep before the pudding arrived
blamed someone else for eating the last mince pie
forgotten to buy someone a present
bought a present on Christmas Eve
bought myself a present and wrapped it
lost the end of the sticky tape and given up
wrapped something so badly I had to start again
worn pyjamas all day on Christmas Day
knocked over a Christmas tree
broken a decoration and kept quiet about it
broken a new toy or gadget on the day I got it
cheated at a board game at Christmas
stormed off during a family game
sung the wrong words to a carol and carried on
hidden in the loo to avoid the washing up
eaten so much I had to undo a button
eaten Christmas leftovers for breakfast
left the decorations up well into January
written a thank-you message for a present I couldn't remember
shaken a present to work out what it was
swapped a cracker prize with someone when they weren't looking
stayed awake trying to hear Father Christmas
used a gift bag that still had someone else's name on it
```

### Naughty
Not in this repository. The adult statements are in a private content pack, loaded only from the folder named by `ADULT_CONTENT_DIR` (its `naughty.txt`). Without it, the game is the Nice version only: no version picker and no mention of another version. Desktop and store builds never support that variable.

## 8. Tests

- **Privacy:** capture every TV, player and captain payload over a full game, and check that none contains another player's answer, a list of who has answered, or running totals.
- Individual answers are gone from game state once a statement closes, and never appear in snapshots or logs.
- Payloads after a Yes and after a No are identical in shape, and don't include the player's choice.
- Totals are right with changed answers, passes, no answers and disconnected players. An answer already given still counts if the phone drops off.
- Three answers show the "too few" message; four show totals.
- Skipping reveals nothing and is left out of the summary.
- A Nice game never loads or sends a Naughty statement.
- Naughty can't start without the captain's confirmation. Phones that haven't opted in, including late joiners, receive no statements.
- The version returns to Nice for each new game.
- Hide screen removes the statement from the TV payload, not just from view.
- Noisy Yes off: the action is refused and no list is kept. On: only Yes phones get the signal, using each final answer; only the captain can send it; the list is gone by the next statement; late joiners see the notice first; phones sitting out never get it.
- One scripted full game of each version with five players.

## 9. Done when

All tests pass, both versions play through on the real TV with at least four phones, and nobody can tell from any screen who said what.
