# Hornets

An original 2D, 1v1 head-soccer game. One ball, two heads, two feet. Built with
HTML5 Canvas and vanilla ES modules: no framework, no build step, static files
only.

> Working title **Hornets** (change `TITLE` in `src/config.js`). All art is drawn
> with canvas primitives; no third-party assets.

**Status:** Stage 5 — published to GitHub Pages as an installable PWA: web app
manifest + icons, service worker with network-first caching and automatic
reload on update, all paths relative for `/<repository-name>/`. Includes Stage
4 online 1v1 over PeerJS (WebRTC, pinned `peerjs@1.5.5`, no game server) and
Stage 3 phone play (Desktop/Mobile choice, touch controls, landscape layout,
portrait rotate screen). Local modes (Vs Bot and 2 Players) still work.

## Run it

ES modules need an HTTP origin (`file://` will not load them).

```powershell
py -3 -m http.server 8000
# or: npm run serve
```

Open <http://localhost:8000/>. For the test page open
<http://localhost:8000/tests/>.

### Test from a phone on the same Wi-Fi

1. Start the server on all network interfaces:
   `py -3 -m http.server 8000 --bind 0.0.0.0` (or `npm run serve`).
2. Find the computer's LAN IPv4 address: `ipconfig` on Windows (look for
   **IPv4 Address** under the Wi-Fi adapter), or `ipconfig getifaddr en0` on
   macOS. Allow Python through the firewall for **Private networks** if Windows
   prompts.
3. On the phone (same Wi-Fi, not a guest/isolated network), open
   `http://<PC-IPv4>:8000/` in Safari (iPhone) or Chrome (Android). The phone
   must not be on cellular-only or a VPN that blocks LAN traffic.
4. On first load pick **Mobile**, rotate to landscape, tap **Vs Bot**. To
   simulate a fresh first-run later, clear site data / localStorage for that
   origin, or use a private tab.

If the page does not load, check that both devices are on the same subnet and
that port 8000 is not blocked by the firewall or a VPN.

## Publish to GitHub Pages

All app paths are relative (`./assets/...`, `./src/main.js`, `./manifest.webmanifest`,
`./sw.js` with scope `./`), so the game works under
`https://<user>.github.io/<repository-name>/` without a build step.

### Click-by-click deployment

1. On GitHub click **New repository**, name it e.g. `hornets`, keep it Public,
   and click **Create repository**.
2. In this folder commit and push the files (keep `index.html`, `sw.js`,
   `manifest.webmanifest`, `assets/`, `src/`, and `styles/` at the repository
   root, not inside a nested folder):
   ```powershell
   git add .
   git commit -m "Hornets stage 5"
   git branch -M main
   git remote add origin https://github.com/<your-user>/<repository-name>.git
   git push -u origin main
   ```
3. On the repository page click **Settings** → **Pages**.
4. Under **Build and deployment** set **Source** to **Deploy from a branch**.
5. Set **Branch** to `main` and folder to `/ (root)`, then click **Save**.
6. Open the **Actions** tab and wait for the `pages build and deployment`
   workflow to turn green (first deploy takes about 1–3 minutes).
7. Reload **Settings → Pages** and click **Visit site** (or open
   `https://<your-user>.github.io/<repository-name>/`). If it 404s, confirm the
   repository is Public, the branch is `main`, and `index.html` is at the root.
8. After future updates push to `main`; Pages redeploys automatically. The
   service worker checks for a new `sw.js` with `updateViaCache: 'none'`,
   fetches app files network-first (`cache: 'no-cache'`) and reloads open tabs
   when the new worker takes control. If you add/remove precached files, bump
   `CACHE_VERSION` in `sw.js` so old caches are removed.

### Two-phone test checklist

1. Open the Pages URL on both phones (one can be on Wi-Fi, the other on
   cellular). Add to Home Screen from the browser menu on both and launch from
   the home-screen icon; check the Hornets icon/name and standalone launch.
2. First launch: confirm **Desktop or Mobile?** appears, pick **Mobile**, and
   check **2 Players** is hidden. Rotate to portrait and confirm **Rotate your
   phone** appears; rotate back to landscape.
3. Play a short **Vs Bot** match on each phone: move + jump/kick together with
   two thumbs, kick, score, confirm buttons never cover the field/ball.
4. Change **Layout** to Desktop and back on one phone; reload and confirm the
   choice is remembered and head choice is remembered.
5. Phone A: **Create Room**, pick a head, note the 5-character code (no
   O/0/I/1). Phone B: **Join Room**, pick a head, enter the code. Confirm both
   enter the match with their chosen heads, ping shows in the top-right HUD,
   guest inputs move Player 2 on both screens.
6. Host (Phone A) backgrounds the app / switches away: both pause, guest sees
   **Paused by host** with no Resume button. Return to host and press Resume:
   both continue.
7. Finish the match (or let timer run out); confirm opposite win/loss text on
   each phone. Tap **Rematch** on one phone: confirm it waits; tap on the other:
   confirm a new match starts on both. Press Back/Main menu on one phone and
   confirm the other shows the disconnect message.
8. Update test: push any visible change, wait for the Pages workflow to finish,
   then reopen/reload the home-screen app on both phones. Confirm the new
   version appears (no hard-refresh needed) and old caches are gone.

## Controls

| Action | Player 1 | Player 2 |
| --- | --- | --- |
| Move | `A` / `D` | `ArrowLeft` / `ArrowRight` |
| Jump | `W` | `ArrowUp` |
| Kick | `Space` | `Enter` |

Keys are mapped by physical position (`event.code`), so WASD works on any
keyboard layout. In a bot match you always control Player 1; Player 2 is the bot.

On the menu, pick a difficulty chip and **Vs Bot**, or **2 Players** (also
`Enter`). `Esc` pauses and resumes. `Enter` / `Space` also resume from pause and
trigger a rematch. The pause and end screens both offer **Main menu**. During a
match, a small **← Menu** button in the top-left returns to the main menu on both
desktop and mobile.

