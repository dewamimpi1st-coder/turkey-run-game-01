// Turkey Trouble — The Great Thanksgiving Escape.
// A side-view farm chase game, written from scratch for make.fun's
// turkey-run-game-01 bounty. All art is drawn on canvas in this file;
// no downloaded assets, no network requests, no copied game.
//
// You are Tom the turkey. Thanksgiving is tomorrow and the farmer is
// coming for you. Run 1000 metres down the farm lane, dodge the ovens
// and the carving knives, gobble corn for points, and do not let the
// farmer catch you. Reach the woods and you are free.
//
// Controls: Arrow keys / WASD steer (RIGHT runs faster, LEFT slows down,
// UP flaps / jumps, DOWN dives), mouse steers toward the pointer, Space
// flaps, P pauses, R or Enter restarts, Enter / click starts.

'use strict';
const cv = document.getElementById('game');
const ctx = cv.getContext('2d');
const W = 1280, H = 800, GROUND = 648, GOAL_M = 1000;

// Seeded RNG so every run plays the same course (fair, reproducible).
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = mulberry32(20261127);

const state = {
  phase: 'title', // title | playing | paused | caught | escaped
  time: 0, score: 0, distance: 0, corn: 0, lives: 3,
  best: 0, shake: 0, flash: 0, msg: '', msgT: 0, won: false,
  turkey: { x: 300, y: GROUND, vx: 0, vy: 0, onGround: true, flap: 0, inv: 0, run: 0, air: 0 },
  gap: 320, // metres-ish px between turkey and the farmer; 0 = caught
  speed: 0, spawnT: 0, cornT: 0, lastHaz: '', lastHazT: 9, spawnN: 0, clouds: [], birds: [],
};
try { state.best = Number(localStorage.getItem('turkey-trouble-best') || 0) || 0; } catch (e) { state.best = 0; }
let obstacles = []; // {type:'oven'|'knife'|'hay'|'fence', x,y,w,h,vy,spin,passed}
let corns = [];     // {x,y,gold,taken}
let feathers = [];  // particles {x,y,vx,vy,life,color,size}
let decor = [];     // scrolling scenery {x,kind,scale}

// ---------------------------------------------------------------- audio
let AC = null;
function beep(freq, dur, type, vol, slide) {
  try {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume();
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, AC.currentTime);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), AC.currentTime + dur);
    g.gain.setValueAtTime(vol || 0.12, AC.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + dur);
    o.connect(g); g.connect(AC.destination);
    o.start(); o.stop(AC.currentTime + dur);
  } catch (e) { /* sound is optional */ }
}
const sfx = {
  gobble() { beep(320, 0.09, 'square', 0.10, 180); setTimeout(() => beep(260, 0.08, 'square', 0.08, 150), 90); },
  corn() { beep(880, 0.08, 'sine', 0.12, 1320); },
  gold() { beep(660, 0.1, 'sine', 0.12, 990); setTimeout(() => beep(990, 0.14, 'sine', 0.12, 1480), 90); },
  thud() { beep(140, 0.25, 'sawtooth', 0.16, 60); },
  flap() { beep(500, 0.06, 'triangle', 0.06, 700); },
  win() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.22, 'triangle', 0.14), i * 130)); },
  lose() { [392, 330, 262, 196].forEach((f, i) => setTimeout(() => beep(f, 0.25, 'sawtooth', 0.10), i * 150)); },
};

// ---------------------------------------------------------------- input
const keys = {};
let pointer = { x: -1, y: -1, active: 0, down: false };
const GAME_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'KeyW', 'KeyA', 'KeyS', 'KeyD'];
window.addEventListener('keydown', (e) => {
  if (GAME_KEYS.includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === 'Enter' || e.code === 'Space') {
    if (state.phase === 'title') startGame();
    else if (state.phase === 'caught' || state.phase === 'escaped') startGame();
  }
  if (e.code === 'KeyR' && state.phase !== 'title') startGame();
  if (e.code === 'KeyP' && (state.phase === 'playing' || state.phase === 'paused')) {
    state.phase = state.phase === 'playing' ? 'paused' : 'playing';
  }
  if (e.code === 'Space' && state.phase === 'playing') flap();
  if ((e.code === 'ArrowUp' || e.code === 'KeyW') && state.phase === 'playing') flap();
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });
cv.addEventListener('pointermove', (e) => {
  const r = cv.getBoundingClientRect();
  pointer.x = (e.clientX - r.left) * (W / r.width);
  pointer.y = (e.clientY - r.top) * (H / r.height);
  pointer.active = state.time;
});
cv.addEventListener('pointerdown', (e) => {
  pointer.down = true;
  const r = cv.getBoundingClientRect();
  pointer.x = (e.clientX - r.left) * (W / r.width);
  pointer.y = (e.clientY - r.top) * (H / r.height);
  pointer.active = state.time;
  if (state.phase === 'title' || state.phase === 'caught' || state.phase === 'escaped') startGame();
});
window.addEventListener('pointerup', () => { pointer.down = false; });
cv.addEventListener('contextmenu', (e) => e.preventDefault());

