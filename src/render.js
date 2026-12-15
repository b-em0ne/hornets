// Canvas rendering only. Reads state, never mutates it, never runs rules.
import { CONFIG } from './config.js';
import { DEFAULT_HEAD_ID } from './heads.js';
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
const HEAD_ART_SIZE = 144;
// background-mobile.png is 1688x780 (844x390 at 2x). Painted goal-front posts
// and crossbar are at these source pixels; gameplay is mapped onto them.
// The ground line is lowered into the foreground grass (620 vs painted base
// 590) so the goal mouth reads taller and larger heads/shoes fit above the
// shorter touch bar.
const MOBILE_BG_W = 1688;
const MOBILE_BG_H = 780;
const MOBILE_GOAL_LEFT_X = 319;
const MOBILE_GOAL_RIGHT_X = 1367;
const MOBILE_GOAL_TOP_Y = 393;
const MOBILE_GROUND_Y = 620;
// background.png (2944x1440) paints the desktop crossbar top at image y=543,
// which is world y=271.5 under the standard 2x arena mapping.
const DESKTOP_GOAL_TOP_WORLD = 543 / 2;
const ART_SOURCES = {
  background: './assets/background.png',
  backgroundMobile: './assets/background-mobile.png',
  ground: './assets/ground.png',
  shoe: './assets/shoe.png',
  ball: './assets/ball.png',
};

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

