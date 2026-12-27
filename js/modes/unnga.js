// ============================================================
// UNNGÅ-MODUS (MouseDash-stil)
// ============================================================
// Følger samme modul-grensesnitt: start(canvas, ctx, onComplete) / stop()
//
// Du styrer en prikk med musa. Grå sirkler beveger seg rundt på skjermen
// og studsar mot kantene. Treffer en sirkel deg, mister du et liv.
//
// - 3 liv. Runden har ingen tidsgrense - den slutter når livene er brukt opp.
// - Medium: fast fart, ingen økning underveis.
// - Starter med 3 sirkler, og det kommer én ny for hvert tiende sekund
//   du overlever.
// - Etter et treff får du 1,5 sekund med beskyttelse, så en sirkel som
//   ligger på deg ikke tømmer alle livene med en gang.
//
// Poeng = antall sekunder overlevd x 10.
//
// TUNING: BASE_SPEED styrer farten til sirklene, SPAWN_EVERY_S hvor
// ofte det kommer en ny, og LIVES hvor mange liv man har.
// ============================================================

import { getScale } from "../scale.js";
import { playSound } from "../sound.js";

const LIVES = 3;
const START_CIRCLES = 15;
const MAX_CIRCLES = 20; // det kommer ikke flere enn dette samtidig
const SPAWN_EVERY_S = 10; // ny sirkel for hvert så mange sekunder overlevd
const BASE_SPEED = 510; // piksler per sekund (ved full skjermstørrelse)
const CIRCLE_RADIUS = 34; // i piksler ved full skjermstørrelse
const PLAYER_RADIUS = 13;
const INVULN_S = 1.5; // beskyttelse etter et treff
const HOMING_EVERY = 3; // hver tredje sirkel sikter mot spilleren
const HOMING_STEER = 0.9; // hvor raskt de styrer mot spilleren (per sekund)
const SCORE_PER_SECOND = 10;

let ctx = null;
let canvas = null;
let onCompleteCallback = null;

let scale = 1;
let running = false;
let lastFrame = 0;

let circles = []; // { x, y, vx, vy, r }
let player = { x: 0, y: 0 };
let pointer = { x: 0, y: 0, known: false };

let lives = LIVES;
let survived = 0; // sekunder overlevd
let invulnerableUntil = 0;
let peakCircles = 0;
let nextSpawnAt = SPAWN_EVERY_S;

let animationFrameId = null;
let moveHandler = null;

export const unngaMode = {
  id: "unnga",
  displayName: "Unngå",
  comingSoon: false,
  isNew: true, // gir "NY"-merke på modus-kortet - fjern når den ikke er ny lenger

  start(canvasEl, context, onComplete) {
    canvas = canvasEl;
    ctx = context;
    onCompleteCallback = onComplete;

    scale = getScale(canvas);

    running = true;
    lives = LIVES;
    survived = 0;
    invulnerableUntil = 0;
    peakCircles = 0;
    nextSpawnAt = SPAWN_EVERY_S;

    player = { x: canvas.width / 2, y: canvas.height / 2 };
    pointer = { x: player.x, y: player.y, known: false };

    circles = [];
    for (let i = 0; i < START_CIRCLES; i++) addCircle();

    moveHandler = (e) => updatePointer(e);
    canvas.addEventListener("mousemove", moveHandler);

    lastFrame = performance.now();
    animationFrameId = requestAnimationFrame(loop);
  },

  stop() {
    cleanup();
  }
};

function cleanup() {
  running = false;
  if (animationFrameId) cancelAnimationFrame(animationFrameId);
  if (moveHandler && canvas) canvas.removeEventListener("mousemove", moveHandler);
  animationFrameId = null;
  moveHandler = null;
}

function finishRound() {
  if (!running) return; // allerede avsluttet
  cleanup();

  const seconds = Math.floor(survived);
  if (onCompleteCallback) {
    onCompleteCallback({
      score: seconds * SCORE_PER_SECOND,
      stats: [
        { label: "Sekunder", value: seconds },
        { label: "Sirkler", value: peakCircles }
      ]
    });
  }
}

// ------------------------------------------------------------
// Sirkler
// ------------------------------------------------------------

function addCircle() {
  const r = CIRCLE_RADIUS * scale;
  const speed = BASE_SPEED * scale;
  const angle = Math.random() * Math.PI * 2;

  // Start langt fra spilleren, så det ikke blir et umiddelbart treff
  let x, y, tries = 0;
  do {
    x = r + Math.random() * (canvas.width - 2 * r);
    y = r + Math.random() * (canvas.height - 2 * r);
    tries++;
  } while (tries < 30 && Math.hypot(x - player.x, y - player.y) < 220 * scale);

  circles.push({
    x,
    y,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    r,
    homing: circles.length % HOMING_EVERY === 0
  });
  peakCircles = Math.max(peakCircles, circles.length);
}

