// Canvas rendering only. Reads state, never mutates it, never runs rules.
import { CONFIG } from './config.js';
import { clamp, lerp } from './math.js';

const C = CONFIG;
const COL = C.render.colors;
const W = C.world.width;
const H = C.world.height;
const G = C.field.groundY;
const GOAL_TOP = G - C.field.goalMouthHeight;
const DEPTH = C.field.goalDepth;
const CEIL = C.field.ceilingY;
const TPS = C.loop.ticksPerSecond;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function formatClock(ticks) {
  const seconds = Math.max(0, Math.ceil(ticks / TPS));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

// Interpolate a player pose for rendering. The foot is part of the same body,
// so it must use the same interpolation factor as the head; interpolating only
// the head left the shoe snapping between simulation ticks (visible wobble).
export function interpolatePlayer(prevP, p, t) {
  const prevFoot = prevP.foot || p.foot;
  return {
    ...p,
    x: lerp(prevP.x, p.x, t),
    y: lerp(prevP.y, p.y, t),
    foot: {
      ...p.foot,
      x: lerp(prevFoot.x, p.foot.x, t),
      y: lerp(prevFoot.y, p.foot.y, t),
    },
  };
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const view = { w: 0, h: 0, dpr: 1, scale: 1, ox: 0, oy: 0 };

  function resize() {
    const w = window.innerWidth || W;
    const h = window.innerHeight || H;
    const dpr = Math.min(window.devicePixelRatio || 1, C.render.dprCap);
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const viewW = W + DEPTH * 2;
    view.w = w;
    view.h = h;
    view.dpr = dpr;
    view.scale = Math.min(w / viewW, h / H);
    view.ox = (w - viewW * view.scale) / 2 + DEPTH * view.scale;
    view.oy = (h - H * view.scale) / 2;
  }

  function drawSky() {
    const sky = ctx.createLinearGradient(0, 0, 0, G);
    sky.addColorStop(0, COL.skyTop);
    sky.addColorStop(1, COL.skyBottom);
    ctx.fillStyle = sky;
    ctx.fillRect(-DEPTH, 0, W + DEPTH * 2, G);
  }

  function drawGround() {
    ctx.fillStyle = COL.ground;
    ctx.fillRect(-DEPTH, G, W + DEPTH * 2, H - G);
    ctx.fillStyle = COL.groundEdge;
    ctx.fillRect(-DEPTH, G, W + DEPTH * 2, 6);
  }

  function drawPockets() {
    ctx.save();
    ctx.fillStyle = COL.goalPocket;
    ctx.fillRect(-DEPTH, GOAL_TOP, DEPTH, G - GOAL_TOP);
    ctx.fillRect(W, GOAL_TOP, DEPTH, G - GOAL_TOP);

    ctx.strokeStyle = COL.net;
    ctx.lineWidth = C.field.netLineWidth;
    ctx.beginPath();
    for (let x = -DEPTH + C.field.netLineSpacing; x < 0; x += C.field.netLineSpacing) {
      ctx.moveTo(x, GOAL_TOP + 4);
      ctx.lineTo(x, G);
    }
    for (let y = GOAL_TOP + C.field.netLineSpacing; y < G; y += C.field.netLineSpacing) {
      ctx.moveTo(-DEPTH, y);
      ctx.lineTo(0, y);
      ctx.moveTo(W, y);
      ctx.lineTo(W + DEPTH, y);
    }
    for (let x = W + C.field.netLineSpacing; x < W + DEPTH; x += C.field.netLineSpacing) {
      ctx.moveTo(x, GOAL_TOP + 4);
      ctx.lineTo(x, G);
    }
    ctx.stroke();

    ctx.strokeStyle = COL.goalFrame;
    ctx.lineWidth = C.field.frameWidth;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-DEPTH, GOAL_TOP);
    ctx.lineTo(0, GOAL_TOP);
    ctx.moveTo(W + DEPTH, GOAL_TOP);
    ctx.lineTo(W, GOAL_TOP);
    ctx.stroke();
    ctx.restore();
  }

  function drawWallsAndLines() {
    ctx.strokeStyle = COL.line;
    ctx.lineWidth = C.field.wallLineWidth;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, CEIL);
    ctx.lineTo(0, GOAL_TOP);
    ctx.moveTo(W, CEIL);
    ctx.lineTo(W, GOAL_TOP);
    ctx.stroke();

    ctx.strokeStyle = COL.line;
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 12]);
    ctx.beginPath();
    ctx.moveTo(W / 2, G - 250);
    ctx.lineTo(W / 2, G);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.arc(W / 2, G, C.field.centerCircleRadius, Math.PI, 0);
    ctx.stroke();
  }

  function drawShadow(x, y, radius, height) {
    const t = clamp(1 - height / (G * 0.9), 0.25, 1);
    ctx.fillStyle = COL.shadow;
    ctx.globalAlpha = 0.35 * t;
    ctx.beginPath();
    ctx.ellipse(x, G - 3, radius * (0.7 + t * 0.5), radius * 0.26, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawBall(x, y) {
    const r = C.ball.radius;
    drawShadow(x, y, r, G - r - y);

    ctx.fillStyle = COL.ball;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = COL.ballMark;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = COL.ballMark;
    ctx.beginPath();
    for (let i = 0; i < 5; i += 1) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
      const px = Math.cos(a) * r * 0.34;
      const py = Math.sin(a) * r * 0.34;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawPlayer(player, color, dark) {
    const r = C.player.radius;
    drawShadow(player.x, player.y, r, G - r - player.y);

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(player.x, player.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = dark;
    ctx.lineWidth = 4;
    ctx.stroke();

    // The shoe is drawn after the head so the kick is visible in front of the
    // face at eye level instead of disappearing behind the head. It lies flat
    // at rest and stands up as it swings, so the kick reads as a raised boot.
    const footTilt = -player.facing * (player.foot.swing || 0) * (Math.PI / 2);
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.ellipse(
      player.foot.x,
      player.foot.y,
      C.player.footHalfWidth + 3,
      C.player.footHalfHeight + 3,
      footTilt,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(
      player.foot.x,
      player.foot.y,
      C.player.footHalfWidth,
      C.player.footHalfHeight,
      footTilt,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    const eyeShift = player.facing * 4;
    const eyeY = player.y - 7;
    ctx.fillStyle = '#0b1218';
    ctx.beginPath();
    ctx.arc(player.x - 10 + eyeShift, eyeY, 4, 0, Math.PI * 2);
    ctx.arc(player.x + 10 + eyeShift, eyeY, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#0b1218';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(player.x + eyeShift, player.y + 9, 7, 0.15, Math.PI - 0.15);
    ctx.stroke();
  }

  function drawHud(state) {
    const panelW = 340;
    const panelH = 92;
    const px = W / 2 - panelW / 2;
    const py = 18;

    ctx.fillStyle = COL.hudPanel;
    ctx.strokeStyle = COL.hudEdge;
    ctx.lineWidth = 1.5;
    roundRect(ctx, px, py, panelW, panelH, 16);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = COL.hud;

    ctx.font = `600 11px ${FONT}`;
    ctx.fillStyle = 'rgba(234, 242, 251, 0.55)';
    ctx.fillText('P1', W / 2 - 96, py + 24);
    ctx.fillText(state.mode === 'bot' ? 'BOT' : 'P2', W / 2 + 96, py + 24);
    ctx.fillText('TIME', W / 2, py + 24);

    ctx.font = `800 40px ${FONT}`;
    ctx.fillStyle = COL.p1;
    ctx.fillText(String(state.score[0]), W / 2 - 96, py + 70);
    ctx.fillStyle = COL.p2;
    ctx.fillText(String(state.score[1]), W / 2 + 96, py + 70);

    ctx.font = `700 30px ${FONT}`;
    ctx.fillStyle = state.goldenGoal ? COL.gold : COL.hud;
    ctx.fillText(formatClock(state.clockTicks), W / 2, py + 66);
  }

  function drawBanner(state) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (state.phase === 'kickoff') {
      const text = state.phaseTicks > 24 ? 'READY' : 'GO!';
      ctx.font = `800 66px ${FONT}`;
      ctx.fillStyle = 'rgba(234, 242, 251, 0.9)';
      ctx.fillText(text, W / 2, 300);
    }

    if (state.phase === 'goal') {
      const color = state.lastScorer === 0 ? COL.p1 : COL.p2;
      ctx.save();
      ctx.font = `800 82px ${FONT}`;
      ctx.fillStyle = color;
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 18;
      ctx.fillText('GOAL!', W / 2, 300);
      ctx.restore();
    }

    if (state.phase === 'playing' && state.goldenGoal) {
      const pulse = 0.72 + Math.sin(state.tick * 0.12) * 0.2;
      ctx.font = `800 26px ${FONT}`;
      ctx.fillStyle = COL.gold;
      ctx.globalAlpha = pulse;
      ctx.fillText('GOLDEN GOAL', W / 2, 150);
      ctx.globalAlpha = 1;
    }
  }

  function draw(prev, curr, alpha) {
    const t = clamp(alpha, 0, 1);
    const samePhase = prev && prev.phase === curr.phase;
    const prevBall = samePhase ? prev.ball : curr.ball;
    const ballX = lerp(prevBall.x, curr.ball.x, t);
    const ballY = lerp(prevBall.y, curr.ball.y, t);

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = COL.letterbox;
    ctx.fillRect(0, 0, view.w, view.h);

    ctx.save();
    ctx.translate(view.ox, view.oy);
    ctx.scale(view.scale, view.scale);
    ctx.beginPath();
    ctx.rect(-DEPTH, 0, W + DEPTH * 2, H);
    ctx.clip();

    drawSky();
    drawGround();
    drawPockets();
    drawWallsAndLines();

    drawBall(ballX, ballY);

    const colors = [
      [COL.p1, COL.p1Dark],
      [COL.p2, COL.p2Dark],
    ];
    for (let i = 0; i < 2; i += 1) {
      const p = curr.players[i];
      const prevP = samePhase ? prev.players[i] : p;
      drawPlayer(interpolatePlayer(prevP, p, t), colors[i][0], colors[i][1]);
    }

    drawHud(curr);
    drawBanner(curr);

    ctx.restore();
  }

  resize();
  window.addEventListener('resize', resize);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);

  return { draw, resize };
}
