import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { WeaponId } from '../engine/types';
import { mats, paint } from './Materials';

/**
 * Модели оружия из примитивов со скосами. Ствол смотрит в +Z.
 * У каждой модели есть дочерний объект 'muzzle' — точка вылета пули и вспышки.
 */
const polymer = paint('#1f2124', 0.55, 0.1);
const accent = paint('#3d4a2a', 0.7);
const rb = (w: number, h: number, d: number, r = 0.012): THREE.BufferGeometry => new RoundedBoxGeometry(w, h, d, 2, r);
const cyl = (r: number, l: number): THREE.BufferGeometry => new THREE.CylinderGeometry(r, r, l, 10).rotateX(Math.PI / 2);

function part(g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(g, m); mesh.position.set(x, y, z); mesh.rotation.x = rx;
  mesh.castShadow = true; return mesh;
}

const BUILDERS: Record<WeaponId, () => THREE.Group> = {
  pistol: () => {
    const g = new THREE.Group(), M = mats();
    g.add(part(rb(0.045, 0.05, 0.2), M.steelDark, 0, 0.03, 0.06));       // затвор
    g.add(part(rb(0.04, 0.1, 0.05), polymer, 0, -0.03, 0, -0.25));       // рукоять
    g.add(part(cyl(0.01, 0.03), M.steel, 0, 0.035, 0.17));
    return g;
  },
  smg: () => {
    const g = new THREE.Group(), M = mats();
    g.add(part(rb(0.06, 0.08, 0.34), polymer, 0, 0.02, 0.08));
    g.add(part(rb(0.035, 0.16, 0.05), M.steelDark, 0, -0.08, 0.1, 0.15)); // магазин
    g.add(part(rb(0.04, 0.09, 0.05), polymer, 0, -0.05, -0.02, -0.3));
    g.add(part(cyl(0.016, 0.14), M.steel, 0, 0.03, 0.31));                // глушитель
    g.add(part(rb(0.03, 0.05, 0.16), polymer, 0, 0.0, -0.17));            // приклад
    return g;
  },
  shotgun: () => {
    const g = new THREE.Group(), M = mats();
    g.add(part(cyl(0.022, 0.62), M.steelDark, 0, 0.04, 0.3));
    g.add(part(cyl(0.02, 0.5), M.steel, 0, 0.0, 0.26));                   // подствольный магазин
    g.add(part(rb(0.06, 0.06, 0.16, 0.02), M.wood, 0, 0.0, 0.32));        // цевьё (помпа)
    g.add(part(rb(0.06, 0.08, 0.2), M.steelDark, 0, 0.03, 0.0));
    g.add(part(rb(0.05, 0.1, 0.32, 0.02), M.wood, 0, -0.02, -0.24, 0.12)); // приклад
    return g;
  },
  rifle: () => {
    const g = new THREE.Group(), M = mats();
    g.add(part(rb(0.06, 0.09, 0.42), accent, 0, 0.03, 0.1));
    g.add(part(cyl(0.014, 0.3), M.steelDark, 0, 0.045, 0.44));
    g.add(part(rb(0.035, 0.15, 0.06), M.steelDark, 0, -0.07, 0.12, 0.3)); // изогнутый магазин
    g.add(part(rb(0.04, 0.09, 0.05), polymer, 0, -0.05, -0.04, -0.3));
    g.add(part(rb(0.05, 0.08, 0.24), polymer, 0, 0.0, -0.24));
    g.add(part(rb(0.03, 0.04, 0.1), M.steel, 0, 0.1, 0.12));              // коллиматор
    return g;
  },
  sniper: () => {
    const g = new THREE.Group(), M = mats();
    g.add(part(rb(0.06, 0.08, 0.5), paint('#2b3a4a', 0.6), 0, 0.02, 0.05));
    g.add(part(cyl(0.013, 0.55), M.steelDark, 0, 0.04, 0.55));
    g.add(part(cyl(0.028, 0.3), M.steel, 0, 0.12, 0.08));                 // прицел
    g.add(part(cyl(0.034, 0.04), M.glass, 0, 0.12, 0.24));
    g.add(part(rb(0.05, 0.1, 0.3, 0.02), paint('#2b3a4a', 0.6), 0, -0.02, -0.3, 0.1));
    g.add(part(rb(0.012, 0.012, 0.2), M.steel, 0.03, -0.06, 0.62, 0.9));  // сошки
    g.add(part(rb(0.012, 0.012, 0.2), M.steel, -0.03, -0.06, 0.62, 0.9));
    return g;
  },
};
const MUZZLE_Z: Record<WeaponId, number> = { pistol: 0.2, smg: 0.39, shotgun: 0.62, rifle: 0.6, sniper: 0.83 };

const templates = new Map<WeaponId, THREE.Group>();
export function createWeapon(id: WeaponId): THREE.Group {
  let t = templates.get(id);
  if (!t) {
    t = BUILDERS[id]();
    const muzzle = new THREE.Object3D(); muzzle.name = 'muzzle'; muzzle.position.set(0, 0.04, MUZZLE_Z[id]);
    t.add(muzzle);
    templates.set(id, t);
  }
  return t.clone();
}