function flap() {
  const t = state.turkey;
  if (t.onGround) { t.vy = -950; t.onGround = false; }
  else if (t.vy > -350) { t.vy = -620; }
  t.flap = 0.22; sfx.flap();
  puff(t.x - 10, t.y + 26, 4, '#fff');
}
function startGame() {
  rng = mulberry32(20261127);
  state.phase = 'playing'; state.time = 0; state.score = 0; state.distance = 0;
  state.corn = 0; state.lives = 3; state.gap = 320; state.speed = 0;
  state.shake = 0; state.flash = 0; state.msg = ''; state.won = false;
  state.turkey = { x: 300, y: GROUND, vx: 0, vy: 0, onGround: true, flap: 0, inv: 0, run: 0, air: 0 };
  obstacles = []; corns = []; feathers = [];
  state.spawnT = 1.1; state.cornT = 0.5; state.lastHaz = ''; state.lastHazT = 9; state.spawnN = 0;
  decor = [];
  for (let i = 0; i < 14; i++) decor.push({ x: rng() * 1600, kind: ['pumpkin', 'fence', 'tree', 'bush'][Math.floor(rng() * 4)], s: 0.8 + rng() * 0.5 });
  state.clouds = [];
  for (let i = 0; i < 7; i++) state.clouds.push({ x: rng() * W, y: 40 + rng() * 130, s: 0.7 + rng() * 0.8, v: 8 + rng() * 14 });
  state.birds = [];
  for (let i = 0; i < 4; i++) state.birds.push({ x: rng() * W, y: 90 + rng() * 120, v: 30 + rng() * 30 });
  sfx.gobble();
}
function puff(x, y, n, color) {
  for (let i = 0; i < n; i++) feathers.push({ x, y, vx: (rng() - 0.5) * 260, vy: -rng() * 200 - 40, life: 0.5 + rng() * 0.4, color: color || '#fff', size: 3 + rng() * 5 });
}
function burst(x, y, n, color) {
  for (let i = 0; i < n; i++) feathers.push({ x, y, vx: (rng() - 0.5) * 420, vy: (rng() - 0.5) * 420 - 80, life: 0.6 + rng() * 0.5, color, size: 4 + rng() * 6 });
}
function say(text, secs) { state.msg = text; state.msgT = secs || 1.6; }

// ---------------------------------------------------------------- update
function spawnObstacle() {
  const d = state.distance;
  const roll = rng();
  let type = 'fence';
  if (d > 60 && roll < 0.30) type = 'oven';
  else if (d > 140 && roll < 0.62) type = 'knife';
  else if (roll < 0.78) type = 'hay';
  else type = 'fence';
  // The third hazard is always a carving knife, so the player meets one
  // early and every run shows one (applied after the spacing rules).
  state.spawnN++;
  // Breathing room: never two knives in a row, and never a knife right
  // after a ground hazard — the player needs a beat to land and re-jump.
  if (type === 'knife' && state.lastHaz === 'knife') type = 'hay';
  if (type === 'knife' && state.lastHazT < 1.0) type = 'fence';
  if (state.spawnN === 3) type = 'knife';
  state.lastHaz = type; state.lastHazT = 0;
  const o = { type, x: W + 80, passed: false, spin: 0, vy: 0 };
  if (type === 'oven') { o.w = 96; o.h = 138; o.y = GROUND - o.h; }
  else if (type === 'knife') { o.w = 116; o.h = 30; o.y = rng() < 0.5 ? 240 + rng() * 160 : 540 + rng() * 55; o.vy = (rng() - 0.5) * 70; }
  else if (type === 'hay') { o.w = 92; o.h = 60; o.y = GROUND - o.h; }
  else { o.w = 70; o.h = 58; o.y = GROUND - o.h; }
  obstacles.push(o);
}
function spawnCorn() {
  const n = 3 + Math.floor(rng() * 3);
  const gold = rng() < 0.16;
  const baseY = 300 + rng() * 280;
  for (let i = 0; i < n; i++) corns.push({ x: W + 60 + i * 52, y: baseY + Math.sin(i * 0.9) * 46, gold, taken: false });
}

