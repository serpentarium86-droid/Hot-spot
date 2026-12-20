import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { WeaponId } from '../engine/types';
import { pbr } from './Materials';

/**
 * Детальные модели оружия для вида от первого лица: сталь с отражениями, оранжевый полимер
 * (рукоять, магазин, цевьё, приклад), планки, прорези, мушка и целик. Ствол смотрит в +Z, метры.
 * userData.grip — где правая рука, userData.fore — где левая; 'muzzle' — точка вспышки.
 * Модель видна только одна и только у себя, поэтому полигонов можно не жалеть.
 */
let M: ReturnType<typeof makeMats> | null = null;
function makeMats() {
  return {
    steel: (() => { const m = pbr('steel', { color: '#e6e9ee', metalness: 0.7, roughness: 0.34 }); m.envMapIntensity = 2.2; return m; })(),
    gunmetal: (() => { const m = pbr('steel', { color: '#8a8f97', metalness: 0.75, roughness: 0.4 }); m.envMapIntensity = 1.8; return m; })(),
    black: new THREE.MeshStandardMaterial({ color: '#1c1d20', roughness: 0.55, metalness: 0.3 }),
    orange: new THREE.MeshPhysicalMaterial({ color: '#e8661c', roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.4 }),
    orangeDark: new THREE.MeshPhysicalMaterial({ color: '#b84c12', roughness: 0.6 }),
    inset: new THREE.MeshStandardMaterial({ color: '#0c0c0e', roughness: 0.9 }),
    glass: new THREE.MeshPhysicalMaterial({ color: '#30485a', roughness: 0.05, metalness: 0.2, clearcoat: 1, emissive: '#0a1a2a', emissiveIntensity: 0.4 }),
    dot: new THREE.MeshStandardMaterial({ color: '#300', emissive: '#ff2a1a', emissiveIntensity: 3 }),
  };
}
const mats = (): ReturnType<typeof makeMats> => (M ??= makeMats());

const rb = (w: number, h: number, d: number, r = 0.006): THREE.BufferGeometry => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2));
const cyl = (r: number, l: number, seg = 24, r2 = r): THREE.BufferGeometry => new THREE.CylinderGeometry(r2, r, l, seg).rotateX(Math.PI / 2);
/** Профиль сбоку (точки [z, y]) выдавливается по ширине — так делаются рукояти, приклады, магазины. */
function prof(pts: [number, number][], width: number, bevel = 0.004): THREE.BufferGeometry {
  const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 10 });
  g.rotateY(-Math.PI / 2).translate(width / 2 - bevel, 0, 0);
  g.computeVertexNormals();
  return g;
}
function add(g: THREE.Group, geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, m); mesh.position.set(x, y, z); mesh.rotation.set(rx, ry, rz); g.add(mesh); return mesh;
}
/** Планка Пикатинни: ряд зубцов. */
function rail(g: THREE.Group, len: number, y: number, z0: number, w = 0.024): void {
  const m = mats();
  add(g, rb(w, 0.008, len, 0.002), m.gunmetal, 0, y, z0 + len / 2);
  for (let z = z0 + 0.006; z < z0 + len - 0.004; z += 0.01) add(g, rb(w + 0.004, 0.006, 0.005, 0.001), m.gunmetal, 0, y + 0.006, z);
}
/** Прорези (вентиляция) — тёмные утопленные пластинки на обеих сторонах. */
function vents(g: THREE.Group, n: number, x: number, y: number, z0: number, step: number, len = 0.03, h = 0.012): void {
  for (let i = 0; i < n; i++) for (const s of [1, -1]) add(g, rb(0.003, h, len, 0.003), mats().inset, s * x, y, z0 + i * step);
}
function muzzleBrake(g: THREE.Group, z: number, r: number): void {
  const m = mats();
  add(g, cyl(r, 0.06, 20), m.gunmetal, 0, 0.0, z);
  for (let i = 0; i < 3; i++) add(g, rb(r * 2.05, r * 0.5, 0.008, 0.002), m.inset, 0, 0, z - 0.018 + i * 0.016);
  add(g, cyl(r * 0.55, 0.062, 16), m.inset, 0, 0, z + 0.001);
}
function trigger(g: THREE.Group, z: number, y: number): void {
  const m = mats();
  const guard = new THREE.TorusGeometry(0.022, 0.0035, 8, 20, Math.PI).rotateY(Math.PI / 2).rotateX(Math.PI);
  add(g, guard, m.black, 0, y, z);
  add(g, rb(0.006, 0.022, 0.006, 0.002), m.gunmetal, 0, y - 0.006, z - 0.002, 0.3);
}

