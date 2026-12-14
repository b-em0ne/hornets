// Hornets — every tunable number lives here.
// Arena is designed in a fixed logical space (1280x720) and scaled to the window.

export const TITLE = 'Hornets';

export const CONFIG = {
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
    groundY: 640,
    ceilingY: 28,
    goalMouthHeight: 236,
    goalDepth: 96,
    frameWidth: 14,
    netLineSpacing: 18,
    netLineWidth: 1.5,
    centerCircleRadius: 92,
    wallLineWidth: 6,
  },

  player: {
    radius: 34,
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
    footRadius: 13,
    footRestX: 24,
    footRestY: 22,
    footKickX: 44,
    footKickY: -4,
    kick: {
      durationTicks: 14,
      cooldownTicks: 8,
      power: 1180,
      upBias: 0.5,
      reachBonus: 5,
      activeThreshold: 0.5,
      playerVelocityInfluence: 0.25,
    },
  },

  ball: {
    radius: 18,
    gravity: 1900,
    airDragPerSecond: 0.32,
    maxSpeed: 1600,
    maxSubstepDistance: 7,
    maxSubsteps: 20,
    contactIterations: 4,
    squeezePopSpeed: 520,
    squeezeClearance: 2,
    groundBounce: 0.56,
    groundFrictionPerSecond: 1.6,
    wallBounce: 0.72,
    ceilingBounce: 0.45,
    barBounce: 0.8,
    playerBounce: 0.52,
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
    kickoffSeconds: 1.2,
    goalPauseSeconds: 1.8,
    goldenGoal: true,
    kickoffBallHeight: 150,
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
