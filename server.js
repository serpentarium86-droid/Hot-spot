// Сервер игры «Склад»: deathmatch на 5 минут, оружие, ящики, магазин, профили.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { MAPS, MAP_ORDER } = require('./shared/maps.js');
// START_MAP=ballast — начать с конкретной карты (для проверки)
let mapIndex = Math.max(0, MAP_ORDER.indexOf(process.env.START_MAP)) - 1;
let MAP = MAPS[MAP_ORDER[0]];
const C = require('./shared/config.js');

const PORT = process.env.PORT || 3000;
const TICK = 1000 / 20;     // 20 обновлений в секунду
const RADIUS = 18;          // радиус игрока для столкновений
const COIN_R = 10;
const COINS = 25;
if (process.env.MATCH_SECONDS) C.MATCH_SECONDS = Number(process.env.MATCH_SECONDS); // для тестов
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'profiles.json');

// ===== Профили игроков (деньги и статистика), хранятся в data/profiles.json =====
let profiles = {};
try { profiles = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { profiles = {}; }
let saveTimer = null;
function saveProfiles() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(profiles, null, 1));
  }, 1000);
}
const publicProfile = (pr) => ({ name: pr.name, money: pr.money, kills: pr.kills, deaths: pr.deaths, matches: pr.matches, wins: pr.wins });

// ===== Сервер =====
const app = express();
// свои картинки (иконки оружия и снаряжения) — папка custom/, сборка её не трогает
app.use(express.static(path.join(__dirname, 'custom')));
app.use(express.static(path.join(__dirname, 'dist')));                 // 3D-клиент (собранный Vite)
app.use('/shared', express.static(path.join(__dirname, 'shared')));    // общие карты и настройки
app.use('/classic', express.static(path.join(__dirname, 'classic')));  // старая 2D-версия для слабых устройств
app.get('/health', (_req, res) => res.json({ ok: true, players: Object.keys(players).length }));
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } }); // '*' — чтобы работал клиент с GitHub Pages

