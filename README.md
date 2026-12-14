# Hornets

An original 2D, 1v1 head-soccer game. One ball, two heads, two feet. Built with
HTML5 Canvas and vanilla ES modules: no framework, no build step, static files
only.

> Working title **Hornets** (change `TITLE` in `src/config.js`). All art is drawn
> with canvas primitives; no third-party assets.

**Status:** Stage 1 — playable local match for two players on one keyboard.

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
keyboard layout. `Enter` / `Space` also start a match, resume from pause and
trigger a rematch.

## Rules

- 90 seconds per match, timed at 60 Hz.
- Goals are carved into the side walls; the ball must fully cross the goal line
  below the crossbar.
- A goal pauses play for 1.8 s, then a kickoff resets the ball and both players
  while keeping the score and clock.
- If the score is level at 0:00, the match continues as **golden goal**: the next
  goal wins.
- The end screen shows the winner, the final score and a rematch button.
- The match auto-pauses when the window loses focus or the tab is hidden.

## Architecture

```
index.html                 shell: canvas + overlay screens, single module entry
styles/main.css            layout, overlay/HUD, responsive + safe-area rules
src/
  main.js                  bootstrap and wiring only
  config.js                every tunable number and colour
  math.js                  clamp/lerp, segment + circle collision helpers
  state.js                 serialisable state factories, kickoff layout
  input.js                 keyboard -> {left,right,jump,kick} per player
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
```

Data flow, once per simulation tick:

```
input.read() ──► game.advance(state, inputs) ──► render.draw(prev, next, alpha)
                        │
                        └─► physics.stepPhysics(state, inputs)   (pure)
```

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
  velocity (`ball.squeezePopSpeed`) instead of being pushed through the floor.
  If two heads trap it against the ceiling, it is popped sideways instead.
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
jump impulse, kick timing/power, ball bounce/friction/max speed/substep size,
anti-stuck thresholds, match duration, kickoff and goal pause lengths, arena
geometry, and render colours/DPR cap.

## Tests

```powershell
npm test
```

Runs the physics, rules, collision and movement suites in Node (32 tests). The
same suites run in the browser at `/tests/index.html`.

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

## Debug helpers (dev only)

Add `?debug=1` to the URL to expose `window.__hornets`:

| Call | Effect |
| --- | --- |
| `__hornets.state()` | JSON copy of the current state |
| `__hornets.tick(n)` | Advance `n` ticks immediately (uses live input) |
| `__hornets.placeBall(x, y, vx, vy)` | Move the ball (e.g. force a goal) |
| `__hornets.start()` | Start / restart a match |

The hook does not exist without the query flag.

## Verified so far

- `npm test`: 32/32 passing (Node and Chrome).
- Chrome (desktop, 1300×850 window): menu, start, kickoff "READY"/"GO!" banner,
  movement, jump, kick contacting the ball, goal + score + "GOAL!" banner,
  goal pause and kickoff reset, pause on blur with frozen clock, resume, full
  time end screen with winner, golden goal label and finish, rematch reset.
  No console errors observed during these runs.
- Chrome movement run: holding right for 60 ticks covered 346 px, reached the
  configured 360 px/s, and left the distant opponent at exactly its starting
  position. A 2-tick jump lasted 24 ticks and rose 74 px; a held jump lasted
  39 ticks and rose 173 px. Air time was identical with the opponent at
  1100/700/600/590 px.
- Chrome squeeze run: both players held toward the centre ball with periodic
  jumps for 720 ticks. Ball centre stayed at or above the resting floor limit
  (never below), popped up to y≈289, players never came closer than 68 px
  (2×radius = 52 px), and no safety-net warning fired.
- Aspect-ratio letterboxing with the goal pockets fully visible.

Not verified (and not claimed): real iOS Safari and Android Chrome hardware,
Firefox, touch controls (not implemented yet), bot and networking (later
stages), audio (none yet), sustained 144 Hz play on a real device.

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
