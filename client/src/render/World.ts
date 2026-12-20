import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bevelBox, boxProjectUV, cylinder, GeometryBatcher, M } from '../assets/Geometry';
import { cached, mats, paint, pbr } from '../assets/Materials';
import { mulberry32 } from '../assets/Noise';
import { createWaterMaterial, patchTriplanar, patchWind } from '../shaders/patches';
import type { MapDef, Obstacle } from '../engine/types';
import { PX } from '../engine/types';
import type { QualityPreset } from '../engine/Quality';

/** Что ещё нужно игре от построенного мира. */
export interface WorldInfo {
  group: THREE.Group;
  /** Огни, которые мерцают (бочки с огнём) или горят (лампы). */
  flickerLights: { light: THREE.PointLight; base: number; phase: number }[];
  /** Источники огня: частицы + искажение воздуха. Координаты в метрах. */
  fires: THREE.Vector3[];
  /** Фонтаны: брызги и звук воды. */
  fountains: THREE.Vector3[];
  /** Станки: гул для звука. */
  machines: THREE.Vector3[];
  /** Подписи (лестницы) — рисуются в оверлейной сцене поверх всего. */
  labels: THREE.Object3D[];
}

const H = { wall: 2.2, house: 3.4, container: 2.6, machine: 1.6, crate: 1.1, fountain: 0.55 };