function update(dt) {
  state.time += dt;
  const t = state.turkey;
  if (state.phase !== 'playing') return;

  // Difficulty ramps with distance: faster lane, denser hazards.
  const baseSpeed = Math.min(560, 250 + state.distance * 0.32);
  state.speed = baseSpeed;

  // --- steering: keyboard wins while a key is held, else the pointer.
  const kLeft = keys.ArrowLeft || keys.KeyA, kRight = keys.ArrowRight || keys.KeyD;
  const kUp = keys.ArrowUp || keys.KeyW, kDown = keys.ArrowDown || keys.KeyS;
  const keyHeld = kLeft || kRight || kUp || kDown;
  const ptrFresh = (state.time - pointer.active) < 1.5 && pointer.x >= 0;
  let ax = 0, ay = 0;
  if (kLeft) ax -= 1500;
  if (kRight) ax += 1500;
  // Flapping lift is limited: a jump plus a short burst of wingbeats,
  // then the wings tire until the turkey lands again — so the player
  // cannot just fly along the ceiling above every hazard.
  if (kUp) { if (t.onGround) flap(); else if (t.air < 1.1) ay -= 3200; }
  if (kDown) ay += 2600;
  if (!keyHeld && ptrFresh) {
    ax = Math.max(-1200, Math.min(1400, (pointer.x - t.x) * 9));
    ay = Math.max(-2400, Math.min(2400, (pointer.y - t.y) * 9));
    if (ay < 0 && !t.onGround && t.air >= 1.1) ay = 0; // wings tired
    if (pointer.y < t.y - 60 && t.onGround) flap();
  }
  t.vx += ax * dt;
  t.vy += ay * dt;
  // Drag + caps; without input the turkey drifts back toward the farmer.
  t.vx *= Math.pow(0.12, dt);
  t.vx = Math.max(-380, Math.min(430, t.vx));
  if (!kRight && !kLeft && !ptrFresh) t.vx -= 26 * dt * 10 * 0.1; // gentle pull-back
  t.vy = Math.max(-700, Math.min(750, t.vy));
  if (!t.onGround) t.vy += 1800 * dt; // gravity
  if (!t.onGround) t.air += dt; else t.air = 0;
  t.x += t.vx * dt;
  t.y += t.vy * dt;
  if (t.y >= GROUND) { t.y = GROUND; t.vy = 0; t.onGround = true; } else t.onGround = false;
  if (t.y < 150) { t.y = 150; t.vy = Math.max(0, t.vy); }
  t.x = Math.max(70, Math.min(900, t.x));
  t.flap = Math.max(0, t.flap - dt);
  t.inv = Math.max(0, t.inv - dt);
  t.run += dt * (0.6 + Math.abs(t.vx) / 240 + baseSpeed / 500);

  // --- the farmer: the gap grows when you run hard, shrinks when you dawdle.
  state.gap += ((baseSpeed - 300) * 0.55 + t.vx * 0.85) * dt;
  state.gap = Math.max(0, Math.min(470, state.gap));
  if (state.gap <= 0) return endRun(false, 'The farmer grabbed you by the tail feathers!');

  // --- distance + score.
  const dm = (baseSpeed * dt) / 7.2;
  state.distance += dm;
  state.score += Math.round(dm * 10);
  if (state.distance >= GOAL_M) return endRun(true, '');

  // --- spawning.
  state.spawnT -= dt;
  state.lastHazT += dt;
  if (state.spawnT <= 0) {
    spawnObstacle();
    state.spawnT = Math.max(1.05, 2.1 - state.distance * 0.001) * (0.8 + rng() * 0.4);
  }
  state.cornT -= dt;
  if (state.cornT <= 0) { spawnCorn(); state.cornT = 2.2 + rng() * 2.2; }

  // --- move world left.
  const worldDx = baseSpeed * dt;
  for (const o of obstacles) {
    o.x -= worldDx;
    if (o.type === 'knife') { o.x -= 130 * dt; o.y += o.vy * dt; o.spin += dt * 7; if (o.y < 210 || o.y > 600) o.vy *= -1; }
    if (!o.passed && o.x + o.w < t.x) { o.passed = true; state.score += 25; }
  }
  obstacles = obstacles.filter((o) => o.x > -220);
  for (const c of corns) c.x -= worldDx;
  corns = corns.filter((c) => c.x > -60 && !c.taken);
  for (const d of decor) { d.x -= worldDx * 0.92; if (d.x < -120) { d.x = W + 60 + rng() * 300; d.kind = ['pumpkin', 'fence', 'tree', 'bush'][Math.floor(rng() * 4)]; } }
  for (const cl of state.clouds) { cl.x -= cl.v * dt; if (cl.x < -160) { cl.x = W + 40; cl.y = 40 + rng() * 130; } }
  for (const b of state.birds) { b.x -= (b.v + baseSpeed * 0.25) * dt; if (b.x < -40) { b.x = W + 30; b.y = 90 + rng() * 120; } }

  // --- corn pickup.
  for (const c of corns) {
    const dx = c.x - t.x, dy = c.y - (t.y - 26);
    if (dx * dx + dy * dy < 36 * 36) {
      c.taken = true; state.corn++;
      state.score += c.gold ? 150 : 50;
      burst(c.x, c.y, c.gold ? 12 : 6, c.gold ? '#ffd94a' : '#ffcf3d');
      if (c.gold) { sfx.gold(); say('GOLDEN CORN! +150', 1.1); } else sfx.corn();
    }
  }

  // --- collisions (skip while invincible).
  if (t.inv <= 0) {
    const tb = { x: t.x - 26, y: t.y - 52, w: 52, h: 52 };
    for (const o of obstacles) {
      const overlap = tb.x < o.x + o.w && tb.x + tb.w > o.x && tb.y < o.y + o.h && tb.y + tb.h > o.y;
      if (overlap) { hitObstacle(o); break; }
    }
  }

  // --- particles, messages, shake.
  for (const p of feathers) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 500 * dt; p.life -= dt; }
  feathers = feathers.filter((p) => p.life > 0);
  state.msgT = Math.max(0, state.msgT - dt);
  state.shake = Math.max(0, state.shake - dt * 3);
  state.flash = Math.max(0, state.flash - dt * 2);
}

