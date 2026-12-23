// Canvas rendering only. Reads state, never mutates it, never runs rules.
import { CONFIG } from './config.js';
import { AUGMENTS, effectTicks } from './augments.js';
import { getBarrierLayout } from './barriers.js';
import { DEFAULT_HEAD_ID } from './heads.js';
import { DEFAULT_MAP_ID, MOBILE_MAPS } from './maps.js';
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
const FONT = '"Arial Rounded MT Bold", "Trebuchet MS", "Segoe UI", system-ui, sans-serif';
const UI_INK = '#17212b';
const UI_CREAM = '#fff8e8';
const UI_YELLOW = '#ffd23f';
const HEAD_ART_SIZE = 96;
const MOBILE_HEAD_ART_SIZE = 128;
const SHOE_REST_TILT = 0.12;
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
// Base ground target at G=640; lowering the mobile physics floor by N logical
// pixels lowers this painted floor target with the same vertical scale so
// players, ball and goal bottoms stay aligned.
const MOBILE_GROUND_BASE_Y = 604;
const MOBILE_GROUND_Y =
  MOBILE_GROUND_BASE_Y +
  (G - 640) * ((MOBILE_GROUND_BASE_Y - MOBILE_GOAL_TOP_Y) / C.field.goalMouthHeight);