export function buildWorld(map: MapDef, mapId: string, q: QualityPreset): WorldInfo {
  const rnd = mulberry32([...mapId].reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
  const M_ = mats();
  const batch = new GeometryBatcher(25);
  const group = new THREE.Group();
  const info: WorldInfo = { group, flickerLights: [], fires: [], fountains: [], machines: [], labels: [] };
  const theme = map.theme ?? '';
  const WH = map.indoor ? 3.2 : H.wall;   // в здании стены до потолка
  const W = map.w * PX, D = map.h * PX;

  // ---------- Пол ----------
  const floorMat: Record<string, THREE.Material> = { sand: M_.sand, darksand: M_.darksand, stone: M_.stone, concrete: M_.concrete, tiles: M_.tiles, asphalt: M_.asphalt, metal: M_.metal,
    // покрытия случайных карт: те же текстуры, перекрашенные под тему
    grass: cached('f-grass', () => pbr('darksand', { color: '#6f9e48' })), mud: cached('f-mud', () => pbr('darksand', { color: '#8a6a48' })),
    snow: cached('f-snow', () => pbr('plaster', { color: '#f3f7ff', roughness: 0.9 })), ice: cached('f-ice', () => pbr('stone', { color: '#cfe9fa', roughness: 0.2 })),
    regolith: cached('f-regolith', () => pbr('concrete', { color: '#a9a9ad' })), marsdust: cached('f-mars', () => pbr('sand', { color: '#e0805a' })),
    office: cached('f-office', () => pbr('tiles', { color: '#dcd8d0' })), carpet: cached('f-carpet', () => pbr('fabric', { color: '#58627a' })) };
  const ground = new GeometryBatcher(25);
  map.floors.forEach((f, i) => {
    // разбиваем большой пол на плитки 10 м — чтобы работало отсечение по камере
    const x0 = f.x * PX, z0 = f.y * PX, x1 = (f.x + f.w) * PX, z1 = (f.y + f.h) * PX;
    for (let x = x0; x < x1 - 0.01; x += 10) for (let z = z0; z < z1 - 0.01; z += 10) {
      const w = Math.min(10, x1 - x), d = Math.min(10, z1 - z);
      const g = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x + w / 2, i * 0.004, z + d / 2);
      ground.add(floorMat[f.type], boxProjectUV(g));
    }
    if (f.stripes) { // разметка
      for (let x = x0 + 1; x < x1 - 2; x += 4) {
        const g = new THREE.PlaneGeometry(2, 0.3).rotateX(-Math.PI / 2).translate(x + 1, i * 0.004 + 0.01, (z0 + z1) / 2);
        batch.add(M_.roadPaint, boxProjectUV(g));
      }
    }
  });
  const groundGroup = ground.build({ castShadow: false, receiveShadow: true });
  group.add(groundGroup);
  // песок вокруг карты, чтобы край мира не был чёрной пустотой
  const outer = new THREE.Mesh(boxProjectUV(new THREE.PlaneGeometry(W + 120, D + 120).rotateX(-Math.PI / 2).translate(W / 2, -0.05, D / 2)), map.generated ? floorMat[map.floors[0].type] : mapId === 'zavod' ? M_.concrete : M_.sand);
  outer.receiveShadow = true; group.add(outer);

  // ---------- Препятствия ----------
  const rockGeoBig = makeRock(2, 5);
  const wallMat = cached('wall-' + map.wallColor, () => pbr('plaster', { color: new THREE.Color(map.wallColor).lerp(new THREE.Color('#ffffff'), 0.35) }));
  const capMat = cached('cap-' + map.wallColor, () => paint(new THREE.Color(map.wallColor).multiplyScalar(0.7), 0.9));
  for (const o of map.walls) buildObstacle(o);

  function buildObstacle(o: Obstacle): void {
    const x = o.x * PX, z = o.y * PX, w = o.w * PX, d = o.h * PX, cx = x + w / 2, cz = z + d / 2;
    switch (o.type) {
      case 'wall': {
        batch.add(wallMat, bevelBox(w, WH, d, cx, 0, cz, 0.06));
        batch.add(capMat, bevelBox(w + 0.12, 0.14, d + 0.12, cx, WH, cz, 0.04));       // карниз
        // пилястры по длине стены
        const long = w > d, len = long ? w : d;
        for (let t = 2; t < len - 1; t += 4) batch.add(wallMat, bevelBox(long ? 0.3 : w + 0.12, H.wall - 0.1, long ? d + 0.12 : 0.3, long ? x + t : cx, 0, long ? cz : z + t, 0.04));
        break;
      }
      case 'crate': { // штабель из ящиков ~1.4 м
        const nx = Math.max(1, Math.round(w / 1.45)), nz = Math.max(1, Math.round(d / 1.45));
        const sw = w / nx, sd = d / nz;
        for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
          const bx = x + sw * (i + 0.5), bz = z + sd * (j + 0.5);
          const levels = rnd() < 0.35 ? 2 : 1;
          for (let l = 0; l < levels; l++) {
            const s = l === 0 ? 0.96 : 0.78 + rnd() * 0.12, rot = (rnd() - 0.5) * (l ? 0.5 : 0.08);
            const hh = Math.min(sw, sd) * s;
            batch.add(M_.wood, bevelBox(sw * s, hh * 0.85, sd * s, bx, l * hh * 0.85, bz, 0.05, rot));
            // металлические пояса по бокам (ниже крышки — чтобы не спорить с ней по глубине)
            batch.add(M_.steelDark, bevelBox(sw * s + 0.04, 0.07, sd * s + 0.04, bx, l * hh * 0.85 + hh * 0.85 - 0.2, bz, 0.02, rot));
            batch.add(M_.steelDark, bevelBox(sw * s + 0.04, 0.07, sd * s + 0.04, bx, l * hh * 0.85 + 0.12, bz, 0.02, rot));
          }
        }
        break;
      }
      case 'house': {
        batch.add(wallMat, bevelBox(w, H.house, d, cx, 0, cz, 0.12));
        const p = 0.25; // парапет
        batch.add(wallMat, bevelBox(w, 0.45, p, cx, H.house, z + p / 2, 0.05));
        batch.add(wallMat, bevelBox(w, 0.45, p, cx, H.house, z + d - p / 2, 0.05));
        batch.add(wallMat, bevelBox(p, 0.45, d - 2 * p, x + p / 2, H.house, cz, 0.05));
        batch.add(wallMat, bevelBox(p, 0.45, d - 2 * p, x + w - p / 2, H.house, cz, 0.05));
        batch.add(M_.darksand, bevelBox(w - 2 * p, 0.05, d - 2 * p, cx, H.house - 0.02, cz, 0.01)); // крыша
        // торчащие балки
        for (let t = 0.8; t < w - 0.5; t += 1.1) batch.add(M_.woodDark, cylinder(0.08, 0.08, 0.6, 6, M.at(x + t, H.house - 0.5, z - 0.15, Math.PI / 2)));
        // двери и окна
        batch.add(M_.darkInset, bevelBox(1.1, 2.0, 0.08, cx, 0, z + d + 0.02, 0.03));
        batch.add(M_.woodDark, bevelBox(1.3, 0.12, 0.14, cx, 2.0, z + d + 0.04, 0.02));
        for (const wx of [x + w * 0.2, x + w * 0.8]) {
          batch.add(M_.glass, bevelBox(0.7, 0.6, 0.06, wx, 1.4, z + d + 0.02, 0.02));
          batch.add(M_.woodDark, bevelBox(0.85, 0.1, 0.12, wx, 1.3, z + d + 0.04, 0.02));
        }
        // на крыше: бак для воды, кондиционер, ткань
        batch.add(M_.steel, cylinder(0.45, 0.45, 0.9, 14, M.at(x + w * 0.25, H.house + 0.45, z + d * 0.3)));
        batch.add(M_.steelDark, bevelBox(0.8, 0.5, 0.6, x + w * 0.65, H.house, z + d * 0.65, 0.05));
        if (rnd() < 0.6) batch.add(M_.canvasCloth, bevelBox(w * 0.35, 0.04, d * 0.3, x + w * 0.4, H.house + 0.9, z + d * 0.55, 0.02, 0.1));
        break;
      }
      case 'container': {
        const col = o.color ?? '#9c3b30';
        const mat = cached('cont-' + col, () => pbr('corrugated', { color: col }));
        const frame = cached('contf-' + col, () => paint(new THREE.Color(col).multiplyScalar(0.55), 0.6, 0.4));
        batch.add(mat, bevelBox(w - 0.1, H.container, d - 0.1, cx, 0, cz, 0.03));
        for (const [px, pz] of [[x + 0.1, z + 0.1], [x + w - 0.1, z + 0.1], [x + 0.1, z + d - 0.1], [x + w - 0.1, z + d - 0.1]])
          batch.add(frame, bevelBox(0.2, H.container + 0.04, 0.2, px, 0, pz, 0.02));
        // дверные штанги на торце
        const long = w > d;
        for (let k = -1; k <= 1; k += 2) {
          const g = long ? cylinder(0.03, 0.03, H.container - 0.3, 6, M.at(x + w + 0.02, H.container / 2, cz + k * d * 0.2))
            : cylinder(0.03, 0.03, H.container - 0.3, 6, M.at(cx + k * w * 0.2, H.container / 2, z + d + 0.02));
          batch.add(M_.steel, g);
        }
        break;
      }
      case 'car': { // легковушка: кузов, кабина со стёклами, колёса (низкое укрытие ~1.5 м)
        const col = o.color ?? '#8a2f2a';
        const body = cached('car-' + col, () => paint(col, 0.35, 0.3));
        const long = w >= d, L = long ? w : d, Wd = long ? d : w;
        const rot = long ? 0 : Math.PI / 2;
        const ax = (u: number, v: number): [number, number] => long ? [cx + u, cz + v] : [cx + v, cz + u];
        // кузов и кабина
        batch.add(body, bevelBox(long ? L * 0.98 : Wd * 0.92, 0.75, long ? Wd * 0.92 : L * 0.98, cx, 0.3, cz, 0.18));
        const [kx, kz] = ax(-L * 0.05, 0);
        batch.add(body, bevelBox(long ? L * 0.5 : Wd * 0.8, 0.5, long ? Wd * 0.8 : L * 0.5, kx, 1.05, kz, 0.15));
        batch.add(M_.glass, bevelBox(long ? L * 0.46 : Wd * 0.82, 0.38, long ? Wd * 0.82 : L * 0.46, kx, 1.1, kz, 0.1));
        // фары и колёса
        for (const su of [-1, 1]) for (const sv of [-1, 1]) {
          const [wx, wz] = ax(su * L * 0.32, sv * Wd * 0.45);
          batch.add(M_.steelDark, cylinder(0.33, 0.33, 0.24, 14, M.at(wx, 0.33, wz, long ? Math.PI / 2 : 0, 0, long ? 0 : Math.PI / 2)));
        }
        void rot;
        break;
      }
      case 'tree': { // джунгли: толстый ствол, корни и крона высоко над головой
        const r = Math.min(w, d) * 0.32;
        const bark = cached('bark', () => pbr('wood', { color: '#6b5236', normalScale: 2 }));
        const leaves = cached('jungle-leaf', () => { const m = paint('#3f7a32', 0.85); patchWind(m, 0.06); return m; });
        batch.add(bark, cylinder(r * 0.8, r * 1.25, 5.2, 10, M.at(cx, 2.6, cz)));
        for (let k = 0; k < 4; k++) { const a = k * 1.57 + rnd(); batch.add(bark, cylinder(0.08, r * 0.45, 1.1, 6, M.at(cx + Math.cos(a) * r, 0.3, cz + Math.sin(a) * r, Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9))); }
        for (let k = 0; k < 3; k++) {
          const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(1.3 + rnd() * 0.6, 1), leaves);
          blob.position.set(cx + (rnd() - 0.5) * 1.6, 5.4 + rnd() * 0.9, cz + (rnd() - 0.5) * 1.6); blob.castShadow = true;
          group.add(blob);
        }
        break;
      }
      case 'palm': {
        const trunk = cached('palm-trunk', () => pbr('wood', { color: '#a08060', normalScale: 2 }));
        const leaf = cached('palm-leaf', () => { const m = new THREE.MeshStandardMaterial({ color: '#4f7f36', side: THREE.DoubleSide, roughness: 0.7 }); patchWind(m, 0.12); return m; });
        group.add(makePalm(cx, cz, rnd, trunk, leaf));
        break;
      }
      case 'rock': { // валун: цвет по теме карты
        const col = ({ moon: '#8d8d92', mars: '#a2553a', arctic: '#e6edf3', desert: '#b08a60', jungle: '#6b7358' } as Record<string, string>)[theme] ?? '#8a8070';
        const mat = cached('rock-' + col, () => { const m = pbr('rock', { color: col }); patchTriplanar(m, 0.6); return m; });
        const m = new THREE.Mesh(rockGeoBig, mat);
        m.scale.set(w / 2 * 1.05, Math.min(w, d) * 0.45 + 0.3, d / 2 * 1.05); m.rotation.y = rnd() * 0.4;
        m.position.set(cx, 0.15, cz); m.castShadow = m.receiveShadow = true;
        group.add(m);
        break;
      }
      case 'iceblock': { // полупрозрачный лёд
        const ice = cached('iceblock', () => new THREE.MeshPhysicalMaterial({ color: '#bfe6ff', roughness: 0.12, metalness: 0, clearcoat: 1, transparent: true, opacity: 0.88, emissive: '#2a6a9a', emissiveIntensity: 0.15 }));
        const hgt = Math.max(w, d) > 4 ? 1.9 : 1.2 + rnd() * 0.8;
        batch.add(ice, bevelBox(w, hgt, d, cx, 0, cz, 0.12));
        batch.add(floorMat.snow, bevelBox(w * 0.9, 0.12, d * 0.9, cx, hgt, cz, 0.06));   // снежная шапка
        break;
      }
      case 'ruin': { // руины: куски стены разной высоты
        const stoneMat = cached('ruin-' + map.wallColor, () => pbr('stone', { color: map.wallColor }));
        const long = w > d, len = long ? w : d, n = Math.max(1, Math.round(len / 1.6));
        for (let k = 0; k < n; k++) {
          const hgt = 1.2 + rnd() * 1.4, seg = len / n;
          const px = long ? x + seg * (k + 0.5) : cx, pz = long ? cz : z + seg * (k + 0.5);
          batch.add(stoneMat, bevelBox(long ? seg * 0.98 : w, hgt, long ? d : seg * 0.98, px, 0, pz, 0.08));
        }
        break;
      }
      case 'module': { // жилой модуль базы: лежащий цилиндр с окнами
        const hull = cached('module-hull', () => pbr('steel', { color: '#e8e8ec', roughness: 0.45 }));
        const win = cached('module-win', () => new THREE.MeshStandardMaterial({ color: '#111', emissive: '#9fd8ff', emissiveIntensity: 2.2 }));
        const long = w > d, len = long ? w : d, r = (long ? d : w) / 2;
        const rot = long ? M.at(cx, r, cz, 0, 0, Math.PI / 2) : M.at(cx, r, cz, Math.PI / 2, 0, 0);
        batch.add(hull, cylinder(r, r, len - r * 0.4, 20, rot));
        batch.add(M_.steelDark, bevelBox(long ? len * 0.9 : w * 0.6, 0.2, long ? d * 0.6 : len * 0.9, cx, 0, cz, 0.04));
        for (let k = -2; k <= 2; k++) {
          const off = k * len * 0.16;
          batch.add(win, bevelBox(long ? 0.35 : 0.06, 0.25, long ? 0.06 : 0.35, cx + (long ? off : r * 0.98), r * 1.2, cz + (long ? r * 0.98 : off), 0.02));
        }
        if (q.pointLights && rnd() < 0.5) { const l = new THREE.PointLight('#9fd8ff', 4, 8, 1.6); l.position.set(cx, r * 2 + 0.6, cz); group.add(l); info.flickerLights.push({ light: l, base: 4, phase: -1 }); }
        break;
      }
      case 'antenna': {
        batch.add(M_.steelDark, cylinder(0.12, 0.2, 4.5, 8, M.at(cx, 2.25, cz)));
        const dish = new THREE.Mesh(new THREE.SphereGeometry(1.2, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.3), cached('dish', () => paint('#e4e4e8', 0.4, 0.3)));
        dish.material.side = THREE.DoubleSide;
        dish.position.set(cx, 4.6, cz); dish.rotation.x = -0.9; dish.castShadow = true; group.add(dish);
        break;
      }
      case 'desk': { // офисный стол с монитором — низкое укрытие
        batch.add(M_.wood, bevelBox(w, 0.06, d, cx, 0.74, cz, 0.02));
        batch.add(M_.steelDark, bevelBox(w * 0.96, 0.72, d * 0.1, cx, 0, cz + (w > d ? d * 0.4 : 0), 0.01));
        batch.add(M_.steelDark, bevelBox(0.06, 0.72, d * 0.9, cx - w * 0.45, 0, cz, 0.01));
        batch.add(M_.steelDark, bevelBox(0.06, 0.72, d * 0.9, cx + w * 0.45, 0, cz, 0.01));
        const screen = cached('screen', () => new THREE.MeshStandardMaterial({ color: '#0b0f14', emissive: '#4a86c8', emissiveIntensity: 1.4 }));
        batch.add(M_.steelDark, bevelBox(0.55, 0.36, 0.05, cx, 0.86, cz, 0.01));
        batch.add(screen, bevelBox(0.5, 0.3, 0.02, cx, 0.89, cz + 0.03, 0.005));
        break;
      }
      case 'cabinet': {
        batch.add(cached('cabinet', () => pbr('steel', { color: '#7d8590' })), bevelBox(w, 1.9, d, cx, 0, cz, 0.03));
        break;
      }
      case 'void': { // шахта между этажами — тёмный массив до потолка
        batch.add(cached('void', () => paint('#1d1c22', 0.95)), bevelBox(w, WH + 0.2, d, cx, 0, cz, 0.02));
        break;
      }
      case 'machine': {
        batch.add(M_.steel, bevelBox(w, H.machine * 0.55, d, cx, 0, cz, 0.08));
        batch.add(M_.stripes, bevelBox(w + 0.02, 0.18, d + 0.02, cx, 0.05, cz, 0.01));
        batch.add(M_.steelDark, bevelBox(w * 0.5, H.machine * 0.45, d * 0.6, cx - w * 0.15, H.machine * 0.55, cz, 0.06));
        batch.add(M_.steel, cylinder(Math.min(w, d) * 0.22, Math.min(w, d) * 0.22, w * 0.4, 16, M.at(cx + w * 0.25, H.machine * 0.75, cz, 0, 0, Math.PI / 2)));
        // трубы к полу
        batch.add(M_.steelDark, cylinder(0.08, 0.08, 1.6, 8, M.at(cx - w * 0.45, 0.8, cz - d * 0.6)));
        batch.add(M_.steelDark, cylinder(0.08, 0.08, w * 0.9, 8, M.at(cx, 1.55, cz - d * 0.6, 0, 0, Math.PI / 2)));
        // светящаяся панель
        const lamp = cached('machine-lamp', () => new THREE.MeshStandardMaterial({ color: '#111', emissive: '#4cff7a', emissiveIntensity: 3 }));
        batch.add(lamp, bevelBox(0.25, 0.12, 0.04, cx - w * 0.15, H.machine * 0.8, cz + d * 0.31, 0.01));
        info.machines.push(new THREE.Vector3(cx, 1, cz));
        break;
      }
      case 'fountain': {
        const R = Math.min(w, d) / 2;
        const prof = [[R * 0.55, 0], [R, 0], [R, H.fountain], [R * 0.88, H.fountain], [R * 0.86, 0.15], [0, 0.15]].map(([a, b]) => new THREE.Vector2(a, b));
        batch.add(M_.stone, boxProjectUV(new THREE.LatheGeometry(prof, 40).translate(cx, 0, cz)));
        batch.add(M_.stone, cylinder(0.18, 0.25, 1.3, 12, M.at(cx, 0.65, cz)));
        const bowl = [[0, 1.1], [0.6, 1.25], [0.65, 1.38], [0.55, 1.3], [0, 1.25]].map(([a, b]) => new THREE.Vector2(a, b));
        batch.add(M_.stone, boxProjectUV(new THREE.LatheGeometry(bowl, 24).translate(cx, 0, cz)));
        const water = new THREE.Mesh(new THREE.CircleGeometry(R * 0.88, 48).rotateX(-Math.PI / 2), createWaterMaterial());
        water.position.set(cx, H.fountain - 0.12, cz);
        group.add(water);
        info.fountains.push(new THREE.Vector3(cx, 1.35, cz));
        break;
      }
    }
  }

  // ---------- Декор (без столкновений) ----------
  const solid = (px: number, pz: number, r: number): boolean => map.walls.some((o) => {
    const x = o.x * PX, z = o.y * PX, w = o.w * PX, d = o.h * PX;
    const qx = Math.max(x, Math.min(px, x + w)), qz = Math.max(z, Math.min(pz, z + d));
    return (px - qx) ** 2 + (pz - qz) ** 2 < r * r;
  });
  const floorAt = (px: number, pz: number): string => {
    let t = 'sand';
    for (const f of map.floors) if (px >= f.x * PX && px <= (f.x + f.w) * PX && pz >= f.y * PX && pz <= (f.y + f.h) * PX) t = f.type;
    return t;
  };
  const sandy = mapId !== 'zavod' && theme !== 'building';
  const gen = !!map.generated;

  // Камни вдоль внешних стен (LOD: ближе — детальнее)
  const rockMat = cached('rock-tri', () => { const m = pbr('rock'); patchTriplanar(m, 0.6); return m; });
  const rockGeo = [makeRock(3, 1), makeRock(1, 2)];
  const rockCount = theme === 'building' ? 0 : sandy ? 26 : 10;
  for (let i = 0; i < rockCount; i++) {
    const side = Math.floor(rnd() * 4), t = rnd();
    const px = side < 2 ? 2.4 + t * (W - 4.8) : side === 2 ? 2.6 + rnd() * 1.5 : W - 2.6 - rnd() * 1.5;
    const pz = side >= 2 ? 2.4 + t * (D - 4.8) : side === 0 ? 2.6 + rnd() * 1.5 : D - 2.6 - rnd() * 1.5;
    if (solid(px, pz, 1.2)) continue;
    const lod = new THREE.LOD();
    const s = 0.5 + rnd() * 0.8;
    for (const [k, g] of rockGeo.entries()) {
      const m = new THREE.Mesh(g, rockMat); m.castShadow = k === 0; m.receiveShadow = true;
      m.scale.set(s * (1 + rnd() * 0.5), s * (0.6 + rnd() * 0.4), s); m.rotation.y = rnd() * 6.28;
      lod.addLevel(m, k * 35);
    }
    lod.position.set(px, 0.1, pz);
    group.add(lod);
  }

  // Бочки (на Заводе часть горит)
  const barrelMat = cached('barrel', () => pbr('corrugated', { color: '#3f5f7a', normalScale: 0.4 }));
  const barrelSpots = mapId === 'zavod' ? 14 : mapId === 'sklad' ? 8 : gen ? (theme === 'desert' || theme === 'arctic' ? 3 : 0) : 3;
  for (let i = 0, tries = 0; i < barrelSpots && tries < 400; tries++) {
    const px = 3 + rnd() * (W - 6), pz = 3 + rnd() * (D - 6);
    // ставим бочки у стен: рядом с препятствием, но не внутри
    if (solid(px, pz, 0.6) || !solid(px, pz, 2.2)) continue;
    i++;
    batch.add(barrelMat, cylinder(0.32, 0.32, 0.95, 16, M.at(px, 0.475, pz)));
    batch.add(M_.steelDark, cylinder(0.335, 0.335, 0.05, 16, M.at(px, 0.3, pz)));
    batch.add(M_.steelDark, cylinder(0.335, 0.335, 0.05, 16, M.at(px, 0.7, pz)));
    if (mapId === 'zavod' && i % 3 === 0) {
      info.fires.push(new THREE.Vector3(px, 1.0, pz));
      if (q.pointLights) {
        const l = new THREE.PointLight('#ff8a3a', 6, 9, 1.6); l.position.set(px, 1.6, pz);
        group.add(l); info.flickerLights.push({ light: l, base: 6, phase: rnd() * 10 });
      }
    }
  }

  // Фонари
  if (mapId !== 'oasis' && !gen) {
    const lampHead = cached('lamp-head', () => new THREE.MeshStandardMaterial({ color: '#222', emissive: '#ffd9a0', emissiveIntensity: 4 }));
    for (let i = 0, tries = 0; i < 6 && tries < 300; tries++) {
      const px = 4 + rnd() * (W - 8), pz = 4 + rnd() * (D - 8);
      if (solid(px, pz, 0.8) || !solid(px, pz, 2.5)) continue;
      i++;
      batch.add(M_.steelDark, cylinder(0.07, 0.1, 4.2, 8, M.at(px, 2.1, pz)));
      batch.add(M_.steelDark, bevelBox(0.9, 0.08, 0.12, px + 0.4, 4.1, pz, 0.02));
      batch.add(lampHead, bevelBox(0.4, 0.12, 0.25, px + 0.75, 3.98, pz, 0.03));
      if (q.pointLights) {
        const l = new THREE.PointLight('#ffd9a0', 5, 12, 1.5); l.position.set(px + 0.75, 3.8, pz);
        group.add(l); info.flickerLights.push({ light: l, base: 5, phase: -1 });
      }
    }
  }

  // Пальмы в Оазисе
  if (mapId === 'oasis') {
    const trunk = cached('palm-trunk', () => pbr('wood', { color: '#a08060', normalScale: 2 }));
    const leaf = cached('palm-leaf', () => { const m = new THREE.MeshStandardMaterial({ color: '#4f7f36', side: THREE.DoubleSide, roughness: 0.7 }); patchWind(m, 0.12); return m; });
    const spots: [number, number][] = [[33, 25], [67, 25], [33, 45], [67, 45], [10, 25], [90, 47], [50, 18], [50, 52]];
    for (const [px, pz] of spots) if (!solid(px, pz, 1)) group.add(makePalm(px, pz, rnd, trunk, leaf));
  }

  // Трава: InstancedMesh с ветром
  if (q.grass > 0 && sandy && (!gen || theme === 'jungle' || theme === 'desert')) {
    const tuft = makeTuft();
    const gm = cached('grass', () => { const m = new THREE.MeshStandardMaterial({ color: '#ffffff', side: THREE.DoubleSide, roughness: 0.9, vertexColors: false }); patchWind(m); return m; });
    const count = Math.round((W * D / 100) * q.grass * (mapId === 'oasis' || theme === 'jungle' ? 1.2 : 0.5) / 10);
    const im = new THREE.InstancedMesh(tuft, gm, count);
    const dummy = new THREE.Object3D(), col = new THREE.Color();
    let n = 0;
    for (let tries = 0; n < count && tries < count * 6; tries++) {
      const px = 2.5 + rnd() * (W - 5), pz = 2.5 + rnd() * (D - 5);
      const ft = floorAt(px, pz);
      if (ft !== 'sand' && ft !== 'darksand' && ft !== 'grass' && ft !== 'mud') continue;
      if (solid(px, pz, 0.4)) continue;
      // гуще у стен — так трава не мешает обзору в проходах
      if (!solid(px, pz, 3) && rnd() < 0.75) continue;
      dummy.position.set(px, 0, pz); dummy.rotation.y = rnd() * 6.28; const s = 0.6 + rnd() * 0.8; dummy.scale.set(s, s * (0.7 + rnd() * 0.6), s);
      dummy.updateMatrix(); im.setMatrixAt(n, dummy.matrix);
      im.setColorAt(n, col.set(theme === 'jungle' ? '#4f8a30' : mapId === 'oasis' ? '#6f8f3a' : '#b0a05a').offsetHSL((rnd() - 0.5) * 0.06, 0, (rnd() - 0.5) * 0.15));
      n++;
    }
    im.count = n; im.receiveShadow = true;
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    group.add(im);
  }

  // Пятна масла/копоти — декали на полу
  const stainMat = cached('stain', () => new THREE.MeshStandardMaterial({ map: radialTexture('rgba(20,15,10,0.55)'), transparent: true, depthWrite: false, roughness: 0.3, polygonOffset: true, polygonOffsetFactor: -4 }));
  for (let i = 0; i < 18; i++) {
    const px = 3 + rnd() * (W - 6), pz = 3 + rnd() * (D - 6);
    if (solid(px, pz, 1)) continue;
    const s = 0.8 + rnd() * 2.2;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(s, s * (0.6 + rnd() * 0.5)).rotateX(-Math.PI / 2), stainMat);
    m.position.set(px, 0.03, pz); m.rotation.y = rnd() * 6; m.receiveShadow = true;
    group.add(m);
  }

  // Кратеры на Луне и Марсе — тёмные пятна-воронки на грунте
  if (theme === 'moon' || theme === 'mars') {
    const craterMat = cached('crater', () => new THREE.MeshStandardMaterial({ map: radialTexture('rgba(30,25,25,0.5)'), transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -4 }));
    for (let i = 0; i < 14; i++) {
      const px = 3 + rnd() * (W - 6), pz = 3 + rnd() * (D - 6), s2 = 3 + rnd() * 6;
      const m = new THREE.Mesh(new THREE.CircleGeometry(s2, 24).rotateX(-Math.PI / 2), craterMat);
      m.position.set(px, 0.025, pz); m.receiveShadow = true; group.add(m);
    }
  }

  // Здание: потолок (виден только снизу — сверху, в меню, он прозрачен), лампы, окна
  if (map.indoor) {
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D).rotateX(Math.PI / 2).translate(W / 2, WH + 0.02, D / 2), cached('ceiling', () => paint('#e9e6df', 0.95)));
    group.add(ceil);
    const panel = cached('ceil-lamp', () => new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#fff4e0', emissiveIntensity: 2.5 }));
    let lights = 0;
    for (let px = 3; px < W - 2; px += 5) for (let pz = 3; pz < D - 2; pz += 5) {
      if (solid(px, pz, 0.6)) continue;
      batch.add(panel, bevelBox(1.2, 0.05, 0.4, px, WH - 0.05, pz, 0.01));
      if (q.pointLights && lights < 10 && rnd() < 0.12) { const l = new THREE.PointLight('#fff1d8', 5, 10, 1.5); l.position.set(px, WH - 0.4, pz); group.add(l); info.flickerLights.push({ light: l, base: 5, phase: -1 }); lights++; }
    }
  }

  // Лестницы между этажами: светящаяся площадка, ступени и подпись над ней
  for (const pt of map.portals ?? []) {
    const px = pt.x * PX, pz = pt.y * PX;
    const glow = cached('portal', () => new THREE.MeshStandardMaterial({ color: '#0d2a3a', emissive: '#4cc9ff', emissiveIntensity: 2.2, transparent: true, opacity: 0.9 }));
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 1.0, 32).rotateX(-Math.PI / 2), glow);
    ring.position.set(px, 0.04, pz); group.add(ring);
    for (let k = 0; k < 4; k++) batch.add(M_.concrete, bevelBox(0.9, 0.12 + k * 0.12, 0.3, px + 1.5, 0, pz - 0.45 + k * 0.3, 0.02));
    if (q.pointLights) { const l = new THREE.PointLight('#4cc9ff', 4, 5, 1.6); l.position.set(px, 1.2, pz); group.add(l); }
    const c = document.createElement('canvas'); c.width = 256; c.height = 64;
    const g = c.getContext('2d')!;
    g.font = '700 30px Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(pt.label, 128, 32);
    g.fillStyle = '#9fe4ff'; g.fillText(pt.label, 128, 32);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthTest: false, toneMapped: false }));
    sp.scale.set(2.4, 0.6, 1); sp.position.set(px, 2.3, pz);
    info.labels.push(sp);
  }

  group.add(batch.build({ castShadow: true, receiveShadow: true }));
  return info;
}