const BUILDERS: Record<WeaponId, () => THREE.Group> = {
  pistol: () => {
    const g = new THREE.Group(), m = mats();
    add(g, rb(0.032, 0.034, 0.19, 0.005), m.steel, 0, 0.032, 0.07);                       // затвор
    for (let i = 0; i < 7; i++) for (const s of [1, -1]) add(g, rb(0.002, 0.024, 0.003, 0.001), m.inset, s * 0.0162, 0.033, -0.015 + i * 0.006); // насечки
    add(g, rb(0.006, 0.01, 0.028, 0.002), m.inset, 0.0162, 0.036, 0.09);                  // окно выброса
    add(g, cyl(0.007, 0.02), m.gunmetal, 0, 0.034, 0.168);
    add(g, prof([[-0.03, 0.016], [0.13, 0.016], [0.13, 0.0], [0.035, -0.004], [0.02, -0.02], [-0.005, -0.12], [-0.05, -0.115], [-0.035, -0.01]], 0.03), m.orange); // рамка с рукоятью
    for (let i = 0; i < 5; i++) for (const s of [1, -1]) add(g, rb(0.002, 0.008, 0.03, 0.001), m.orangeDark, s * 0.0155, -0.035 - i * 0.016, -0.025 + i * 0.002, 0.25);
    trigger(g, 0.032, -0.005);
    add(g, rb(0.01, 0.008, 0.006, 0.002), m.black, 0, 0.052, 0.155);                      // мушка
    add(g, rb(0.022, 0.009, 0.008, 0.002), m.black, 0, 0.052, -0.016);                    // целик
    g.userData = { grip: new THREE.Vector3(0, -0.05, -0.02), fore: new THREE.Vector3(0, -0.06, 0.0), muzzle: 0.18, len: 0.2 };
    return g;
  },
  smg: () => {
    const g = new THREE.Group(), m = mats();
    add(g, rb(0.05, 0.06, 0.3, 0.006), m.steel, 0, 0.02, 0.06);                            // ствольная коробка
    add(g, rb(0.052, 0.035, 0.16, 0.006), m.gunmetal, 0, -0.012, 0.15);                   // цевьё
    vents(g, 4, 0.0262, -0.012, 0.09, 0.034, 0.024, 0.012);
    vents(g, 3, 0.0262, 0.025, 0.12, 0.04, 0.03, 0.008);
    rail(g, 0.22, 0.052, -0.04);
    add(g, rb(0.006, 0.02, 0.012, 0.002), m.black, 0, 0.07, 0.2);                         // мушка
    add(g, rb(0.02, 0.018, 0.012, 0.003), m.black, 0, 0.068, -0.03);                      // целик
    add(g, cyl(0.011, 0.08), m.gunmetal, 0, 0.0, 0.25);
    muzzleBrake(g, 0.31, 0.016);
    add(g, rb(0.014, 0.012, 0.03, 0.003), m.gunmetal, 0.03, 0.03, 0.14);                  // рукоятка затвора
    // изогнутый оранжевый магазин
    add(g, prof([[0.03, -0.01], [0.075, -0.01], [0.09, -0.08], [0.11, -0.17], [0.07, -0.18], [0.05, -0.09], [0.04, -0.01]], 0.03, 0.003), m.orange);
    for (let i = 0; i < 4; i++) add(g, rb(0.032, 0.003, 0.03, 0.001), m.orangeDark, 0, -0.04 - i * 0.03, 0.06 + i * 0.008, 0.25);
    // рукоять
    add(g, prof([[-0.04, -0.01], [-0.005, -0.01], [-0.02, -0.12], [-0.06, -0.12]], 0.034, 0.005), m.orange);
    trigger(g, 0.005, -0.02);
    // складной приклад: две трубки и упор
    add(g, cyl(0.005, 0.2, 10), m.gunmetal, 0.018, 0.02, -0.18);
    add(g, cyl(0.005, 0.2, 10), m.gunmetal, -0.018, 0.02, -0.18);
    add(g, rb(0.045, 0.07, 0.014, 0.004), m.black, 0, 0.005, -0.285);
    g.userData = { grip: new THREE.Vector3(0, -0.06, -0.025), fore: new THREE.Vector3(0, -0.03, 0.17), muzzle: 0.34, len: 0.34 };
    return g;
  },
  shotgun: () => {
    const g = new THREE.Group(), m = mats();
    add(g, cyl(0.014, 0.55, 28), m.steel, 0, 0.032, 0.36);                                 // ствол
    add(g, cyl(0.016, 0.02), m.gunmetal, 0, 0.032, 0.63);
    add(g, cyl(0.007, 0.553, 12), m.inset, 0, 0.032, 0.363);                               // канал
    add(g, cyl(0.012, 0.46, 20), m.gunmetal, 0, -0.002, 0.32);                             // трубчатый магазин
    add(g, rb(0.006, 0.012, 0.03, 0.002), m.black, 0, 0.05, 0.6);                          // мушка
    add(g, rb(0.006, 0.004, 0.5, 0.001), m.gunmetal, 0, 0.048, 0.35);                     // прицельная планка
    // помпа с рёбрами
    add(g, cyl(0.022, 0.15, 24), m.orange, 0, 0.0, 0.3);
    for (let i = 0; i < 8; i++) add(g, new THREE.TorusGeometry(0.0222, 0.0022, 6, 24).rotateY(Math.PI / 2).rotateZ(Math.PI / 2), m.orangeDark, 0, 0, 0.24 + i * 0.017, 0, Math.PI / 2);
    // ствольная коробка
    add(g, rb(0.048, 0.07, 0.2, 0.008), m.steel, 0, 0.018, 0.0);
    add(g, rb(0.004, 0.022, 0.06, 0.003), m.inset, 0.0245, 0.03, 0.02);                    // окно выброса
    trigger(g, -0.02, -0.025);
    // оранжевый приклад с пистолетным изгибом и чёрным затыльником
    add(g, prof([[-0.1, 0.045], [-0.38, 0.03], [-0.39, -0.1], [-0.33, -0.11], [-0.14, -0.04], [-0.1, -0.06], [-0.07, -0.02]], 0.042, 0.006), m.orange);
    add(g, prof([[-0.39, 0.032], [-0.405, 0.032], [-0.405, -0.108], [-0.395, -0.1]], 0.044, 0.003), m.black);
    g.userData = { grip: new THREE.Vector3(0, -0.04, -0.09), fore: new THREE.Vector3(0, -0.015, 0.3), muzzle: 0.64, len: 0.64 };
    return g;
  },
  rifle: () => {
    const g = new THREE.Group(), m = mats();
    add(g, rb(0.05, 0.065, 0.26, 0.006), m.steel, 0, 0.02, 0.02);                          // верхний/нижний ресивер
    add(g, rb(0.056, 0.06, 0.24, 0.01), m.gunmetal, 0, 0.022, 0.26);                       // цевьё
    vents(g, 5, 0.0285, 0.022, 0.17, 0.04, 0.026, 0.014);
    rail(g, 0.44, 0.056, -0.1);
    add(g, cyl(0.009, 0.16), m.gunmetal, 0, 0.022, 0.46);
    muzzleBrake(g, 0.55, 0.014);
    // коллиматор
    add(g, rb(0.034, 0.03, 0.06, 0.006), m.black, 0, 0.078, 0.02);
    add(g, cyl(0.016, 0.01, 20), m.glass, 0, 0.088, 0.052);
    add(g, new THREE.SphereGeometry(0.0025, 8, 6), m.dot, 0, 0.088, 0.04);
    // оранжевые магазин, рукоять и приклад
    add(g, prof([[0.07, -0.01], [0.12, -0.01], [0.13, -0.08], [0.15, -0.17], [0.105, -0.18], [0.09, -0.09], [0.08, -0.01]], 0.03, 0.003), m.orange);
    add(g, prof([[-0.06, -0.01], [-0.02, -0.01], [-0.035, -0.12], [-0.075, -0.12]], 0.034, 0.005), m.orange);
    trigger(g, 0.0, -0.02);
    add(g, cyl(0.014, 0.12, 16), m.gunmetal, 0, 0.025, -0.16);                             // буферная трубка
    add(g, prof([[-0.16, 0.05], [-0.32, 0.05], [-0.33, -0.06], [-0.27, -0.06], [-0.2, 0.0], [-0.16, 0.0]], 0.042, 0.006), m.orange);
    add(g, rb(0.044, 0.11, 0.012, 0.004), m.black, 0, -0.005, -0.335);
    g.userData = { grip: new THREE.Vector3(0, -0.06, -0.045), fore: new THREE.Vector3(0, -0.008, 0.28), muzzle: 0.58, len: 0.58 };
    return g;
  },
  sniper: () => {
    const g = new THREE.Group(), m = mats();
    add(g, cyl(0.013, 0.6, 24), m.steel, 0, 0.03, 0.46, 0, 0, 0);                         // ствол
    muzzleBrake(g, 0.78, 0.017);
    add(g, rb(0.05, 0.06, 0.24, 0.008), m.gunmetal, 0, 0.02, 0.04);                        // ресивер
    add(g, cyl(0.006, 0.05, 10).rotateY(Math.PI / 2), m.steel, 0.04, 0.03, -0.02);         // рукоятка затвора
    add(g, new THREE.SphereGeometry(0.009, 12, 8), m.black, 0.065, 0.03, -0.02);
    // прицел
    add(g, cyl(0.02, 0.28, 24), m.black, 0, 0.1, 0.05);
    add(g, cyl(0.03, 0.06, 24, 0.02), m.black, 0, 0.1, 0.21);
    add(g, cyl(0.026, 0.05, 24, 0.02), m.black, 0, 0.1, -0.11);
    add(g, cyl(0.027, 0.004, 24), m.glass, 0, 0.1, 0.242);
    for (const z of [0.0, 0.1]) add(g, rb(0.03, 0.05, 0.02, 0.004), m.gunmetal, 0, 0.065, z);
    // оранжевое ложе с упором для щеки
    add(g, prof([[0.3, 0.005], [-0.12, 0.005], [-0.2, 0.06], [-0.46, 0.06], [-0.47, -0.1], [-0.4, -0.11], [-0.18, -0.05], [-0.12, -0.08], [-0.08, -0.02], [0.3, -0.02]], 0.05, 0.006), m.orange);
    add(g, rb(0.052, 0.17, 0.014, 0.004), m.black, 0, -0.02, -0.475);
    trigger(g, -0.04, -0.03);
    // сошки
    for (const s of [1, -1]) add(g, cyl(0.004, 0.18, 8), m.gunmetal, s * 0.02, -0.05, 0.38, 1.2, 0, 0);
    g.userData = { grip: new THREE.Vector3(0, -0.06, -0.12), fore: new THREE.Vector3(0, -0.03, 0.22), muzzle: 0.81, len: 0.8 };
    return g;
  },
};