function hitObstacle(o) {
  const t = state.turkey;
  state.lives--;
  t.inv = 1.6;
  t.vx = -320; t.x = Math.max(70, t.x - 55);
  state.gap = Math.max(0, state.gap - 95);
  state.shake = 0.55; state.flash = 0.5;
  burst(t.x, t.y - 20, 14, '#c98a4b');
  sfx.thud();
  if (o.type === 'oven') say('TOO HOT! The oven singed your tail!', 1.6);
  else if (o.type === 'knife') say('Ouch! The carving knife nicked you!', 1.6);
  else if (o.type === 'hay') say('Thump! Tripped over a hay bale!', 1.4);
  else say('Clatter! Smashed through a fence!', 1.4);
  if (state.lives <= 0) endRun(false, 'Battered and bruised, the farmer caught up with you!');
  else if (state.gap <= 0) endRun(false, 'The farmer grabbed you by the tail feathers!');
}

function endRun(won, why) {
  state.won = won;
  state.phase = won ? 'escaped' : 'caught';
  if (won) {
    state.score += 1000 + state.lives * 250;
    sfx.win();
    burst(state.turkey.x, state.turkey.y - 40, 30, '#ffd94a');
    burst(state.turkey.x, state.turkey.y - 40, 20, '#ff8c42');
  } else {
    sfx.lose();
    state.flash = 0.7;
  }
  state.msg = why || '';
  if (state.score > state.best) {
    state.best = state.score;
    try { localStorage.setItem('turkey-trouble-best', String(state.best)); } catch (e) { /* ignore */ }
  }
}

// ---------------------------------------------------------------- drawing
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function ellipse(x, y, rx, ry) { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); }

function drawBackground() {
  // Autumn dusk sky.
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#ff9d5c'); sky.addColorStop(0.45, '#ffc978'); sky.addColorStop(0.75, '#f7e0a3'); sky.addColorStop(1, '#e8b96a');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  // Low sun + glow.
  ctx.fillStyle = 'rgba(255,236,170,0.85)'; ellipse(1050, 130, 90, 90);
  ctx.fillStyle = '#fff3c4'; ellipse(1050, 130, 58, 58);
  // Clouds and birds.
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (const cl of state.clouds) {
    ellipse(cl.x, cl.y, 52 * cl.s, 17 * cl.s); ellipse(cl.x + 34 * cl.s, cl.y + 5, 38 * cl.s, 14 * cl.s); ellipse(cl.x - 36 * cl.s, cl.y + 6, 32 * cl.s, 12 * cl.s);
  }
  ctx.strokeStyle = '#5b3a1e'; ctx.lineWidth = 2.5;
  for (const b of state.birds) {
    ctx.beginPath(); ctx.moveTo(b.x - 9, b.y); ctx.quadraticCurveTo(b.x - 3, b.y - 7, b.x, b.y);
    ctx.quadraticCurveTo(b.x + 3, b.y - 7, b.x + 9, b.y); ctx.stroke();
  }
  // Distant hills, barn and trees.
  ctx.fillStyle = '#c98a4b';
  ctx.beginPath(); ctx.moveTo(0, 560); ctx.quadraticCurveTo(300, 460, 640, 545); ctx.quadraticCurveTo(960, 470, 1280, 540); ctx.lineTo(1280, GROUND + 4); ctx.lineTo(0, GROUND + 4); ctx.closePath(); ctx.fill();
  drawBarn(1120, 470);
  // Field + ground.
  ctx.fillStyle = '#8a5a2b'; ctx.fillRect(0, GROUND, W, H - GROUND);
  ctx.fillStyle = '#a9743c'; ctx.fillRect(0, GROUND, W, 10);
  ctx.fillStyle = '#7d9b3f'; ctx.fillRect(0, GROUND, W, 16);
  ctx.strokeStyle = 'rgba(90,50,20,0.5)'; ctx.lineWidth = 3;
  for (let x = -((state.distance * 34) % 90); x < W; x += 90) {
    ctx.beginPath(); ctx.moveTo(x, GROUND + 22); ctx.lineTo(x + 40, H); ctx.stroke();
  }
  // Scrolling decor.
  for (const d of decor) {
    if (d.kind === 'pumpkin') drawPumpkin(d.x, GROUND - 14, d.s);
    else if (d.kind === 'tree') drawTree(d.x, GROUND, d.s);
    else if (d.kind === 'fence') drawFence(d.x, GROUND - 34, d.s);
    else drawBush(d.x, GROUND - 8, d.s);
  }
  // Goal woods marker: the tree line you run toward.
  ctx.fillStyle = 'rgba(46,90,40,0.85)';
  ctx.fillRect(0, 0, 0, 0);
}
function drawBarn(x, y) {
  ctx.fillStyle = '#a83226'; ctx.fillRect(x - 70, y, 140, 110);
  ctx.fillStyle = '#7e2318';
  ctx.beginPath(); ctx.moveTo(x - 82, y); ctx.lineTo(x, y - 52); ctx.lineTo(x + 82, y); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f7e0a3'; ctx.fillRect(x - 26, y + 46, 52, 64);
  ctx.strokeStyle = '#7e2318'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(x - 26, y + 46); ctx.lineTo(x + 26, y + 110); ctx.moveTo(x + 26, y + 46); ctx.lineTo(x - 26, y + 110); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.fillRect(x - 12, y + 14, 24, 24);
}
function drawPumpkin(x, y, s) {
  ctx.fillStyle = '#e8722a'; ellipse(x, y, 26 * s, 20 * s); ellipse(x - 12 * s, y, 12 * s, 18 * s); ellipse(x + 12 * s, y, 12 * s, 18 * s);
  ctx.fillStyle = '#3f7a2e'; ctx.fillRect(x - 2 * s, y - 26 * s, 5 * s, 10 * s);
}
function drawTree(x, y, s) {
  ctx.fillStyle = '#6b4423'; ctx.fillRect(x - 6 * s, y - 70 * s, 12 * s, 70 * s);
  ctx.fillStyle = '#c65a1e'; ellipse(x, y - 92 * s, 42 * s, 38 * s);
  ctx.fillStyle = '#e07b28'; ellipse(x - 18 * s, y - 78 * s, 24 * s, 20 * s); ellipse(x + 18 * s, y - 80 * s, 22 * s, 18 * s);
}
function drawFence(x, y, s) {
  ctx.strokeStyle = '#8a5a2b'; ctx.lineWidth = 5 * s;
  ctx.beginPath(); ctx.moveTo(x - 40 * s, y); ctx.lineTo(x + 40 * s, y - 8 * s); ctx.moveTo(x - 40 * s, y + 16 * s); ctx.lineTo(x + 40 * s, y + 8 * s); ctx.stroke();
  ctx.fillStyle = '#8a5a2b'; ctx.fillRect(x - 38 * s, y - 12 * s, 7 * s, 34 * s); ctx.fillRect(x + 31 * s, y - 20 * s, 7 * s, 34 * s);
}
function drawBush(x, y, s) {
  ctx.fillStyle = '#7d9b3f'; ellipse(x, y, 30 * s, 14 * s); ellipse(x - 18 * s, y + 2, 18 * s, 10 * s); ellipse(x + 18 * s, y + 2, 18 * s, 10 * s);
}

