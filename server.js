// Сервер игры «Склад»: deathmatch на 5 минут, оружие, ящики, магазин, профили.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { MAPS, MAP_ORDER } = require('./shared/maps.js');
const { generateMap, randomMapId } = require('./shared/mapgen.js');
// карта по id: постоянная из maps.js или случайная «gen:<тема>:<число>»
const getMap = (id) => (String(id).startsWith('gen:') ? generateMap(id) : MAPS[id]);
// START_MAP=ballast — начать с конкретной карты (для проверки)
let mapIndex = Math.max(0, MAP_ORDER.indexOf(process.env.START_MAP)) - 1;
let MAP = MAPS[MAP_ORDER[0]];
let mapId = MAP_ORDER[0];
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
// фото-текстуры (CC0) лежат в исходниках клиента; в dist/ их копия не коммитится, чтобы не раздувать репозиторий
app.use('/textures', express.static(path.join(__dirname, 'client', 'public', 'textures'), { maxAge: '1d' }));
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

let chosenMap = String(process.env.START_MAP || '').startsWith('gen:') ? process.env.START_MAP : null; // карта, выбранная в меню на следующий матч
// Режим: 'dm' — все против всех, 'team' — Т против КТ. Меняется из меню (как карта).
let MODE = ['team', 'bomb'].includes(process.env.MODE) ? process.env.MODE : 'dm';
const MODES = ['dm', 'team', 'bomb'];
const isTeam = () => MODE !== 'dm';   // в «Команды» и «Бомбе» есть Т и КТ
let chosenMode = null;
const teamScore = { t: 0, ct: 0 };
const TEAM_COLORS = { t: '#c8553d', ct: '#3d6fc8' };
const teamOf = (p) => (isTeam() ? p.team : null);
const sameTeam = (a, b) => isTeam() && a && b && a.team && a.team === b.team;
// Команду даём туда, где меньше бойцов (люди и боты вместе)
function pickTeam(p) {
  const n = { t: 0, ct: 0 };
  for (const q of Object.values(players)) if (q !== p && q.inGame && q.team) n[q.team]++;
  p.team = n.t <= n.ct ? 't' : 'ct';
  p.color = TEAM_COLORS[p.team];
}
function startMatch() {
  // карты меняются по кругу каждый матч, если игрок не выбрал свою
  if (chosenMap && chosenMap.startsWith('gen:')) mapId = chosenMap;           // случайная карта — ротация не сдвигается
  else { mapIndex = chosenMap ? MAP_ORDER.indexOf(chosenMap) : (mapIndex + 1) % MAP_ORDER.length; mapId = MAP_ORDER[mapIndex]; }
  chosenMap = null;
  if (chosenMode) { MODE = chosenMode; chosenMode = null; }
  teamScore.t = 0; teamScore.ct = 0;
  MAP = getMap(mapId);
  match.phase = 'play';
  match.number++;
  match.endsAt = Date.now() + C.MATCH_SECONDS * 1000;
  match.results = null;
  buildNav();
  coins = Array.from({ length: COINS }, newCoin);
  boxes = Array.from({ length: C.LOOT.boxes }, newBox);
  bullets = []; feed = [];
  for (const p of Object.values(players)) {
    p.kills = 0; p.deaths = 0; p.inGame = !!p.bot; p.team = null;
    if (!p.bot) p.color = p.ownColor || p.color;
  }
  for (const p of Object.values(players)) if (p.bot) { if (isTeam()) pickTeam(p); else p.color = '#7a7a7a'; p.ai.goalKey = null; spawn(p); }
  round.n = 0;
  if (MODE === 'bomb') startRound();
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
  const winTeam = isTeam() ? (teamScore.t > teamScore.ct ? 't' : teamScore.ct > teamScore.t ? 'ct' : 'draw') : null;
  match.winTeam = winTeam;
  for (const p of Object.values(players)) {
    if (p.bot) { p.inGame = false; continue; }
    if (!p.played) continue;
    const pr = profiles[p.token];
    let bonus = C.REWARD.matchPlayed;
    const won = isTeam() ? (winTeam === p.team) : (winnerKills > 0 && p.kills === winnerKills);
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

const MODE_NAMES = { dm: 'Deathmatch', team: 'Команды', bomb: 'Бомба' };
const matchInfo = () => ({
  phase: match.phase, endsAt: match.endsAt, now: Date.now(), results: match.results,
  mode: MODE_NAMES[MODE],
  sites: MODE === 'bomb' ? siteRects() : null, winRounds: C.BOMB.winRounds, modeId: MODE, nextMode: chosenMode || MODE,
  teams: { ...teamScore }, winTeam: match.phase === 'results' ? match.winTeam : null,
  map: mapId, nextMap: chosenMap || MAP_ORDER[(mapIndex + 1) % MAP_ORDER.length], bots: botTarget,
});

// ===== Навигация ботов: сетка 40 px и поиск пути (BFS), чтобы боты обходили стены и доходили до точек =====
const NAV = 40;
let nav = null;
function buildNav() {
  const cols = Math.ceil(MAP.w / NAV), rows = Math.ceil(MAP.h / NAV), free = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = c * NAV + NAV / 2, y = r * NAV + NAV / 2;
    free[r * cols + c] = x > RADIUS && y > RADIUS && x < MAP.w - RADIUS && y < MAP.h - RADIUS && !hitsAnyWall(x, y, RADIUS + 2) ? 1 : 0;
  }
  // лестницы — «рёбра» графа: из клетки площадки можно попасть в клетку выхода
  const portal = new Map();
  for (const pt of MAP.portals || []) portal.set(Math.floor(pt.y / NAV) * cols + Math.floor(pt.x / NAV), Math.floor(pt.ty / NAV) * cols + Math.floor(pt.tx / NAV));
  nav = { cols, rows, free, portal };
}
function navCell(x, y) {
  const { cols, rows, free } = nav;
  const c0 = Math.max(0, Math.min(cols - 1, Math.floor(x / NAV))), r0 = Math.max(0, Math.min(rows - 1, Math.floor(y / NAV)));
  if (free[r0 * cols + c0]) return r0 * cols + c0;
  for (let d = 1; d < 6; d++) for (let dr = -d; dr <= d; dr++) for (let dc = -d; dc <= d; dc++) {
    const r = r0 + dr, c = c0 + dc;
    if (r >= 0 && c >= 0 && r < rows && c < cols && free[r * cols + c]) return r * cols + c;
  }
  return -1;
}
function navPath(sx, sy, tx, ty) {
  if (!nav) buildNav();
  const { cols, rows, free } = nav, s = navCell(sx, sy), t = navCell(tx, ty);
  if (s < 0 || t < 0) return [{ x: tx, y: ty }];
  const prev = new Int32Array(cols * rows).fill(-1); prev[s] = s;
  const q = [s];
  for (let qi = 0; qi < q.length && prev[t] < 0; qi++) {
    const i = q[qi], r = Math.floor(i / cols), c = i % cols;
    const pj = nav.portal.get(i);
    if (pj !== undefined && free[pj] && prev[pj] < 0) { prev[pj] = i; q.push(pj); }
    for (const [dr, dc] of [[0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nc < 0 || nr >= rows || nc >= cols) continue;
      const j = nr * cols + nc;
      if (!free[j] || prev[j] >= 0) continue;
      if (dr && dc && (!free[r * cols + nc] || !free[nr * cols + c])) continue; // не срезаем углы стен
      prev[j] = i; q.push(j);
    }
  }
  if (prev[t] < 0) return null;   // недостижимо
  const path = [{ x: tx, y: ty }];
  for (let i = prev[t]; i !== s; i = prev[i]) path.push({ x: (i % cols) * NAV + NAV / 2, y: Math.floor(i / cols) * NAV + NAV / 2 });
  return path.reverse();
}
const reachable = (a, b) => !!navPath(a.x, a.y, b.x, b.y);
// Широкий проход: свободны линии от центра и от обоих «плеч» — тогда бот не цепляется за угол
function wideClear(x1, y1, x2, y2) {
  const a = Math.atan2(y2 - y1, x2 - x1) + Math.PI / 2, ox = Math.cos(a) * RADIUS, oy = Math.sin(a) * RADIUS;
  return lineOfSight(x1, y1, x2, y2) && lineOfSight(x1 + ox, y1 + oy, x2 + ox, y2 + oy) && lineOfSight(x1 - ox, y1 - oy, x2 - ox, y2 - oy);
}
// Направление движения бота к цели по найденному пути (или null, если уже на месте)
function botSteer(b, goal, dt) {
  const ai = b.ai;
  ai.repath = (ai.repath || 0) - dt;
  if (!ai.path || ai.pathFor !== goal || ai.repath <= 0) {
    ai.path = navPath(b.x, b.y, goal.x, goal.y) || [{ x: goal.x, y: goal.y }];
    ai.pathFor = goal; ai.repath = 2;
  }
  const path = ai.path;
  while (path.length > 1 && Math.hypot(path[0].x - b.x, path[0].y - b.y) < 26) path.shift();
  for (let i = Math.min(4, path.length - 1); i >= 1; i--) {
    if (wideClear(b.x, b.y, path[i].x, path[i].y)) { path.splice(0, i); break; }
  }
  const w = path[0];
  if (path.length === 1 && Math.hypot(w.x - b.x, w.y - b.y) < 24) return null;
  return Math.atan2(w.y - b.y, w.x - b.x);
}

// ===== Режим «Бомба» =====
const BC = C.BOMB;
const round = { n: 0, phase: 'live', endsAt: 0, winner: null, reason: null, botSite: 'A', had: { t: 0, ct: 0 } };
const bomb = { state: 'none', carrier: null, x: 0, y: 0, site: null, explodeAt: 0, prog: 0, actor: null };
const inRect = (x, y, r) => x >= r[0] && x <= r[0] + r[2] && y >= r[1] && y <= r[1] + r[3];
// Точки закладки: у карт со схемой заданы в maps.js, у остальных — две зоны на стороне КТ
function siteRects() {
  if (MAP.sites) return MAP.sites;
  return { A: [Math.round(MAP.w * 0.6), Math.round(MAP.h * 0.08), 360, 300], B: [Math.round(MAP.w * 0.6), Math.round(MAP.h * 0.92 - 300), 360, 300] };
}
const siteAt = (x, y) => { const S = siteRects(); return inRect(x, y, S.A) ? 'A' : inRect(x, y, S.B) ? 'B' : null; };
// Случайная свободная (и достижимая со спавна) точка внутри прямоугольника
function spotIn(r, from) {
  for (let i = 0; i < 60; i++) {
    const x = r[0] + 30 + Math.random() * (r[2] - 60), y = r[1] + 30 + Math.random() * (r[3] - 60);
    if (hitsAnyWall(x, y, RADIUS + 6)) continue;
    if (from && i < 40 && !reachable(from, { x, y })) continue;
    return { x, y };
  }
  return { x: r[0] + r[2] / 2, y: r[1] + r[3] / 2 };
}
function teamCount(team, aliveOnly) {
  return Object.values(players).filter((p) => p.inGame && p.team === team && (!aliveOnly || p.alive)).length;
}
function startRound() {
  const now = Date.now();
  round.n++; round.phase = 'freeze'; round.winner = null; round.reason = null;
  round.endsAt = now + BC.freeze * 1000; match.endsAt = round.endsAt;
  round.botSite = Math.random() < 0.5 ? 'A' : 'B';
  bullets = [];
  for (const p of Object.values(players)) if (p.inGame) { spawn(p); if (p.ai) p.ai.goalKey = null; }
  round.had = { t: teamCount('t'), ct: teamCount('ct') };
  Object.assign(bomb, { state: 'none', carrier: null, site: null, explodeAt: 0, prog: 0, actor: null });
  giveBomb();
  events.push({ t: 'round', n: round.n });
}
// Бомбу получает случайный Т (чаще живой игрок)
function giveBomb() {
  const ts = Object.values(players).filter((p) => p.inGame && p.alive && p.team === 't');
  if (ts.length) {
    const humans = ts.filter((p) => !p.bot);   // бомба чаще достаётся живому игроку — так интереснее
    const pool = humans.length && Math.random() < 0.6 ? humans : ts;
    const c = pool[Math.floor(Math.random() * pool.length)];
    bomb.state = 'carried'; bomb.carrier = c.id; bomb.x = c.x; bomb.y = c.y;
  }
}
function endRound(winner, reason) {
  if (round.phase !== 'live') return;
  const now = Date.now();
  round.phase = 'post'; round.winner = winner; round.reason = reason;
  round.endsAt = now + BC.post * 1000; match.endsAt = round.endsAt;
  bomb.actor = null; bomb.prog = 0;
  teamScore[winner]++;
  for (const p of Object.values(players)) {
    if (p.bot || !p.inGame || p.team !== winner) continue;
    const pr = profiles[p.token]; pr.money += BC.roundWin;
    io.to(p.id).emit('profile', publicProfile(pr));
  }
  events.push({ t: 'roundEnd', w: winner, r: reason });
  const why = { boom: 'бомба взорвалась', defuse: 'бомба обезврежена', elim: 'противник уничтожен', time: 'время вышло' }[reason];
  feed.push({ t: now, text: `Раунд ${round.n}: победа ${winner === 't' ? 'Т' : 'КТ'} — ${why}` });
  console.log(`   раунд ${round.n}: ${winner} (${reason}) счёт Т ${teamScore.t} : ${teamScore.ct} КТ`);
  saveProfiles();
}
function bombTick(now) {
  if (round.phase === 'freeze' && now >= round.endsAt) {
    round.phase = 'live'; round.endsAt = now + BC.roundSeconds * 1000; match.endsAt = round.endsAt;
    // состав команд фиксируем в момент старта (боты и игроки могли зайти во время заморозки)
    round.had = { t: teamCount('t'), ct: teamCount('ct') };
    if (bomb.state === 'none') giveBomb();
    events.push({ t: 'go' });
  } else if (round.phase === 'live') {
    const aliveT = teamCount('t', true), aliveCT = teamCount('ct', true);
    if (bomb.state === 'planted') {
      if (now >= bomb.explodeAt) {
        bomb.state = 'exploded';
        events.push({ t: 'boom', x: Math.round(bomb.x), y: Math.round(bomb.y) });
        for (const p of Object.values(players)) {
          if (p.inGame && p.alive && Math.hypot(p.x - bomb.x, p.y - bomb.y) < BC.radius) { p.hp = 0; kill(p, null, 'bomb'); }
        }
        endRound('t', 'boom');
      } else if (round.had.ct && aliveCT === 0) endRound('t', 'elim');
    } else if (round.had.t && aliveT === 0) endRound('ct', 'elim');
    else if (round.had.ct && aliveCT === 0) endRound('t', 'elim');
    else if (now >= round.endsAt) endRound('ct', 'time');
  } else if (round.phase === 'post' && now >= round.endsAt) {
    if (teamScore.t >= BC.winRounds || teamScore.ct >= BC.winRounds) endMatch();
    else startRound();
  }
  if (bomb.state === 'carried' && players[bomb.carrier]) { bomb.x = players[bomb.carrier].x; bomb.y = players[bomb.carrier].y; }
}
// Подбор, закладка и разминирование для одного бойца (люди — по кнопке, боты — по своему решению)
function bombAct(p, dt, now) {
  if (bomb.state === 'dropped' && p.team === 't' && Math.hypot(bomb.x - p.x, bomb.y - p.y) < 34) {
    bomb.state = 'carried'; bomb.carrier = p.id;
    if (!p.bot) io.to(p.id).emit('toast', 'Ты подобрал бомбу — неси на A или B');
    events.push({ t: 'pickupBomb', p: p.id });
  }
  const mine = bomb.actor === p.id;
  if (bomb.state === 'carried' && bomb.carrier === p.id) {
    const site = siteAt(p.x, p.y);
    if (p.act && site) {
      if (!mine) { bomb.actor = p.id; bomb.prog = 0; events.push({ t: 'planting', x: Math.round(p.x), y: Math.round(p.y) }); }
      bomb.prog += dt / BC.plant;
      if (bomb.prog >= 1) {
        Object.assign(bomb, { state: 'planted', carrier: null, x: p.x, y: p.y, site, explodeAt: now + BC.timer * 1000, prog: 0, actor: null });
        match.endsAt = bomb.explodeAt;
        events.push({ t: 'plant', x: Math.round(p.x), y: Math.round(p.y), site });
        feed.push({ t: now, text: `${p.name} заложил бомбу на ${site}` });
        console.log(`   ${p.name} заложил бомбу на ${site}`);
        if (!p.bot) { const pr = profiles[p.token]; pr.money += BC.plantReward; io.to(p.id).emit('profile', publicProfile(pr)); }
      }
    } else if (mine) { bomb.actor = null; bomb.prog = 0; }
  } else if (bomb.state === 'planted' && p.team === 'ct') {
    const near = Math.hypot(bomb.x - p.x, bomb.y - p.y) < 64;
    if (p.act && near && (!bomb.actor || mine)) {
      if (!mine) { bomb.actor = p.id; bomb.prog = 0; events.push({ t: 'defusing', x: Math.round(p.x), y: Math.round(p.y) }); }
      bomb.prog += dt / BC.defuse;
      if (bomb.prog >= 1) {
        bomb.state = 'defused'; bomb.actor = null; bomb.prog = 0;
        events.push({ t: 'defuse', x: Math.round(bomb.x), y: Math.round(bomb.y) });
        feed.push({ t: now, text: `${p.name} обезвредил бомбу` });
        if (!p.bot) { const pr = profiles[p.token]; pr.money += BC.plantReward; io.to(p.id).emit('profile', publicProfile(pr)); }
        endRound('ct', 'defuse');
      }
    } else if (mine) { bomb.actor = null; bomb.prog = 0; }
  }
}
// Что делать боту в «Бомбе», когда врага не видно: куда идти и надо ли держать кнопку
function bombPlan(b) {
  const ai = b.ai, S = siteRects();
  const alive = (team) => Object.values(players).filter((q) => q.inGame && q.alive && q.team === team);
  const nearest = (team, pt) => alive(team).sort((a, c) => Math.hypot(a.x - pt.x, a.y - pt.y) - Math.hypot(c.x - pt.x, c.y - pt.y))[0];
  let key, make, act = false;
  if (round.phase !== 'live') return { goal: null, act: false };
  if (b.team === 't') {
    if (bomb.state === 'carried' && bomb.carrier === b.id) {
      if (siteAt(b.x, b.y) === round.botSite && (ai.goalKey === 'plant' || inRect(b.x, b.y, S[round.botSite]))) {
        // зашёл на точку — идём ещё чуть вглубь и закладываем
        key = 'plant'; make = () => ({ x: b.x, y: b.y }); act = true;
      } else { key = 'carry' + round.botSite; make = () => spotIn(S[round.botSite], b); }
    } else if (bomb.state === 'dropped' && nearest('t', bomb) === b) { key = 'fetch'; make = () => ({ x: bomb.x, y: bomb.y }); }
    else if (bomb.state === 'planted') { key = 'guard'; make = () => spotIn([bomb.x - 220, bomb.y - 220, 440, 440], b); }
    else { key = 'push' + round.botSite; make = () => spotIn(S[round.botSite], b); }
  } else {
    if (bomb.state === 'planted') {
      if (nearest('ct', bomb) === b) {
        key = 'defuse'; make = () => ({ x: bomb.x, y: bomb.y });
        act = Math.hypot(bomb.x - b.x, bomb.y - b.y) < 50;
      } else { key = 'retake'; make = () => spotIn([bomb.x - 200, bomb.y - 200, 400, 400], b); }
    } else {
      const cts = alive('ct').filter((q) => q.bot).map((q) => q.id).sort();
      const site = cts.indexOf(b.id) % 2 === 0 ? 'A' : 'B';
      key = 'hold' + site; make = () => spotIn(S[site], b);
    }
  }
  if (ai.goalKey !== key) { ai.goalKey = key; ai.goal = make(); ai.path = null; }
  return { goal: ai.goal, act };
}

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
    if (b.inGame) { if (isTeam()) pickTeam(b); if (MODE === 'bomb' && round.phase !== 'freeze') Object.assign(b, teamSpot(b.team), { alive: false, respawnAt: Infinity, hp: 0, shield: 0, weapon: b.loadout.weapon }); else spawn(b); }
    bots.push(b);
  }
  while (bots.length > botTarget) delete players[bots.pop().id];
}
function botThink(b, now, dt) {
  const ai = b.ai;
  if (!b.alive) return;
  b.act = false;
  // ищем ближайшего видимого врага
  let target = null, best = 750;
  for (const p of Object.values(players)) {
    if (p === b || !p.inGame || !p.alive || sameTeam(p, b)) continue;
    const d = Math.hypot(p.x - b.x, p.y - b.y);
    if (d < best && lineOfSight(b.x, b.y, p.x, p.y)) { best = d; target = p; }
  }
  const plan = MODE === 'bomb' ? bombPlan(b) : null;
  if (MODE === 'bomb' && round.phase === 'freeze') target = null;
  // защитник, который уже почти разминировал, не отвлекается на перестрелку
  const committed = plan && plan.act && bomb.actor === b.id && bomb.prog > 0.4;
  ai.wantMove = false;
  if (target && !committed) {
    if (!ai.seen) { ai.seen = true; ai.reaction = 0.35 + Math.random() * 0.3; } // боту нужно время среагировать
    ai.reaction -= dt;
    const ang = Math.atan2(target.y - b.y, target.x - b.x);
    b.angle = ang + (Math.random() * 2 - 1) * 0.12;          // не идеальный прицел
    b.fire = ai.reaction <= 0;
    if (Math.random() < 0.02) ai.strafe *= -1;
    const want = best > 320 ? 1 : best < 180 ? -1 : 0;     // держит дистанцию и бегает вбок
    b.dx = Math.cos(ang) * want + Math.cos(ang + Math.PI / 2) * ai.strafe * 0.8;
    b.dy = Math.sin(ang) * want + Math.sin(ang + Math.PI / 2) * ai.strafe * 0.8;
    ai.wantMove = true;
  } else if (plan && plan.act) {
    ai.seen = false; b.fire = false; b.act = true; b.dx = 0; b.dy = 0;
  } else {
    ai.seen = false; b.fire = false;
    let goal = plan ? plan.goal : null;
    if (!plan) {
      // идём к цели: ящик с оружием, если рядом, иначе случайная точка
      if (!ai.goal) {
        const box = boxes.find((x) => x.readyAt <= now && Math.hypot(x.x - b.x, x.y - b.y) < 500);
        ai.goal = box ? { x: box.x, y: box.y } : freeSpot(RADIUS);
      }
      goal = ai.goal;
    }
    const ang = goal ? botSteer(b, goal, dt) : null;
    if (ang === null) {
      b.dx = 0; b.dy = 0;
      if (!plan) ai.goal = null;
      else if (goal) b.angle += dt * 0.7 * ai.strafe;      // стоит на позиции и осматривается
    } else {
      b.dx = Math.cos(ang); b.dy = Math.sin(ang); b.angle = ang; ai.wantMove = true;
    }
  }
  const len = Math.hypot(b.dx, b.dy); if (len > 1) { b.dx /= len; b.dy /= len; }
  // застрял — пересчитываем путь (а в свободной игре берём другую цель)
  ai.think += dt;
  if (ai.think > 1) {
    if (ai.wantMove && Math.hypot(b.x - ai.lastX, b.y - ai.lastY) < 30) { ai.repath = 0; ai.strafe *= -1; if (!plan && !target) ai.goal = null; }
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
  // 1) Цель держим, пока она жива: на другого врага прицел не перескакивает, даже если тот ближе.
  //    Отпускаем, только если цель убита, ушла из зоны обзора (игрок сам отвернулся) или спряталась дольше LOSE_GRACE.
  let target = null;
  const cur = p.aimTarget ? players[p.aimTarget] : null;
  if (cur && cur.inGame && cur.alive && !sameTeam(p, cur) && Math.hypot(cur.x - p.x, cur.y - p.y) <= AIM_DIST + 150 &&
      Math.abs(wrapA(Math.atan2(cur.y - p.y, cur.x - p.x) - p.view)) <= KEEP_FOV) {
    if (lineOfSight(p.x, p.y, cur.x, cur.y)) { p.lostT = 0; target = cur; }
    else {
      p.lostT = (p.lostT || 0) + dt;
      if (p.lostT < LOSE_GRACE) {   // спрятался за угол — ждём, не переключаясь на других
        p.angle = p.view + clampA(wrapA(Math.atan2(cur.y - p.y, cur.x - p.x) - p.view));
        p.fire = !!p.manualFire;
        return;
      }
    }
  }
  // 2) новая цель — та, что ближе всего к направлению взгляда (а не просто ближайшая)
  if (!target) {
    p.aimTarget = null;
    let bestScore = Infinity;
    for (const q of Object.values(players)) {
      if (!aimable(p, q, HALF_FOV)) continue;
      const da = Math.abs(wrapA(Math.atan2(q.y - p.y, q.x - p.x) - p.view));
      const score = da * 400 + Math.hypot(q.x - p.x, q.y - p.y) * 0.3;
      if (score < bestScore) { bestScore = score; target = q; }
    }
  }
  if (target) {
    if (p.aimTarget !== target.id) { p.aimTarget = target.id; p.aimDelay = AIM_REACTION; p.lostT = 0; } // короткая реакция, как у человека
    p.aimDelay -= dt;
    // Автоприцел не поворачивает бойца: тело и камера смотрят туда, куда направил игрок (p.view),
    // а к цели разворачивается только корпус с оружием — в пределах зоны обзора.
    p.angle = p.view + clampA(wrapA(Math.atan2(target.y - p.y, target.x - p.x) - p.view));
    p.fire = p.aimDelay <= 0;
  } else {
    p.angle = p.view;
    p.fire = !!p.manualFire;
  }
}
const LOSE_GRACE = 1.0, TORSO_MAX = KEEP_FOV;
const clampA = (a) => Math.max(-TORSO_MAX, Math.min(TORSO_MAX, a));

const COLORS = ['#c0392b', '#2980b9', '#27ae60', '#8e44ad', '#d35400', '#16a085', '#7f8c8d', '#b7950b'];

// Патроны: полный магазин и запас (при появлении и при смене оружия)
function giveAmmo(p) { const W = C.WEAPONS[p.weapon]; p.ammo = W.mag; p.reserve = W.reserve; p.reloadT = 0; }
function startReload(p) {
  const W = C.WEAPONS[p.weapon];
  if (p.reloadT > 0 || p.ammo >= W.mag || p.reserve <= 0) return;
  p.reloadT = W.reload;
  events.push({ t: 'reload', p: p.id, x: Math.round(p.x), y: Math.round(p.y) });
}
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
  const pos = isTeam() && p.team ? teamSpot(p.team) : freeSpot(RADIUS, enemies);
  // после появления смотрим к центру карты, а не в стену
  const look = Math.atan2(MAP.h / 2 - pos.y, MAP.w / 2 - pos.x);
  Object.assign(p, pos, { view: look, angle: look, aimTarget: null,
    alive: true, hp: maxHp(p), shield: MODE === 'bomb' ? 0 : C.SPAWN_SHIELD, act: false, weapon: p.loadout.weapon, cooldown: 0, dx: 0, dy: 0, fire: false,
  });
  giveAmmo(p);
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
    if (!(MAP_ORDER.includes(id) || (String(id).startsWith('gen:') && getMap(id)))) return;
    const humansInGame = Object.values(players).some((q) => !q.bot && q.inGame);
    chosenMap = id;
    if (!humansInGame && match.phase === 'play') startMatch();
    else io.emit('match', matchInfo());
  });

  // «Случайная карта»: сервер придумывает новую карту выбранной темы (или любой) и запускает её
  socket.on('genMap', (theme) => {
    const id = randomMapId(String(theme || ''));
    const humansInGame = Object.values(players).some((q) => !q.bot && q.inGame);
    chosenMap = id;
    if (!humansInGame && match.phase === 'play') startMatch();
    else io.emit('match', matchInfo());
  });

  socket.on('mode', (m) => {
    if (!MODES.includes(m)) return;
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
    if (isTeam()) pickTeam(p);
    // в «Бомбе» посреди раунда не возрождаются: новичок ждёт следующего раунда
    if (MODE === 'bomb' && round.phase !== 'freeze') Object.assign(p, teamSpot(p.team), { alive: false, respawnAt: Infinity, hp: 0, shield: 0, weapon: p.loadout.weapon, view: 0, angle: 0 });
    else spawn(p);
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
    p.assist = !!inp.assist;
    p.act = !!inp.act;
    if (inp.reload && p.alive) startReload(p);   // кнопка R / «перезарядка»         // «Бомба»: держит кнопку закладки/разминирования   // схема «шутер»: только доводка прицела при стрельбе, без автоогня
  });

  socket.on('disconnect', () => {
    const p = players[socket.id];
    if (p) console.log(`- ${p.name}`);
    delete players[socket.id];
  });
});