/** Рука: рукав с оранжевой полосой и перчатка, обхватывающая точку хвата. */
function makeArm(right: boolean): THREE.Group {
  const g = new THREE.Group();
  // ткань с фактурой: рукав тёмный, полосы оранжевые, перчатка почти чёрная
  const sleeve = pbr('fabric', { color: '#3a3d44', roughness: 0.95 });
  const band = pbr('fabric', { color: '#ff7a2a', roughness: 0.85 });
  const glove = pbr('fabric', { color: '#26272b', roughness: 0.7 });
  const knuckle = new THREE.MeshStandardMaterial({ color: '#2a2b2f', roughness: 0.6 });
  // предплечье вдоль -Z от кисти (кисть в нуле)
  add(g, cyl(0.034, 0.34, 16, 0.029), sleeve, 0, 0, -0.2);
  add(g, cyl(0.035, 0.03, 16, 0.035), band, 0, 0, -0.1);
  add(g, cyl(0.04, 0.08, 16, 0.04), sleeve, 0, 0, -0.33);
  add(g, cyl(0.041, 0.02, 16), band, 0, 0, -0.3);
  // перчатка: ладонь, 4 пальца вокруг рукояти, большой палец
  add(g, rb(0.05, 0.06, 0.07, 0.015), glove, 0, 0, -0.02);
  for (let i = 0; i < 4; i++) {
    const f = add(g, new THREE.CapsuleGeometry(0.0095, 0.03, 4, 8), glove, (right ? -1 : 1) * 0.024, -0.012 - i * 0.0005, 0.012 - i * 0.017, 0, 0, Math.PI / 2);
    f.scale.set(1, 1.1, 1);
    add(g, rb(0.012, 0.014, 0.012, 0.004), knuckle, (right ? -1 : 1) * 0.008, 0.02, 0.012 - i * 0.017);
  }
  add(g, new THREE.CapsuleGeometry(0.01, 0.035, 4, 8), glove, (right ? 1 : -1) * 0.024, 0.018, 0.02, 0.9, 0, 0);
  return g;
}

/**
 * Готовый «вьюмодел»: оружие + две руки. Дочерние объекты: 'gun' (оружие), 'muzzle'.
 */
export function createViewModel(id: WeaponId): THREE.Group {
  const root = new THREE.Group();
  const gun = BUILDERS[id](); gun.name = 'gun';
  const ud = gun.userData as { grip: THREE.Vector3; fore: THREE.Vector3; muzzle: number };
  root.add(gun);
  const r = makeArm(true); r.position.copy(ud.grip); r.rotation.set(-0.55, 0.35, 0); gun.add(r);
  const l = makeArm(false); l.position.copy(ud.fore); l.rotation.set(-0.55, -1.0, 0.35); gun.add(l);
  const muzzle = new THREE.Object3D(); muzzle.name = 'muzzle'; muzzle.position.set(0, 0.03, ud.muzzle); gun.add(muzzle);
  root.traverse((o) => { o.castShadow = false; o.frustumCulled = false; (o as THREE.Mesh).renderOrder = 5; });
  return root;
}