function drawTurkey(x, y, run, flap, inv, t) {
  ctx.save();
  ctx.translate(x, y);
  if (inv > 0 && Math.floor(t * 14) % 2 === 0) ctx.globalAlpha = 0.35;
  const legSwing = Math.sin(run * 9) * 8;
  // Legs.
  ctx.strokeStyle = '#e07b28'; ctx.lineWidth = 5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-6, -8); ctx.lineTo(-6 + legSwing, 0); ctx.moveTo(8, -8); ctx.lineTo(8 - legSwing, 0); ctx.stroke();
  // Tail fan.
  const fan = [['#b4551d', -52], ['#d2691e', -34], ['#e07b28', -16], ['#d2691e', 2], ['#b4551d', 20]];
  for (const [c, a] of fan) {
    ctx.save(); ctx.rotate((a * Math.PI) / 180);
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.ellipse(-30, -26, 13, 30, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f7e0a3'; ctx.beginPath(); ctx.ellipse(-30, -44, 5, 9, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // Body.
  ctx.fillStyle = '#8a5a2b'; ellipse(0, -26, 34, 28);
  ctx.fillStyle = '#a9743c'; ellipse(4, -20, 26, 20);
  // Wing (flaps when flying).
  const wingA = flap > 0 ? -0.9 : -0.25 + Math.sin(run * 9) * 0.08;
  ctx.save(); ctx.translate(-2, -30); ctx.rotate(wingA);
  ctx.fillStyle = '#6b4423'; ellipse(-8, 0, 22, 11); ctx.restore();
  // Neck + head.
  ctx.fillStyle = '#a9743c'; ctx.fillRect(22, -62, 12, 34);
  ctx.fillStyle = '#e8b96a'; ellipse(28, -66, 13, 12);
  // Beak + wattle + eye.
  ctx.fillStyle = '#e8722a'; ctx.beginPath(); ctx.moveTo(38, -68); ctx.lineTo(52, -63); ctx.lineTo(38, -59); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c0392b'; ellipse(34, -54, 4, 8);
  ctx.fillStyle = '#222'; ellipse(31, -69, 2.6, 2.6);
  ctx.restore();
}

function drawFarmer(x, y, run) {
  ctx.save(); ctx.translate(x, y);
  const bob = Math.sin(run * 10) * 3;
  // Legs.
  ctx.strokeStyle = '#3a2a18'; ctx.lineWidth = 7; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-8, -34 + bob); ctx.lineTo(-12, 0); ctx.moveTo(8, -34 - bob); ctx.lineTo(12, 0); ctx.stroke();
  // Overalls + shirt.
  ctx.fillStyle = '#3b6ea5'; rr(-20, -78, 40, 48, 6); ctx.fill();
  ctx.fillStyle = '#c0392b'; ctx.fillRect(-20, -78, 40, 16);
  // Arms reaching forward, holding a net.
  ctx.strokeStyle = '#e8b96a'; ctx.lineWidth = 8;
  ctx.beginPath(); ctx.moveTo(8, -70); ctx.lineTo(38, -52); ctx.moveTo(8, -64); ctx.lineTo(36, -40); ctx.stroke();
  ctx.strokeStyle = '#7a4a1f'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(52, -44, 18, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.5;
  for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(52 + i * 10, -62); ctx.lineTo(52 + i * 10, -26); ctx.stroke(); ctx.beginPath(); ctx.moveTo(34, -44 + i * 10); ctx.lineTo(70, -44 + i * 10); ctx.stroke(); }
  // Head + straw hat + beard.
  ctx.fillStyle = '#e8b96a'; ellipse(0, -92, 14, 13);
  ctx.fillStyle = '#fff'; ellipse(-2, -80, 11, 8);
  ctx.fillStyle = '#222'; ellipse(5, -95, 2.4, 2.4);
  ctx.fillStyle = '#d9a441'; ellipse(0, -102, 26, 7); ctx.fillRect(-13, -118, 26, 16);
  ctx.fillStyle = '#7a4a1f'; ctx.fillRect(-13, -106, 26, 5);
  ctx.restore();
}