function moveCircles(dt) {
  circles.forEach((c) => {
    if (c.homing) {
      // Dreier retningen gradvis mot spilleren. Farten settes tilbake til
      // full hver gang, ellers blir vektoren kortere og sirkelen stopper opp.
      const target = BASE_SPEED * scale;
      const dx = player.x - c.x;
      const dy = player.y - c.y;
      const d = Math.hypot(dx, dy) || 1;
      const k = Math.min(1, HOMING_STEER * dt);
      c.vx += ((dx / d) * target - c.vx) * k;
      c.vy += ((dy / d) * target - c.vy) * k;

      const len = Math.hypot(c.vx, c.vy) || 1;
      c.vx = (c.vx / len) * target;
      c.vy = (c.vy / len) * target;
    }
    c.x += c.vx * dt;
    c.y += c.vy * dt;

    // Studs mot kantene
    if (c.x - c.r < 0) { c.x = c.r; c.vx = Math.abs(c.vx); }
    if (c.x + c.r > canvas.width) { c.x = canvas.width - c.r; c.vx = -Math.abs(c.vx); }
    if (c.y - c.r < 0) { c.y = c.r; c.vy = Math.abs(c.vy); }
    if (c.y + c.r > canvas.height) { c.y = canvas.height - c.r; c.vy = -Math.abs(c.vy); }
  });
}

/** Flytter en sirkel som traff spilleren til et trygt sted langt unna. */
function relocateCircle(c) {
  let x, y, tries = 0;
  do {
    x = c.r + Math.random() * (canvas.width - 2 * c.r);
    y = c.r + Math.random() * (canvas.height - 2 * c.r);
    tries++;
  } while (tries < 30 && Math.hypot(x - player.x, y - player.y) < 260 * scale);
  c.x = x;
  c.y = y;
}

// ------------------------------------------------------------
// Input og løkke
// ------------------------------------------------------------

function updatePointer(e) {
  const rect = canvas.getBoundingClientRect();
  const sx = canvas.width / rect.width;
  const sy = canvas.height / rect.height;
  pointer.x = (e.clientX - rect.left) * sx;
  pointer.y = (e.clientY - rect.top) * sy;
  pointer.known = true;
}

function loop(now) {
  if (!running) return;

  const dt = Math.min((now - lastFrame) / 1000, 0.05);
  lastFrame = now;

  if (pointer.known) {
    player.x = pointer.x;
    player.y = pointer.y;
  }

  survived += dt;

  // Ny sirkel for hvert tiende sekund overlevd
  while (survived >= nextSpawnAt) {
    if (circles.length < MAX_CIRCLES) addCircle();
    nextSpawnAt += SPAWN_EVERY_S;
  }

  moveCircles(dt);
  checkCollisions();

  if (!running) return; // runden kan være avsluttet av siste livet

  draw(now);
  animationFrameId = requestAnimationFrame(loop);
}

function checkCollisions() {
  if (survived < invulnerableUntil) return;

  for (const c of circles) {
    const d = Math.hypot(c.x - player.x, c.y - player.y);
    if (d < c.r + PLAYER_RADIUS * scale) {
      lives -= 1;
      playSound("miss");
      invulnerableUntil = survived + INVULN_S;
      relocateCircle(c);

      if (lives <= 0) {
        finishRound();
      }
      return; // ett treff om gangen
    }
  }
}

// ------------------------------------------------------------
// Tegning
// ------------------------------------------------------------

function draw(now) {
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = "#0D1730";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Sirkler
  circles.forEach((c) => {
    ctx.beginPath();
    ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
    ctx.fillStyle = "#7A8699";
    ctx.fill();
    ctx.lineWidth = 3 * scale;
    ctx.strokeStyle = "rgba(255,255,255,0.35)";
    ctx.stroke();
  });

  // Spilleren. Blinker mens den er beskyttet etter et treff.
  const protectedNow = survived < invulnerableUntil;
  const blinkOff = protectedNow && Math.floor(now / 120) % 2 === 0;
  if (!blinkOff) {
    ctx.beginPath();
    ctx.arc(player.x, player.y, PLAYER_RADIUS * scale, 0, Math.PI * 2);
    ctx.fillStyle = "#00E5FF";
    ctx.fill();
    ctx.lineWidth = 3 * scale;
    ctx.strokeStyle = "#001018";
    ctx.stroke();
  }

  drawHud();
}

function drawHud() {
  ctx.fillStyle = "#ffffff";
  ctx.font = `bold ${Math.round(canvas.height * 0.042)}px 'Saira Condensed', sans-serif`;
  ctx.textAlign = "left";
  const hudX = canvas.width * 0.02;
  const hudLine = canvas.height * 0.05;
  ctx.fillText(`Liv: ${lives}`, hudX, hudLine);
  ctx.fillText(`Tid: ${Math.floor(survived)}s`, hudX, hudLine * 1.9);
  ctx.fillText(`Sirkler: ${circles.length}`, hudX, hudLine * 2.8);
}