/** Камень: икосаэдр, деформированный шумом, с пересчитанными нормалями. */
function makeRock(detail: number, seed: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const r = mulberry32(seed * 977);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3(), map = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const key = v.toArray().map((n) => n.toFixed(3)).join(',');
    let k = map.get(key);
    if (k === undefined) { k = 0.75 + r() * 0.4 + Math.sin(v.x * 3 + seed) * 0.08; map.set(key, k); }
    v.multiplyScalar(k); if (v.y < -0.3) v.y = -0.3;   // плоское основание
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

/** Пучок травы: три изогнутые травинки крест-накрест. */
function makeTuft(): THREE.BufferGeometry {
  const blades: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const g = new THREE.PlaneGeometry(0.12, 0.5, 1, 4);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const y = p.getY(k) + 0.25;
      p.setY(k, y); p.setZ(k, y * y * 0.6);            // изгиб
      p.setX(k, p.getX(k) * (1 - y * 1.6));             // сужение к кончику
    }
    g.rotateY((i / 3) * Math.PI); g.computeVertexNormals();
    // нормали «вверх» — трава освещается мягко, без тёмной изнанки
    const n = g.attributes.normal as THREE.BufferAttribute;
    for (let k = 0; k < n.count; k++) n.setXYZ(k, n.getX(k) * 0.3, 1, n.getZ(k) * 0.3);
    blades.push(g);
  }
  return mergeGeometries(blades, false)!;
}

