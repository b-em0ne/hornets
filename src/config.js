// Hornets — every tunable number lives here.
// Arena is designed in a fixed logical space (1280x720) and scaled to the window.

export const TITLE = 'Hornets';
const MOBILE_FLOOR_DROP = 16;
// Single shared forward shift for the physical foot rest pose, the drawn shoe
// and the kick hitbox, in the facing direction.
const FOOT_FORWARD_OFFSET = 14;

// Mobile profile: larger player/shoe on touch devices, desktop keeps its own
// exact tuning. main.js reloads when the saved layout changes, so modules are
// evaluated once with the right profile.
const MOBILE_PROFILE = (() => {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  try {
    const stored = localStorage.getItem('hornets.device');
    if (stored === 'mobile') return true;
    if (stored === 'desktop') return false;
  } catch {
    // Private mode: fall back to touch detection.
  }
  const touch = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
  const coarse = window.matchMedia ? window.matchMedia('(pointer: coarse)').matches : false;
  return touch || coarse;
})();

export const CONFIG = {
  mobileProfile: MOBILE_PROFILE,

  loop: {
    ticksPerSecond: 60,
    maxFrameSeconds: 0.25,
    maxStepsPerFrame: 8,
  },

  world: {
    width: 1280,
    height: 720,
  },

  field: {
    groundY: MOBILE_PROFILE ? 640 + MOBILE_FLOOR_DROP : 640,
    ceilingY: 28,
    goalMouthHeight: 274,
    goalDepth: 96,
    // Goals count once the ball carries this far past the painted goal line
    // into the net (keeps grazing, half-over-the-line shots from scoring).
    goalLineInset: 10,
    frameWidth: 14,
    netLineSpacing: 18,
    netLineWidth: 1.5,
    centerCircleRadius: 92,
    wallLineWidth: 6,
  },

  player: {
    radius: MOBILE_PROFILE ? 56 : 48,
    kickoffInset: 300,
    moveSpeed: 360,
    groundAccel: 3800,
    groundDecel: 4600,
    airAccel: 2400,
    gravity: 3200,
    maxFallSpeed: 1500,
    jumpSpeed: 1080,
    jumpReleaseCut: 0.55,
    wallInset: 4,
    separationIterations: 6,
    footRadius: MOBILE_PROFILE ? 28 : 24,
    footHalfWidth: 23,
    footHalfHeight: 10,
    // Shared forward offset: both the physical foot arc and the drawn shoe
    // rest at this forward position (mirrored by facing).
    footForwardOffset: FOOT_FORWARD_OFFSET,
    // Physical foot used by the kick hitbox. Unchanged by the render-only shoe
    // below: rest is tucked under the head, the kick ends at the same arc tip.
    footRestX: FOOT_FORWARD_OFFSET,
    footRestY: 34,
    // Drawn shoe (render only). Idle sits lower than the physical foot so the
    // sole overlaps the grass; the kick arc is shared with the hitbox.
    shoeOffsetX: FOOT_FORWARD_OFFSET,
    shoeOffsetY: MOBILE_PROFILE ? 64 : 48,
    shoeKickX: 46,
    shoeKickY: -17,
    // Drawn shoe size multiplier (visual only).
    shoeArtScale: MOBILE_PROFILE ? 1.96 : 1.75,
    // Swing amount above which the raised shoe is drawn in front of the face.
    shoeFrontSwing: 0.8,
    kick: {
      durationTicks: MOBILE_PROFILE ? 12 : 14,
      cooldownTicks: MOBILE_PROFILE ? 4 : 8,
      swingTicks: 4,
      kickReturnTime: 0.12,
      power: 1170,
      upBias: 0.9,
      kickPowerX: 840,
      kickPowerY: 840,
      kickLiftBonus: 180,
      hitboxOffsetX: 14,
      hitboxOffsetY: 12,
      hitboxArcStart: 0.2,
      hitboxArcSamples: 4,
      reachBonus: MOBILE_PROFILE ? 8 : 5,
      playerVelocityInfluence: 0.25,
    },
    fireShot: {
      cooldownSeconds: 10,
      durationTicks: 20,
      // Much stronger than the old 1.5x super kick: 3x power, longer reach
      // and its own higher speed cap while the ball is burning.
      powerMultiplier: 3,
      reachBonus: 32,
      maxSpeed: 2600,
      ballFireTicks: 60,
    },
  },

  ball: {
    radius: MOBILE_PROFILE ? 22 : 20,
    gravity: 1700,
    airDragPerSecond: 0.22,
    maxSpeed: 1600,
    maxSubstepDistance: 7,
    maxSubsteps: 20,
    contactIterations: 4,
    squeezePopSpeed: 520,
    squeezeClearance: 2,
    groundBounce: MOBILE_PROFILE ? 0.88 : 0.82,
    groundFrictionPerSecond: 1.0,
    wallBounce: MOBILE_PROFILE ? 0.9 : 0.86,
    ceilingBounce: MOBILE_PROFILE ? 0.66 : 0.6,
    barBounce: MOBILE_PROFILE ? 0.9 : 0.88,
    playerBounce: MOBILE_PROFILE ? 0.82 : 0.76,
    restSpeed: 34,
    stuck: {
      speedThreshold: 36,
      ticksBeforeNudge: 48,
      nudgeSpeed: 320,
      nudgeLift: 240,
    },
  },

  match: {
    durationSeconds: 90,
    durationOptions: [40, 60, 90],
    kickoffSeconds: 1.2,
    goalPauseSeconds: 1.8,
    goldenGoal: true,
    kickoffBallHeight: 300,
  },

  barriers: {
    barrierReachMargin: 40,
    sideMargin: 180,
  },

  augments: {
    seed: 0x7a3c19e5,
    // Fast pickup rhythm: one spawn attempt every 3 seconds, including the
    // first pickup after kickoff. (A pickup still expires after its TTL.)
    firstSpawnMinSeconds: 3,
    firstSpawnMaxSeconds: 3,
    spawnMinSeconds: 3,
    spawnMaxSeconds: 3,
    pickupTtlSeconds: 6,
    pickupRadius: 32,
    // Safe airspace inside the field, away from goals, walls and the ground.
    bounds: { minX: 180, maxX: 1100, minY: 150, maxY: 460 },
    botInterestChance: 0.12,
  },

  league: {
    teamCount: 8,
    botTeamCount: 7,
    matchesPerTeam: 4,
    rounds: 4,
    qualifiers: 4,
    points: { win: 3, draw: 1, loss: 0 },
    // Same default length as a normal match; shorten for testing.
    leagueMatchSeconds: 90,
    knockoutGoldenGoalSeconds: 30,
    playerStrength: 72,
    tierStrength: { medium: 58, hard: 72, expert: 86 },
    simulation: {
      baseExpectedGoals: 1.35,
      strengthSlope: 0.02,
      homeAdvantage: 0.08,
      minExpectedGoals: 0.25,
      maxExpectedGoals: 2.8,
      maxGoals: 4,
    },
    penalties: { winnerGoals: 5, loserGoals: 4 },
    headTints: [
      '#ff8a5b',
      '#4dabf7',
      '#ffd43b',
      '#69db7c',
      '#b197fc',
      '#ff6b9d',
      '#63e6be',
      '#ffa94d',
    ],
  },

  // Mobile in-match emoji reactions (assets/emojis.jpeg: 3 emojis side by side).
  emojis: {
    count: 3,
    displayMs: 2400,
  },

  online: {
    protocolVersion: 9,
    roomPrefix: 'hornets-room-',
    roomCodeLength: 5,
    roomAlphabet: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
    snapshotHz: 30,
    pingIntervalMs: 1000,
    connectTimeoutMs: 15000,
    createAttempts: 5,
  },

  // Online "Tournament Room": star topology (host authority), 4/8-slot
  // single-elimination brackets plus a third-place match. Every timeout,
  // match length and limit lives here so tests can shorten them.
  tournament: {
    stateVersion: 1,
    protocolVersion: 1,
    roomPrefix: 'hornets-tournament-',
    maxPlayers: 8,
    minHumans: 2,
    slotSizes: [4, 8],
    botDifficulties: ['easy', 'medium', 'hard', 'expert', 'mixed'],
    defaultBotDifficulty: 'mixed',
    connectTimeoutMs: 60000,
    pendingHandshakeTimeoutMs: 15000,
    createAttempts: 5,
    stateBroadcastHz: 30,
    readyTimeoutMs: 20000,
    resultTimeoutMs: 10000,
    reconnectWindowMs: 30000,
    tournamentMatchSeconds: 90,
    knockoutGoldenGoalSeconds: 30,
    simulationSnapshotHz: 30,
    maxParallelMatches: 4,
    matchSnapshotHz: 30,
    hostViewHz: 4,
    pingIntervalMs: 1000,
    weakPingMs: 200,
    hostHiddenWarningSeconds: 4,
    hostLoopHz: 60,
    hostCatchUpMaxTicks: 8,
    hostClockIntervalMs: 8,
    inputTimeoutTicks: 12,
    botStrength: { easy: 44, medium: 58, hard: 72, expert: 86 },
    mixedBotPool: ['easy', 'medium', 'hard', 'expert'],
    awayBotDifficulty: 'medium',
    penaltyGoalChance: 0.5,
    penaltyMaxRounds: 50,
  },

  // Bot presets. A bot only ever produces { left, right, jump, kick }, exactly
  // like a keyboard; these numbers tune how quickly and how well it decides.
  // `replanTicks` (6 = 10 times a second) is how often it re-decides. Keep it
  // the same across difficulties: tying it to `reactionTicks` made similar
  // delays behave wildly differently.
  bot: {
    defaultDifficulty: 'medium',
    seedSalt: 0x9e3779b9,
    replanTicks: 6,
    difficulties: {
      easy: {
        reactionTicks: 46,
        predictionSeconds: 0,
        mistakeChance: 0.42,
        idleChance: 0.55,
        mistakeRange: 110,
        deadzone: 36,
        standOff: 1.3,
        jumpChance: 0.05,
        blockChance: 0,
        kickChance: 0.18,
        kickRange: 0.6,
      },
      medium: {
        reactionTicks: 18,
        predictionSeconds: 0.13,
        mistakeChance: 0.14,
        idleChance: 0.16,
        mistakeRange: 80,
        deadzone: 7,
        standOff: 0.7,
        jumpChance: 0.35,
        blockChance: 0.7,
        kickChance: 0.85,
        kickRange: 0.92,
      },
      hard: {
        reactionTicks: 16,
        predictionSeconds: 0.14,
        mistakeChance: 0.02,
        idleChance: 0.05,
        mistakeRange: 35,
        deadzone: 3,
        standOff: 0.62,
        jumpChance: 0.65,
        blockChance: 1,
        kickChance: 0.95,
        kickRange: 1,
      },
      expert: {
        expert: true,
        // Three ticks of reaction time: fast, but still visibly human.
        reactionTicks: 3,
        replanTicks: 4,
        // Exact ball simulation (arena + barriers) for the next two seconds.
        predictionTicks: 120,
        planLookaheadTicks: 28,
        interceptWindowTicks: 90,
        interceptReachMargin: 24,
        // Kick timing is checked against the whole boot swing.
        kickLookaheadTicks: 12,
        // Same reach as Hard: Expert wins through timing, not extra range.
        kickRange: 1,
        frontTolerance: 8,
        shotStandOff: 0.8,
        clearStandOff: 0.82,
        deadzone: 1.5,
        jumpChance: 0.98,
        jumpLeadTicks: 8,
        jumpRange: 120,
        jumpAboveFactor: 0.7,
        jumpHoldTicks: 4,
        kickChance: 1,
        // Rare, small mistakes keep it beatable without making it sloppy.
        mistakeChance: 0.008,
        idleChance: 0.08,
        mistakeRange: 16,
        // Only chase a pickup when it is close and the own goal is safe.
        pickupChance: 0.7,
        pickupRange: 420,
        pickupSafetyDistance: 300,
        defensiveLineOffset: 96,
        defensiveBallSpeed: 60,
      },
    },
  },

  render: {
    dprCap: 2.5,
    colors: {
      letterbox: '#070b10',
      skyTop: '#0d1722',
      skyBottom: '#16232f',
      ground: '#1b3a2f',
      groundEdge: '#2c5c45',
      line: 'rgba(234, 242, 251, 0.16)',
      goalPocket: '#0a1512',
      goalFrame: '#e8eef5',
      net: 'rgba(232, 238, 245, 0.22)',
      hud: '#eaf2fb',
      hudPanel: 'rgba(7, 11, 16, 0.55)',
      hudEdge: 'rgba(234, 242, 251, 0.14)',
      p1: '#ff6b3d',
      p2: '#3da5ff',
      p1Dark: '#a83f1e',
      p2Dark: '#1f6ba8',
      ball: '#f4f7fb',
      ballMark: '#1b2430',
      shadow: 'rgba(0, 0, 0, 0.32)',
      gold: '#ffd166',
    },
  },
};

export function normalizeMatchSeconds(value, fallback = CONFIG.match.durationSeconds) {
  const seconds = Number(value);
  return CONFIG.match.durationOptions.includes(seconds) ? seconds : fallback;
}