// ===== Геометрия =====
const rand = (a, b) => a + Math.random() * (b - a);
function circleHitsRect(x, y, r, w) {
  const cx = Math.max(w.x, Math.min(x, w.x + w.w)), cy = Math.max(w.y, Math.min(y, w.y + w.h));
  return (x - cx) ** 2 + (y - cy) ** 2 < r * r;
}
const hitsAnyWall = (x, y, r) => MAP.walls.some((w) => circleHitsRect(x, y, r, w));
const pointInWall = (x, y) => MAP.walls.some((w) => x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h);
// Есть ли прямая видимость между двумя точками (не мешает ли стена)
function lineOfSight(x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  for (const w of MAP.walls) {
    let t0 = 0, t1 = 1;
    for (const [p, q] of [[-dx, x1 - w.x], [dx, w.x + w.w - x1], [-dy, y1 - w.y], [dy, w.y + w.h - y1]]) {
      if (p === 0) { if (q < 0) { t0 = 2; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { t0 = 2; break; } if (r > t0) t0 = r; }
      else { if (r < t0) { t0 = 2; break; } if (r < t1) t1 = r; }
    }
    if (t0 <= t1) return false;
  }
  return true;
}
function freeSpot(r, avoid = []) {
  let best = null, bestD = -1;
  for (let i = 0; i < 300; i++) {
    const x = rand(r + 40, MAP.w - r - 40), y = rand(r + 40, MAP.h - r - 40);
    if (hitsAnyWall(x, y, r + 4)) continue;
    if (!avoid.length) return { x, y };
    const d = Math.min(...avoid.map((a) => Math.hypot(a.x - x, a.y - y)));
    if (d > bestD) { best = { x, y }; bestD = d; }
    if (i > 30 && bestD > 400) break; // достаточно далеко от врагов
  }
  return best || { x: MAP.w / 2, y: MAP.h / 2 };
}

// ===== Состояние мира =====
const players = {};           // socket.id -> игрок
let coins = [], bullets = [], boxes = [], feed = [];
const match = { phase: 'play', endsAt: 0, results: null, number: 0 };
let events = [];               // звуковые события за тик: выстрелы, попадания, монетки
let botTarget = Number(process.env.BOTS || 3); // сколько ботов держать на карте

const newCoin = () => ({ id: Math.random().toString(36).slice(2, 9), ...freeSpot(COIN_R) });
const newBox = () => ({ id: Math.random().toString(36).slice(2, 9), ...freeSpot(20), weapon: C.LOOT.weapons[Math.floor(Math.random() * C.LOOT.weapons.length)], readyAt: 0 });

let chosenMap = null;          // карта, которую игрок выбрал в меню на следующий матч
// Режим: 'dm' — все против всех, 'team' — Т против КТ. Меняется из меню (как карта).
let MODE = process.env.MODE === 'team' ? 'team' : 'dm';
let chosenMode = null;
const teamScore = { t: 0, ct: 0 };
const TEAM_COLORS = { t: '#c8553d', ct: '#3d6fc8' };
const teamOf = (p) => (MODE === 'team' ? p.team : null);
const sameTeam = (a, b) => MODE === 'team' && a && b && a.team && a.team === b.team;
// Команду даём туда, где меньше бойцов (люди и боты вместе)
function pickTeam(p) {
  const n = { t: 0, ct: 0 };
  for (const q of Object.values(players)) if (q !== p && q.inGame && q.team) n[q.team]++;
  p.team = n.t <= n.ct ? 't' : 'ct';
  p.color = TEAM_COLORS[p.team];
}
function startMatch() {
  // карты меняются по кругу каждый матч, если игрок не выбрал свою
  mapIndex = chosenMap ? MAP_ORDER.indexOf(chosenMap) : (mapIndex + 1) % MAP_ORDER.length;
  chosenMap = null;
  if (chosenMode) { MODE = chosenMode; chosenMode = null; }
  teamScore.t = 0; teamScore.ct = 0;
  MAP = MAPS[MAP_ORDER[mapIndex]];
  match.phase = 'play';
  match.number++;
  match.endsAt = Date.now() + C.MATCH_SECONDS * 1000;
  match.results = null;
  coins = Array.from({ length: COINS }, newCoin);
  boxes = Array.from({ length: C.LOOT.boxes }, newBox);
  bullets = []; feed = [];
  for (const p of Object.values(players)) {
    p.kills = 0; p.deaths = 0; p.inGame = !!p.bot; p.team = null;
    if (!p.bot) p.color = p.ownColor || p.color;
  }
  for (const p of Object.values(players)) if (p.bot) { if (MODE === 'team') pickTeam(p); else p.color = '#7a7a7a'; spawn(p); }
  io.emit('match', matchInfo());
  console.log(`== Матч #${match.number} начался`);
}

function endMatch() {
  match.phase = 'results';
  match.endsAt = Date.now() + C.RESULTS_SECONDS * 1000;
  const list = Object.values(players).filter((p) => p.played || p.bot)
    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
    .map((p) => ({ name: p.name, kills: p.kills, deaths: p.deaths, color: p.color, bot: !!p.bot, team: teamOf(p) }));
  const winnerKills = list.length ? list[0].kills : 0;
  // в командном режиме побеждает команда с большим числом убийств
  const winTeam = MODE === 'team' ? (teamScore.t > teamScore.ct ? 't' : teamScore.ct > teamScore.t ? 'ct' : 'draw') : null;
  match.winTeam = winTeam;
  for (const p of Object.values(players)) {
    if (p.bot) { p.inGame = false; continue; }
    if (!p.played) continue;
    const pr = profiles[p.token];
    let bonus = C.REWARD.matchPlayed;
    const won = MODE === 'team' ? (winTeam === p.team) : (winnerKills > 0 && p.kills === winnerKills);
    if (won) { bonus += C.REWARD.win; pr.wins++; }
    pr.money += bonus; pr.matches++;
    p.inGame = false; p.played = false;
    p.loadout = { weapon: 'pistol', gear: [] }; // купленное снаряжение действует один матч
    io.to(p.id).emit('profile', publicProfile(pr));
    io.to(p.id).emit('loadout', p.loadout);
  }
  saveProfiles();
  match.results = list;
  io.emit('match', matchInfo());
  console.log(`== Матч #${match.number} окончен. Победитель: ${list[0] ? list[0].name : '—'}`);
}

const matchInfo = () => ({
  phase: match.phase, endsAt: match.endsAt, now: Date.now(), results: match.results,
  mode: MODE === 'team' ? 'Команды' : 'Deathmatch', modeId: MODE, nextMode: chosenMode || MODE,
  teams: { ...teamScore }, winTeam: match.phase === 'results' ? match.winTeam : null,
  map: MAP_ORDER[mapIndex], nextMap: chosenMap || MAP_ORDER[(mapIndex + 1) % MAP_ORDER.length], bots: botTarget,
});

// ===== Боты =====
const BOT_NAMES = ['Бот Гром', 'Бот Сокол', 'Бот Барс', 'Бот Шторм', 'Бот Кобра', 'Бот Волк', 'Бот Ястреб', 'Бот Тень'];
function syncBots() {
  const bots = Object.values(players).filter((p) => p.bot);
  while (bots.length < botTarget) {
    const used = new Set(bots.map((b) => b.name));
    const name = BOT_NAMES.find((n) => !used.has(n)) || 'Бот ' + bots.length;
    const id = 'bot-' + Math.random().toString(36).slice(2, 8);
    const weapon = ['pistol', 'smg', 'shotgun', 'rifle'][Math.floor(Math.random() * 4)];
    const b = players[id] = {
      id, bot: true, name, color: '#7a7a7a', x: 0, y: 0, angle: 0, dx: 0, dy: 0, inGame: match.phase === 'play', alive: false,
      kills: 0, deaths: 0, hp: 0, loadout: { weapon, gear: Math.random() < 0.5 ? ['helmet'] : [] },
      ai: { goal: null, stuckT: 0, lastX: 0, lastY: 0, think: 0, strafe: 1, reaction: 0 },
    };
    if (b.inGame) { if (MODE === 'team') pickTeam(b); spawn(b); }
    bots.push(b);
  }
  while (bots.length > botTarget) delete players[bots.pop().id];
}
function botThink(b, now, dt) {
  const ai = b.ai;
  if (!b.alive) return;
  // ищем ближайшего видимого врага
  let target = null, best = 750;
  for (const p of Object.values(players)) {
    if (p === b || !p.inGame || !p.alive || sameTeam(p, b)) continue;
    const d = Math.hypot(p.x - b.x, p.y - b.y);
    if (d < best && lineOfSight(b.x, b.y, p.x, p.y)) { best = d; target = p; }
  }
  if (target) {
    if (!ai.seen) { ai.seen = true; ai.reaction = 0.35 + Math.random() * 0.3; } // боту нужно время среагировать
    ai.reaction -= dt;
    const ang = Math.atan2(target.y - b.y, target.x - b.x);
    b.angle = ang + (Math.random() * 2 - 1) * 0.12;          // не идеальный прицел
    b.fire = ai.reaction <= 0;
    if (Math.random() < 0.02) ai.strafe *= -1;
    const want = best > 320 ? 1 : best < 180 ? -1 : 0;     // держит дистанцию и бегает вбок
    b.dx = Math.cos(ang) * want + Math.cos(ang + Math.PI / 2) * ai.strafe * 0.8;
    b.dy = Math.sin(ang) * want + Math.sin(ang + Math.PI / 2) * ai.strafe * 0.8;
  } else {
    ai.seen = false; b.fire = false;
    // идём к цели: ящик с оружием, если рядом, иначе случайная точка
    if (!ai.goal || Math.hypot(ai.goal.x - b.x, ai.goal.y - b.y) < 40) {
      const box = boxes.find((x) => x.readyAt <= now && Math.hypot(x.x - b.x, x.y - b.y) < 500);
      ai.goal = box ? { x: box.x, y: box.y } : freeSpot(RADIUS);
    }
    const ang = Math.atan2(ai.goal.y - b.y, ai.goal.x - b.x);
    b.dx = Math.cos(ang); b.dy = Math.sin(ang);
    b.angle = ang;
  }
  const len = Math.hypot(b.dx, b.dy); if (len > 1) { b.dx /= len; b.dy /= len; }
  // застрял в стене — выбираем другую цель
  ai.think += dt;
  if (ai.think > 1) {
    if (Math.hypot(b.x - ai.lastX, b.y - ai.lastY) < 30) { ai.goal = freeSpot(RADIUS); ai.strafe *= -1; }
    ai.lastX = b.x; ai.lastY = b.y; ai.think = 0;
  }
}

// ===== Автоприцел игроков =====
// Враг считается видимым, если он в конусе обзора (90°) вокруг направления взгляда, ближе VIEW_DIST
// и между нами нет стены — те же правила, что у тумана войны на клиенте.
// Дальность автоприцела примерно равна тому, что видно на экране, а не всей дальности тумана войны.
const AIM_DIST = 560, HALF_FOV = Math.PI / 4, KEEP_FOV = HALF_FOV + 0.2, AIM_REACTION = 0.2;
const wrapA = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
// Враг виден целиком: свободны и линия «центр — центр», и линии к обоим его плечам.
// Так автоприцел не цепляется за того, кто только краем выглядывает из-за угла стены.
function clearlyVisible(p, q) {
  if (!lineOfSight(p.x, p.y, q.x, q.y)) return false;
  const a = Math.atan2(q.y - p.y, q.x - p.x) + Math.PI / 2, o = RADIUS * 0.8;
  const ox = Math.cos(a) * o, oy = Math.sin(a) * o;
  return lineOfSight(p.x, p.y, q.x + ox, q.y + oy) && lineOfSight(p.x, p.y, q.x - ox, q.y - oy);
}
function aimable(p, q, halfFov) {
  if (!q || q === p || !q.inGame || !q.alive || sameTeam(p, q)) return false;
  const d = Math.hypot(q.x - p.x, q.y - p.y);
  if (d > AIM_DIST) return false;
  if (Math.abs(wrapA(Math.atan2(q.y - p.y, q.x - p.x) - p.view)) > halfFov) return false;
  return clearlyVisible(p, q);
}
const ASSIST_FOV = 0.22;       // ±12°: доводка в схеме «шутер» берёт только врага рядом с перекрестием
function autoAim(p, dt) {
  if (p.view === undefined) p.view = p.angle;
  if (p.assist) {
    let target = null, best = Infinity;
    if (p.manualFire) {
      for (const q of Object.values(players)) {
        if (!aimable(p, q, ASSIST_FOV)) continue;
        const da = Math.abs(wrapA(Math.atan2(q.y - p.y, q.x - p.x) - p.view));
        if (da < best) { best = da; target = q; }
      }
    }
    p.angle = target ? Math.atan2(target.y - p.y, target.x - p.x) : p.view;
    p.fire = !!p.manualFire;
    p.aimTarget = null;
    return;
  }
  // 1) держим текущую цель, пока она видна и игрок смотрит в её сторону — пробегающий рядом не перехватит прицел
  let target = p.aimTarget && aimable(p, players[p.aimTarget], KEEP_FOV) ? players[p.aimTarget] : null;
  // 2) новая цель — та, что ближе всего к направлению взгляда (а не просто ближайшая)
  if (!target) {
    let bestScore = Infinity;
    for (const q of Object.values(players)) {
      if (!aimable(p, q, HALF_FOV)) continue;
      const da = Math.abs(wrapA(Math.atan2(q.y - p.y, q.x - p.x) - p.view));
      const score = da * 400 + Math.hypot(q.x - p.x, q.y - p.y) * 0.3;
      if (score < bestScore) { bestScore = score; target = q; }
    }
  }
  if (target) {
    if (p.aimTarget !== target.id) { p.aimTarget = target.id; p.aimDelay = AIM_REACTION; } // короткая реакция, как у человека
    p.aimDelay -= dt;
    p.angle = Math.atan2(target.y - p.y, target.x - p.x);
    p.fire = p.aimDelay <= 0;
  } else {
    p.aimTarget = null;
    p.angle = p.view;
    p.fire = !!p.manualFire;
  }
}

const COLORS = ['#c0392b', '#2980b9', '#27ae60', '#8e44ad', '#d35400', '#16a085', '#7f8c8d', '#b7950b'];

function maxHp(p) { return p.loadout.gear.includes('medkit') ? 130 : C.BASE_HP; }
// Точка появления в своей зоне: у карт со схемой — Т/КТ-спавн, у остальных — левая/правая треть карты
function teamSpot(team) {
  const z = MAP.spawns ? MAP.spawns[team] : (team === 't' ? [60, 60, MAP.w * 0.3, MAP.h - 120] : [MAP.w * 0.7, 60, MAP.w * 0.3 - 60, MAP.h - 120]);
  for (let i = 0; i < 200; i++) {
    const x = z[0] + Math.random() * z[2], y = z[1] + Math.random() * z[3];
    if (!hitsAnyWall(x, y, RADIUS + 4)) return { x, y };
  }
  return freeSpot(RADIUS);
}
function spawn(p) {
  const enemies = Object.values(players).filter((q) => q !== p && q.inGame && q.alive && !sameTeam(p, q));
  Object.assign(p, MODE === 'team' && p.team ? teamSpot(p.team) : freeSpot(RADIUS, enemies), {
    alive: true, hp: maxHp(p), shield: C.SPAWN_SHIELD, weapon: p.loadout.weapon, cooldown: 0, dx: 0, dy: 0, fire: false,
  });
}

io.on('connection', (socket) => {
  // Вход: клиент присылает свой токен (хранится в браузере) и имя
  socket.on('hello', (data = {}) => {
    let token = String(data.token || '');
    if (!/^[a-f0-9]{32}$/.test(token) || !profiles[token]) {
      token = crypto.randomBytes(16).toString('hex');
      profiles[token] = { name: 'Игрок', money: C.START_MONEY, kills: 0, deaths: 0, matches: 0, wins: 0 };
    }
    const pr = profiles[token];
    const name = String(data.name || pr.name).trim().slice(0, 16) || 'Игрок';
    pr.name = name; saveProfiles();
    players[socket.id] = {
      id: socket.id, token, name, color: COLORS[Math.floor(Math.random() * COLORS.length)], team: null,
      x: 0, y: 0, angle: 0, dx: 0, dy: 0, inGame: false, alive: false, played: false,
      kills: 0, deaths: 0, hp: 0, loadout: { weapon: 'pistol', gear: [] },
    };
    players[socket.id].ownColor = players[socket.id].color;
    socket.emit('welcome', { id: socket.id, token, profile: publicProfile(pr), loadout: players[socket.id].loadout, match: matchInfo() });
    console.log(`+ ${name} (${Object.keys(players).length} онлайн)`);
  });

  // Покупка/возврат в меню (только пока не в бою). Повторное нажатие — вернуть деньги.
  socket.on('buy', (item) => {
    const p = players[socket.id];
    if (!p || p.inGame) return;
    const pr = profiles[p.token];
    if (C.WEAPONS[item]) {
      const cur = p.loadout.weapon;
      const refund = C.WEAPONS[cur].price;
      const target = cur === item ? 'pistol' : item;
      const cost = C.WEAPONS[target].price;
      if (pr.money + refund < cost) return socket.emit('toast', 'Не хватает денег');
      pr.money += refund - cost; p.loadout.weapon = target;
    } else if (C.GEAR[item]) {
      const i = p.loadout.gear.indexOf(item);
      if (i >= 0) { p.loadout.gear.splice(i, 1); pr.money += C.GEAR[item].price; }
      else if (pr.money >= C.GEAR[item].price) { pr.money -= C.GEAR[item].price; p.loadout.gear.push(item); }
      else return socket.emit('toast', 'Не хватает денег');
    } else return;
    saveProfiles();
    socket.emit('profile', publicProfile(pr));
    socket.emit('loadout', p.loadout);
  });

  // Выбор карты в меню. Если в бою сейчас никого из людей нет — новый матч начинается сразу на этой карте,
  // иначе она станет следующей.
  socket.on('map', (id) => {
    if (!MAPS[id] || !MAP_ORDER.includes(id)) return;
    const humansInGame = Object.values(players).some((q) => !q.bot && q.inGame);
    chosenMap = id;
    if (!humansInGame && match.phase === 'play') startMatch();
    else io.emit('match', matchInfo());
  });

  socket.on('mode', (m) => {
    if (m !== 'dm' && m !== 'team') return;
    const humansInGame = Object.values(players).some((q) => !q.bot && q.inGame);
    chosenMode = m;
    if (!humansInGame && match.phase === 'play') startMatch();
    else io.emit('match', matchInfo());
  });

  socket.on('bots', (n) => {
    botTarget = Math.max(0, Math.min(8, Math.round(Number(n) || 0)));
    syncBots();
    io.emit('match', matchInfo());
  });

  socket.on('play', () => {
    const p = players[socket.id];
    if (!p || p.inGame || match.phase !== 'play') return;
    p.inGame = true; p.played = true;
    if (MODE === 'team') pickTeam(p);
    spawn(p);
  });

  // Ввод: направление бега (dx, dy), прицела (ax, ay) и «огонь»
  socket.on('input', (inp) => {
    const p = players[socket.id];
    if (!p || !inp) return;
    let dx = Number(inp.dx) || 0, dy = Number(inp.dy) || 0;
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    p.dx = dx; p.dy = dy;
    const ax = Number(inp.ax) || 0, ay = Number(inp.ay) || 0;
    const aiming = Math.hypot(ax, ay) > 0.05;
    // view — куда смотрит игрок (правый джойстик, мышь или направление бега).
    // Само оружие поворачивает автоприцел в тике сервера.
    if (aiming) p.view = Math.atan2(ay, ax);
    else if (len > 0.05) p.view = Math.atan2(dy, dx);
    p.manualFire = !!inp.fire && aiming;
    p.fire = p.manualFire;
    p.assist = !!inp.assist;   // схема «шутер»: только доводка прицела при стрельбе, без автоогня
  });

  socket.on('disconnect', () => {
    const p = players[socket.id];
    if (p) console.log(`- ${p.name}`);
    delete players[socket.id];
  });
});

function kill(victim, shooter, weaponKey) {
  victim.alive = false; victim.deaths++; victim.respawnAt = Date.now() + C.RESPAWN_SECONDS * 1000;
  if (!victim.bot) profiles[victim.token].deaths++;
  events.push({ t: 'death', x: Math.round(victim.x), y: Math.round(victim.y) });
  if (shooter && shooter !== victim) {
    shooter.kills++;
    if (MODE === 'team' && shooter.team) teamScore[shooter.team]++;
    if (!shooter.bot) {
      const pr = profiles[shooter.token];
      pr.kills++; pr.money += C.REWARD.kill;
      io.to(shooter.id).emit('profile', publicProfile(pr));
      events.push({ t: 'kill', p: shooter.id });
    }
  }
  feed.push({ t: Date.now(), text: `${shooter ? shooter.name : '?'} [${C.WEAPONS[weaponKey].name}] ${victim.name}` });
  saveProfiles();
}

let last = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min((now - last) / 1000, 0.2);
  last = now;

  if (match.phase === 'play' && now >= match.endsAt) endMatch();
  else if (match.phase === 'results' && now >= match.endsAt) startMatch();

  for (const p of Object.values(players)) {
    if (!p.inGame) continue;
    if (!p.alive) { if (match.phase === 'play' && now >= p.respawnAt) spawn(p); continue; }
    if (p.bot) botThink(p, now, dt);
    else autoAim(p, dt);
    const W = C.WEAPONS[p.weapon];
    const speed = C.BASE_SPEED * W.speedMul * (p.loadout.gear.includes('boots') ? 1.2 : 1);
    const nx = p.x + p.dx * speed * dt;
    if (!hitsAnyWall(nx, p.y, RADIUS)) p.x = nx;
    const ny = p.y + p.dy * speed * dt;
    if (!hitsAnyWall(p.x, ny, RADIUS)) p.y = ny;
    p.shield = Math.max(0, p.shield - dt);
    p.cooldown = Math.max(0, p.cooldown - dt);

    coins = coins.map((c) => {
      if (Math.hypot(c.x - p.x, c.y - p.y) < RADIUS + COIN_R) {
        if (!p.bot) {
          profiles[p.token].money += C.REWARD.coin;
          io.to(p.id).emit('profile', publicProfile(profiles[p.token]));
          events.push({ t: 'coin', p: p.id });
        }
        return newCoin();
      }
      return c;
    });
    for (const b of boxes) {
      if (b.readyAt <= now && Math.hypot(b.x - p.x, b.y - p.y) < RADIUS + 20) {
        p.weapon = b.weapon; p.cooldown = 0.3;
        if (!p.bot) io.to(p.id).emit('toast', `Подобрано: ${C.WEAPONS[b.weapon].name}`);
        events.push({ t: 'pickup', x: Math.round(b.x), y: Math.round(b.y), p: p.id });
        Object.assign(b, newBox(), { readyAt: now + C.LOOT.respawn * 1000 }); // новый ящик появится позже
      }
    }

    if (p.fire && p.cooldown === 0 && match.phase === 'play') {
      p.cooldown = W.delay;
      const spread = W.spread * (p.loadout.gear.includes('stabilizer') ? 0.5 : 1);
      const bx = p.x + Math.cos(p.angle) * (RADIUS + 14), by = p.y + Math.sin(p.angle) * (RADIUS + 14);
      events.push({ t: 'shot', w: p.weapon, x: Math.round(p.x), y: Math.round(p.y) });
      if (!pointInWall(bx, by)) {
        for (let i = 0; i < W.pellets; i++) {
          const a = p.angle + (Math.random() * 2 - 1) * spread;
          bullets.push({ x: bx, y: by, vx: Math.cos(a) * W.speed, vy: Math.sin(a) * W.speed, life: W.life, owner: p.id, dmg: W.dmg, w: p.weapon });
        }
      }
    }
  }

  // пули летят мелкими шагами, чтобы не проскакивать сквозь стены и игроков
  const STEPS = 5;
  bullets = bullets.filter((b) => {
    for (let i = 0; i < STEPS; i++) {
      b.x += b.vx * dt / STEPS; b.y += b.vy * dt / STEPS;
      if (pointInWall(b.x, b.y)) { if (Math.random() < 0.3) events.push({ t: 'ric', x: Math.round(b.x), y: Math.round(b.y) }); return false; }
      for (const p of Object.values(players)) {
        if (!p.inGame || !p.alive || p.id === b.owner || p.shield > 0) continue;
        if (sameTeam(p, players[b.owner])) continue;   // по своим не попадаем: пуля пролетает дальше
        if (Math.hypot(p.x - b.x, p.y - b.y) < RADIUS) {
          p.hp -= b.dmg * (p.loadout.gear.includes('helmet') ? 0.75 : 1);
          p.hitAt = now;
          events.push({ t: 'hit', x: Math.round(p.x), y: Math.round(p.y), p: p.id });
          if (p.hp <= 0) kill(p, players[b.owner], b.w);
          return false;
        }
      }
    }
    b.life -= dt;
    return b.life > 0;
  });
  feed = feed.filter((f) => now - f.t < 5000).slice(-5);

  const inGame = Object.values(players).filter((p) => p.inGame);
  io.emit('state', {
    t: now,
    endsAt: match.endsAt, phase: match.phase,
    players: inGame.map((p) => ({
      id: p.id, name: p.name, x: Math.round(p.x), y: Math.round(p.y), a: +p.angle.toFixed(2), color: p.color,
      hp: Math.max(0, Math.round(p.hp)), mhp: maxHp(p), alive: p.alive, sh: p.shield > 0, w: p.weapon,
      k: p.kills, d: p.deaths, bot: !!p.bot, hit: p.hitAt && now - p.hitAt < 150, rs: p.alive ? 0 : Math.max(0, p.respawnAt - now),
      g: p.loadout.gear, tm: teamOf(p) || '',
    })),
    teams: MODE === 'team' ? teamScore : null,
    bullets: bullets.map((b) => ({ x: Math.round(b.x), y: Math.round(b.y), a: +Math.atan2(b.vy, b.vx).toFixed(2) })),
    coins: coins.map((c) => ({ id: c.id, x: Math.round(c.x), y: Math.round(c.y) })),
    boxes: boxes.filter((b) => b.readyAt <= now).map((b) => ({ id: b.id, x: Math.round(b.x), y: Math.round(b.y), w: b.weapon })),
    feed: feed.map((f) => f.text),
    online: Object.values(players).filter((p) => !p.bot).length,
    events,
  });
  events = [];
}, TICK);

startMatch();
syncBots();
server.listen(PORT, () => console.log(`Игра запущена: http://localhost:${PORT}`));