function kill(victim, shooter, weaponKey) {
  victim.alive = false; victim.deaths++; victim.respawnAt = MODE === 'bomb' ? Infinity : Date.now() + C.RESPAWN_SECONDS * 1000;
  if (MODE === 'bomb') {
    if (bomb.carrier === victim.id) { bomb.state = 'dropped'; bomb.carrier = null; bomb.x = victim.x; bomb.y = victim.y; events.push({ t: 'drop' }); }
    if (bomb.actor === victim.id) { bomb.actor = null; bomb.prog = 0; }
  }
  if (!victim.bot) profiles[victim.token].deaths++;
  events.push({ t: 'death', x: Math.round(victim.x), y: Math.round(victim.y) });
  if (shooter && shooter !== victim) {
    shooter.kills++;
    if (MODE === 'team' && shooter.team) teamScore[shooter.team]++;   // в «Бомбе» счёт — это выигранные раунды
    if (!shooter.bot) {
      const pr = profiles[shooter.token];
      pr.kills++; pr.money += C.REWARD.kill;
      io.to(shooter.id).emit('profile', publicProfile(pr));
      events.push({ t: 'kill', p: shooter.id });
    }
  }
  feed.push({ t: Date.now(), text: `${shooter ? shooter.name : '💥'} [${weaponKey === 'bomb' ? 'Бомба' : C.WEAPONS[weaponKey].name}] ${victim.name}` });
  saveProfiles();
}

