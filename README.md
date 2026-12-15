# Hornets

An original 2D, 1v1 head-soccer game. One ball, two heads, two feet. Built with
HTML5 Canvas and vanilla ES modules: no framework, no build step, static files
only.

> Working title **Hornets** (change `TITLE` in `src/config.js`). All art is drawn
> with canvas primitives; no third-party assets.

**Status:** Stage 2 — menu with **Vs Bot** (Easy / Medium / Hard) and **2 Players**,
plus feel tweaks (livelier ball, bigger heads, boots that rest on the ground and
swing up to eye level on a kick).

## Run it

ES modules need an HTTP origin (`file://` will not load them).

```powershell
py -3 -m http.server 8000
# or: npm run serve
```

Open <http://localhost:8000/>. For the test page open
<http://localhost:8000/tests/>.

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
trigger a rematch. The pause and end screens both offer **Main menu**.

## Bot

`src/bot.js` is a pure decision maker: `bot.input(state)` returns the same
`{left, right, jump, kick}` object a keyboard produces. The bot has no extra
speed, power, reach or knowledge — it is plugged in as Player 2's input, so it
goes through exactly the same physics. It never mutates the state and never calls
`Math.random`; all its choices come from a seeded PRNG, so a match is
reproducible from its seed.

Each difficulty mixes three things:

| | Easy | Medium | Hard |
| --- | --- | --- | --- |
| Reaction delay | 46 ticks (~0.77 s) | 18 ticks (~0.30 s) | 15 ticks (~0.25 s) |
| Ball prediction | none | 0.13 s | 0.16 s |
| Mistake chance (and how far it wanders) | 35%, ±110 px | 14%, ±80 px | 3%, ±35 px |
| Idle lapses | 55% of mistakes | 16% | 5% |
| Stand-off from the ball | far (1.3× reach) | close (0.7×) | hugs it (0.62×) |
| Holds the line against a shot | never | often | always |
| Jumps for a high ball | rarely | sometimes | often |
| Kick chance / reach | 18% / 0.6× | 85% / 0.92× | 95% / 1× |

The stand-off is the biggest skill axis: a bot that stands closer to the ball
pushes it sooner, so better bots hug it. Easy hangs back, reacts slowly and
mostly watches; Hard is almost always first to the ball.

The bot perceives the ball with a delay (a snapshot queue), so reaction time is
real: a faster bot literally sees newer information. It re-decides every 6 ticks
(`bot.replanTicks`), deliberately independent of the reaction delay — tying the
two together made similar delays behave wildly differently. Its plan combines
goal-side positioning (with a defensive line so it never backs into its own net
chasing an uncatchable ball), a block/“hold the line” behaviour against incoming
shots, turning to face the opponent goal before kicking, and seeded mistakes. It
aims the kick at where the boot actually passes mid-swing, not at its head
centre. No rule in `physics.js` is bot-specific.

## Rules

- 90 seconds per match, timed at 60 Hz.
- Goals are carved into the side walls; the ball must fully cross the goal line
  below the crossbar.
- A goal pauses play for 1.8 s, then a kickoff resets the ball and both players
  while keeping the score and clock.
- If the score is level at 0:00, the match continues as **golden goal**: the next
  goal wins.
- The end screen names the winner (or “You win” / “Bot wins” in a bot match), the
  final score, the difficulty and a rematch button.
- The match auto-pauses when the window loses focus or the tab is hidden.

## Architecture

```
index.html                 shell: canvas + overlay screens, single module entry
styles/main.css            layout, overlay/HUD, responsive + safe-area rules
src/
  main.js                  bootstrap and wiring only
  config.js                every tunable number and colour, incl. bot presets
  math.js                  clamp/lerp, segment + circle collision helpers
  state.js                 serialisable state factories, kickoff layout
  input.js                 keyboard -> {left,right,jump,kick} per player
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

Head-to-head measurements that set the presets (full 90 s matches, four seeds,
both sides swapped, eight matches per pairing):

| Pairing | Wins | Goals |
| --- | --- | --- |
| Hard vs Easy | 8–0 | 102–24 |
| Hard vs Medium | 8–0 | 109–14 |
| Medium vs Easy | 8–0 | 104–18 |
| Beginner policy vs Easy | 7–0 (1 draw) | 79–28 |
| Beginner policy vs Hard | 0–8 | 18–114 |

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

- `npm test`: 41/41 passing in Node; the same suites pass in Chrome at `/tests/`.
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

Not verified (and not claimed): real iOS Safari and Android Chrome hardware,
Firefox, touch controls (not implemented yet), how a real beginner experiences
each difficulty (the ladder is measured bot-vs-bot and against a scripted
beginner policy), networking, audio (none yet), sustained 144 Hz play on a real
device.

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
