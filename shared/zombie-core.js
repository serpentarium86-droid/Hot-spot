/**
 * «Зомби-оборона» — одиночный режим без сервера (работает прямо в приложении).
 * Герой держит баррикаду внизу улицы, зомби идут волнами сверху. Оружие стреляет само
 * по ближайшему к баррикаде зомби и не переключается, пока цель жива. Между волнами — выбор улучшения.
 * Протокол тот же, что у сетевого ядра (hello/buy/play/input → welcome/profile/loadout/match/state),
 * поэтому клиент рисует зомби теми же персонажами, пулями и эффектами.
 */
(function (root) {
  'use strict';

  // Карта: ночная улица. Баррикада — только логика (пули через неё летят), рисуется ящиками.
  const W = 560, H = 1500, BAR_Y = 1150, BAR_H = 36, HERO_Y0 = BAR_Y + BAR_H + 34, HERO_Y1 = H - 60;
  function makeMap() {
    const walls = [
      { x: -12, y: -12, w: W + 24, h: 12, type: 'wall' }, { x: -12, y: H, w: W + 24, h: 12, type: 'wall' },
      { x: -40, y: 0, w: 40, h: H, type: 'house' }, { x: W, y: 0, w: 40, h: H, type: 'house' },
      // брошенные машины и мусорные баки на улице — зомби их обходят
      { x: 110, y: 300, w: 80, h: 150, type: 'car' }, { x: 360, y: 560, w: 80, h: 150, type: 'car' },
      { x: 150, y: 820, w: 80, h: 150, type: 'car' }, { x: 400, y: 200, w: 60, h: 60, type: 'crate' },
      { x: 100, y: 680, w: 60, h: 60, type: 'crate' }, { x: 330, y: 980, w: 60, h: 60, type: 'crate' },
    ];
    // баррикада: ряд ящиков поперёк улицы (флаг bar — не мешает пулям и герою)
    for (let x = 0; x < W; x += 70) walls.push({ x, y: BAR_Y, w: 64, h: BAR_H, type: 'crate', bar: true });
    return {
      name: 'Ночная улица', desc: 'Баррикада поперёк улицы. Держись, сколько сможешь.', w: W, h: H, wallColor: '#4d4a50',
      preset: 'zstreet',
      floors: [
        { x: 0, y: 0, w: W, h: H, type: 'asphalt', stripes: true },
        { x: 0, y: 0, w: 60, h: H, type: 'concrete' }, { x: W - 60, y: 0, w: 60, h: H, type: 'concrete' },
        { x: 0, y: BAR_Y + BAR_H, w: W, h: H - BAR_Y - BAR_H, type: 'concrete' },
      ],
      walls,
    };
  }

  // Виды зомби (свои, оригинальные)
  const KINDS = {
    walker: { name: 'Бродяга', hp: 70, speed: 50, dmg: 10, r: 18, s: 1, color: '#6f8a5a', coins: 2, from: 1 },
    runner: { name: 'Бегун', hp: 40, speed: 105, dmg: 6, r: 16, s: 0.9, color: '#9b6b48', coins: 3, from: 3 },
    brute: { name: 'Громила', hp: 380, speed: 28, dmg: 30, r: 26, s: 1.45, color: '#5d4c6e', coins: 10, from: 5 },
    boss: { name: 'Мясник', hp: 1900, speed: 24, dmg: 70, r: 34, s: 2.1, color: '#7a2f2f', coins: 60, from: 99 },
  };

  // Улучшения между волнами
  const UPGRADES = {
    dmg: { title: 'Урон +25%', icon: '💥', max: 10 },
    rate: { title: 'Скорострельность +20%', icon: '⚡', max: 8 },
    multi: { title: '+1 пуля веером', icon: '🔱', max: 4 },
    pierce: { title: 'Пробитие +1 зомби', icon: '🗡', max: 4 },
    crit: { title: 'Крит 15%: урон ×2.5', icon: '🎯', max: 4 },
    splash: { title: 'Разрывные пули', icon: '🔥', max: 3 },
    mag: { title: 'Магазин +50%, быстрая перезарядка', icon: '🔋', max: 3 },
    fix: { title: 'Починить баррикаду (+50%)', icon: '🔨', max: 99 },
    wall: { title: 'Баррикада прочнее (+30%)', icon: '🧱', max: 5 },
    hp: { title: 'Здоровье +30 и лечение', icon: '❤', max: 5 },
  };

  function createZombieGame(opts) {
    const io = opts.io, C = opts.config, profiles = opts.profiles;
    const saveProfiles = opts.saveProfiles || (() => {});
    const newToken = () => Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
    const MAP = makeMap();
    const SOLID = MAP.walls.filter((w) => !w.bar);
    const TICK = 1000 / 20, RADIUS = 18;
    const rand = (a, b) => a + Math.random() * (b - a);
    const publicProfile = (pr) => ({ name: pr.name, money: pr.money, kills: pr.kills, deaths: pr.deaths, matches: pr.matches, wins: pr.wins, zbest: pr.zbest || 0 });
    const hitRect = (x, y, r, w) => { const cx = Math.max(w.x, Math.min(x, w.x + w.w)), cy = Math.max(w.y, Math.min(y, w.y + w.h)); return (x - cx) ** 2 + (y - cy) ** 2 < r * r; };
    const blocked = (x, y, r) => SOLID.some((w) => hitRect(x, y, r, w));
    const inWall = (x, y) => SOLID.some((w) => x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h);

    const players = {};          // люди (обычно один)
    let zombies = [], bullets = [], events = [], feed = [];
    let zid = 0;
    // состояние забега
    const run = { phase: 'idle', wave: 0, toSpawn: 0, spawnT: 0, spawnEvery: 1, bar: 0, barMax: 0, choices: [], readyAt: 0, kills: 0, coins: 0, startedAt: 0, ups: {}, hero: null };

    const matchInfo = () => ({
      phase: 'play', endsAt: Date.now() + 3600e3, now: Date.now(), results: null,
      mode: 'Зомби-оборона', modeId: 'zombie', nextMode: 'zombie', sites: null, winRounds: 0,
      teams: { t: 0, ct: 0 }, winTeam: null, map: 'zstreet', nextMap: 'zstreet', bots: 0,
      zmap: MAP,
    });

    // ===== Улучшения =====
    const lvl = (k) => run.ups[k] || 0;
    const weaponOf = (p) => {
      const base = C.WEAPONS[p.weapon];
      return {
        dmg: base.dmg * (1 + 0.25 * lvl('dmg')) * 1.15,
        delay: base.delay / (1 + 0.2 * lvl('rate')),
        pellets: base.pellets + lvl('multi'),
        spread: Math.max(base.spread, lvl('multi') ? 0.09 + 0.03 * lvl('multi') : 0) * (base.pellets > 1 ? 1 : 0.6),
        speed: base.speed * 1.3, life: 1.6,
        mag: Math.round(base.mag * (1 + 0.5 * lvl('mag'))),
        reload: base.reload * Math.pow(0.8, lvl('mag')),
      };
    };
    function rollChoices() {
      const pool = Object.keys(UPGRADES).filter((k) => lvl(k) < UPGRADES[k].max && !(k === 'fix' && run.bar >= run.barMax * 0.9));
      const out = [];
      while (out.length < 3 && pool.length) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      return out.map((k) => ({ id: k, title: UPGRADES[k].title, icon: UPGRADES[k].icon, lvl: lvl(k) }));
    }
    function applyUpgrade(p, k) {
      run.ups[k] = lvl(k) + 1;
      if (k === 'fix') run.bar = Math.min(run.barMax, run.bar + run.barMax * 0.5);
      if (k === 'wall') { run.barMax = Math.round(run.barMax * 1.3); run.bar = Math.min(run.barMax, run.bar + run.barMax * 0.3); }
      if (k === 'hp') { p.mhp += 30; p.hp = p.mhp; }
      if (k === 'mag') { const w = weaponOf(p); p.ammo = w.mag; p.reloadT = 0; }
    }

    // ===== Забег =====
    function startRun(p) {
      Object.assign(run, { phase: 'ready', wave: 0, bar: 1500, barMax: 1500, choices: [], kills: 0, coins: 0, startedAt: Date.now(), ups: {}, hero: p.id });
      zombies = []; bullets = []; feed = [];
      p.weapon = p.loadout.weapon;
      p.mhp = C.BASE_HP + (p.loadout.gear.includes('medkit') ? 30 : 0);
      Object.assign(p, { x: W / 2, y: HERO_Y0 + 60, angle: -Math.PI / 2, view: -Math.PI / 2, hp: p.mhp, alive: true, inGame: true, played: true, kills: 0, deaths: 0, cooldown: 0, dx: 0, dy: 0, target: null, lostT: 0, reloadT: 0 });
      p.ammo = weaponOf(p).mag;
      nextWave(1.2);
    }
    function nextWave(delay) {
      run.wave++;
      const w = run.wave;
      run.toSpawn = w % 5 === 0 ? 6 + w * 3 : 8 + w * 4;
      run.spawnEvery = Math.max(0.25, 1.0 - w * 0.06);
      run.spawnT = 0;
      run.phase = 'ready'; run.readyAt = Date.now() + delay * 1000;
      events.push({ t: 'zwave', n: w, boss: w % 5 === 0 });
    }
    function pickKind() {
      const w = run.wave, r = Math.random();
      if (w >= KINDS.brute.from && r < Math.min(0.12, 0.03 + w * 0.006)) return 'brute';
      if (w >= KINDS.runner.from && r < Math.min(0.45, 0.12 + w * 0.025)) return 'runner';
      return 'walker';
    }
    function spawnZombie(kind) {
      const K = KINDS[kind], k = 1 + 0.14 * (run.wave - 1);
      let x = rand(80, W - 80), y = rand(30, 70) + K.r;
      for (let i = 0; i < 10 && blocked(x, y + 80, K.r); i++) x = rand(80, W - 80);
      zombies.push({
        id: 'z' + (++zid), kind, x, y, hp: K.hp * k, mhp: K.hp * k, speed: K.speed * rand(0.85, 1.15) * (1 + Math.min(0.5, run.wave * 0.02)),
        dmg: K.dmg * (1 + 0.06 * (run.wave - 1)), r: K.r, s: K.s, color: K.color, alive: true, deadAt: 0, angle: Math.PI / 2,
        wob: Math.random() * 6, hitAt: 0, atk: 0, side: Math.random() < 0.5 ? -1 : 1,
      });
    }
    function gameOver(p) {
      run.phase = 'over';
      p.alive = false; p.deaths++;
      const pr = profiles[p.token];
      pr.deaths++; pr.matches++;
      if (run.wave > (pr.zbest || 0)) pr.zbest = run.wave;
      saveProfiles();
      io.to(p.id).emit('profile', publicProfile(pr));
      events.push({ t: 'zover', n: run.wave });
    }
    function killZombie(z, p) {
      z.alive = false; z.deadAt = Date.now();
      events.push({ t: 'death', x: Math.round(z.x), y: Math.round(z.y) });
      if (!p) return;
      p.kills++; run.kills++;
      const K = KINDS[z.kind];
      run.coins += K.coins;
      const pr = profiles[p.token];
      pr.kills++; pr.money += K.coins;
      io.to(p.id).emit('profile', publicProfile(pr));
      events.push({ t: 'kill', p: p.id });
      if (z.kind === 'boss' || z.kind === 'brute') feed.push({ t: Date.now(), text: `${p.name} уничтожил: ${K.name}` });
      saveProfiles();
    }
    function damageZombie(z, dmg, p, x, y) {
      if (!z.alive) return;
      z.hp -= dmg; z.hitAt = Date.now();
      events.push({ t: 'hit', x: Math.round(x ?? z.x), y: Math.round(y ?? z.y), p: z.id });
      if (z.hp <= 0) killZombie(z, p);
    }

    // ===== Подключение =====
    io.on('connection', (socket) => {
      socket.on('hello', (data = {}) => {
        let token = String(data.token || '');
        if (!/^[a-f0-9]{32}$/.test(token) || !profiles[token]) {
          token = newToken();
          profiles[token] = { name: 'Игрок', money: C.START_MONEY, kills: 0, deaths: 0, matches: 0, wins: 0, zbest: 0 };
        }
        const pr = profiles[token];
        pr.name = String(data.name || pr.name).trim().slice(0, 16) || 'Игрок'; saveProfiles();
        const old = players[socket.id];
        players[socket.id] = old || { id: socket.id, token, name: pr.name, color: '#d9a441', inGame: false, alive: false, loadout: { weapon: 'pistol', gear: [] }, weapon: 'pistol', x: W / 2, y: HERO_Y0 + 60, angle: -Math.PI / 2, kills: 0, deaths: 0, hp: 0, mhp: 100 };
        players[socket.id].name = pr.name;
        socket.emit('welcome', { id: socket.id, token, profile: publicProfile(pr), loadout: players[socket.id].loadout, match: matchInfo() });
      });
      socket.on('buy', (item) => {
        const p = players[socket.id];
        if (!p || p.inGame) return;
        const pr = profiles[p.token];
        if (C.WEAPONS[item]) {
          const cur = p.loadout.weapon, refund = C.WEAPONS[cur].price, target = cur === item ? 'pistol' : item, cost = C.WEAPONS[target].price;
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
      socket.on('play', () => { const p = players[socket.id]; if (p && (!p.inGame || run.phase === 'over')) startRun(p); });
      // выход в меню: забег заканчивается, купленное снаряжение «сгорает» (как после матча)
      socket.on('zleave', () => {
        const p = players[socket.id];
        if (!p) return;
        if (run.phase !== 'over' && p.inGame) gameOver(p);
        p.inGame = false; run.phase = 'idle'; zombies = []; bullets = [];
        p.loadout = { weapon: 'pistol', gear: [] };
        socket.emit('loadout', p.loadout);
      });
      socket.on('zpick', (i) => {
        const p = players[socket.id];
        if (!p || run.phase !== 'choose') return;
        const c = run.choices[Number(i)];
        if (!c) return;
        applyUpgrade(p, c.id);
        run.choices = [];
        events.push({ t: 'zup', id: c.id });
        nextWave(2.5);
      });
      socket.on('input', (inp) => {
        const p = players[socket.id];
        if (!p || !inp) return;
        let dx = Number(inp.dx) || 0, dy = Number(inp.dy) || 0;
        const len = Math.hypot(dx, dy);
        if (len > 1) { dx /= len; dy /= len; }
        p.dx = dx; p.dy = dy;
        if (inp.reload && p.alive && !(p.reloadT > 0) && p.ammo < weaponOf(p).mag) { p.reloadT = weaponOf(p).reload; events.push({ t: 'reload', p: p.id, x: Math.round(p.x), y: Math.round(p.y) }); }
      });
      socket.on('disconnect', () => { delete players[socket.id]; });
      // настройки сетевых режимов здесь не нужны
      for (const ev of ['map', 'genMap', 'mode', 'bots']) socket.on(ev, () => socket.emit('match', matchInfo()));
    });

    // ===== Прицел героя: ближайший к баррикаде зомби; цель не меняется, пока жива =====
    function heroAim(p, dt) {
      let t = p.target && zombies.find((z) => z.id === p.target && z.alive);
      const sees = (z) => z.y > p.y - 1050 && !SOLID.some((w) => segRect(p.x, p.y, z.x, z.y, w));
      if (t && !sees(t)) { p.lostT += dt; if (p.lostT > 1) t = null; } else p.lostT = 0;
      if (!t) {
        let best = null, bs = -Infinity;
        for (const z of zombies) {
          if (!z.alive || !sees(z)) continue;
          const score = z.y + (z.kind === 'boss' ? 300 : 0) - Math.abs(z.x - p.x) * 0.3;
          if (score > bs) { bs = score; best = z; }
        }
        t = best; p.target = t ? t.id : null; p.lostT = 0;
      }
      if (t) {
        // упреждение: куда зомби дойдёт, пока летит пуля
        const w = weaponOf(p), d = Math.hypot(t.x - p.x, t.y - p.y) / w.speed;
        const want = Math.atan2(t.y + t.speed * d * 0.8 - p.y, t.x - p.x);
        let da = want - p.angle; while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2;
        p.angle += Math.max(-9 * dt, Math.min(9 * dt, da));
        p.fire = Math.abs(da) < 0.25;
      } else { p.fire = false; p.angle += (-Math.PI / 2 - p.angle) * Math.min(1, dt * 3); }
      p.view = p.angle;
    }
    function segRect(x1, y1, x2, y2, w) {
      const dx = x2 - x1, dy = y2 - y1;
      let t0 = 0, t1 = 1;
      for (const [pp, q] of [[-dx, x1 - w.x], [dx, w.x + w.w - x1], [-dy, y1 - w.y], [dy, w.y + w.h - y1]]) {
        if (pp === 0) { if (q < 0) return false; continue; }
        const r = q / pp;
        if (pp < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
      }
      return t0 <= t1;
    }

    // ===== Тик =====
    let last = Date.now();
    const loop = setInterval(() => {
      const now = Date.now();
      const dt = Math.min((now - last) / 1000, 0.2);
      last = now;
      const p = players[run.hero];
      const live = p && p.inGame && run.phase !== 'idle';

      if (live && run.phase === 'ready' && now >= run.readyAt) run.phase = 'fight';
      if (live && run.phase === 'fight') {
        // появление зомби
        if (run.toSpawn > 0) {
          run.spawnT -= dt;
          const alive = zombies.filter((z) => z.alive).length;
          if (run.spawnT <= 0 && alive < 34) {
            run.spawnT = run.spawnEvery * rand(0.6, 1.4);
            const bossNow = run.wave % 5 === 0 && run.toSpawn === 1;
            spawnZombie(bossNow ? 'boss' : pickKind());
            if (Math.random() < Math.min(0.5, run.wave * 0.04) && run.toSpawn > 2) { spawnZombie(pickKind()); run.toSpawn--; }
            run.toSpawn--;
          }
        } else if (!zombies.some((z) => z.alive)) {
          // волна отбита: награда и выбор улучшения
          const bonus = 10 + run.wave * 4;
          run.coins += bonus;
          const pr = profiles[p.token]; pr.money += bonus; saveProfiles();
          io.to(p.id).emit('profile', publicProfile(pr));
          run.phase = 'choose'; run.choices = rollChoices();
          events.push({ t: 'zclear', n: run.wave, bonus });
        }
      }

      // зомби
      for (const z of zombies) {
        if (!z.alive) continue;
        z.wob += dt;
        const barUp = run.bar > 0;
        let tx = z.x + Math.sin(z.wob * 0.7 + z.side) * 30, ty = z.y + 100;
        if (!barUp && p && p.alive) { tx = p.x; ty = p.y; }
        else if (z.y > BAR_Y - 200 && p) tx = z.x + (p.x - z.x) * 0.3;   // у баррикады тянутся к герою
        let dx = tx - z.x, dy = ty - z.y; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
        // расталкиваются, чтобы не слипаться в одну точку
        for (const o of zombies) {
          if (o === z || !o.alive) continue;
          const ox = z.x - o.x, oy = z.y - o.y, od = Math.hypot(ox, oy), min = z.r + o.r;
          if (od > 0 && od < min) { dx += ox / od * 0.8; dy += oy / od * 0.5; }
        }
        const sp = z.speed * (z.atk > 0 ? 0.2 : 1);
        if (z.stuckSide > 0) { z.stuckSide -= dt; dx = z.side; dy = 0.35; }
        // застрял (долго не продвигается вниз) — уходит к середине улицы
        if (z.y > (z.bestY ?? -1e9) + 4) { z.bestY = z.y; z.stallT = 0; } else if (!(barUp && z.y + z.r >= BAR_Y - 4)) z.stallT = (z.stallT || 0) + dt;
        if (z.stallT > 2) { z.side = z.x < W / 2 ? 1 : -1; z.stuckSide = 1.2; z.stallT = 0; }
        let nx = z.x + dx * sp * dt, ny = z.y + dy * sp * dt;
        if (barUp && ny + z.r > BAR_Y) ny = BAR_Y - z.r;               // упёрся в баррикаду
        nx = Math.max(z.r + 4, Math.min(W - z.r - 4, nx));
        if (blocked(nx, ny, z.r)) {
          // обход препятствия сбоку
          if (!blocked(nx, z.y, z.r)) ny = z.y;                       // скользим вдоль препятствия
          else if (!blocked(z.x, ny, z.r)) nx = z.x;
          else {
            const sx = z.x + z.side * sp * dt;
            if (!blocked(sx, z.y, z.r) && sx > z.r + 4 && sx < W - z.r - 4) { nx = sx; ny = z.y; } else { z.side *= -1; nx = z.x; ny = z.y; }
          }
          z.stuckSide = 0.6;
        }
        z.x = nx; z.y = ny;
        z.angle = Math.atan2(dy, dx);
        // атака: баррикада или герой
        z.atk = Math.max(0, z.atk - dt);
        if (barUp && z.y + z.r >= BAR_Y - 2) {
          run.bar = Math.max(0, run.bar - z.dmg * dt);
          z.angle = Math.PI / 2;
          if (Math.random() < dt * 1.5) events.push({ t: 'zbar', x: Math.round(z.x), y: BAR_Y });
          if (run.bar <= 0) events.push({ t: 'zbreak' });
        } else if (p && p.alive && Math.hypot(p.x - z.x, p.y - z.y) < z.r + RADIUS + 8) {
          p.hp -= z.dmg * dt * (p.loadout.gear.includes('helmet') ? 0.75 : 1);
          p.hitAt = now;
          if (Math.random() < dt * 2) events.push({ t: 'hit', x: Math.round(p.x), y: Math.round(p.y), p: p.id });
          if (p.hp <= 0 && run.phase !== 'over') gameOver(p);
        }
        if (z.y > H) z.y = H - 30;
      }
      zombies = zombies.filter((z) => z.alive || now - z.deadAt < 2500);

      // герой
      if (live && p.alive && run.phase !== 'over') {
        const W0 = C.WEAPONS[p.weapon], w = weaponOf(p);
        const speed = C.BASE_SPEED * 1.1 * (p.loadout.gear.includes('boots') ? 1.2 : 1);
        p.x = Math.max(RADIUS + 6, Math.min(W - RADIUS - 6, p.x + p.dx * speed * dt));
        p.y = Math.max(HERO_Y0, Math.min(HERO_Y1, p.y + p.dy * speed * dt));
        heroAim(p, dt);
        p.cooldown = Math.max(0, p.cooldown - dt);
        if (p.reloadT > 0) { p.reloadT -= dt; if (p.reloadT <= 0) { p.ammo = w.mag; p.reloadT = 0; } }
        if (p.fire && p.cooldown === 0 && p.ammo > 0 && !(p.reloadT > 0) && run.phase === 'fight') {
          p.cooldown = w.delay; p.ammo--;
          if (p.ammo === 0) { p.reloadT = w.reload; events.push({ t: 'reload', p: p.id, x: Math.round(p.x), y: Math.round(p.y) }); }
          const spread = w.spread * (p.loadout.gear.includes('stabilizer') ? 0.5 : 1);
          const bx = p.x + Math.cos(p.angle) * (RADIUS + 14), by = p.y + Math.sin(p.angle) * (RADIUS + 14);
          events.push({ t: 'shot', w: p.weapon, x: Math.round(p.x), y: Math.round(p.y) });
          for (let i = 0; i < w.pellets; i++) {
            const a = w.pellets > 1 && lvl('multi') ? p.angle + (i - (w.pellets - 1) / 2) * spread * 2 / Math.max(1, w.pellets - 1) + (Math.random() * 2 - 1) * spread * 0.2 : p.angle + (Math.random() * 2 - 1) * spread;
            const crit = Math.random() < 0.15 * lvl('crit');
            bullets.push({ x: bx, y: by, vx: Math.cos(a) * w.speed, vy: Math.sin(a) * w.speed, life: w.life, dmg: w.dmg * (crit ? 2.5 : 1), pierce: lvl('pierce'), hit: [], w: p.weapon, crit });
          }
          void W0;
        }
      }

      // пули
      const STEPS = 5;
      bullets = bullets.filter((b) => {
        for (let i = 0; i < STEPS; i++) {
          b.x += b.vx * dt / STEPS; b.y += b.vy * dt / STEPS;
          if (inWall(b.x, b.y) || b.y < -80 || b.x < 0 || b.x > W) { if (Math.random() < 0.3) events.push({ t: 'ric', x: Math.round(b.x), y: Math.round(b.y) }); return false; }
          for (const z of zombies) {
            if (!z.alive || b.hit.includes(z.id)) continue;
            if (Math.hypot(z.x - b.x, z.y - b.y) < z.r + 4) {
              damageZombie(z, b.dmg, p, b.x, b.y);
              if (lvl('splash')) {
                const R = 50 + 20 * lvl('splash');
                events.push({ t: 'zboom', x: Math.round(b.x), y: Math.round(b.y), r: R });
                for (const o of zombies) if (o !== z && o.alive && Math.hypot(o.x - b.x, o.y - b.y) < R) damageZombie(o, b.dmg * 0.35 * lvl('splash'), p);
              }
              b.hit.push(z.id);
              if (b.hit.length > b.pierce) return false;
            }
          }
        }
        b.life -= dt;
        return b.life > 0;
      });
      feed = feed.filter((f) => now - f.t < 5000).slice(-4);

      const hero = p && p.inGame ? p : null;
      const left = run.toSpawn + zombies.filter((z) => z.alive).length;
      io.emit('state', {
        t: now, endsAt: now + 3600e3, phase: 'play',
        players: [
          ...(hero ? [{
            id: hero.id, name: hero.name, x: Math.round(hero.x), y: Math.round(hero.y), a: +hero.angle.toFixed(2), v: +hero.angle.toFixed(2), color: hero.color,
            hp: Math.max(0, Math.round(hero.hp)), mhp: hero.mhp, alive: hero.alive, sh: false, w: hero.weapon, k: hero.kills, d: hero.deaths, bot: false,
            hit: hero.hitAt && now - hero.hitAt < 150, rs: hero.alive ? 0 : -1, g: hero.loadout.gear, tm: 'h',
            am: hero.ammo ?? 0, rv: 999, rl: hero.reloadT > 0 ? +(1 - hero.reloadT / weaponOf(hero).reload).toFixed(2) : 0,
          }] : []),
          ...zombies.map((z) => ({
            id: z.id, name: '', x: Math.round(z.x), y: Math.round(z.y), a: +z.angle.toFixed(2), v: +z.angle.toFixed(2), color: z.color,
            hp: Math.max(0, Math.round(z.hp)), mhp: Math.round(z.mhp), alive: z.alive, sh: false, w: '', k: 0, d: 0, bot: true,
            hit: now - z.hitAt < 120, rs: -1, g: [], tm: 'z', zk: z.kind, s: z.s, am: 0, rv: 0, rl: 0,
          })),
        ],
        teams: null, bomb: null, round: null,
        bullets: bullets.map((b) => ({ x: Math.round(b.x), y: Math.round(b.y), a: +Math.atan2(b.vy, b.vx).toFixed(2) })),
        coins: [], boxes: [], feed: feed.map((f) => f.text), online: 1, events,
        zw: { wave: run.wave, phase: run.phase, left, bar: Math.round(run.bar), barMax: run.barMax, kills: run.kills, coins: run.coins,
          choices: run.choices, readyIn: run.phase === 'ready' ? Math.max(0, run.readyAt - now) : 0, barY: BAR_Y, best: hero ? (profiles[hero.token].zbest || 0) : 0,
          ups: run.ups },
      });
      events = [];
    }, TICK);

    return { players, run, get zombies() { return zombies; }, stop() { clearInterval(loop); } };
  }

  const api = { createZombieGame, ZOMBIE_KINDS: KINDS, ZOMBIE_UPGRADES: UPGRADES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(this);