let last = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min((now - last) / 1000, 0.2);
  last = now;

  if (MODE === 'bomb' && match.phase === 'play') bombTick(now);
  else if (match.phase === 'play' && now >= match.endsAt) endMatch();
  else if (match.phase === 'results' && now >= match.endsAt) startMatch();

  for (const p of Object.values(players)) {
    if (!p.inGame) continue;
    if (!p.alive) { if (match.phase === 'play' && now >= p.respawnAt) spawn(p); continue; }
    if (p.bot) { botThink(p, now, dt); p.view = p.angle; }
    else autoAim(p, dt);
    // «Бомба»: заморозка в начале раунда, закладка и разминирование (боец стоит на месте)
    const frozen = MODE === 'bomb' && round.phase === 'freeze';
    if (MODE === 'bomb' && match.phase === 'play' && round.phase === 'live') bombAct(p, dt, now);
    if (frozen || (MODE === 'bomb' && bomb.actor === p.id)) { p.dx = 0; p.dy = 0; p.fire = false; }
    const W = C.WEAPONS[p.weapon];
    const speed = C.BASE_SPEED * W.speedMul * (p.loadout.gear.includes('boots') ? 1.2 : 1);
    const nx = p.x + p.dx * speed * dt;
    if (!hitsAnyWall(nx, p.y, RADIUS)) p.x = nx;
    const ny = p.y + p.dy * speed * dt;
    if (!hitsAnyWall(p.x, ny, RADIUS)) p.y = ny;
    // лестницы между этажами (случайное здание): встал на площадку — перешёл на другой этаж
    if (MAP.portals && MAP.portals.length && now >= (p.portalAt || 0)) {
      for (const pt of MAP.portals) {
        if (Math.hypot(pt.x - p.x, pt.y - p.y) < 26) {
          p.x = pt.tx; p.y = pt.ty; p.portalAt = now + 1200;
          if (p.ai) p.ai.repath = 0;
          events.push({ t: 'portal', p: p.id, x: Math.round(pt.tx), y: Math.round(pt.ty) });
          break;
        }
      }
    }
    p.shield = Math.max(0, p.shield - dt);
    p.cooldown = Math.max(0, p.cooldown - dt);
    if (p.ammo === undefined) giveAmmo(p);
    if (p.reloadT > 0) {
      p.reloadT -= dt;
      if (p.reloadT <= 0) { const n = Math.min(C.WEAPONS[p.weapon].mag - p.ammo, p.reserve); p.ammo += n; p.reserve -= n; p.reloadT = 0; }
    }
    // бот перезаряжается, когда врагов не видно и магазин наполовину пуст
    if (p.bot && !p.fire && p.ammo < C.WEAPONS[p.weapon].mag / 2) startReload(p);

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
        p.weapon = b.weapon; p.cooldown = 0.3; giveAmmo(p);
        if (!p.bot) io.to(p.id).emit('toast', `Подобрано: ${C.WEAPONS[b.weapon].name}`);
        events.push({ t: 'pickup', x: Math.round(b.x), y: Math.round(b.y), p: p.id });
        Object.assign(b, newBox(), { readyAt: now + C.LOOT.respawn * 1000 }); // новый ящик появится позже
      }
    }

    if (p.fire && p.cooldown === 0 && match.phase === 'play' && p.ammo > 0 && !(p.reloadT > 0)) {
      p.cooldown = W.delay;
      p.ammo--;
      if (p.ammo === 0) startReload(p);   // магазин пуст — перезарядка сама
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
      id: p.id, name: p.name, x: Math.round(p.x), y: Math.round(p.y), a: +p.angle.toFixed(2), v: +(p.view ?? p.angle).toFixed(2), color: p.color,
      hp: Math.max(0, Math.round(p.hp)), mhp: maxHp(p), alive: p.alive, sh: p.shield > 0, w: p.weapon,
      k: p.kills, d: p.deaths, bot: !!p.bot, hit: p.hitAt && now - p.hitAt < 150, rs: p.alive ? 0 : (p.respawnAt === Infinity ? -1 : Math.max(0, p.respawnAt - now)),
      g: p.loadout.gear, tm: teamOf(p) || '',
      am: p.ammo ?? 0, rv: p.reserve ?? 0, rl: p.reloadT > 0 ? +(1 - p.reloadT / C.WEAPONS[p.weapon].reload).toFixed(2) : 0,
    })),
    teams: isTeam() ? teamScore : null,
    bomb: MODE === 'bomb' ? { s: bomb.state, x: Math.round(bomb.x), y: Math.round(bomb.y), c: bomb.carrier, site: bomb.site, a: bomb.actor, pr: +bomb.prog.toFixed(2), ex: bomb.explodeAt } : null,
    round: MODE === 'bomb' ? { n: round.n, ph: round.phase, w: round.winner, r: round.reason, site: round.botSite } : null,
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
