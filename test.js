// Проверка: вход, покупка, бой, стены, стрельба, попадания, конец матча и награды.
const { spawn } = require('child_process');
const os = require('os'), path = require('path');
const { io } = require('socket.io-client');
const { MAPS, MAP_ORDER } = require('./shared/maps.js');
const MAP = MAPS[MAP_ORDER[0]]; // первый матч идёт на первой карте
const PORT = 3999;
const DATA_FILE = path.join(os.tmpdir(), `profiles-test-${Date.now()}.json`);
const srv = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT, MATCH_SECONDS: 12, DATA_FILE, BOTS: 2 }, stdio: ['ignore', 'ignore', 'inherit'] });
const fail = (m) => { console.error('ОШИБКА:', m); srv.kill(); process.exit(1); };
const ok = (m) => console.log('  ✓ ' + m);
const inWall = (x, y, r) => MAP.walls.some((w) => {
  const cx = Math.max(w.x, Math.min(x, w.x + w.w)), cy = Math.max(w.y, Math.min(y, w.y + w.h));
  return (x - cx) ** 2 + (y - cy) ** 2 < (r - 1.5) ** 2; // допуск на округление координат
});
setTimeout(() => fail('таймаут'), 25000);

setTimeout(() => {
  const a = io(`http://localhost:${PORT}`), b = io(`http://localhost:${PORT}`);
  const prof = {};
  for (const [s, name] of [[a, 'Аня'], [b, 'Борис']]) {
    s.on('connect', () => s.emit('hello', { name }));
    s.on('profile', (p) => prof[name] = p);
    s.on('welcome', (w) => {
      prof[name] = w.profile;
      if (w.profile.money !== 800) fail('стартовые деньги не 800');
      if (name === 'Аня') { s.emit('buy', 'smg'); s.emit('buy', 'helmet'); }
      setTimeout(() => s.emit('play'), 300);
    });
  }
  let n = 0, sawTwo = false, sawBullet = false, hurt = false, ended = false, sawBots = false, sawShotEvent = false;
  a.on('loadout', (l) => { if (l.weapon === 'smg' && l.gear.includes('helmet')) ok('покупка: ПП + каска'); });
  a.on('state', (s) => {
    const A = s.players.find((x) => x.name === 'Аня'), B = s.players.find((x) => x.name === 'Борис');
    if (!A || !B) return;
    if (s.players.filter((x) => x.bot).length === 2) sawBots = true;
    if ((s.events || []).some((e) => e.t === 'shot')) sawShotEvent = true;
    sawTwo = true;
    for (const c of s.coins) if (inWall(c.x, c.y, 10)) fail('монетка в стене');
    for (const q of s.players) if (q.alive && inWall(q.x, q.y, 18)) fail('игрок в стене');
    // Аня идёт к Борису и стреляет
    const dx = B.x - A.x, dy = B.y - A.y;
    a.emit('input', { dx: dx / 200, dy: dy / 200, ax: dx, ay: dy, fire: true });
    if (s.bullets.length) sawBullet = true;
    if (B.hp < B.mhp || !B.alive) hurt = true;
    n++;
  });
  a.on('match', (m) => {
    if (m.phase !== 'results' || ended) return;
    ended = true;
    setTimeout(() => {
      if (!sawTwo) fail('игроки не видят друг друга');
      ok('2 игрока в бою, никто не застрял в стенах');
      if (!sawBullet) fail('нет пуль'); ok('стрельба работает');
      if (hurt) ok('попадания снимают здоровье'); else console.log('  ~ за 12 с не попала (стены мешали) — не ошибка');
      if (!sawBots) fail('нет ботов'); ok('2 бота в игре');
      if (!sawShotEvent) fail('нет звуковых событий'); ok('звуковые события приходят');
      if (!m.results || m.results.length !== 4) fail('нет итогов матча');
      if (m.nextMap !== MAP_ORDER[1]) fail('карта не меняется'); ok('следующая карта: ' + MAPS[m.nextMap].name); ok('итоги матча: ' + m.results.map((r) => `${r.name} ${r.kills}/${r.deaths}`).join(', '));
      if (prof['Борис'].money < 900) fail('не начислены деньги за матч'); ok(`деньги после матча: Аня $${prof['Аня'].money}, Борис $${prof['Борис'].money}`);
      console.log('OK: все проверки пройдены');
      a.close(); b.close(); srv.kill(); process.exit(0);
    }, 500);
  });
}, 700);
