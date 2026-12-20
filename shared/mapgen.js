// Генератор случайных карт — общий для сервера и браузера.
// Карта задаётся строкой «gen:<тема>:<число>», например gen:moon:48213. По этой строке сервер и каждый
// браузер строят ОДНУ И ТУ ЖЕ карту (одинаковый генератор случайных чисел), поэтому по сети карта не передаётся.
// Темы: jungle (джунгли), desert (пустыня), arctic (Арктика), moon (Луна), mars (Марс), building (многоэтажное здание).
(function (root) {
  const THEMES = {
    jungle: { label: 'Джунгли', names: ['Зелёный ад', 'Затерянный храм', 'Лиана', 'Дождевой лес', 'Изумрудная долина'], wallColor: '#6f7a5a', base: 'grass', patch: 'mud' },
    desert: { label: 'Пустыня', names: ['Барханы', 'Мираж', 'Сухое русло', 'Караван', 'Красный каньон'], wallColor: '#c9a46e', base: 'sand', patch: 'darksand' },
    arctic: { label: 'Арктика', names: ['Полярная станция', 'Ледяной разлом', 'Северное сияние', 'Торосы', 'Белая тишина'], wallColor: '#dfe7ef', base: 'snow', patch: 'ice' },
    moon: { label: 'Луна', names: ['База «Тихо-7»', 'Море Спокойствия', 'Кратер Коперник', 'Тёмная сторона', 'Лунный посёлок'], wallColor: '#9a9ca3', base: 'regolith', patch: 'metal' },
    mars: { label: 'Марс', names: ['Долина Маринер', 'Колония «Арес»', 'Олимп', 'Ржавая равнина', 'Станция «Фобос»'], wallColor: '#a65c3c', base: 'marsdust', patch: 'regolith' },
    building: { label: 'Здание', names: ['Бизнес-центр', 'Небоскрёб «Шпиль»', 'Заброшенный офис', 'Отель «Высота»', 'Башня связи'], wallColor: '#d8d4cc', base: 'office', patch: 'carpet' },
  };
  const THEME_IDS = Object.keys(THEMES);

  // Детерминированный генератор случайных чисел (mulberry32)
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const GAP = 80;     // минимальный проход между препятствиями: шире бойца (36 px) с запасом — карта всегда проходима
  const T = 24;       // толщина стен
  const NAV = 40;     // шаг сетки навигации ботов на сервере (точки телепортов ставим в центры клеток)
  const snap = (v) => Math.floor(v / NAV) * NAV + NAV / 2;

  const border = (w, h) => [
    { x: 0, y: 0, w, h: 40, type: 'wall' }, { x: 0, y: h - 40, w, h: 40, type: 'wall' },
    { x: 0, y: 0, w: 40, h, type: 'wall' }, { x: w - 40, y: 0, w: 40, h, type: 'wall' },
  ];
  const gapBetween = (a, b) => Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w), a.y - (b.y + b.h), b.y - (a.y + a.h));
  const overlaps = (a, r) => a.x < r[0] + r[2] && a.x + a.w > r[0] && a.y < r[1] + r[3] && a.y + a.h > r[1];

  function parse(id) {
    const m = /^gen:([a-z]+):(\d+)$/.exec(String(id || ''));
    if (!m || !THEMES[m[1]]) return null;
    return { theme: m[1], seed: Number(m[2]) };
  }

  // ---------- Открытые карты: джунгли, пустыня, Арктика, Луна, Марс ----------
  function outdoor(theme, R) {
    const th = THEMES[theme];
    const w = 2000 + Math.floor(R() * 5) * 100, h = 1400 + Math.floor(R() * 4) * 100;
    const walls = border(w, h);
    const spawns = { t: [70, h / 2 - 220, 300, 440], ct: [w - 370, h / 2 - 220, 300, 440] };
    const sites = { A: [Math.round(w * 0.5), 90, 400, 330], B: [Math.round(w * 0.5), h - 420, 400, 330] };
    const keepClear = [spawns.t, spawns.ct];
    const placed = [];
    // можно ли поставить препятствие: не ближе GAP к другим и к краю, не на спавнах
    const fits = (o) => {
      if (o.x < 40 + GAP || o.y < 40 + GAP || o.x + o.w > w - 40 - GAP || o.y + o.h > h - 40 - GAP) return false;
      if (keepClear.some((r) => overlaps(o, r))) return false;
      return placed.every((p) => gapBetween(o, p) >= GAP);
    };
    const tryPlace = (make, n, tries = n * 30) => {
      for (let i = 0, k = 0; i < n && k < tries; k++) {
        const o = make();
        if (!fits(o)) continue;
        placed.push(o); walls.push(o); i++;
      }
    };
    const rect = (type, wMin, wMax, hMin, hMax, extra) => () => {
      const ow = Math.round(wMin + R() * (wMax - wMin)), oh = Math.round(hMin + R() * (hMax - hMin));
      return Object.assign({ x: Math.round(60 + R() * (w - 120 - ow)), y: Math.round(60 + R() * (h - 120 - oh)), w: ow, h: oh, type }, extra ? extra() : {});
    };
    // длинные стены-укрытия (руины, торосы, ограды) — горизонтальные и вертикальные
    const wallSeg = (type) => () => (R() < 0.5 ? rect(type, 220, 520, T, T)() : rect(type, T, T, 220, 460)());

    const floors = [{ x: 0, y: 0, w, h, type: th.base }];
    const patches = 5 + Math.floor(R() * 5);
    for (let i = 0; i < patches; i++) {
      const pw = 200 + R() * 500, ph = 160 + R() * 400;
      floors.push({ x: Math.round(R() * (w - pw)), y: Math.round(R() * (h - ph)), w: Math.round(pw), h: Math.round(ph), type: th.patch });
    }
    const colors = ['#e8e8e8', '#c8553d', '#3d6fc8', '#d8a23a', '#5a7a4a'];
    switch (theme) {
      case 'jungle':
        tryPlace(wallSeg('ruin'), 7);                                    // каменные руины храма
        tryPlace(rect('tree', 60, 90, 60, 90), 34);                      // толстые стволы с кронами
        tryPlace(rect('rock', 60, 120, 50, 100), 10);
        tryPlace(rect('crate', 60, 80, 60, 80), 6);
        break;
      case 'desert':
        tryPlace(rect('house', 200, 320, 160, 260), 5);                  // глинобитные дома
        tryPlace(wallSeg('wall'), 6);
        tryPlace(rect('palm', 40, 50, 40, 50), 10);
        tryPlace(rect('rock', 70, 160, 60, 130), 14);
        break;
      case 'arctic':
        tryPlace(rect('container', 220, 280, 90, 100, () => ({ color: R() < 0.5 ? '#c8553d' : '#e8e8e8' })), 4); // модули станции
        tryPlace(wallSeg('iceblock'), 8);                                // ледяные торосы
        tryPlace(rect('iceblock', 70, 140, 70, 140), 14);
        tryPlace(rect('rock', 70, 130, 60, 110), 8);
        break;
      case 'moon':
        tryPlace(rect('module', 240, 320, 110, 130), 4);                 // жилые модули базы
        tryPlace(rect('rock', 80, 180, 70, 150), 22);                    // валуны у кратеров
        tryPlace(rect('crate', 60, 80, 60, 80), 8);
        tryPlace(rect('antenna', 60, 70, 60, 70), 2);
        break;
      case 'mars':
        tryPlace(rect('module', 240, 320, 110, 130), 3);
        tryPlace(rect('car', 150, 170, 80, 90, () => ({ color: '#e6e1d6' })), 3);   // марсоходы
        tryPlace(rect('rock', 80, 200, 70, 160), 24);
        tryPlace(wallSeg('ruin'), 4);                                    // скальные гряды
        break;
    }
    // небольшие укрытия на точках закладки
    for (const r of Object.values(sites)) {
      for (let i = 0, k = 0; i < 3 && k < 60; k++) {
        const s = 60 + Math.round(R() * 20);
        const o = { x: Math.round(r[0] + 40 + R() * (r[2] - 80 - s)), y: Math.round(r[1] + 40 + R() * (r[3] - 80 - s)), w: s, h: s, type: theme === 'arctic' ? 'iceblock' : theme === 'jungle' ? 'rock' : 'crate' };
        if (!fits(o)) continue;
        placed.push(o); walls.push(o); i++;
      }
    }
    void colors;
    return { w, h, walls, floors, spawns, sites, portals: [], indoor: false };
  }

  // ---------- Многоэтажное здание: этажи стоят рядом, между ними — лестницы (переход по площадке) ----------
  function building(R) {
    const n = R() < 0.5 ? 2 : 3;
    const fw = n === 2 ? 1100 : 900, fh = n === 2 ? 1400 : 1300, gap = 160;
    const w = 40 + n * fw + (n - 1) * gap + 40, h = 40 + fh + 40;
    const walls = border(w, h);
    const floors = [{ x: 0, y: 0, w, h, type: 'office' }];
    const portals = [];
    const fx = (i) => 40 + i * (fw + gap);
    // промежутки между этажами — сплошные (это «шахта», туда не пройти)
    for (let i = 0; i < n - 1; i++) walls.push({ x: fx(i) + fw, y: 40, w: gap, h: fh, type: 'void' });

    for (let i = 0; i < n; i++) {
      const X = fx(i), Y = 40;
      if (R() < 0.6) floors.push({ x: X, y: Y, w: fw, h: fh, type: 'carpet' });
      const doors = [];       // проёмы: {x,y,horizontal} — новые стены не ставим поперёк них
      const near = (v, axis, lo, hi) => doors.some((d) => d.axis === axis && Math.abs(d.v - v) < 90 && d.lo <= hi && d.hi >= lo);
      const rooms = [];
      // разбиение на комнаты (BSP): каждая перегородка получает дверь
      const split = (x, y, rw, rh, depth) => {
        const canV = rw > 520, canH = rh > 520;
        if (depth > 4 || (!canV && !canH) || (depth > 1 && R() < 0.15)) { rooms.push([x, y, rw, rh]); return; }
        const vertical = canV && (!canH || (rw > rh ? R() < 0.75 : R() < 0.3));
        for (let tries = 0; tries < 12; tries++) {
          if (vertical) {
            const sx = Math.round(x + 240 + R() * (rw - 480));
            if (near(sx, 'x', y, y + rh)) continue;      // не перекрываем дверь в соседней стене
            const dy = Math.round(y + 50 + R() * (rh - 200));
            if (dy > y) walls.push({ x: sx - T / 2, y, w: T, h: dy - y, type: 'wall' });
            if (dy + 110 < y + rh) walls.push({ x: sx - T / 2, y: dy + 110, w: T, h: y + rh - dy - 110, type: 'wall' });
            doors.push({ axis: 'y', v: dy + 55, lo: sx - 20, hi: sx + 20 });
            split(x, y, sx - x - T / 2, rh, depth + 1); split(sx + T / 2, y, x + rw - sx - T / 2, rh, depth + 1);
            return;
          } else {
            const sy = Math.round(y + 240 + R() * (rh - 480));
            if (near(sy, 'y', x, x + rw)) continue;
            const dx = Math.round(x + 50 + R() * (rw - 200));
            if (dx > x) walls.push({ x, y: sy - T / 2, w: dx - x, h: T, type: 'wall' });
            if (dx + 110 < x + rw) walls.push({ x: dx + 110, y: sy - T / 2, w: x + rw - dx - 110, h: T, type: 'wall' });
            doors.push({ axis: 'x', v: dx + 55, lo: sy - 20, hi: sy + 20 });
            split(x, y, rw, sy - y - T / 2, depth + 1); split(x, sy + T / 2, rw, y + rh - sy - T / 2, depth + 1);
            return;
          }
        }
        rooms.push([x, y, rw, rh]);
      };
      split(X, Y, fw, fh, 0);
      // мебель: столы, шкафы и колонны — не ближе GAP к стенам, чтобы не перекрыть проходы
      const local = walls.filter((o) => o.x < X + fw && o.x + o.w > X);
      for (const r of rooms) {
        const k = Math.floor((r[2] * r[3]) / 90000);
        for (let j = 0, t = 0; j < k && t < 40; t++) {
          const vert = R() < 0.5, type = R() < 0.7 ? 'desk' : 'cabinet';
          const ow = type === 'desk' ? (vert ? 60 : 130) : (vert ? 40 : 90), oh = type === 'desk' ? (vert ? 130 : 60) : (vert ? 90 : 40);
          const o = { x: Math.round(r[0] + R() * (r[2] - ow)), y: Math.round(r[1] + R() * (r[3] - oh)), w: ow, h: oh, type };
          if (local.some((p) => gapBetween(o, p) < GAP) || o.x < r[0] + GAP || o.y < r[1] + GAP || o.x + ow > r[0] + r[2] - GAP || o.y + oh > r[1] + r[3] - GAP) continue;
          local.push(o); walls.push(o); j++;
        }
      }
    }
    // лестницы: площадка у правого края этажа i ведёт к левому краю этажа i+1 и обратно
    const free = (x, y) => !walls.some((o) => x > o.x - 40 && x < o.x + o.w + 40 && y > o.y - 40 && y < o.y + o.h + 40);
    const findSpot = (x0, x1, R2) => {
      for (let t = 0; t < 400; t++) {
        const x = snap(x0 + R2() * (x1 - x0)), y = snap(120 + R2() * (fh - 160));
        if (free(x, y) && free(x + 50, y) && free(x - 50, y)) return { x, y };
      }
      return { x: snap((x0 + x1) / 2), y: snap(h / 2) };
    };
    for (let i = 0; i < n - 1; i++) {
      const a = findSpot(fx(i) + fw - 260, fx(i) + fw - 90, R);
      const b = findSpot(fx(i + 1) + 90, fx(i + 1) + 260, R);
      // выход — на клетку рядом с площадкой, чтобы не прыгать туда-обратно
      portals.push({ x: a.x, y: a.y, tx: b.x + NAV, ty: b.y, label: `Этаж ${i + 2} ↑` });
      portals.push({ x: b.x, y: b.y, tx: a.x - NAV, ty: a.y, label: `Этаж ${i + 1} ↓` });
    }
    const spawns = { t: [fx(0) + 40, 80, 260, fh - 120], ct: [fx(n - 1) + fw - 300, 80, 260, fh - 120] };
    const sites = { A: [fx(0) + fw - 520, 60, 440, 420], B: [fx(n - 1) + 80, fh - 460, 440, 420] };
    if (n === 3) { sites.A = [fx(1) + 60, 60, fw - 120, 420]; sites.B = [fx(1) + 60, fh - 460, fw - 120, 420]; }
    return { w, h, walls, floors, spawns, sites, portals, indoor: true, floorsCount: n };
  }

  // Проверка проходимости (заливка по сетке с учётом лестниц). Если какая-то комната оказалась отрезана,
  // прорубаем дверь в ближайшей перегородке — и так, пока вся карта не станет связной.
  function repair(m) {
    const N = 20, R0 = 19, cols = Math.ceil(m.w / N), rows = Math.ceil(m.h / N);
    for (let pass = 0; pass < 30; pass++) {
      const hit = (x, y) => m.walls.some((o) => { const cx = Math.max(o.x, Math.min(x, o.x + o.w)), cy = Math.max(o.y, Math.min(y, o.y + o.h)); return (x - cx) ** 2 + (y - cy) ** 2 < R0 * R0; });
      const free = new Uint8Array(cols * rows);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) free[r * cols + c] = hit(c * N + 10, r * N + 10) ? 0 : 1;
      const portal = new Map();
      for (const p of m.portals) portal.set(Math.floor(p.y / N) * cols + Math.floor(p.x / N), Math.floor(p.ty / N) * cols + Math.floor(p.tx / N));
      const z = m.spawns.t;
      let start = -1;
      for (let y = z[1]; y < z[1] + z[3] && start < 0; y += N) for (let x = z[0]; x < z[0] + z[2] && start < 0; x += N) { const k = Math.floor(y / N) * cols + Math.floor(x / N); if (free[k]) start = k; }
      if (start < 0) return;
      const seen = new Uint8Array(cols * rows), q = [start]; seen[start] = 1;
      for (let qi = 0; qi < q.length; qi++) {
        const i = q[qi], r = Math.floor(i / cols), c = i % cols;
        const nb = [];
        if (c + 1 < cols) nb.push(i + 1); if (c > 0) nb.push(i - 1); if (r + 1 < rows) nb.push(i + cols); if (r > 0) nb.push(i - cols);
        if (portal.has(i)) nb.push(portal.get(i));
        for (const j of nb) if (free[j] && !seen[j]) { seen[j] = 1; q.push(j); }
      }
      // первая отрезанная клетка
      let lost = -1;
      for (let i = 0; i < free.length; i++) if (free[i] && !seen[i]) { lost = i; break; }
      if (lost < 0) return;
      const lx = (lost % cols) * N + 10, ly = Math.floor(lost / cols) * N + 10;
      // заливка отрезанной области, ищем перегородку, за которой — достижимая часть
      const region = [lost], inR = new Uint8Array(cols * rows); inR[lost] = 1;
      for (let qi = 0; qi < region.length; qi++) {
        const i = region[qi], r = Math.floor(i / cols), c = i % cols;
        for (const j of [c + 1 < cols ? i + 1 : -1, c > 0 ? i - 1 : -1, r + 1 < rows ? i + cols : -1, r > 0 ? i - cols : -1]) if (j >= 0 && free[j] && !inR[j]) { inR[j] = 1; region.push(j); }
      }
      let best = null, bestD = Infinity;
      for (const i of region) {
        const x = (i % cols) * N + 10, y = Math.floor(i / cols) * N + 10;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          // смотрим сквозь стену на 2–4 клетки: есть ли там достижимое место
          for (let k = 2; k <= 4; k++) {
            const tx = x + dx * k * N, ty = y + dy * k * N, ti = Math.floor(ty / N) * cols + Math.floor(tx / N);
            if (tx < 0 || ty < 0 || tx >= m.w || ty >= m.h || !seen[ti]) continue;
            const d = Math.hypot(x - lx, y - ly) * 0 + k;
            if (d < bestD) { bestD = d; best = { x, y, dx, dy }; }
            break;
          }
        }
      }
      if (!best) return;
      // режем все внутренние стены на линии между точками: проём 120 px
      const cx = best.x + best.dx * 40, cy = best.y + best.dy * 40;
      const next = [];
      for (const o of m.walls) {
        const isInner = o.type === 'wall' && !(o.x === 0 || o.y === 0 || o.x + o.w === m.w || o.y + o.h === m.h);
        const onLine = best.dx ? (cy >= o.y - 60 && cy <= o.y + o.h + 60 && o.x < Math.max(best.x, best.x + best.dx * 80) && o.x + o.w > Math.min(best.x, best.x + best.dx * 80))
                               : (cx >= o.x - 60 && cx <= o.x + o.w + 60 && o.y < Math.max(best.y, best.y + best.dy * 80) && o.y + o.h > Math.min(best.y, best.y + best.dy * 80));
        if (!(isInner || o.type === 'desk' || o.type === 'cabinet') || !onLine) { next.push(o); continue; }
        if (o.type !== 'wall') continue;                       // мебель на пути просто убираем
        if (o.w >= o.h) { // горизонтальная стена: вырезаем по x
          if (cx - 60 > o.x) next.push(Object.assign({}, o, { w: cx - 60 - o.x }));
          if (cx + 60 < o.x + o.w) next.push(Object.assign({}, o, { x: cx + 60, w: o.x + o.w - cx - 60 }));
        } else {
          if (cy - 60 > o.y) next.push(Object.assign({}, o, { h: cy - 60 - o.y }));
          if (cy + 60 < o.y + o.h) next.push(Object.assign({}, o, { y: cy + 60, h: o.y + o.h - cy - 60 }));
        }
      }
      if (next.length === m.walls.length) return;              // нечего резать — выходим
      m.walls = next;
    }
  }

  // Кэш: одна строка — одна карта, генерируем один раз
  const cache = {};
  function generateMap(id) {
    if (cache[id]) return cache[id];
    const p = parse(id);
    if (!p) return null;
    const R = rng(p.seed * 2654435761 + p.theme.length * 97);
    const th = THEMES[p.theme];
    const body = p.theme === 'building' ? building(R) : outdoor(p.theme, R);
    repair(body);
    const name = th.names[Math.floor(R() * th.names.length)];
    const desc = p.theme === 'building' ? `Случайная карта · ${th.label}: ${body.floorsCount} этажа, лестницы, бой от первого лица`
      : `Случайная карта · ${th.label}`;
    const map = Object.assign({ name: `${name}`, desc, theme: p.theme, themeLabel: th.label, preset: 'gen_' + p.theme, wallColor: th.wallColor, generated: true }, body);
    // точки появления для «все против всех» не нужны (берутся свободные места), но спавны команд — по краям
    return (cache[id] = map);
  }
  function randomMapId(theme, seed) {
    const t = THEMES[theme] ? theme : THEME_IDS[Math.floor(Math.random() * THEME_IDS.length)];
    return `gen:${t}:${seed ?? Math.floor(Math.random() * 1e6)}`;
  }

  const api = { generateMap, randomMapId, MAP_THEMES: THEMES, THEME_IDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(this);