On mobile, **2 Players** is hidden (one phone has one set of buttons). Touch
controls sit in a reserved bar below the field: left/right on the left, Jump
and Kick on the right, with multi-touch so moving and jumping/kicking work
together. Mobile matches also show a talking-cloud emoji picker above the
local goal net with the three bee reactions from `assets/emojis.jpeg` (crying,
happy, angry). Tapping one sends it continuously during the match: the sender
sees a speech-cloud bubble above their net and the other player receives it
as a cloud above the sender's net (online 1v1, and relayed by the tournament
host in tournament matches; local bot matches show it locally). The first screen asks **Desktop or Mobile?** (preselected from touch
capability), remembers the answer in `localStorage`, and the **Layout** chips on
the main menu change it later. Portrait mobile shows **Rotate your phone** and
pauses the match; the layout respects safe areas and disables scrolling, zoom,
selection and long-press menus. All inputs are released when the tab loses
focus.

## Online 1v1 (PeerJS)

**Create Room** reserves a random 5-character code (alphabet
`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, no O/0/I/1) as a PeerJS peer id; a code
collision retries a new code. **Join Room** asks for that code. PeerJS version
**1.5.5** is pinned in `index.html`; the public PeerJS signaling server is used
only for introduction, gameplay is browser-to-browser WebRTC.

- The **host is authoritative**: only the host runs physics/rules. The guest
  sends `{left,right,jump,kick}` inputs; the host applies them and broadcasts
  state snapshots at 30 Hz (every 2 ticks) with monotonic sequence numbers.
  The guest ignores old/out-of-order snapshots and renders between the last two
  snapshots with a small interpolation delay.
- A protocol version handshake runs on connect; mismatch, wrong code, full
  room, timeout and disconnect all show clear messages. Ping is shown in the
  top-right HUD, measured with ping/pong messages.
- Rematch needs both players: each click is a vote; the host starts the new
  match once both votes are in. Rematch keeps the same heads and continues the
  snapshot sequence.
- If the **host backgrounds the app**, the host auto-pauses and immediately
  sends the paused snapshot; the guest sees **Paused by host** with no resume
  button and the match resumes when the host presses Resume. A guest losing
  focus stops sending inputs (sends idle) without pausing the host; a guest
  rotating to portrait only blocks the guest locally.
- Online now lets each player pick a head before creating/continuing to the
  room/code screen (same picker as local modes, remembered); host is Player 1,
  guest is Player 2.

**Limits:** only public STUN/signaling is configured, with no TURN relay. Most
home Wi-Fi works, but symmetric NAT / some mobile carriers block direct WebRTC
and need a TURN server (add credentials to the PeerJS `config.iceServers` to
support them). If the host backgrounds the app the match pauses until the host
returns. There is no reconnect after a dropped connection—create a new room.
Local modes do not need PeerJS or the internet (the pinned script is only
required for online screens).

## Online Tournament Room

The main menu also has **Turnuva Kur** (create) and **Turnuvaya Katıl** (join).
The room is a star topology: the creator is the tournament host/authority and
keeps the versioned, plain-JSON room state (players, settings, bracket, matches,
results, podium); every other browser talks only to the host. Room codes use the
same 5-character no-lookalike alphabet as online 1v1 (collision retry,
version handshake, wrong code, full room, started-tournament rejection).
Each tab keeps a player token in `sessionStorage`; a reload can rejoin with the
same token.

- **Dedicated Host option:** creating a room offers **Sadece Ev Sahibi
  (Oynamam)** and **Ev Sahibi + Oyna** prominently; mobile defaults to Host +
  Play. In host-only mode the host has no character and takes no slot: the 1–8
  joining players fill the 4/8 slots (bots fill the rest), minimums/limits apply
  to joining players only, and the lobby shows the chosen mode.
- **Lobby:** joining humans each pick a head and Ready toggle. **Start** is
  host-only and enabled when at least 2 joining humans are ready. The lobby
  shows planned slots, bots to add, host mode, host-chosen bot difficulty
  (Kolay / Orta / Zor / Uzman / Karışık) and match duration (**40 / 60 / 90 sn**).
  Player labels are the chosen character names (e.g. Emre, Burak).
- **Bracket:** 1–4 joining players fill the smallest 4-team bracket (rest
  bots); 5–8 fill 8 (rest bots). The seeded shuffle spreads bots across distinct
  round-1 pairs whenever possible. 4 slots = semis + final + third-place match;
  8 slots = quarters + semis + final + third-place. The bracket screen shows
  every created round, live results, the player's highlighted next match and a
  waiting state for other matches.
- **Central host simulation:** the host is the authority for **every** match and
  runs all ongoing matches in one simulation loop with several independent
  matches using the existing `createMatch`/`advance`/bot code (never duplicated
  physics). Matches of a round run in parallel up to `maxParallelMatches`
  (default 4); simulated bot-vs-bot matches still finish instantly as a seeded
  score. A match starts when every human in it is Ready or after the 20 s ready
  timeout. Each match picks a random League map from the pool (unknown ids fall
  back to default), uses the host's chosen match duration and follows normal
  augment rules. Players never connect to each other; all match data travels
  through the tournament host.
- **Channels & clients:** each player connects to the host with two PeerJS data
  channels: a reliable ordered channel for tournament events (join/state/bracket,
  match start/end, goals, pause, host warnings) and an unreliable unordered
  channel for match `input` and `snap` messages. Players only send inputs and
  receive snapshots for their own match; snapshots are sent only to that match's
  two players; inputs from non-participants are ignored. Clients use interpolation
  like the existing online mode and can toggle a **F3** overlay showing their
  ping to the host and a weak-connection warning.
- **Host screen & device loop:** the dedicated host screen never renders a
  match: it shows the bracket, a live list of ongoing matches with text score
  and remaining time, every player's ping to the host, and a **Duraklat / Devam
  Et** pause button. The host simulation runs on a fixed 60 Hz timestep with a
  catch-up limit driven by a Web Worker timer (MessageChannel fallback),
  independent from `requestAnimationFrame` drawing; a screen Wake Lock is
  requested where supported. If the host tab stays hidden longer than
  `hostHiddenWarningSeconds`, the host and all players show “Host window is in
  the background, the game may lag.”
- **Knockout finish:** matches use golden goal with a `knockoutGoldenGoalSeconds`
  (30 s) limit. If still level, the host decides a seeded coin-flip penalty
  shootout (5 kicks each, sudden death) shown as a simple text box on the result
  screen. The podium screen shows 1st/2nd/3rd with heads and names and a Back
  to menu button.
- **Disconnects:** a player who disconnects/leaves is marked **Uzakta** in the
  bracket and a bot takes over their side at the current score in the host's
  running simulation; between matches they stay in the bracket under bot control.
  Reconnecting with the same token within 30 s restores control: if their live
  match is already under bot control, the host hands control back at the next
  dead ball (goal pause/kickoff); after the window the bot keeps the character
  for the rest of the tournament. **If the host disconnects, the tournament ends
  for everyone with a clear “Turnuva İptal Edildi” message — there is no host
  migration in this version.**
- **Limits:** like online 1v1 this uses only the public PeerJS/STUN setup with
  no TURN relay; symmetric NAT/carriers may block direct WebRTC. The connecting
  screen shows a slow-server hint and a Retry button. All tournament numbers
  (slot sizes, max players, min humans, timeouts, match length, ready timeout,
  reconnect window, max parallel matches, match snapshot rate, host view rate,
  ping interval, weak-ping limit, background warning delay, host loop rate,
  catch-up limit, bot strengths, penalty settings) live in `CONFIG.tournament`
  in `src/config.js`.

## Bot

`src/bot.js` is a pure decision maker: `bot.input(state)` returns the same
`{left, right, jump, kick}` object a keyboard produces. The bot has no extra
speed, power, reach or knowledge — it is plugged in as Player 2's input, so it
goes through exactly the same physics. It never mutates the state and never calls
`Math.random`; all its choices come from a seeded PRNG, so a match is
reproducible from its seed.

Each difficulty mixes a few tunable behaviours (all live in
`CONFIG.bot.difficulties`):

| | Easy | Medium | Hard | Expert |
| --- | --- | --- | --- | --- |
| Reaction delay | 46 ticks (~0.77 s) | 18 ticks (~0.30 s) | 16 ticks (~0.27 s) | 3 ticks (~0.05 s) |
| Ball prediction | none | 0.13 s | 0.14 s | exact 2 s sim (walls, floor, ceiling, barriers) |
| Mistake chance (and how far it wanders) | 42%, ±110 px | 14%, ±80 px | 2%, ±35 px | 0.8%, ±16 px |
| Idle lapses | 55% of mistakes | 16% | 5% | 8% |
| Stand-off from the ball | far (1.3× reach) | close (0.7×) | hugs it (0.62×) | 0.80× shooting / 0.82× clearing |
| Holds the line against a shot | never | often | always | always |
| Jumps for a high ball | rarely | sometimes | often | almost always (98%) |
| Kick chance / reach | 18% / 0.6× | 85% / 0.92× | 95% / 1× | 100% / 1× |

The stand-off is the biggest skill axis: a bot that stands closer to the ball
pushes it sooner, so better bots hug it. Easy hangs back, reacts slowly and
mostly watches; Hard is almost always first to the ball.

The bot perceives the ball with a delay (a snapshot queue), so reaction time is
real: a faster bot literally sees newer information. Easy/Medium/Hard re-decide
every 6 ticks (`bot.replanTicks`), deliberately independent of the reaction
delay — tying the two together made similar delays behave wildly differently.
Their plan combines goal-side positioning (with a defensive line so it never
backs into its own net chasing an uncatchable ball), a block/“hold the line”
behaviour against incoming shots, turning to face the opponent goal before
kicking, and seeded mistakes. They aim the kick at where the boot actually
passes mid-swing, not at its head centre. No rule in `physics.js` is
bot-specific.

**Expert** is a separate decision layer in `src/bot.js`, still returning only
`{left, right, jump, kick}` and reading only what a player can see (plus its own
injury effect). Every 4 ticks it runs the same ball step as the live game
(`predictBallTrajectory` in `src/physics.js`) for up to 120 ticks, including
gravity, drag, walls, floor, ceiling, crossbars and the current barrier layout.
It defends by picking the earliest reachable point on that path while staying
goal-side, attacks by meeting the ball further upfield, recovers on the ground
after jumping, and times kicks against the real boot swing window (it taps for
one swing rather than spamming). It only chases an augment pickup when it is
nearby, the ball is not threatening its own goal, and the pickup is not deep in
its own half. It never sends kick input while injured. Rare seeded mistakes and
idle lapses keep it fallible, and its kick reach is the same as Hard's — its
edge comes from decisions, not extra power or reach. The difficulty choice is
remembered in `localStorage` (`hornets.difficulty`) and restored on the menu.

## Rules

- 90 seconds per match, timed at 60 Hz.
- Goals are carved into the side walls; the ball must carry 10 px past the
  painted goal line into the net (`field.goalLineInset`) below the crossbar.
- Heads can follow the ball into the goal net while below the crossbar, but the
  goal line blocks them above the bar and the crossbar caps jumps inside the net.
- A goal pauses play for 1.8 s, then a kickoff resets the ball and both players
  while keeping the score and clock.
- If the score is level at 0:00, the match continues as **golden goal**: the next
  goal wins.
- The end screen names the winner (or “You win” / “Bot wins” in a bot match), the
  final score, the difficulty and a rematch button.
- The match auto-pauses when the window loses focus or the tab is hidden.

## Sound effects

Three stereo WAV effects live in `assets/sounds/`: `touch.wav` (ball touches a
head/body), `kick.wav` (boot connects with the ball) and `scoring-goal.wav`
(goal). They are trimmed and peak-normalised for fast playback and precached
by the service worker for offline use.

`src/audio.js` plays them through the Web Audio API (with an `HTMLAudio`
fallback). Playback unlocks on the first user gesture for mobile browsers.
Physics increments serialisable `state.sfx.touch` / `state.sfx.kick` counters
only on real impacts (a ball resting on a head stays silent), and the shell
compares consecutive states or online snapshots (`soundCues`) alongside score
increases for goals — so the host and online guest both hear all three cues.
Toggle sound from the main menu, pause screen or in-game button, or press
`M`; the choice is saved in `localStorage` (`hornets.muted`).

## Architecture

```
index.html                 shell: canvas + overlay screens, single module entry
manifest.webmanifest       PWA manifest (standalone, landscape, relative scope)
sw.js                      network-first + versioned precache service worker
styles/main.css            layout, overlay/HUD, responsive + safe-area rules
assets/icons/              home-screen icons 192/512/180
assets/sounds/             touch, kick and goal WAV sound effects
src/
  main.js                  bootstrap and wiring only
  config.js                every tunable number and colour, incl. bot presets
  math.js                  clamp/lerp, segment + circle collision helpers
  state.js                 serialisable state factories, kickoff layout
  input.js                 keyboard -> {left,right,jump,kick} per player
  touch.js                 multi-touch buttons -> Player 1 input (DOM only)
  audio.js                 Web Audio/HTMLAudio SFX playback and cue detection
  online.js                PeerJS rooms/handshake/input/snapshot/ping transport
  tournament.js            pure tournament room: lobby, seeded bracket, results,
                           penalties, disconnects/reconnects
  tournament-host.js       central host simulation: parallel matches, bots,
                           snapshot targets, inputs, pause/handback, live list
  host-loop.js             fixed-timestep stepper + Worker/MessageChannel timer
  tournament-net.js        star-topology PeerJS transport, reliable + fast
                           channels, reconnect/reject, ping
  bot.js                   seeded, pure bot -> the same per-player input object
  physics.js               pure body simulation: input -> next state
  game.js                  pure rules: phases, clock, goals, golden goal
  loop.js                  fixed timestep accumulator + interpolation factor
  render.js                canvas drawing of state (no rules)
  ui.js                    DOM overlay: menu, pause, end screen
tests/
  index.html               in-browser test runner
  run-node.mjs             Node test runner (`npm test`)
  harness.js               tiny assert/registry helpers
  physics.test.js          tunnelling, speed cap, squeeze/anti-stuck, determinism
  rules.test.js            kickoff, clock, goals, golden goal, pause, JSON
  collisions.test.js       squeeze, overlap and out-of-arena regressions
  movement.test.js         speed, jump shape, foot interpolation
  bot.test.js              bot contract, determinism, fairness, difficulty ladder
  tournament.test.js       lobby slots, brackets, results, penalties, fake-peer
                           tournament, channels, disconnects/reconnects
  tournament-host.test.js  central host parallel matches, snapshot targeting,
                           host-only rooms, full simulated 8-slot tournament
```

Data flow, once per simulation tick:

```
input.read() ──► game.advance(state, inputs) ──► render.draw(prev, next, alpha)
   bot.input(state) ┘        │
                             └─► physics.stepPhysics(state, inputs)   (pure)
```

The bot reads the state but never writes it; its object replaces Player 2's
keyboard object before `advance`.

- **Physics and rules never touch the DOM, canvas, timers or `Math.random`.**
  They are pure functions over plain objects, so the same inputs produce the
  same state (verified in tests). This is what will make bot replays and
  networking practical.
- **All players are controlled only through `{left, right, jump, kick}`.** Press
  edges are derived from the input snapshot stored in the state, so inputs stay
  plain booleans (JSON-friendly).
- **The state is a plain JSON-serialisable object**: numbers, booleans, strings,
  arrays and plain objects only. It round-trips through `JSON.stringify` in the
  tests.
- **Fixed logical resolution 1280×720.** The renderer fits the playfield plus the
  96 px goal pockets behind each goal line into the window, preserving aspect
  ratio and letterboxing the rest. Rendering happens at display refresh rate;
  simulation is a 60 Hz accumulator with a step cap, so 144 Hz and 60 Hz screens
  simulate identically.
- Physics uses substepping sized from the ball's speed, so a ball at max speed
  cannot skip a wall, crossbar or head between steps.

### Collision and anti-stuck behaviour

- Arena geometry is a list of line segments (ground, ceiling, walls above the
  goals, crossbars, net back walls). The ball is a circle, heads are circles.
- The ball is clamped to `ball.maxSpeed`; each tick is split into substeps of at
  most `ball.maxSubstepDistance`.
- Within each substep, ball-vs-head contacts are resolved iteratively
  (`ball.contactIterations` passes), and the arena constraints (ground, walls,
  crossbars, ceiling) are applied inside every pass and again last. Nothing a
  head does can leave the ball outside the field.
- If resolving against one head would drive the ball into the other head, the
  ball is treated as squeezed and popped **upwards** with a deterministic
  velocity (`ball.squeezePopSpeed`). The pop also puts the ball back between the
  two heads and averages their horizontal velocities, so a symmetric pinch (the
  kickoff) stays neutral instead of firing the ball at whichever goal the
  first-resolved head happened to point at. If two heads trap the ball against
  the ceiling, it is popped sideways instead.
- The speed cap is re-applied after all contacts, including the squeeze pop.
- Heads cannot overlap: player separation runs iteratively, and when one player
  is pinned against a wall the other takes the remaining correction (lifting the
  higher head as a last resort), so pressing into each other never leaves them
  embedded. Approach velocity is only bled while the bodies are actually
  touching, so players never exchange momentum across the pitch.
- A ball that stays slow while not touching the ground (balanced on a crossbar
  or a head) is nudged after `ball.stuck.ticksBeforeNudge` ticks. All nudges are
  deterministic (no randomness), keeping replays reproducible.
- Safety net: if the ball is somehow found outside the arena it is returned to
  the field, its speed is clamped, and a warning is appended to `state.warnings`.
  The shell logs those warnings with `console.warn`. This should never trigger
  in normal play and is covered by a regression test.

## Tuning

Everything lives in `src/config.js`: gravity, movement speed and acceleration,
jump impulse, kick timing/power, head size and shoe length, ball bounce/friction/
max speed/substep size, anti-stuck thresholds, match duration, kickoff and goal
pause lengths, arena geometry, render colours/DPR cap, and the three bot presets.

## Tests

```powershell
npm test
```

Runs the physics, rules, collision, movement and bot suites in Node (41 tests).
The same suites run in the browser at `/tests/index.html`.

Covered: ground/wall/crossbar tunnelling, speed cap, ball pinned between two
heads, ball squeezed between two pressing/jumping players (must pop up, never
through the floor), a player landing on the ball, player-vs-player overlap,
the out-of-arena safety net and its warning, ball balanced on the crossbar, kick
impulse, full running speed and no phantom push between distant players, jump
height/air time independent of the opponent's position, shorter jumps when the
key is released, rendered foot interpolation, determinism, JSON round-trip,
long-run sanity, kickoff countdown, clock only running in play, goal scoring for
both sides, goal pause and kickoff reset, full time with a lead, golden goal
activation and finish, pause/resume, state immutability, and phase
serialisation.

Bot coverage: output is exactly `{left,right,jump,kick}`; equal seeds replay
identically while different seeds diverge; the state is never mutated; calling
`Math.random` during a match throws; unknown input fields cannot boost a player;
a bot-driven body never exceeds `player.moveSpeed` or the human jump apex; a
stale perception delay keeps aiming at the old ball position until the delay
expires; mode and difficulty survive kickoff, goals and full time. The ladder
test plays 1,600 ticks per match over four seeds with both sides swapped (eight
matches per pairing) and checks that Hard beats Medium and Easy, Medium beats
Easy, a beginner-style policy beats Easy, and Hard clearly beats that beginner.
The Expert suite checks that the trajectory predictor matches live ball physics
through barrier, wall and floor bounces, that an injured Expert never sends kick
input, and plays **20 seeded full Expert-vs-Hard matches** (10 seeds × both
sides), printing win rates and average score; Expert must win clearly more than
half but still lose matches (currently **13–7, 65% wins, average score
14.80–13.45**).

Head-to-head measurements that set the presets (full 90 s matches, four seeds,
both sides swapped, eight matches per pairing):

| Pairing | Wins | Goals |
| --- | --- | --- |
| Hard vs Easy | 8–0 | 102–24 |
| Hard vs Medium | 8–0 | 109–14 |
| Medium vs Easy | 8–0 | 104–18 |
| Beginner policy vs Easy | 7–0 (1 draw) | 79–28 |
| Beginner policy vs Hard | 0–8 | 18–114 |
| Expert vs Hard (20 full matches) | 13–7 | 296–269 |

## Debug helpers (dev only)

Add `?debug=1` to the URL to expose `window.__hornets`:

| Call | Effect |
| --- | --- |
| `__hornets.state()` | JSON copy of the current state |
| `__hornets.tick(n)` | Advance `n` ticks immediately (uses live input) |
| `__hornets.placeBall(x, y, vx, vy)` | Move the ball (e.g. force a goal) |
| `__hornets.start()` | Start / restart a match in the last mode |
| `__hornets.startBot(difficulty)` | Start a bot match at a chosen difficulty |

The hook does not exist without the query flag.

## Verified so far

- `node tests/run-node.mjs`: 71/71 passing in Node; the same suites pass in Chrome at `/tests/`.
- Boot rendering, checked frame by frame with the debug tick hook and a paused
  frame: at rest the boot sits under the chin with its sole on the ground line
  (foot centre `y + 28`, half-height 10 → bottom exactly at 640); during a kick
  the boot is vertical in front of the face at eye level (foot centre
  `x + 46, y − 17`, rotated 90°, top just above the head), and the swing is an
  arc, not a diagonal slide. Both sides mirror correctly.
- Chrome (desktop, 1300×850 window): menu with difficulty chips, **Vs Bot**
  starting a bot match (`mode: "bot"`, `botDifficulty: "hard"`, Player 2 moving
  on its own), `Esc` pause with a frozen clock (5,185 both before and after a
  0.7 s wait) and focus on Resume, **Main menu** returning with Hard still
  selected, and a **2 Players** match (`mode: "local"`, `botDifficulty: null`)
  with both players at their kickoff spots. No console errors in any of these
  runs.
- The difficulty ladder is measured by the test above; the table in **Tests**
  lists the numbers used to choose the presets.
- Chrome squeeze run: both players held toward the centre ball with periodic
  jumps for 720 ticks. Ball centre stayed at or above the resting floor limit
  (never below), popped up to y≈289, players never came closer than 68 px
  (2×radius = 52 px), and no safety-net warning fired.
- Aspect-ratio letterboxing with the goal pockets fully visible.

- Stage 4 online, checked with two independent headless Chrome processes
  through the public PeerJS cloud: create/join code, wrong-code message,
  version handshake, host-authoritative snapshots, guest input reaching the
  host, ping, host-background pause → guest "Paused by host" → resume, full
  match to end screens, two-vote rematch, and disconnect message.

Not verified (and not claimed): real iOS Safari and Android Chrome hardware
(touch flow is covered by emulation/unit checks only), Firefox, a match across
two different physical networks or carriers (tested on one machine, so NAT
traversal/TURN behaviour on real mobile networks is unverified), how a real
beginner experiences
each difficulty (the ladder is measured bot-vs-bot and against a scripted
beginner policy), networking, audio mix balance on real speakers/phones,
sustained 144 Hz play on a real device.

## Stage log

- **Stage 1** — local 2P match: fixed-step simulation, field with goals and
  crossbars, move/jump/kick, ball physics with anti-stuck rules, 90 s clock,
  kickoff resets, golden goal, end screen with rematch, pause on focus loss,
  pure physics/rules with Node + browser tests.
- **Stage 1 bugfix** — ball could be squeezed through the floor when two heads
  pressed (or one landed) on it. Replaced single-pass collision with iterative
  head resolution, arena constraints applied last, upward squeeze pop, speed
  clamp after all contacts, player-vs-player separation, and an out-of-arena
  safety net with logged warnings. Added `tests/collisions.test.js` (28 tests
  total).
- **Stage 1 movement bugfix** — the player pair exchanged velocity every tick
  even when far apart, which capped movement at ~63 px/s and made falls (and
  therefore jumps) float whenever the opponent was nearby. The impulse now only
  applies while the heads touch. Feet are interpolated with the head during
  rendering (no more shoe wobble), jump release cuts the arc for a short hop,
  and gravity/jump speed were retuned for a tighter 0.67 s full jump. Added
  `tests/movement.test.js` (32 tests total).
- **Stage 2** — menu with **Vs Bot** (Easy / Medium / Hard) and **2 Players**,
  `Esc` pause, **Main menu** on the pause and end screens, and a pure seeded bot
  in `src/bot.js` that only ever emits `{left, right, jump, kick}`. The bot
  perceives the ball through a reaction delay, predicts it, holds its line
  against shots, and makes seeded mistakes; difficulties tune those behaviours,
  not the player's physical abilities. Feel pass: livelier ball (ground bounce
  0.56 → 0.70, head bounce 0.52 → 0.62, wall bounce 0.72 → 0.78, less ground
  friction), bigger heads (radius 34 → 38) and a longer boot (46×20 px, drawn as
  an oval). Added `tests/bot.test.js` (41 tests total). A bug found while
  measuring: the shortcut handler only read `event.code`, which misses
  synthetic/IME key events — it now also accepts `event.key`.
- **Stage 2 feel/bugfix** — the boot now rests under the chin with its sole on
  the ground and swings on a ~90° arc about the head to stand upright at eye
  level on a kick (drawn rotated with the swing). Physics and the bot share
  `footPose`, so the bot aims kicks at the mid-swing boot rather than its head
  centre. Kickoff fairness: a ball pinched between two heads was resolved one
  head at a time, so player 0's contact fired it at player 1's goal; every
  kickoff in a mirror match ended in the same net. The squeeze now re-centres
  the ball between the heads and averages their horizontal velocity. Difficulty
  presets were re-measured on the fixed engine: Easy is a passive bot (stands
  far off, reacts slowly, rarely kicks) instead of a random one that scored by
  luck.
- **Stage 3** — phone play: first-run desktop/mobile choice with touch
  detection and persistence, menu layout switcher, touch bar below the field
  (multi-touch via pointer capture), mobile hidden 2 Players, portrait rotate
  overlay with auto-pause, safe-area padding, scroll/zoom/selection/context
  menu suppression, and input release on blur/hidden/pagehide. README adds
  same-Wi-Fi phone testing steps.
- **Stage 4** — online 1v1 with PeerJS 1.5.5 (pinned CDN script, no custom game
  server): 5-char no-lookalike room codes with collision retry, join code
  prompt, protocol version handshake, full-room/wrong-code/timeout/disconnect
  messages, authoritative host physics with 30 Hz sequenced snapshots, guest
  input streaming, snapshot interpolation/old-snapshot rejection, ping HUD,
  host-background pause propagated to guest, and two-player rematch voting.
  Added head selection (JSON-driven cosmetics) and documented TURN/mobile
  network limits.
- **Stage 5** — GitHub Pages/PWA packaging: manifest + generated PNG icons
  (192/512/180), relative paths verified under a repository subpath, service
  worker with network-first revalidation, versioned precache, skipWaiting/
  clients.claim and one-shot reload on controller change so updates do not
  leave players on stale cached files; deployment clicks and two-phone test
  checklist documented above.
- **Stage 5 polish** — full-screen cover canvas with a grass apron under the
  now-transparent, wider and more separated touch buttons (playfield stays
  above them), head art 110 (was 96) with a larger head hitbox (radius 48, was
  38), and head selection added to the online Create/Join flow.
- **Stage 5 mobile/desktop art** ? SW cache `v5.0.26`. Mobile uses the
  1688?780 `assets/background-mobile.png` (painted posts x=319/1367,
  crossbar y=393, ground line mapped to y=604), a shorter
  54px touch bar, and larger mobile tuning: head art 128, shoe scale 1.96,
  head hitbox radius 56, kick foot radius 22, ball radius 21 and `shoeOffsetY` 50.
  Desktop keeps its separate tuning: 2944?1440 `assets/background.png`
  (painted posts x=233/2714, crossbar y=849, ground line y=1360), head art
  96, head hitbox radius 48, foot hitbox radius 18, `shoeOffsetY` 42 and
  `shoeArtScale` 1.75 with the 0.85 desktop render factor. Shoes sit under
  the head (head drawn on top; shoe swings in front during a kick). Ball
  radius 20 on desktop; hard bot standOff 0.55; player collision velocity clamped to
  move speed. Changing the saved layout reloads so each profile gets its own
  config. Heads are now Metin/Emre/Ramazan/Mucahit from
  `assets/heads/heads.json`; ball bounce increased (ground 0.82, wall 0.86,
  ceiling 0.6, bar 0.88, player 0.76) with Easy/Hard bot presets retuned.

- **Kickoff toss** ? kickoff ball starts higher (`kickoffBallHeight` 150 ?
  300 world px, y=340) and drops into play when the countdown ends.

- **Mobile map select** ? mobile Vs Bot and online host flows add a map
  selection screen before starting (10 stadiums: `background-mobile.png` and
  `background-mobile-2..10.png`, listed in `src/maps.js`); the chosen `map` id
  is stored in game state and travels in online snapshots/rematches. Desktop
  skips the screen and keeps its single background.
- **Updated app icons** ? replaced `icon-192.png`, `icon-512.png` and
  `apple-touch-icon.png` with the new yellow-and-black Hornets Football badge,
  added `?v=2` to the HTML/manifest icon URLs to bust browser caches and bumped
  the service worker to `v5.0.32`.
- **Extra stadiums** ? added five more mobile backgrounds (`background-mobile-6..10.png`:
  street mural, warehouse, beach, underpass and rooftop courts) to the map
  picker in a compact 5x2 grid that still fits landscape phones, and precached
  them for offline play (`tests/maps.test.js` covers the catalog and PNG sizes).

- **Augments / Injury** ? data-driven list in `src/augments.js` (id, name,
  duration, optional icon, effect). Flying pickup spawns in safe airspace every
  3s (seeded RNG in `state.augments.rng`), expires after 6s, is collected by
  the ball, and applies its effect to the other player than the last ball
  toucher (no toucher = consumed, no effect). Injury blocks kick for 10s,
  shows `assets/shoe-injured.png` with tint fallback and a per-player countdown,
  refreshes instead of stacking, and resets with pickups/effects after goals.
  Bot obeys injury and has a small seeded chance to aim at the pickup. Online
  snapshots carry the full augment state; `tests/augments.test.js` covers the
  rules (50 tests total).

- **Crossbar obstacle** ? goal-line side walls extend down by the ball radius
  (`GOAL_ENTRY_BOTTOM = GOAL_TOP + ball.radius`) so balls grazing the front
  edge/underside of the painted crossbar bounce back instead of slipping into
  the net; only shots fully below the bar can score.

- **More heads + wider boot** ? added Caner, Korkut, Omer and Semih to
  `assets/heads/heads.json`, followed by Abbas, Behlül, Hüseyin, Sancak, Hamit,
  Burak and Gülek (15 heads total, compact scrollable picker on short phone
  screens) and widened the kick foot hitbox (`footRadius` 24 desktop / 28
  mobile); hard bot reaction delay retuned to 14 ticks for the ladder.

- **Mobile tuning + kick overhaul (mobile only)** ? mobile floor dropped 16
  logical px (`groundY` 656, painted ground target shifts with it), ball radius
  22 and higher mobile bounce; mobile shoes lowered (`shoeOffsetY` 58). Mobile
  kick uses a swept lower/front arc hitbox, a 5-frame active window with 4-tick
  cooldown, `kickPowerX` 640 / `kickPowerY` 640 (+`kickLiftBonus` 180 when the
  ball is below the foot) and max-speed clamp; desktop kick/config remains
  unchanged. Reproduction: old ground-ball kick (853,-522) ~31?; new mobile
  ground-ball kick (640,-783) ~51?, same-height kick ~46?, high ball ~45?.

- **Hold kick + lower foot** ? `footRestY` 28?34, `shoeOffsetY` +6
  (48 desktop / 64 mobile); `kick.kickReturnTime` 0.12s and `swingTicks` 4.
  Holding kick swings to `(shoeKickX, shoeKickY)` and keeps the shoe there
  (visual only; active hitbox only on the up-swing, one hit per swing);
  releasing returns smoothly to rest and a fresh press after cooldown starts a
  new swing. Bot pulses one short swing; injured players stay down; online
  snapshots carry `kickHeld` and `foot.swing`. `tests/kick.test.js` covers the
  hold/release/re-hit/injury cases (55 tests total); hard bot mistakeChance
  0.03?0.02 rebalances the ladder.

- **Shared foot forward offset** ? `footForwardOffset: 14` drives both the
  physical foot arc rest position and the drawn shoe rest (mirrored by facing),
  while `footRestY` 34 and `shoeOffsetY` stay unchanged. Kick hitbox/sweep and
  online protocol 6 stay consistent. Test kick: desktop ball (566,620) hit at
  foot (521.9,623.2) ? velocity (812.2,-583.4); mobile ball (574,634) hit at
  hitbox (535.9,643.2) ? velocity (640,-651.7) ~45.5?.

- **Kick power + shoe shift** ? `footForwardOffset` raised 6?14 (drawn shoe
  and physical foot rest shift forward/right for right-facing heads, mirrored
  left), kick power raised desktop 1000?1080 and mobile `kickPowerX/Y`
  640?700; hard bot retuned to keep the difficulty ladder (56 tests pass).

- **Ball-only barriers** ? `assets/barriers/barriers.json` defines layouts:
  `none`, `barrier1` (Center Platform), `barrier2` (Twin Platforms), `barrier3`
  (Sky Bridge), `barrier4` (Side Wings), `barrier5` (Staircase), `barrier6`
  (Floating Pillars), `barrier7` (Corner Pads), `barrier8` (Tiered Platforms),
  `barrier9` (Twin Towers) and `barrier10` (Low Bridge).
  Seeded layout id is stored in `state.barrierLayout` and sent in online
  snapshots. After every goal the next kickoff picks a different random layout
  (seeded from the match RNG, so both online clients see the same field).
  Barriers collide with the ball only (no player code); validation
  derives the reach-safe bottom from jumpSpeed/gravity/head radius +
  `barrierReachMargin: 40`, checks ceiling/side/gap/symmetry rules and warns on
  JSON violations. Pickups avoid barrier interiors; barriers draw in front of
  the background and behind players. Added `tests/barriers.test.js` (62 total).

- **Cartoon UI + goal-net heads** - overlay cards, buttons, chips, touch
  controls, menu pills and the canvas scoreboard/banners redesigned in a chunky
  outlined cartoon style (cream faces, thick ink borders, hard shadows, rounded
  display font). Players can now walk into either goal net while below the
  crossbar; `tests/movement.test.js` covers entering the net, the bar blocking
  high heads, and staying under the crossbar inside the net (65 tests pass).

- **Expert bot difficulty** - added an **Expert** menu chip above Hard, with
  the last chosen difficulty persisted in `localStorage`. Expert reacts in 3
  ticks, predicts the ball with the same step as live physics (walls, floor,
  ceiling, crossbars, barriers), defends goal-side at the earliest reachable
  point, attacks upfield, recovers after jumps, times kicks against the boot
  swing, chases only safe pickups, and never kicks while injured. All tuning
  lives in `CONFIG.bot.difficulties.expert`; Easy/Medium/Hard are unchanged.
  Added `predictBallTrajectory` and four tests, including 20 seeded
  Expert-vs-Hard full matches (15–5, 75% Expert wins, average 21.35–15.35);
  71 tests pass. Fixed Expert steering: it now only turns toward the attack
  direction when the ball is actually entering the boot swing (instead of
  fighting retreat steering every other tick), and it never steps backwards
  on the kick press tick, which had flipped the shot toward its own goal.

- **Layout switch fix** - `ui.js` treated `<body data-device>` as a device
  button, so every click also fired `chooseDevice` with the old layout and
  overwrote the Desktop/Mobile choice before reload. It now binds only to
  `button[data-device]`; verified Desktop ↔ Mobile switching in Chrome.

- **Freeze augment** - added "Donma" (`freeze`, 5s) to `src/augments.js`.
  Using the same last-toucher rule as Injury, the ball collects the pickup and
  freezes the other player/bot for 300 ticks: left/right, jump, kick and fire
  shot are blocked, horizontal momentum stops immediately, and bots stay idle.
  Frozen heads show the transparent `assets/ice.png` overlay plus a blue
  countdown; the image is used as the pickup icon and precached in `sw.js`.
  Tests cover duration, refresh, transfer, input blocking, bot idling and PNG
  transparency.

- **Fire shot replaces super kick** - replaced the old 1.5× super kick with the
  "Ateş" fire shot on the same controls (`Q` for Player 1, right `Shift` for
  Player 2, and the mobile **Ateş** button). It uses 3× kick power, a longer
  reach bonus, a 10 s cooldown, and its own 2600 ball-speed cap (normal cap
  1600) for 60 burning ticks, making it roughly 2.4× a normal shot instead of
  1.5×. The kicker gets an animated fire aura and fiery shoe ring; the launched
  ball burns with glowing flames and a flame wake. Inputs/state/network fields
  are now `fireShot`, `fireShotTicks`, `fireShotCooldown` and `ball.fireTicks`
  (online protocol v9, SW cache `v5.0.46`), and Injury/Freeze still block it.
  Tests cover power, cooldown, injury/kickoff persistence and the burning speed
  cap (97 tests pass).

- **Sound effects** - added `src/audio.js`, `assets/sounds/{touch,kick,scoring-goal}.wav`,
  sound toggles (menu, pause, in-game HUD, `M` key, saved in `localStorage`) and
  serialisable `sfx` counters so local, bot, league and online-guest playback
  all trigger on touch, kick and goal. Service worker cache is `v5.0.47`;
  sound tests cover cue detection and resting-contact silence (101 tests pass).

- **Faster fire shot + pickups** - `Ateş` fire-shot cooldown reduced from 20 s
  to 10 s. Augment pickups now spawn every 3 s (first pickup included, was
  3–8 s first and 6–12 s later); uncollected pickups still expire after 6 s.
  SW cache `v5.0.48`; tests updated (101 pass).

- **Kick power + deeper goal line** - normal kick power raised slightly
  (desktop `power` 1110→1170; mobile `kickPowerX/Y` 800→840). The scoring line
  now sits 10 px inside each net (`field.goalLineInset`) so half-over-the-line
  grazes no longer score. Expert `shotStandOff` retuned 0.62→0.80 to keep the
  difficulty ladder (13–7 vs Hard, 102 tests pass); SW cache `v5.0.49`.

- **Stadyum 2 background** - replaced `assets/background-mobile-2.png` with
  the updated `assets/background-mobile-2.jpeg` (1454x672, same aspect ratio);
  map catalog, service-worker precache (`v5.0.50`), map tests and README now
  accept JPEG backgrounds alongside PNGs (102 tests pass).

- **Circular barriers** - barrier layouts now support circular bumpers
  (`{ "shape": "circle", "x", "y", "radius" }`) alongside rectangles. Added
  `barrier11` "Orta Halka" (central circle) and `barrier12` "İkiz Halkalar"
  (two mirrored circles), so circular barriers show up in the normal after-goal
  rotation. Circle collision uses radial bounce normals, pickups avoid circles,
  Expert prediction includes them, validation checks symmetry/reach/gaps and the
  renderer draws glossy steel bumpers. SW cache `v5.0.51`; 104 tests pass.

- **Online Tournament Room stages** - A: lobby/star PeerJS transport with room
  codes, tokens, version/full/started/duplicate validation, ready/head/settings
  sync and lobby UI. B: pure seeded 4/8-slot bracket (bots spread across round 1,
  fixed/mixed difficulty, bot-vs-bot simulation, h2h online relay, map pool
  fallback, 20 s ready timeout, golden-goal limit + seeded coin-flip shootout,
  bracket/intro/result/podium screens, `tournamentMatchSeconds` config). C:
  disconnect/leave takeover at current score, away markers, 30 s token reconnect
  window, host-disconnect cancellation (no host migration) and error/retry
  polish. Added `src/tournament.js`, `src/tournament-net.js`, tests and README
  docs; SW cache `v5.0.53`; 128 tests pass (headless with fake PeerJS bus).

- **Tournament names + match duration** - player labels now use the chosen
  character/head name (e.g. Emre, Burak) everywhere instead of Oyuncu 1/2.
  Host can pick tournament match duration 40 / 60 / 90 sn in the lobby (synced
  to all clients and used for human/h2h matches). SW cache `v5.0.54`; 129 tests
  pass.

- **Dedicated Host + central tournament simulation** - tournament creation now
  offers **Sadece Ev Sahibi (Oynamam)** / **Ev Sahibi + Oyna** (phone default
  Host + Play). Host-only rooms keep the host out of slots/characters; joining
  players + bots fill 4/8 slots. The host simulates every match centrally with
  `createTournamentHost` (existing `createMatch`/`advance`/bots, parallel up to
  `maxParallelMatches`, instant bot-vs-bot), sends fast snapshots only to each
  match's players, ignores non-participant inputs, shows bracket/live list/pings
  with a Pause button, and runs on a fixed Worker/MessageChannel loop with Wake
  Lock and background-tab warning. Reliable/fast PeerJS channels, pending-input
  timeout, dead-ball reconnect handback, F3 ping/weak-connection overlay, and
  ping list added. SW cache `v5.0.55`; 137 tests pass.

- **Mobile emoji reactions** - added `assets/emojis.jpeg` (three bee emojis:
  crying, happy, angry) with a mobile-only talking-cloud picker above the local
  goal net during matches, and speech-cloud bubbles above the sender's net for
  both players. Emojis can be sent continuously; online 1v1 sends them over the
  existing peer connection and tournament matches relay them through the host's
  fast channel. SW cache `v5.0.57`.