function drawOven(o) {
  ctx.save(); ctx.translate(o.x, o.y);
  ctx.fillStyle = '#2b2b2e'; rr(0, 0, o.w, o.h, 8); ctx.fill();
  ctx.fillStyle = '#1a1a1c'; ctx.fillRect(6, 6, o.w - 12, 18);
  ctx.fillStyle = '#ff7a1a'; rr(14, 34, o.w - 28, 66, 6); ctx.fill();
  ctx.fillStyle = '#ffd94a'; rr(22, 42, o.w - 44, 50, 4); ctx.fill();
  ctx.fillStyle = '#ff9d5c';
  ctx.beginPath(); ctx.moveTo(30, 92); ctx.lineTo(48, 76); ctx.lineTo(66, 92); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#444'; ctx.fillRect(o.w - 26, -26, 18, 26);
  ctx.fillStyle = 'rgba(200,200,200,0.6)'; ellipse(o.w - 17, -34, 10, 6); ellipse(o.w - 10, -46, 7, 5);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 15px Georgia'; ctx.textAlign = 'center';
  ctx.fillText('HOT!', o.w / 2, o.h - 12);
  ctx.restore();
}
function drawKnife(o) {
  ctx.save(); ctx.translate(o.x + o.w / 2, o.y + o.h / 2); ctx.rotate(Math.sin(o.spin) * 0.35 - 0.5);
  ctx.fillStyle = '#dfe6ea';
  ctx.beginPath(); ctx.moveTo(-58, -8); ctx.lineTo(28, -13); ctx.quadraticCurveTo(58, 0, 28, 13); ctx.lineTo(-58, 8); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#8a97a3'; ctx.beginPath(); ctx.moveTo(-58, -8); ctx.lineTo(28, -13); ctx.lineTo(28, 13); ctx.lineTo(-58, 8); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#e8eef1'; ctx.beginPath(); ctx.moveTo(-58, -8); ctx.lineTo(28, -13); ctx.lineTo(28, -2); ctx.lineTo(-58, -1); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#4a2c14'; rr(-58, -9, 22, 18, 5); ctx.fill();
  ctx.fillStyle = '#c9a227'; ctx.beginPath(); ctx.arc(-52, 0, 3, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function drawHay(o) {
  ctx.save(); ctx.translate(o.x, o.y);
  ctx.fillStyle = '#d9a441'; ellipse(o.w / 2, o.h - 8, o.w / 2, o.h / 2 - 4);
  ctx.fillStyle = '#c98f2e'; ellipse(o.w / 2, o.h / 2 - 6, o.w / 2 - 8, o.h / 2 - 12);
  ctx.strokeStyle = '#8a6d1f'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(8, o.h - 20); ctx.quadraticCurveTo(o.w / 2, 4, o.w - 8, o.h - 20); ctx.stroke();
  ctx.restore();
}
function drawFenceObs(o) {
  drawFence(o.x + o.w / 2, o.y + o.h, 1.15);
}
function drawCorn(c) {
  ctx.save(); ctx.translate(c.x, c.y);
  if (c.gold) { ctx.fillStyle = 'rgba(255,217,74,0.35)'; ellipse(0, 0, 26, 26); }
  ctx.rotate(0.5);
  ctx.fillStyle = c.gold ? '#ffd94a' : '#ffcf3d'; ellipse(0, 0, 10, 18);
  ctx.fillStyle = c.gold ? '#e8b400' : '#e8a91c';
  for (let r = -1; r <= 1; r++) for (let k = -2; k <= 2; k++) ellipse(r * 5, k * 6, 2.2, 2.8);
  ctx.fillStyle = '#3f7a2e'; ctx.beginPath(); ctx.moveTo(0, 16); ctx.quadraticCurveTo(12, 22, 18, 14); ctx.quadraticCurveTo(8, 16, 0, 16); ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------- HUD + screens
function drawHUD() {
  ctx.save();
  ctx.fillStyle = 'rgba(43,26,14,0.72)'; rr(16, 14, 1248, 64, 10); ctx.fill();
  ctx.fillStyle = '#f7e0a3'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = 'bold 26px Georgia';
  ctx.fillText('SCORE ' + state.score, 34, 46);
  ctx.font = 'bold 22px Georgia';
  ctx.fillText('🌽 ' + state.corn, 300, 45);
  // Distance progress.
  const px = 470, pw = 380;
  ctx.fillStyle = '#5b3a1e'; rr(px, 26, pw, 18, 9); ctx.fill();
  ctx.fillStyle = '#7d9b3f'; rr(px, 26, pw * Math.min(1, state.distance / GOAL_M), 18, 9); ctx.fill();
  ctx.fillStyle = '#f7e0a3'; ctx.font = 'bold 20px Georgia'; ctx.textAlign = 'center';
  ctx.fillText(Math.floor(state.distance) + ' m / ' + GOAL_M + ' m  →  THE WOODS', px + pw / 2, 60);
  // Lives.
  ctx.textAlign = 'left'; ctx.font = '30px Georgia';
  let hearts = '';
  for (let i = 0; i < 3; i++) hearts += i < state.lives ? '❤️' : '🖤';
  ctx.fillText(hearts, 890, 48);
  // Farmer proximity.
  const danger = state.gap < 150;
  ctx.font = 'bold 20px Georgia'; ctx.textAlign = 'right';
  ctx.fillStyle = danger ? (Math.floor(state.time * 6) % 2 ? '#ff5a3c' : '#ffd94a') : '#f7e0a3';
  ctx.fillText(danger ? '⚠ FARMER CLOSE! RUN!' : 'Farmer ' + Math.round(state.gap) + ' px back', 1244, 46);
  ctx.restore();
  if (state.msgT > 0 && state.msg) {
    ctx.save(); ctx.globalAlpha = Math.min(1, state.msgT);
    ctx.fillStyle = 'rgba(43,26,14,0.8)'; rr(W / 2 - 300, 92, 600, 40, 10); ctx.fill();
    ctx.fillStyle = '#ffd94a'; ctx.font = 'bold 22px Georgia'; ctx.textAlign = 'center';
    ctx.fillText(state.msg, W / 2, 120); ctx.restore();
  }
}
function panel(x, y, w, h) {
  ctx.fillStyle = 'rgba(43,26,14,0.82)'; rr(x, y, w, h, 16); ctx.fill();
  ctx.strokeStyle = '#d9a441'; ctx.lineWidth = 3; rr(x, y, w, h, 16); ctx.stroke();
}
function drawTitle() {
  ctx.fillStyle = 'rgba(43,26,14,0.25)'; ctx.fillRect(0, 0, W, H);
  drawTurkey(300, 640, state.time, 0, 0, state.time);
  drawFarmer(150, GROUND, state.time);
  panel(420, 90, 780, 560);
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffd94a';
  ctx.font = 'bold 64px Georgia';
  ctx.fillText('TURKEY TROUBLE', 810, 180);
  ctx.fillStyle = '#f7e0a3'; ctx.font = 'italic bold 30px Georgia';
  ctx.fillText('The Great Thanksgiving Escape', 810, 226);
  ctx.font = '21px Georgia'; ctx.fillStyle = '#fff';
  ctx.fillText('Tomorrow is Thanksgiving. The farmer is sharpening', 810, 290);
  ctx.fillText('his carving knife — and you are the main course.', 810, 320);
  ctx.fillText('Run 1000 metres down the farm lane to the woods.', 810, 350);
  ctx.fillText('Dodge the ovens and the knives. Gobble the corn.', 810, 380);
  ctx.fillText('Do not let the farmer catch you.', 810, 410);
  ctx.fillStyle = '#ffd94a'; ctx.font = 'bold 22px Georgia';
  ctx.fillText('← → / A D  run faster or slower      ↑ / W / SPACE  flap & jump', 810, 466);
  ctx.fillText('↓ / S  dive        Mouse  steer toward the pointer', 810, 496);
  ctx.fillText('P  pause        R  restart', 810, 526);
  const blink = Math.floor(state.time * 2) % 2 === 0;
  if (blink) { ctx.fillStyle = '#ff8c42'; ctx.font = 'bold 30px Georgia'; ctx.fillText('▶  PRESS ENTER OR CLICK TO RUN  ◀', 810, 586); }
  if (state.best > 0) { ctx.fillStyle = '#f7e0a3'; ctx.font = '20px Georgia'; ctx.fillText('Best score: ' + state.best, 810, 622); }
}
function drawPaused() {
  ctx.fillStyle = 'rgba(43,26,14,0.55)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 260, H / 2 - 110, 520, 220);
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffd94a'; ctx.font = 'bold 44px Georgia';
  ctx.fillText('PAUSED', W / 2, H / 2 - 30);
  ctx.fillStyle = '#fff'; ctx.font = '22px Georgia';
  ctx.fillText('The turkey catches its breath.', W / 2, H / 2 + 16);
  ctx.fillText('Press P to keep running.', W / 2, H / 2 + 52);
}
function drawEnd() {
  const won = state.phase === 'escaped';
  ctx.fillStyle = won ? 'rgba(46,90,40,0.45)' : 'rgba(60,10,10,0.5)';
  ctx.fillRect(0, 0, W, H);
  if (won) drawTurkey(640, 640, state.time, 0.2, 0, state.time);
  else { drawTurkey(640, 640, 0, 0, 0, 0); drawFarmer(760, GROUND, 0); }
  panel(W / 2 - 330, 90, 660, 500);
  ctx.textAlign = 'center';
  ctx.fillStyle = won ? '#7ddc7d' : '#ff7a5c';
  ctx.font = 'bold 58px Georgia';
  ctx.fillText(won ? 'ESCAPED!' : 'CAUGHT!', W / 2, 180);
  ctx.fillStyle = '#fff'; ctx.font = '22px Georgia';
  if (won) {
    ctx.fillText('You made it to the woods — no Thanksgiving', W / 2, 236);
    ctx.fillText('dinner for you this year, Tom!', W / 2, 266);
  } else {
    ctx.fillText(state.msg || 'The farmer got you.', W / 2, 236);
    ctx.fillText('Better luck next Thanksgiving…', W / 2, 266);
  }
  ctx.fillStyle = '#ffd94a'; ctx.font = 'bold 26px Georgia';
  ctx.fillText('Score  ' + state.score + (state.score >= state.best && state.score > 0 ? '  ★ NEW BEST!' : ''), W / 2, 330);
  ctx.fillStyle = '#f7e0a3'; ctx.font = '22px Georgia';
  ctx.fillText('Distance  ' + Math.floor(state.distance) + ' m   •   Corn  ' + state.corn + '   •   Lives left  ' + state.lives, W / 2, 372);
  if (won) ctx.fillText('Escape bonus +1000  •  ' + state.lives + ' lives × 250', W / 2, 404);
  ctx.fillStyle = '#ff8c42'; ctx.font = 'bold 28px Georgia';
  ctx.fillText('▶  PRESS R OR ENTER TO RUN AGAIN  ◀', W / 2, 500);
  ctx.fillStyle = '#f7e0a3'; ctx.font = '20px Georgia';
  ctx.fillText('Best score: ' + state.best, W / 2, 548);
}

// ---------------------------------------------------------------- frame
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.033, Math.max(0.001, (now - last) / 1000));
  last = now;
  if (state.phase === 'playing') update(dt);
  else state.time += dt;
  ctx.save();
  if (state.shake > 0) ctx.translate((rng() - 0.5) * state.shake * 22, (rng() - 0.5) * state.shake * 22);
  drawBackground();
  // Farmer (behind the turkey, gap px back).
  if (state.phase !== 'title') {
    const fx = state.turkey.x - state.gap;
    if (fx > -80) drawFarmer(fx, GROUND, state.time);
  }
  for (const c of corns) drawCorn(c);
  for (const o of obstacles) {
    if (o.type === 'oven') drawOven(o);
    else if (o.type === 'knife') drawKnife(o);
    else if (o.type === 'hay') drawHay(o);
    else drawFenceObs(o);
  }
  if (state.phase !== 'title') drawTurkey(state.turkey.x, state.turkey.y, state.turkey.run, state.turkey.flap, state.turkey.inv, state.time);
  for (const p of feathers) {
    ctx.globalAlpha = Math.max(0, p.life * 1.6);
    ctx.fillStyle = p.color; ellipse(p.x, p.y, p.size, p.size * 0.6);
  }
  ctx.globalAlpha = 1;
  if (state.flash > 0) { ctx.fillStyle = 'rgba(255,60,30,' + (state.flash * 0.45) + ')'; ctx.fillRect(0, 0, W, H); }
  ctx.restore();
  if (state.phase === 'title') drawTitle();
  else if (state.phase === 'paused') drawPaused();
  else if (state.phase === 'caught' || state.phase === 'escaped') drawEnd();
  if (state.phase === 'playing' || state.phase === 'paused') drawHUD();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Test handle for automated play-testing (not part of the game itself).
window.__turkey = {
  state, get obstacles() { return obstacles; }, get corns() { return corns; },
  start: startGame,
  reset: startGame,
};