// background.png (2944x1440): painted front posts/crossbar/ground pixels.
const DESKTOP_BG_W = 2944;
const DESKTOP_BG_H = 1440;
const DESKTOP_GOAL_LEFT_X = 233;
const DESKTOP_GOAL_RIGHT_X = 2714;
const DESKTOP_GOAL_TOP_Y = 849;
// Ground line slightly below the painted base, between the goal foot and the
// foreground grass so characters do not sit too low.
const DESKTOP_GROUND_Y = 1360;
const ART_SOURCES = {
  background: './assets/background.png',
  ground: './assets/ground.png',
  shoe: './assets/shoe.png',
  shoeInjured: './assets/shoe-injured.png',
  ice: './assets/ice.png',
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
  const mobileBgArt = new Map();
  for (const map of MOBILE_MAPS) {
    const img = new Image();
    img.src = map.src;
    mobileBgArt.set(map.id, img);
  }
  const customBgArt = new Map();
  const defaultMobileBg = mobileBgArt.get(DEFAULT_MAP_ID) || mobileBgArt.values().next().value || null;
  const augmentArt = new Map();
  for (const augment of AUGMENTS) {
    if (!augment.icon) continue;
    const img = new Image();
    img.src = augment.icon;
    augmentArt.set(augment.id, img);
  }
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
    const bg = isMobile
      ? {
          w: MOBILE_BG_W,
          h: MOBILE_BG_H,
          left: MOBILE_GOAL_LEFT_X,
          right: MOBILE_GOAL_RIGHT_X,
          top: MOBILE_GOAL_TOP_Y,
          ground: MOBILE_GROUND_Y,
          cover: true,
        }
      : {
          w: DESKTOP_BG_W,
          h: DESKTOP_BG_H,
          left: DESKTOP_GOAL_LEFT_X,
          right: DESKTOP_GOAL_RIGHT_X,
          top: DESKTOP_GOAL_TOP_Y,
          ground: DESKTOP_GROUND_Y,
          cover: w / h > viewW / H,
        };
    const bgScale = bg.cover
      ? Math.max(w / bg.w, h / bg.h)
      : Math.min(w / bg.w, h / bg.h);
    view.bgScale = bgScale;
    view.bgOx = (w - bg.w * bgScale) / 2;
    view.bgOy = (h - bg.h * bgScale) / 2;
    const sx = ((bg.right - bg.left) / W) * bgScale;
    const sy = ((bg.ground - bg.top) / C.field.goalMouthHeight) * bgScale;
    const groundScreen = view.bgOy + bg.ground * bgScale;
    const leftScreen = view.bgOx + bg.left * bgScale;
    view.scale = sx;
    view.k = sy / sx;
    view.highK = view.k;
    view.ox = leftScreen;
    view.oy = groundScreen - G * sx;
    view.worldTop = -view.oy / view.scale;
    view.worldBottom = H;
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

  // A tapered flame tongue anchored at baseRadius around (cx, cy), pointing
  // along angle. Used for both the fire-shot player aura and the burning ball.
  function drawFlameTongue(cx, cy, angle, baseRadius, length, halfWidth, color, alpha) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpY = cos;
    const baseX = cx + cos * baseRadius;
    const baseY = cy + sin * baseRadius;
    const tipX = cx + cos * (baseRadius + length);
    const tipY = cy + sin * (baseRadius + length);
    const midRadius = baseRadius + length * 0.55;
    const c1x = cx + cos * midRadius + perpX * halfWidth * 0.85;
    const c1y = cy + sin * midRadius + perpY * halfWidth * 0.85;
    const c2x = cx + cos * midRadius - perpX * halfWidth * 0.85;
    const c2y = cy + sin * midRadius - perpY * halfWidth * 0.85;
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(baseX + perpX * halfWidth, baseY + perpY * halfWidth);
    ctx.quadraticCurveTo(c1x, c1y, tipX, tipY);
    ctx.quadraticCurveTo(c2x, c2y, baseX - perpX * halfWidth, baseY - perpY * halfWidth);
    ctx.closePath();
    ctx.fill();
  }

  function drawFireBurst(cx, cy, baseRadius, frame, seed = 0) {
    ctx.save();
    for (let i = 0; i < 10; i += 1) {
      const angle = (i / 10) * Math.PI * 2 + frame * 0.09 + seed;
      const ripple = Math.sin(frame * 0.65 + i * 1.9 + seed) * 0.5 + 0.5;
      const length = baseRadius * (0.5 + ripple * 0.45);
      drawFlameTongue(
        cx,
        cy,
        angle,
        baseRadius * 0.78,
        length,
        baseRadius * 0.28,
        '#ff5a1f',
        0.62,
      );
      drawFlameTongue(
        cx,
        cy,
        angle + 0.08,
        baseRadius * 0.74,
        length * 0.68,
        baseRadius * 0.2,
        '#ffd447',
        0.8,
      );
    }
    ctx.restore();
  }

  function drawBallFire(x, y, tick, vx, vy) {
    const r = C.ball.radius;
    const frame = tick + 1;
    const speed = Math.hypot(vx, vy);

    // Flame wake behind a fast fire shot.
    if (speed > 120) {
      const dirX = -vx / speed;
      const dirY = -vy / speed;
      const perpX = -dirY;
      const perpY = dirX;
      ctx.save();
      for (let i = 1; i <= 4; i += 1) {
        const distance = r * (0.55 + i * 0.62);
        const wobble = Math.sin(frame * 0.55 + i * 1.7) * r * 0.22;
        const px = x + dirX * distance + perpX * wobble;
        const py = y + dirY * distance + perpY * wobble;
        const radius = r * (1.45 - i * 0.19);
        const grad = ctx.createRadialGradient(px, py, 0, px, py, radius);
        grad.addColorStop(0, `rgba(255, 229, 92, ${0.52 - i * 0.08})`);
        grad.addColorStop(0.45, `rgba(255, 108, 22, ${0.4 - i * 0.06})`);
        grad.addColorStop(1, 'rgba(255, 40, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Hot glow behind the ball and animated flame tongues around it.
    ctx.save();
    const pulse = 0.5 + 0.5 * Math.sin(frame * 0.45);
    const glowR = r * (2.15 + pulse * 0.2);
    const glow = ctx.createRadialGradient(x, y, r * 0.45, x, y, glowR);
    glow.addColorStop(0, 'rgba(255, 240, 150, 0.92)');
    glow.addColorStop(0.42, 'rgba(255, 128, 34, 0.62)');
    glow.addColorStop(1, 'rgba(255, 40, 0, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, glowR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    drawFireBurst(x, y, r * 1.7, frame, 0.4);
  }

  function drawBall(x, y, image, fireTicks = 0, tick = 0, vx = 0, vy = 0) {
    const r = C.ball.radius;
    if (fireTicks > 0) drawBallFire(x, y, tick, vx, vy);
    drawShadow(x, y, r, G - r - y);

    if (imageReady(image)) {
      drawFit(image, x - r, y - r, r * 2, r * 2);
      return;
    }

    ctx.fillStyle = COL.ball;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = fireTicks > 0 ? '#ff7a1a' : COL.ballMark;
    ctx.lineWidth = fireTicks > 0 ? 4 : 2;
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
    const restR = Math.hypot(k.footForwardOffset, k.shoeOffsetY);
    const kickR = Math.hypot(k.shoeKickX, k.shoeKickY);
    const restA = Math.atan2(k.shoeOffsetY, k.footForwardOffset);
    const kickA = Math.atan2(k.shoeKickY, k.shoeKickX);
    const angle = lerp(restA, kickA, s);
    const reach = lerp(restR, kickR, s);
    return {
      x: player.x + player.facing * Math.cos(angle) * reach,
      y: player.y + Math.sin(angle) * reach,
      tilt: player.facing * ((1 - s) * SHOE_REST_TILT - s * (Math.PI / 2)),
    };
  }

  function drawBarriers(state) {
    const layout = getBarrierLayout(state.barrierLayout);
    if (!layout || !layout.barriers.length) return;
    for (const barrier of layout.barriers) {
      if (barrier.shape === 'circle') {
        const cy = G - (G - barrier.y) * view.k;
        const rx = barrier.radius;
        const ry = barrier.radius * view.k;
        ctx.save();
        const fill = ctx.createLinearGradient(0, cy - ry, 0, cy + ry);
        fill.addColorStop(0, '#3a5a72');
        fill.addColorStop(1, '#152532');
        ctx.fillStyle = fill;
        ctx.strokeStyle = '#93bdd8';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.ellipse(barrier.x, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Glossy upper rim, twin yellow rivets and a bolted centre hub.
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.ellipse(barrier.x, cy, Math.max(1, rx - 7), Math.max(1, ry - 7), 0, Math.PI * 1.12, Math.PI * 1.88);
        ctx.stroke();
        ctx.fillStyle = '#ffd166';
        ctx.beginPath();
        ctx.arc(barrier.x - rx * 0.45, cy, 3, 0, Math.PI * 2);
        ctx.arc(barrier.x + rx * 0.45, cy, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(147, 189, 216, 0.32)';
        ctx.strokeStyle = 'rgba(147, 189, 216, 0.72)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(barrier.x, cy, Math.max(3, Math.min(rx, ry) * 0.3), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        continue;
      }
      const y = G - (G - barrier.y) * view.k;
      const h = barrier.height * view.k;
      const radius = Math.min(10, h / 2);
      ctx.save();
      const fill = ctx.createLinearGradient(0, y, 0, y + h);
      fill.addColorStop(0, '#3a5a72');
      fill.addColorStop(1, '#152532');
      ctx.fillStyle = fill;
      ctx.strokeStyle = '#93bdd8';
      ctx.lineWidth = 2.5;
      roundRect(ctx, barrier.x, y, barrier.width, h, radius);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.fillRect(barrier.x + 8, y + 3.5, barrier.width - 16, 2);
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(barrier.x + 12, y + h / 2, 3, 0, Math.PI * 2);
      ctx.arc(barrier.x + barrier.width - 12, y + h / 2, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawPickup(pickup, mappedY, tick = 0) {
    if (!pickup) return;
    const r = pickup.radius;
    const y = mappedY;
    const pulse = 0.5 + 0.5 * Math.sin(tick * 0.12);
    drawShadow(pickup.x, pickup.y, r, G - r - pickup.y);
    ctx.save();
    ctx.translate(pickup.x, y);
    ctx.globalAlpha = 0.22 + pulse * 0.16;
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(0, 0, r + 10 + pulse * 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ffd166';
    ctx.strokeStyle = '#fff7dc';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    const icon = augmentArt.get(pickup.augmentId);
    if (imageReady(icon)) {
      drawFit(icon, -r * 0.8, -r * 0.8, r * 1.6, r * 1.6);
    } else {
      // Generic fallback pickup icon: a bold plus (medical cross for Injury).
      ctx.fillStyle = '#8f1d16';
      ctx.fillRect(-r * 0.5, -r * 0.16, r, r * 0.32);
      ctx.fillRect(-r * 0.16, -r * 0.5, r * 0.32, r);
    }
    ctx.restore();
  }

  function drawEffectTimer(player, ticksLeft, color = '#ff6b5b', offsetX = 0) {
    const artSize = view.mobile ? MOBILE_HEAD_ART_SIZE : HEAD_ART_SIZE;
    const y = player.y + C.player.radius - artSize - 14;
    const seconds = Math.max(1, Math.ceil(ticksLeft / TPS));
    ctx.save();
    ctx.font = `800 24px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(7, 11, 16, 0.85)';
    ctx.strokeText(`${seconds}s`, player.x + offsetX, y);
    ctx.fillStyle = color;
    ctx.fillText(`${seconds}s`, player.x + offsetX, y);
    ctx.restore();
  }

  function drawShoe(player, color, dark, image, tint = false) {
    const pose = shoePose(player);
    const scale = C.player.shoeArtScale * (view.mobile ? 1 : 0.85);
    const w = (C.player.footHalfWidth + 3) * 2 * scale;
    const h = (C.player.footHalfHeight + 3) * 2 * scale;
    if (imageReady(image)) {
      ctx.save();
      ctx.translate(pose.x, pose.y);
      ctx.rotate(pose.tilt);
      ctx.scale(player.facing, 1);
      drawFit(image, -w / 2, -h / 2, w, h);
      if (tint) {
        ctx.fillStyle = 'rgba(255, 70, 55, 0.5)';
        ctx.beginPath();
        ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      return;
    }
    if (tint) {
      dark = '#8f241c';
      color = '#ff8a7a';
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
    const tint = typeof player.headTint === 'string' && player.headTint ? player.headTint : null;
    if (imageReady(image)) {
      const artSize = view.mobile ? MOBILE_HEAD_ART_SIZE : HEAD_ART_SIZE;
      const size = artSize * (head.scale || 1);
      const offset = head.offset || { x: 0, y: 0 };
      ctx.save();
      // Keep the drawn head's bottom on the hitbox bottom so the shoe still
      // peeks out below it. Offset is in facing-local logical pixels.
      ctx.translate(player.x, player.y + C.player.radius - artSize / 2);
      ctx.scale(player.facing, 1);
      ctx.translate(offset.x, offset.y);
      drawFit(image, -size / 2, -size / 2, size, size);
      if (tint) {
        // Reused league heads get a coloured ring so identical artwork still
        // reads as a different team.
        ctx.strokeStyle = tint;
        ctx.lineWidth = 6;
        ctx.globalAlpha = 0.95;
        ctx.beginPath();
        ctx.arc(0, 0, C.player.radius + 3, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.restore();
      return;
    }
    const r = C.player.radius;
    ctx.fillStyle = tint || color;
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

  function drawIceBlock(player) {
    const artSize = view.mobile ? MOBILE_HEAD_ART_SIZE : HEAD_ART_SIZE;
    const centerY = player.y + C.player.radius - artSize / 2;
    const size = artSize * 1.16;
    if (imageReady(art.ice)) {
      drawFit(art.ice, player.x - size / 2, centerY - size / 2, size, size);
      return;
    }
    // Vector fallback when the transparent ice art is unavailable.
    const half = size / 2;
    ctx.save();
    ctx.translate(player.x, centerY);
    const fill = ctx.createLinearGradient(-half, -half, half, half);
    fill.addColorStop(0, 'rgba(225, 249, 255, 0.58)');
    fill.addColorStop(0.55, 'rgba(125, 210, 250, 0.34)');
    fill.addColorStop(1, 'rgba(55, 145, 220, 0.5)');
    ctx.fillStyle = fill;
    ctx.strokeStyle = 'rgba(236, 252, 255, 0.9)';
    ctx.lineWidth = Math.max(4, size * 0.045);
    roundRect(ctx, -half * 0.92, -half * 0.92, half * 1.84, half * 1.84, size * 0.17);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)';
    ctx.lineWidth = Math.max(2, size * 0.018);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-half * 0.55, -half * 0.78);
    ctx.lineTo(-half * 0.28, -half * 0.34);
    ctx.lineTo(-half * 0.46, half * 0.02);
    ctx.lineTo(-half * 0.2, half * 0.36);
    ctx.moveTo(-half * 0.28, -half * 0.34);
    ctx.lineTo(half * 0.08, -half * 0.5);
    ctx.moveTo(half * 0.52, half * 0.3);
    ctx.lineTo(half * 0.2, half * 0.08);
    ctx.stroke();
    ctx.restore();
  }

  function drawFireAura(player, ticksLeft) {
    const total = Math.max(1, C.player.fireShot.durationTicks);
    const t = clamp(ticksLeft / total, 0, 1);
    const frame = total - ticksLeft + 1;
    const r = C.player.radius;
    ctx.save();
    const glowR = r + 28 + (1 - t) * 12;
    const glow = ctx.createRadialGradient(player.x, player.y, r * 0.65, player.x, player.y, glowR);
    glow.addColorStop(0, `rgba(255, 205, 70, ${0.34 + 0.16 * t})`);
    glow.addColorStop(0.5, `rgba(255, 100, 24, ${0.22 + 0.12 * t})`);
    glow.addColorStop(1, 'rgba(255, 40, 0, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(player.x, player.y, glowR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    drawFireBurst(player.x, player.y, r + 10, frame, 0.2);
  }

  function drawPlayer(
    player,
    color,
    dark,
    head,
    shoeImage,
    injuredTicks = 0,
    injuredShoe = null,
    fireTicks = 0,
    frozenTicks = 0,
  ) {
    const r = C.player.radius;
    if (fireTicks > 0) drawFireAura(player, fireTicks);
    drawShadow(player.x, player.y, r, G - r - player.y);

    let shoe = shoeImage;
    let tint = false;
    if (injuredTicks > 0) {
      if (imageReady(injuredShoe)) shoe = injuredShoe;
      else tint = true;
    }
    // Rest/walk/jump: shoe sits under the head (head overlaps it from above).
    // Kick: once the boot swings up, draw it in front of the face.
    const inFront = (player.foot.swing || 0) > C.player.shoeFrontSwing;
    if (!inFront) drawShoe(player, color, dark, shoe, tint);
    drawHead(player, color, dark, head);
    // Transparent ice is drawn over the head so the frozen player's face still
    // shows through while the block, cracks and highlights stay clearly visible.
    if (frozenTicks > 0) drawIceBlock(player);
    if (inFront) drawShoe(player, color, dark, shoe, tint);
    if (fireTicks > 0) {
      ctx.save();
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = '#ff6a1f';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.ellipse(
        player.foot.x,
        player.foot.y,
        C.player.footHalfWidth + 18,
        C.player.footHalfHeight + 16,
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      ctx.globalAlpha = 0.45;
      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(
        player.foot.x,
        player.foot.y,
        C.player.footHalfWidth + 12,
        C.player.footHalfHeight + 10,
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      ctx.restore();
    }
    const timers = [];
    if (injuredTicks > 0) timers.push({ ticks: injuredTicks, color: '#ff6b5b' });
    if (frozenTicks > 0) timers.push({ ticks: frozenTicks, color: '#8fe6ff' });
    const spacing = 44;
    const startX = -((timers.length - 1) * spacing) / 2;
    timers.forEach((timer, index) =>
      drawEffectTimer(player, timer.ticks, timer.color, startX + index * spacing),
    );
  }

  function outlinedText(text, x, y, fill, stroke = UI_INK, lineWidth = 8) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = stroke;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  }

  function shortTeamLabel(value, fallback) {
    const text = typeof value === 'string' && value.trim() ? value.trim() : fallback;
    return text.length > 12 ? `${text.slice(0, 11)}\u2026` : text;
  }

  function drawHud(state) {
    ctx.save();
    const panelW = 356;
    const panelH = 96;
    const px = W / 2 - panelW / 2;
    const py = Math.max(0, view.worldTop) + 18;
    const leftX = px + 58;
    const rightX = px + panelW - 58;
    const badgeY = py + 55;
    const teamNames = Array.isArray(state.teamNames) ? state.teamNames : [];
    const leftLabel = shortTeamLabel(teamNames[0], '1. OYUNCU');
    const rightLabel = shortTeamLabel(
      teamNames[1],
      state.mode === 'bot' ? 'BOT' : '2. OYUNCU',
    );

    // Cartoon panel: chunky dark outline, cream face and a hard drop shadow.
    ctx.fillStyle = 'rgba(10, 18, 27, 0.45)';
    roundRect(ctx, px, py + 6, panelW, panelH, 22);
    ctx.fill();
    ctx.fillStyle = UI_CREAM;
    ctx.strokeStyle = UI_INK;
    ctx.lineWidth = 4;
    roundRect(ctx, px, py, panelW, panelH, 22);
    ctx.fill();
    ctx.stroke();

    // Team labels.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = UI_INK;
    ctx.font = `800 ${leftLabel.length > 8 ? 10 : 12}px ${FONT}`;
    ctx.fillText(leftLabel, leftX, py + 20);
    ctx.font = `800 ${rightLabel.length > 8 ? 10 : 12}px ${FONT}`;
    ctx.fillText(rightLabel, rightX, py + 20);
    ctx.font = `800 12px ${FONT}`;
    ctx.fillText('SÜRE', W / 2, py + 20);

    // Score badges.
    const badges = [
      [leftX, COL.p1, state.score[0]],
      [rightX, COL.p2, state.score[1]],
    ];
    for (const [cx, color, score] of badges) {
      ctx.fillStyle = 'rgba(10, 18, 27, 0.28)';
      ctx.beginPath();
      ctx.arc(cx, badgeY + 3, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.strokeStyle = UI_INK;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, badgeY, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.beginPath();
      ctx.ellipse(cx - 7, badgeY - 10, 10, 5, -0.5, 0, Math.PI * 2);
      ctx.fill();

      const text = String(score);
      ctx.font = `800 ${text.length > 1 ? 25 : 31}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      outlinedText(text, cx, badgeY + 1, '#ffffff', UI_INK, 6);
    }

    // Fire-shot cooldown rings around each score badge.
    const fireTotal = Math.max(
      1,
      Math.round(C.player.fireShot.cooldownSeconds * TPS),
    );
    for (let i = 0; i < 2; i += 1) {
      const cx = i === 0 ? leftX : rightX;
      const cooldown = Math.max(0, state.players?.[i]?.fireShotCooldown || 0);
      const ratio = clamp(1 - cooldown / fireTotal, 0, 1);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(23, 33, 43, 0.18)';
      ctx.beginPath();
      ctx.arc(cx, badgeY, 33, 0, Math.PI * 2);
      ctx.stroke();
      if (ratio > 0) {
        ctx.strokeStyle = ratio >= 1 ? '#ff6a1f' : '#ffb347';
        ctx.beginPath();
        ctx.arc(cx, badgeY, 33, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Dark clock pill in the middle.
    const clockW = 112;
    const clockH = 52;
    const clockX = W / 2 - clockW / 2;
    const clockY = py + 29;
    ctx.fillStyle = 'rgba(10, 18, 27, 0.3)';
    roundRect(ctx, clockX, clockY + 3, clockW, clockH, 17);
    ctx.fill();
    ctx.fillStyle = UI_INK;
    ctx.strokeStyle = state.goldenGoal ? UI_YELLOW : UI_INK;
    ctx.lineWidth = 4;
    roundRect(ctx, clockX, clockY, clockW, clockH, 17);
    ctx.fill();
    ctx.stroke();
    ctx.font = `800 30px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = state.goldenGoal ? UI_YELLOW : '#ffffff';
    ctx.fillText(formatClock(state.clockTicks), W / 2, clockY + clockH / 2 + 1);
    ctx.restore();
  }

  function drawBanner(state) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    if (state.phase === 'kickoff') {
      const text = state.phaseTicks > 24 ? 'HAZIR' : 'BAŞLA!';
      ctx.font = `800 68px ${FONT}`;
      ctx.fillStyle = 'rgba(10, 18, 27, 0.35)';
      ctx.fillText(text, W / 2, 306);
      outlinedText(text, W / 2, 300, text === 'BAŞLA!' ? UI_YELLOW : UI_CREAM, UI_INK, 12);
      if (typeof state.mapName === 'string' && state.mapName) {
        ctx.font = `800 22px ${FONT}`;
        outlinedText(state.mapName, W / 2, 372, UI_CREAM, UI_INK, 7);
      }
    }

    if (state.phase === 'goal') {
      const color = state.lastScorer === 0 ? COL.p1 : COL.p2;
      ctx.font = `800 92px ${FONT}`;
      ctx.fillStyle = 'rgba(10, 18, 27, 0.35)';
      ctx.fillText('GOL!', W / 2, 308);
      outlinedText('GOL!', W / 2, 300, color, UI_INK, 14);
    }

    if (state.phase === 'playing' && state.goldenGoal) {
      const pulse = 0.72 + Math.sin(state.tick * 0.12) * 0.2;
      ctx.globalAlpha = pulse;
      ctx.font = `800 28px ${FONT}`;
      outlinedText('ALTIN GOL', W / 2, Math.max(0, view.worldTop) + 152, UI_YELLOW, UI_INK, 8);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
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

  function backgroundFor(state) {
    const url = typeof state?.background === 'string' ? state.background : null;
    if (url) {
      let img = customBgArt.get(url);
      if (!img) {
        img = new Image();
        img.src = url;
        customBgArt.set(url, img);
      }
      if (imageReady(img)) return img;
    }
    return view.mobile ? mobileBgArt.get(state?.map) || defaultMobileBg : art.background;
  }

  function draw(prev, curr, alpha) {
    const t = clamp(alpha, 0, 1);
    const samePhase = prev && prev.phase === curr.phase;
    const prevBall = samePhase ? prev.ball : curr.ball;
    const ballX = lerp(prevBall.x, curr.ball.x, t);
    const ballY = lerp(prevBall.y, curr.ball.y, t);
    const bgImage = backgroundFor(curr);
    const bgW = view.mobile ? MOBILE_BG_W : DESKTOP_BG_W;
    const bgH = view.mobile ? MOBILE_BG_H : DESKTOP_BG_H;
    const useBg = imageReady(bgImage);

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = COL.letterbox;
    ctx.fillRect(0, 0, view.w, view.h);

    if (useBg) {
      const s = view.bgScale;
      ctx.save();
      ctx.beginPath();
      ctx.rect(view.bgOx, view.bgOy, bgW * s, bgH * s);
      ctx.clip();
      ctx.drawImage(bgImage, view.bgOx, view.bgOy, bgW * s, bgH * s);
      ctx.restore();
    }

    ctx.save();
    ctx.translate(view.ox, view.oy);
    ctx.scale(view.scale, view.scale);
    if (!useBg && !view.mobile) {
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
    drawBarriers(curr);
    const pickup = curr.augments?.pickup;
    if (pickup) {
      const pickupY = mapEntities ? entityY(pickup.y, C.ball.radius) : pickup.y;
      drawPickup(pickup, pickupY, curr.tick || 0);
    }
    const drawBallY = mapEntities ? entityY(ballY, C.ball.radius) : ballY;
    drawBall(
      ballX,
      drawBallY,
      art.ball,
      curr.ball.fireTicks || 0,
      curr.tick || 0,
      curr.ball.vx || 0,
      curr.ball.vy || 0,
    );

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
      const injuryTicks = effectTicks(curr, 'injury', i);
      const freezeTicks = effectTicks(curr, 'freeze', i);
      const fireTicks = Math.max(0, pose.fireShotTicks || 0);
      drawPlayer(
        pose,
        colors[i][0],
        colors[i][1],
        head,
        art.shoe,
        injuryTicks,
        art.shoeInjured,
        fireTicks,
        freezeTicks,
      );
    }

    // Menu and interlude screens show the pitch without a match HUD.
    if (curr.phase !== 'menu') drawHud(curr);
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
