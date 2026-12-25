import * as THREE from 'three';
import { bevelBox, boxProjectUV, cylinder, GeometryBatcher, M } from '../assets/Geometry';
import { cached, mats, paint, pbr } from '../assets/Materials';
import type { MapDef, Obstacle } from '../engine/types';
import { PX } from '../engine/types';
import type { QualityPreset } from '../engine/Quality';
import type { WorldInfo } from './World';

/**
 * «Ночная улица» для «Зомби-обороны» — детальные модели вместо простых коробок:
 * дома с окнами, балконами и пожарными лестницами, разбитые и сгоревшие машины,
 * баррикада из мешков с песком, досок и колючей проволоки, мусор, провода над улицей.
 * Всё собирается из примитивов и сливается в несколько мешей (быстро даже на телефоне).
 */

/** Препятствия, которые эта карта рисует сама (World их пропускает). */
export function zstreetOwns(o: Obstacle): boolean {
  return o.type === 'house' || o.type === 'car' || !!(o as Obstacle & { bar?: boolean }).bar;
}

export function buildZStreet(map: MapDef, batch: GeometryBatcher, info: WorldInfo, q: QualityPreset, rnd: () => number): void {
  const M_ = mats();
  const W = map.w * PX, D = map.h * PX;
  const group = info.group;
  const lightsBudget = q.pointLights ? 8 : 0;
  let lights = 0;
  const addLight = (color: string, intensity: number, dist: number, x: number, y: number, z: number, flicker: boolean): void => {
    if (lights >= lightsBudget) return;
    lights++;
    const l = new THREE.PointLight(color, intensity, dist, 1.6); l.position.set(x, y, z);
    group.add(l);
    info.flickerLights.push({ light: l, base: intensity, phase: flicker ? rnd() * 10 : -1 });
  };

  // ---------- материалы ----------
  const plasterCols = ['#7d6f62', '#6b7078', '#8a7558', '#5f6a62', '#7a6670', '#6e5f52'];
  const plaster = plasterCols.map((c) => cached('zs-pl-' + c, () => pbr('plaster', { color: c })));
  const brick = cached('zs-brick', () => pbr('stone', { color: '#7a4a3a', normalScale: 1.2 }));
  const winDark = cached('zs-win', () => new THREE.MeshPhysicalMaterial({ color: '#141a22', roughness: 0.1, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 }));
  const winLit = cached('zs-winlit', () => new THREE.MeshStandardMaterial({ color: '#2a1c0c', emissive: '#ffbf6a', emissiveIntensity: 2.2, roughness: 0.6 }));
  const winCold = cached('zs-wincold', () => new THREE.MeshStandardMaterial({ color: '#0c1420', emissive: '#7fb0ff', emissiveIntensity: 1.4, roughness: 0.6 }));
  const frame = cached('zs-frame', () => paint('#2b2723', 0.7));
  const sill = cached('zs-sill', () => pbr('concrete', { color: '#9a958c' }));
  const shutter = cached('zs-shutter', () => pbr('corrugated', { color: '#5d6266', normalScale: 0.8 }));
  const rust = cached('zs-rust', () => pbr('metal', { color: '#6a4030', roughness: 0.85 }));
  const iron = cached('zs-iron', () => paint('#1d1f22', 0.55, 0.7));
  const neonA = cached('zs-neonA', () => new THREE.MeshStandardMaterial({ color: '#300818', emissive: '#ff2e7a', emissiveIntensity: 3.5 }));
  const neonB = cached('zs-neonB', () => new THREE.MeshStandardMaterial({ color: '#06202a', emissive: '#28e0ff', emissiveIntensity: 3.2 }));
  const awningCols = ['#7a2a2a', '#2a5a4a', '#6a5a2a', '#2a3a6a'];
  const awning = awningCols.map((c) => cached('zs-aw-' + c, () => pbr('fabric', { color: c })));
  const curb = cached('zs-curb', () => pbr('concrete', { color: '#8d8a84' }));
  const sandbag = cached('zs-sand', () => pbr('fabric', { color: '#8a7a55', normalScale: 1.4 }));
  const sandbag2 = cached('zs-sand2', () => pbr('fabric', { color: '#6f6446', normalScale: 1.4 }));
  const plank = cached('zs-plank', () => pbr('wood', { color: '#9a7a58' }));
  const wire = cached('zs-wire', () => paint('#8a8d90', 0.35, 0.9));
  const rubber = cached('zs-rubber', () => paint('#151515', 0.9));
  const burnt = cached('zs-burnt', () => pbr('metal', { color: '#2a2422', roughness: 0.95 }));
  const trashBag = cached('zs-bag', () => new THREE.MeshStandardMaterial({ color: '#1c1f22', roughness: 0.55, metalness: 0.05 }));
  const paper = cached('zs-paper', () => paint('#cfc8b8', 0.9));
  const cone = cached('zs-cone', () => paint('#e0581f', 0.5));
  const cable = cached('zs-cable', () => paint('#0c0c0c', 0.6));
  const head = cached('zs-head', () => new THREE.MeshStandardMaterial({ color: '#eee', emissive: '#fff2cc', emissiveIntensity: 3 }));
  const tail = cached('zs-tail', () => new THREE.MeshStandardMaterial({ color: '#400', emissive: '#ff2010', emissiveIntensity: 2 }));
  const carCols = ['#3c4f63', '#6a6a66', '#7a2c26', '#2f4a3a', '#b8b2a4', '#20242a', '#7d6a3a'];

  // ---------- тротуары и бордюры ----------
  for (const x of [3, W - 3]) batch.add(curb, bevelBox(0.3, 0.18, D, x, 0, D / 2, 0.04));
  // канализационные люки и решётки
  for (let i = 0; i < 4; i++) {
    const z = 8 + i * 15 + rnd() * 4, x = 6 + rnd() * (W - 12);
    batch.add(iron, cylinder(0.45, 0.45, 0.03, 18, M.at(x, 0.015, z)));
  }

  // ---------- дома по обеим сторонам ----------
  for (const side of [-1, 1]) {
    let z = -6;
    while (z < D + 4) {
      const len = 7 + rnd() * 6, depth = 9 + rnd() * 4;
      const floors = 2 + Math.floor(rnd() * 4), fh = 3.1, hgt = floors * fh + 0.6;
      const front = side < 0 ? 0 : W;               // фасад смотрит на улицу
      const cx = side < 0 ? -depth / 2 : W + depth / 2, cz = z + len / 2;
      const wallM = rnd() < 0.3 ? brick : plaster[Math.floor(rnd() * plaster.length)];
      batch.add(wallM, bevelBox(depth, hgt, len - 0.1, cx, 0, cz, 0.06));
      // карниз и парапет крыши
      batch.add(sill, bevelBox(0.5, 0.25, len, front + side * 0.2, hgt - 0.25, cz, 0.04));
      batch.add(sill, bevelBox(0.25, 0.5, len, front + side * 0.12, hgt, cz, 0.04));
      // межэтажные пояски
      for (let f = 1; f < floors; f++) batch.add(sill, bevelBox(0.18, 0.14, len - 0.2, front + side * 0.08, f * fh, cz, 0.03));
      const fx = front + side * 0.04;                 // плоскость фасада
      // окна верхних этажей
      const cols = Math.max(2, Math.floor(len / 2.2));
      for (let f = 1; f < floors; f++) for (let c = 0; c < cols; c++) {
        const wz = z + (c + 0.5) * (len / cols), wy = f * fh + 0.8;
        const r = rnd();
        const m = r < 0.18 ? winLit : r < 0.24 ? winCold : winDark;
        batch.add(frame, bevelBox(0.1, 1.55, 1.15, fx, wy - 0.08, wz, 0.02));
        batch.add(m, bevelBox(0.08, 1.35, 0.95, fx + side * 0.03, wy, wz, 0.01));
        batch.add(sill, bevelBox(0.3, 0.08, 1.3, fx + side * 0.12, wy - 0.12, wz, 0.02));
        if (m === winLit && rnd() < 0.5) addLight('#ffb866', 3, 7, front + side * 1.2, wy + 0.6, wz, false);
        // кондиционер или балкон
        const extra = rnd();
        if (extra < 0.12) batch.add(M_.steel, bevelBox(0.5, 0.45, 0.8, fx + side * 0.3, wy - 0.6, wz + 0.9, 0.04));
        else if (extra < 0.22 && f < floors) {
          batch.add(sill, bevelBox(1.0, 0.12, 1.8, fx + side * 0.5, wy - 0.25, wz, 0.03));
          for (let k = -0.8; k <= 0.81; k += 0.2) batch.add(iron, cylinder(0.015, 0.015, 0.9, 4, M.at(fx + side * 0.98, wy + 0.2, wz + k)));
          batch.add(iron, bevelBox(0.05, 0.05, 1.8, fx + side * 0.98, wy + 0.62, wz, 0.01));
        }
      }
      // первый этаж: витрина с рольставнем, навес, вывеска
      const shopW = Math.min(len - 1.2, 4.5);
      if (rnd() < 0.55) {
        batch.add(shutter, bevelBox(0.1, 2.4, shopW, fx + side * 0.02, 0.05, cz, 0.02));
        batch.add(frame, bevelBox(0.2, 0.3, shopW + 0.3, fx + side * 0.05, 2.45, cz, 0.03));
      } else {
        batch.add(rnd() < 0.4 ? winLit : winDark, bevelBox(0.08, 2.0, shopW, fx + side * 0.03, 0.4, cz, 0.01));
        batch.add(frame, bevelBox(0.14, 2.5, 0.12, fx + side * 0.05, 0.1, cz - shopW / 2, 0.02));
        batch.add(frame, bevelBox(0.14, 2.5, 0.12, fx + side * 0.05, 0.1, cz + shopW / 2, 0.02));
      }
      if (rnd() < 0.6) {
        // наклонный тканевый навес
        const aw = new THREE.BoxGeometry(1.4, 0.05, shopW + 0.4);
        aw.applyMatrix4(M.at(front + side * 0.7, 2.95, cz, 0, 0, side * -0.35));
        batch.add(awning[Math.floor(rnd() * awning.length)], boxProjectUV(aw));
      }
      if (rnd() < 0.35) {
        // неоновая вывеска без текста — светящиеся полосы
        const nm = rnd() < 0.5 ? neonA : neonB;
        batch.add(nm, bevelBox(0.06, 0.08, shopW * 0.7, fx + side * 0.12, 3.25, cz, 0.02));
        batch.add(nm, bevelBox(0.06, 0.08, shopW * 0.5, fx + side * 0.12, 3.55, cz, 0.02));
        addLight(nm === neonA ? '#ff2e7a' : '#28e0ff', 4, 8, front + side * 1.5, 3.3, cz, true);
      }
      // дверь подъезда
      const dz = z + len - 0.9;
      batch.add(M_.darkInset, bevelBox(0.1, 2.2, 1.1, fx + side * 0.02, 0, dz, 0.02));
      batch.add(sill, bevelBox(0.9, 0.18, 1.5, front + side * 0.45, 0, dz, 0.03));
      // водосточная труба
      batch.add(M_.steelDark, cylinder(0.07, 0.07, hgt, 8, M.at(fx + side * 0.12, hgt / 2, z + 0.15)));
      // пожарная лестница на высоких домах
      if (floors >= 3 && rnd() < 0.55) {
        const ez = z + len * 0.35, ex = front + side * 0.7;
        for (let f = 1; f < floors; f++) {
          const y = f * fh;
          batch.add(iron, bevelBox(1.1, 0.06, 2.6, ex, y, ez, 0.01));
          batch.add(iron, bevelBox(0.04, 0.9, 2.6, front + side * 1.22, y + 0.06, ez, 0.01));
          // пролёт лестницы — наклонная балка с перилами
          const st = new THREE.BoxGeometry(0.06, 0.08, 3.4); st.applyMatrix4(M.at(ex, y - fh / 2 + 0.05, ez, -0.72 * (f % 2 ? 1 : -1), 0, 0));
          batch.add(iron, boxProjectUV(st));
        }
      }
      // крыша: бак для воды, антенна
      if (rnd() < 0.5) {
        const tx = cx + (rnd() - 0.5) * depth * 0.4, tz = cz + (rnd() - 0.5) * len * 0.4;
        batch.add(rust, cylinder(0.8, 0.8, 1.4, 14, M.at(tx, hgt + 1.45, tz)));
        for (const [ox, oz] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) batch.add(iron, cylinder(0.04, 0.04, 0.8, 4, M.at(tx + ox, hgt + 0.4, tz + oz)));
      }
      if (rnd() < 0.4) batch.add(iron, cylinder(0.025, 0.025, 2.5, 4, M.at(cx, hgt + 1.25, cz)));
      z += len;
    }
  }

  // ---------- провода над улицей ----------
  for (let i = 0; i < 5; i++) {
    const z = 6 + i * 13 + rnd() * 4, y0 = 6 + rnd() * 2;
    const segs = 10;
    for (let k = 0; k < segs; k++) {
      const x0 = (k / segs) * W, x1 = ((k + 1) / segs) * W;
      const sag = (t: number): number => y0 - Math.sin(t * Math.PI) * 1.2;
      const a = new THREE.Vector3(x0, sag(k / segs), z), b = new THREE.Vector3(x1, sag((k + 1) / segs), z + 0.3);
      const len = a.distanceTo(b);
      const g = new THREE.CylinderGeometry(0.02, 0.02, len, 4);
      g.applyMatrix4(new THREE.Matrix4().lookAt(a, b, new THREE.Vector3(0, 1, 0)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)));
      g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      batch.add(cable, boxProjectUV(g));
    }
  }

  // ---------- машины: разбитые и сгоревшие ----------
  for (const o of map.walls) if (o.type === 'car') buildCar(o);
  function buildCar(o: Obstacle): void {
    const x = o.x * PX, z = o.y * PX, w = o.w * PX, d = o.h * PX;
    const cx = x + w / 2, cz = z + d / 2;
    const long = d > w;                         // на этой карте машины стоят вдоль улицы
    const L = long ? d : w, B = long ? w : d;
    const yaw = (long ? 0 : Math.PI / 2) + (rnd() - 0.5) * 0.35;
    const burned = rnd() < 0.35;
    const col = carCols[Math.floor(rnd() * carCols.length)];
    const body = burned ? burnt : cached('zs-car-' + col, () => { const m = new THREE.MeshPhysicalMaterial({ color: col, roughness: 0.32, metalness: 0.5, clearcoat: 1, clearcoatRoughness: 0.12 }); return m; });
    const tilt = (rnd() - 0.5) * 0.12;
    // локальная система машины: Z — вдоль кузова
    const base = new THREE.Matrix4().compose(new THREE.Vector3(cx, 0, cz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, tilt)), new THREE.Vector3(1, 1, 1));
    const put = (mat: THREE.Material, g: THREE.BufferGeometry, local: THREE.Matrix4): void => { g.applyMatrix4(local); g.applyMatrix4(base); batch.add(mat, boxProjectUV(g)); };
    const box = (mat: THREE.Material, bw: number, bh: number, bd: number, px: number, py: number, pz: number, rx = 0): void =>
      put(mat, bevelBox(bw, bh, bd, 0, -bh / 2, 0, Math.min(0.12, bh / 3)), M.at(px, py + bh / 2, pz, rx));
    // нижняя часть кузова, капот, багажник
    box(body, B * 0.95, 0.62, L * 0.98, 0, 0.32, 0);
    box(body, B * 0.92, 0.14, L * 0.28, 0, 0.92, L * 0.33, -0.08);
    box(body, B * 0.92, 0.12, L * 0.2, 0, 0.92, -L * 0.37, 0.05);
    // кабина: крыша и стойки, стёкла (часть выбита)
    box(body, B * 0.84, 0.08, L * 0.38, 0, 1.52, -L * 0.03);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(body, 0.08, 0.56, 0.1, sx * B * 0.4, 0.96, -L * 0.03 + sz * L * 0.18);
    const glassM = burned ? M_.darkInset : M_.glass;
    box(glassM, B * 0.8, 0.5, 0.05, 0, 0.98, L * 0.17, 0.45);
    box(glassM, B * 0.8, 0.46, 0.05, 0, 0.98, -L * 0.23, -0.45);
    for (const sx of [-1, 1]) if (burned || rnd() < 0.7) box(glassM, 0.04, 0.42, L * 0.34, sx * B * 0.41, 1.02, -L * 0.03);
    // бамперы, фары, номер
    box(M_.steelDark, B * 0.96, 0.2, 0.12, 0, 0.32, L * 0.5);
    box(M_.steelDark, B * 0.96, 0.2, 0.12, 0, 0.32, -L * 0.5);
    if (!burned) {
      for (const sx of [-1, 1]) { box(head, 0.32, 0.12, 0.04, sx * B * 0.33, 0.68, L * 0.495); box(tail, 0.3, 0.1, 0.04, sx * B * 0.34, 0.72, -L * 0.495); }
      if (rnd() < 0.4) addLight('#fff2cc', 3, 9, cx + Math.sin(yaw) * L * 0.6, 0.7, cz + Math.cos(yaw) * L * 0.6, true);   // фара ещё горит
    }
    // колёса с дисками (у сгоревших — без шин)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const wx = sx * B * 0.46, wz = sz * L * 0.32;
      if (!burned) put(rubber, new THREE.CylinderGeometry(0.34, 0.34, 0.24, 16), M.at(wx, 0.34, wz, 0, 0, Math.PI / 2));
      put(M_.steel, new THREE.CylinderGeometry(0.2, 0.2, 0.26, 10), M.at(wx, burned ? 0.22 : 0.34, wz, 0, 0, Math.PI / 2));
    }
    if (burned) {
      info.fires.push(new THREE.Vector3(cx, 1.2, cz));
      addLight('#ff7a2a', 7, 10, cx, 1.8, cz, true);
    }
    // открытая дверь у части машин
    if (!burned && rnd() < 0.4) {
      const sx = rnd() < 0.5 ? -1 : 1;
      const door = bevelBox(0.07, 0.6, L * 0.26, 0, 0, 0, 0.03);
      door.translate(0, 0, -L * 0.13);
      put(body, door, M.at(sx * B * 0.48, 0.42, L * 0.08, 0, sx * 0.9, 0));
    }
  }

  // ---------- баррикада: мешки с песком, доски, металлические щиты, колючая проволока ----------
  const bars = map.walls.filter((o) => (o as Obstacle & { bar?: boolean }).bar);
  if (bars.length) {
    const bz0 = bars[0].y * PX, bd = bars[0].h * PX, bzc = bz0 + bd / 2;
    const bagG = new THREE.SphereGeometry(0.5, 10, 6);
    for (let row = 0; row < 3; row++) {
      const off = row % 2 ? 0.3 : 0;
      for (let x = 0.2 + off; x < W - 0.2; x += 0.56) {
        const g = bagG.clone();
        g.applyMatrix4(M.at(x, 0.17 + row * 0.3, bzc + (rnd() - 0.5) * 0.12 + (row === 2 ? 0.15 : 0), 0, (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.1));
        g.scale(1, 1, 1);
        const sc = new THREE.Matrix4().makeScale(0.66, 0.34, 0.9);
        const centre = new THREE.Vector3(x, 0.17 + row * 0.3, bzc);
        g.translate(-centre.x, -centre.y, -centre.z); g.applyMatrix4(sc); g.translate(centre.x, centre.y, centre.z);
        batch.add(rnd() < 0.5 ? sandbag : sandbag2, boxProjectUV(g));
      }
    }
    // доски крест-накрест и опоры со стороны улицы
    for (let x = 1; x < W - 1; x += 2.4 + rnd()) {
      const g = new THREE.BoxGeometry(0.12, 0.25, 2.2);
      g.applyMatrix4(M.at(x, 1.0, bzc - 0.55, 0.9, (rnd() - 0.5) * 0.6, (rnd() - 0.5) * 0.8));
      batch.add(plank, boxProjectUV(g));
      // противотанковый «ёж» из брусьев
      if (rnd() < 0.35) for (let k = 0; k < 3; k++) {
        const b = new THREE.BoxGeometry(0.14, 0.14, 1.9);
        b.applyMatrix4(M.at(x + 0.9, 0.55, bzc - 1.4, k === 0 ? 0.8 : k === 1 ? -0.8 : 0, k === 2 ? 0 : 0.6 * (k ? 1 : -1), k === 2 ? 0.9 : 0));
        batch.add(M_.woodDark, boxProjectUV(b));
      }
    }
    // ржавые металлические щиты
    for (let x = 0.8; x < W; x += 5 + rnd() * 3) batch.add(rust, bevelBox(1.6, 1.15, 0.06, x, 0, bzc - 0.45, 0.02, (rnd() - 0.5) * 0.2));
    // колючая проволока — спираль поверх мешков
    const coil = new THREE.TorusGeometry(0.28, 0.012, 4, 14);
    for (let x = 0.2; x < W; x += 0.16) {
      const g = coil.clone();
      g.applyMatrix4(M.at(x, 1.15, bzc - 0.1, 0, Math.PI / 2 + 0.25, 0));
      batch.add(wire, g);
    }
    for (const y of [1.05, 1.25]) batch.add(wire, cylinder(0.01, 0.01, W, 4, M.at(W / 2, y, bzc - 0.1, 0, 0, Math.PI / 2)));
    // покрышки по краям и прожектор на столбе
    for (const x of [1.2, W - 1.2]) for (let k = 0; k < 3; k++) batch.add(rubber, new THREE.TorusGeometry(0.42, 0.17, 8, 18).applyMatrix4(M.at(x, 0.17 + k * 0.32, bzc + 1.3, Math.PI / 2, 0, 0)));
    for (const x of [2.6, W - 2.6]) {
      batch.add(iron, cylinder(0.08, 0.1, 4.6, 8, M.at(x, 2.3, bzc + 1.6)));
      batch.add(iron, bevelBox(0.5, 0.35, 0.45, x, 4.5, bzc + 1.4, 0.05));
      batch.add(head, bevelBox(0.38, 0.25, 0.04, x, 4.55, bzc + 1.15, 0.02));
      addLight('#dfe8ff', 9, 22, x, 4.4, bzc - 2, false);
    }
  }

  // ---------- мусор на улице ----------
  const barZ = bars.length ? bars[0].y * PX - 1.5 : D;
  for (let i = 0; i < 22; i++) {
    const x = 1 + rnd() * (W - 2), z = 2 + rnd() * (barZ - 4), r = rnd();
    if (r < 0.35) {                // мешок с мусором
      const g = new THREE.IcosahedronGeometry(0.35, 1); g.applyMatrix4(M.at(x, 0.2, z, 0, rnd() * 6, 0));
      const c = new THREE.Vector3(x, 0.2, z); g.translate(-c.x, -c.y, -c.z); g.applyMatrix4(new THREE.Matrix4().makeScale(1, 0.65, 1.1)); g.translate(c.x, c.y, c.z);
      batch.add(trashBag, boxProjectUV(g));
    } else if (r < 0.6) {          // листы бумаги
      const g = new THREE.PlaneGeometry(0.3, 0.4).rotateX(-Math.PI / 2).rotateY(rnd() * 6).translate(x, 0.012, z);
      batch.add(paper, boxProjectUV(g));
    } else if (r < 0.75) {         // дорожный конус (часть лежит)
      const down = rnd() < 0.5;
      batch.add(cone, cylinder(0.03, 0.22, 0.7, 10, M.at(x, down ? 0.2 : 0.35, z, down ? Math.PI / 2 : 0, rnd() * 6, 0)));
    } else if (r < 0.88) {         // обломки бетона
      batch.add(M_.rock, bevelBox(0.3 + rnd() * 0.4, 0.15 + rnd() * 0.2, 0.3 + rnd() * 0.4, x, 0, z, 0.06, rnd() * 3));
    } else {                       // перевёрнутый мусорный бак
      batch.add(M_.steelDark, cylinder(0.3, 0.26, 0.85, 12, M.at(x, 0.3, z, Math.PI / 2, rnd() * 6, 0)));
    }
  }
}