export function createRenderer(canvas, heads = []) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const art = {};
  for (const [key, src] of Object.entries(ART_SOURCES)) {
    const img = new Image();
    img.src = src;
    art[key] = img;
  }
  const headArt = new Map();
  for (const head of heads) {
    if (!head || !head.id) continue;
    const img = new Image();
    img.src = head.imageUrl;
    headArt.set(head.id, {
      img,
      scale: Number.isFinite(head.scale) && head.scale > 0 ? head.scale : 1,
      offset: { x: head.offset?.x || 0, y: head.offset?.y || 0 },
    });
  }
  const defaultHead = headArt.get(DEFAULT_HEAD_ID) || headArt.values().next().value || null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const imageReady = (img) => Boolean(img && img.complete && img.naturalWidth > 0);

  function drawFit(img, x, y, w, h, cover = false) {
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (!iw || !ih) return false;
    if (cover) {
      const s = Math.max(w / iw, h / ih);
      const sw = w / s;
      const sh = h / s;
      ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
    } else {
      const s = Math.min(w / iw, h / ih);
      const dw = iw * s;
      const dh = ih * s;
      ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    }
    return true;
  }

  const view = {
    w: 0,
    h: 0,
    dpr: 1,
    scale: 1,
    ox: 0,
    oy: 0,
    worldTop: 0,
    worldBottom: H,
    mobile: false,
    k: 1,
    highK: 1,
    bgScale: 1,
    bgOx: 0,
    bgOy: 0,
  };

  function resize() {
    // The canvas fills the screen. Mobile uses the dedicated full-screen
    // background artwork; desktop keeps the logical arena with letterboxing.
    const w = Math.max(1, Math.round(canvas.clientWidth || window.innerWidth || W));
    const h = Math.max(1, Math.round(canvas.clientHeight || window.innerHeight || H));
    const dpr = Math.min(window.devicePixelRatio || 1, C.render.dprCap);
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    // Resizing the backing store resets context state.
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const viewW = W + DEPTH * 2;
    const isMobile =
      typeof document !== 'undefined' && document.body.dataset.device === 'mobile';
    view.w = w;
    view.h = h;
    view.dpr = dpr;
    view.mobile = isMobile;
    if (isMobile) {
      const bgScale = Math.max(w / MOBILE_BG_W, h / MOBILE_BG_H);
      view.bgScale = bgScale;
      view.bgOx = (w - MOBILE_BG_W * bgScale) / 2;
      view.bgOy = (h - MOBILE_BG_H * bgScale) / 2;
      const sx =
        ((MOBILE_GOAL_RIGHT_X - MOBILE_GOAL_LEFT_X) / W) * bgScale;
      const sy =
        ((MOBILE_GROUND_Y - MOBILE_GOAL_TOP_Y) / C.field.goalMouthHeight) * bgScale;
      const groundScreen = view.bgOy + MOBILE_GROUND_Y * bgScale;
      const leftScreen = view.bgOx + MOBILE_GOAL_LEFT_X * bgScale;
      view.scale = sx;
      view.k = sy / sx;
      view.highK = view.k;
      view.ox = leftScreen;
      view.oy = groundScreen - G * sx;
      view.worldTop = -view.oy / view.scale;
      view.worldBottom = H;
      return;
    }
    const reserved = 0;
    const playableH = Math.max(1, h - reserved);
    view.bgScale = 1;
    view.bgOx = 0;
    view.bgOy = 0;
    if (w / playableH > viewW / H) {
      // Wide screens: cover the full width and crop sky/ground margins
      // instead of leaving left/right letterbox bars.
      view.scale = w / viewW;
      view.ox = DEPTH * view.scale;
      view.oy = playableH - (G + 45) * view.scale;
    } else {
      view.scale = Math.min(w / viewW, playableH / H);
      view.ox = (w - viewW * view.scale) / 2 + DEPTH * view.scale;
      view.oy = (playableH - H * view.scale) / 2;
    }
    view.worldTop = -view.oy / view.scale;
    view.worldBottom = (h - view.oy) / view.scale;
    // Match the taller painted desktop goal mouth; keep the area above the
    // crossbar compressed so ceiling/ball stay inside the arena.
    view.k = (G - DESKTOP_GOAL_TOP_WORLD) / (G - GOAL_TOP);
    view.highK = (DESKTOP_GOAL_TOP_WORLD - CEIL) / (GOAL_TOP - CEIL);
  }

  function drawSky() {
    if (imageReady(art.background)) {
      drawFit(art.background, -DEPTH, 0, W + DEPTH * 2, H, true);
      return;
    }
    const sky = ctx.createLinearGradient(0, 0, 0, G);
    sky.addColorStop(0, COL.skyTop);
    sky.addColorStop(1, COL.skyBottom);
    ctx.fillStyle = sky;
    ctx.fillRect(-DEPTH, 0, W + DEPTH * 2, G);
  }

  function drawGround() {
    if (imageReady(art.ground)) {
      drawFit(art.ground, -DEPTH, G, W + DEPTH * 2, H - G, true);
      return;
    }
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

  function drawApron() {
    const bottom = view.worldBottom;
    if (bottom <= H) return;
    const h = bottom - H;
    // Clean grass continuation below the pitch for the transparent touch bar.
    ctx.fillStyle = '#5f8f36';
    ctx.fillRect(-DEPTH, H, W + DEPTH * 2, h);
    const stripe = 150;
    ctx.fillStyle = 'rgba(210, 240, 150, 0.1)';
    ctx.beginPath();
    for (let x = -DEPTH; x < W + DEPTH; x += stripe * 2) {
      ctx.moveTo(x, H);
      ctx.lineTo(x + stripe, H);
      ctx.lineTo(x + stripe + 42, H + h);
      ctx.lineTo(x + 42, H + h);
      ctx.closePath();
    }
    ctx.fill();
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

  function drawBall(x, y, image) {
    const r = C.ball.radius;
    drawShadow(x, y, r, G - r - y);

    if (imageReady(image)) {
      drawFit(image, x - r, y - r, r * 2, r * 2);
      return;
    }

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

  function shoePose(player) {
    const k = C.player;
    const s = clamp(player.foot.swing || 0, 0, 1);
    const restR = Math.hypot(k.shoeOffsetX, k.shoeOffsetY);
    const kickR = Math.hypot(k.shoeKickX, k.shoeKickY);
    const restA = Math.atan2(k.shoeOffsetY, k.shoeOffsetX);
    const kickA = Math.atan2(k.shoeKickY, k.shoeKickX);
    const angle = lerp(restA, kickA, s);
    const reach = lerp(restR, kickR, s);
    return {
      x: player.x + player.facing * Math.cos(angle) * reach,
      y: player.y + Math.sin(angle) * reach,
      tilt: -player.facing * s * (Math.PI / 2),
    };
  }

  function drawShoe(player, color, dark, image) {
    const pose = shoePose(player);
    const scale = C.player.shoeArtScale;
    const w = (C.player.footHalfWidth + 3) * 2 * scale;
    const h = (C.player.footHalfHeight + 3) * 2 * scale;
    if (imageReady(image)) {
      ctx.save();
      ctx.translate(pose.x, pose.y);
      ctx.rotate(pose.tilt);
      ctx.scale(player.facing, 1);
      drawFit(image, -w / 2, -h / 2, w, h);
      ctx.restore();
      return;
    }
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.ellipse(
      pose.x,
      pose.y,
      (C.player.footHalfWidth + 3) * scale,
      (C.player.footHalfHeight + 3) * scale,
      pose.tilt,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(
      pose.x,
      pose.y,
      C.player.footHalfWidth * scale,
      C.player.footHalfHeight * scale,
      pose.tilt,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }

  function drawHead(player, color, dark, head) {
    const image = head?.img;
    if (imageReady(image)) {
      const size = HEAD_ART_SIZE * (head.scale || 1);
      const offset = head.offset || { x: 0, y: 0 };
      ctx.save();
      // Keep the drawn head's bottom on the hitbox bottom so the shoe still
      // peeks out below it. Offset is in facing-local logical pixels.
      ctx.translate(player.x, player.y + C.player.radius - HEAD_ART_SIZE / 2);
      ctx.scale(player.facing, 1);
      ctx.translate(offset.x, offset.y);
      drawFit(image, -size / 2, -size / 2, size, size);
      ctx.restore();
      return;
    }
    const r = C.player.radius;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(player.x, player.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = dark;
    ctx.lineWidth = 4;
    ctx.stroke();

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

  function drawPlayer(player, color, dark, head, shoeImage) {
    const r = C.player.radius;
    drawShadow(player.x, player.y, r, G - r - player.y);

    // Idle/walking/jumping: shoe then head, so the shoe sits behind the face.
    // Kicking: once the boot is raised, draw it after the head so its sole is
    // in front of the face, exactly like the old kick pose.
    const inFront = (player.foot.swing || 0) > C.player.shoeFrontSwing;
    if (!inFront) drawShoe(player, color, dark, shoeImage);
    drawHead(player, color, dark, head);
    if (inFront) drawShoe(player, color, dark, shoeImage);
  }

  function drawHud(state) {
    const panelW = 340;
    const panelH = 92;
    const px = W / 2 - panelW / 2;
    const py = Math.max(0, view.worldTop) + 18;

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
      ctx.fillText('GOLDEN GOAL', W / 2, Math.max(0, view.worldTop) + 150);
      ctx.globalAlpha = 1;
    }
  }

  function entityY(y, radius) {
    if (view.k === 1 && view.highK === 1) return y;
    // Piecewise vertical mapping keeps physics y aligned with the painted goal
    // crossbar and ground while sprites stay round at view.scale.
    const map = (v) =>
      v >= GOAL_TOP
        ? G - (G - v) * view.k
        : G - (G - GOAL_TOP) * view.k - (GOAL_TOP - v) * view.highK;
    const rest = G - radius;
    return rest + (map(y) - map(rest));
  }

  function draw(prev, curr, alpha) {
    const t = clamp(alpha, 0, 1);
    const samePhase = prev && prev.phase === curr.phase;
    const prevBall = samePhase ? prev.ball : curr.ball;
    const ballX = lerp(prevBall.x, curr.ball.x, t);
    const ballY = lerp(prevBall.y, curr.ball.y, t);
    const useMobileBg = view.mobile && imageReady(art.backgroundMobile);

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = COL.letterbox;
    ctx.fillRect(0, 0, view.w, view.h);

    if (useMobileBg) {
      const img = art.backgroundMobile;
      const s = view.bgScale;
      ctx.drawImage(img, view.bgOx, view.bgOy, MOBILE_BG_W * s, MOBILE_BG_H * s);
    }

    ctx.save();
    ctx.translate(view.ox, view.oy);
    ctx.scale(view.scale, view.scale);
    if (useMobileBg) {
      // Mobile background already paints stadium, pitch lines and goals.
    } else if (view.mobile) {
      // Mobile background still loading: keep the screen dark rather than
      // drawing desktop artwork with mobile coordinates.
    } else {
      ctx.beginPath();
      ctx.rect(-DEPTH, 0, W + DEPTH * 2, H);
      ctx.clip();

      drawSky();
      if (!imageReady(art.background)) {
        // Fallback vector field when the desktop background art is missing.
        drawGround();
        drawPockets();
        drawWallsAndLines();
      }
    }

    const mapEntities = view.k !== 1 || view.highK !== 1;
    const drawBallY = mapEntities ? entityY(ballY, C.ball.radius) : ballY;
    drawBall(ballX, drawBallY, art.ball);

    const colors = [
      [COL.p1, COL.p1Dark],
      [COL.p2, COL.p2Dark],
    ];
    for (let i = 0; i < 2; i += 1) {
      const p = curr.players[i];
      const prevP = samePhase ? prev.players[i] : p;
      const head = headArt.get(p.head) || defaultHead;
      const pose = interpolatePlayer(prevP, p, t);
      if (mapEntities) pose.y = entityY(pose.y, C.player.radius);
      drawPlayer(pose, colors[i][0], colors[i][1], head, art.shoe);
    }

    drawHud(curr);
    drawBanner(curr);

    ctx.restore();
  }

  resize();
  window.addEventListener('resize', resize);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    const controls = document.getElementById('touch-controls');
    if (controls) observer.observe(controls);
  }

  return { draw, resize };
}