/** Пальма: изогнутый ствол из сегментов + веер листьев (качаются на ветру). */
function makePalm(x: number, z: number, rnd: () => number, trunkMat: THREE.Material, leafMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const lean = new THREE.Vector3(rnd() - 0.5, 0, rnd() - 0.5).normalize().multiplyScalar(0.12);
  let p = new THREE.Vector3(0, 0, 0);
  const segs = 9, segH = 0.62;
  for (let i = 0; i < segs; i++) {
    const r = 0.22 - i * 0.012;
    const next = p.clone().add(new THREE.Vector3(lean.x * (i + 1) * 0.35, segH, lean.z * (i + 1) * 0.35));
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.92, r, segH, 9), trunkMat);
    seg.position.copy(p).lerp(next, 0.5);
    seg.lookAt(next); seg.rotateX(Math.PI / 2);
    seg.castShadow = true; g.add(seg); p = next;
  }
  const top = p;
  for (let i = 0; i < 9; i++) {
    const leaf = new THREE.PlaneGeometry(0.5, 2.6, 1, 8);
    const a = leaf.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < a.count; k++) {
      const t = (a.getY(k) + 1.3) / 2.6;               // 0 у основания, 1 на кончике
      a.setX(k, a.getX(k) * Math.sin(t * Math.PI) * 1.2);
      a.setZ(k, -t * t * 1.4);                         // свисает вниз
      a.setY(k, t * 2.6);
    }
    leaf.computeVertexNormals();
    const m = new THREE.Mesh(leaf, leafMat);
    m.position.copy(top); m.rotation.set(-1.0 + rnd() * 0.3, (i / 9) * Math.PI * 2 + rnd() * 0.3, 0, 'YXZ');
    m.castShadow = true; g.add(m);
  }
  g.position.set(x, 0, z);
  return g;
}

function radialTexture(inner: string): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grd.addColorStop(0, inner); grd.addColorStop(0.6, inner.replace(/[\d.]+\)$/, '0.3)')); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.beginPath();
  for (let i = 0; i <= 24; i++) { const a = (i / 24) * Math.PI * 2, r = 50 + Math.sin(i * 2.7) * 10; g.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); }
  g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
